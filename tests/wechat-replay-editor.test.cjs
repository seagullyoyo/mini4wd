const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const root = path.resolve(__dirname, '../wechat-miniprogram');
const { paintSelectionFrame, freezeFrame } = require(path.join(root, 'utils/replay-frame'));

function canvasMock() {
  const state = {};
  return { state, getContext(kind) {
    assert.equal(kind, '2d');
    return {
      createImageData(w, h) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; },
      putImageData(image, x, y) { state.image = image; assert.equal(x, 0); assert.equal(y, 0); },
    };
  } };
}

function editorSetup() {
  let page;
  const canvas = canvasMock(), exports = [], removed = [], timers = [];
  const video = { calls: [], play() { this.calls.push('play'); }, pause() { this.calls.push('pause'); }, seek(t) { this.calls.push(['seek', t]); } };
  const wx = {
    showToast() {},
    createVideoContext() { return video; },
    createSelectorQuery() {
      let selector, callback;
      return { in() { return this; }, select(value) { selector = value; return this; }, fields() { return this; },
        boundingClientRect(fn) { callback = fn; return this; },
        exec(fn) { if (selector === '#tracking-stage') callback({ width: 300, height: 200, left: 20, top: 100 }); else fn([{ node: canvas }]); },
      };
    },
    canvasToTempFilePath(options) { exports.push(options); },
    getImageInfo(options) { options.success({ width: 2, height: 1 }); },
    getFileSystemManager() { return { unlink(options) { removed.push(options.filePath); } }; },
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'pages/slow-motion/index.js'), 'utf8'), {
    wx, Page(value) { page = value; }, require(name) { return require(path.join(root, 'utils', name.split('/').pop())); },
    setTimeout(callback) { timers.push(callback); return timers.length; }, clearTimeout() {},
  });
  page.setData = function(values, done) { Object.assign(this.data, values); if (done) done(); };
  Object.assign(page.data, { ready: true, frameAvailable: true, previewSettled: true, nativeVideoReady: true, currentTime: 12.3, duration: 40 });
  page._lastFrame = { width: 2, height: 1, data: new Uint8Array([255, 20, 10, 0, 0, 200, 60, 0]).buffer, pkPts: 12300 };
  page._videoContext = video;
  page.decoder = { seek() { throw new Error('Returning from selection must not seek the decoder away from its target frame'); } };
  return { page, canvas, exports, removed, timers, video };
}

test('snapshot is opaque, keeps RGB channels and honors typed buffer offset', () => {
  const canvas = canvasMock();
  const buffer = new Uint8Array([1, 2, 3, 4, 100, 50, 25, 0, 200, 100, 50, 0, 9, 9, 9, 9]);
  paintSelectionFrame(canvas, { width: 2, height: 1, data: buffer.subarray(4, 12) });
  assert.deepEqual(Array.from(canvas.state.image.data), [100, 50, 25, 255, 200, 100, 50, 255]);
  assert.equal(canvas.width, 2); assert.equal(canvas.height, 1);
});

test('freezing a frame prevents decoder buffer reuse from changing the target appearance', () => {
  const pixels = new Uint8Array([220, 20, 10, 0]);
  const frozen = freezeFrame({ width: 1, height: 1, data: pixels, pkPts: 100 });
  pixels.fill(0);
  assert.equal(new Uint8Array(frozen.data)[0], 220);
  assert.equal(frozen.pkPts, 100);
});

test('snapshot export completes before accepting touch and cancelling restores the same playback time', async () => {
  const { page, exports, timers, video } = editorSetup();
  const pending = page.beginSelection();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(page.data.selecting, true);
  assert.equal(page.data.captureFrame, true);
  assert.equal(page.data.selectionFrameReady, false);
  page.onSelectionStart({ touches: [{ x: 30, y: 40 }] });
  assert.equal(page._selectionStart, null);
  assert.equal(exports[0].fileType, 'png');
  exports[0].success({ tempFilePath: '/tmp/selected-frame.png' });
  await pending;
  assert.equal(page.data.selectionFramePath, '/tmp/selected-frame.png');
  assert.equal(page.data.selectionFrameReady, true, 'verified local PNG does not depend on an image load callback');
  page.onSelectionImageLoaded();
  page.onSelectionStart({ touches: [{ x: 30, y: 40 }] });
  assert.ok(page._selectionStart);
  page.cancelSelection();
  assert.equal(page.data.selecting, false);
  assert.equal(page.data.videoResumeTime, 12.3);
  page.onNativeVideoLoaded();
  timers.at(-1)();
  assert.deepEqual(video.calls.slice(-2), ['pause', ['seek', 12.3]]);
  assert.equal(page.data.previewSettled, true);
});

test('failed export shows a recovery message and stale export cannot reopen a cancelled editor', async () => {
  for (const cancel of [false, true]) {
    const { page, exports, removed } = editorSetup();
    const pending = page.beginSelection();
    await new Promise((resolve) => setImmediate(resolve));
    if (cancel) { page.cancelSelection(); exports[0].success({ tempFilePath: '/tmp/stale-frame.png' }); }
    else exports[0].fail({ errMsg: 'failed' });
    await pending;
    assert.equal(page.data.selectionFrameReady, false);
    if (cancel) { assert.equal(page.data.selecting, false); assert.ok(removed.includes('/tmp/stale-frame.png')); }
    else { assert.match(page.data.selectionFrameError, /静帧/); assert.equal(page.data.captureFrame, false); }
  }
});

test('selection uses a plain image/view branch; native video and cover-view never receive drag gestures', () => {
  const template = fs.readFileSync(path.join(root, 'pages/slow-motion/index.wxml'), 'utf8');
  const editorStart = template.indexOf('<view wx:else class="selection-editor"');
  const nativeStart = template.indexOf('<block wx:if="{{!selecting}}">');
  assert.ok(nativeStart >= 0 && editorStart > nativeStart);
  const native = template.slice(nativeStart, editorStart);
  assert.match(native, /<video /);
  assert.doesNotMatch(native, /catchtouch(start|move|end)/);
  assert.match(template.slice(editorStart), /<image wx:if="\{\{selectionFramePath\}\}"/);
  assert.match(template.slice(editorStart), /catchtouchmove="onSelectionMove"/);
});

test('snapshot limits large frames while rejecting truncated pixel buffers', () => {
  const canvas = canvasMock();
  const frame = { width: 4, height: 2, data: new Uint8Array(32) };
  assert.deepEqual(paintSelectionFrame(canvas, frame, 2), { width: 2, height: 1 });
  assert.throws(() => paintSelectionFrame(canvas, { ...frame, data: new Uint8Array(4) }), /不完整/);
});
