const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..', 'wechat-miniprogram');
const track = require(path.join(root, 'utils/highlight-track.js'));
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

function setup() {
  let page;
  const toasts = [];
  const wx = { showToast(options) { toasts.push(options); } };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'pages/slow-motion/index.js'), 'utf8'), {
    Page(value) { page = value; }, wx, require(name) { return require(path.join(root, 'utils', name.split('/').pop() + '.js')); }, setTimeout, clearTimeout,
  });
  page.setData = function(values, callback) { Object.assign(this.data, values); if (callback) callback(); };
  Object.assign(page.data, { ready: true, previewSettled: true, selectionFrameReady: true, stageWidth: 300, stageHeight: 200, currentTime: 7.5 });
  page._stageRect = { left: 20, top: 240, width: 300, height: 200 };
  page._lastFrame = { width: 300, height: 200, data: new Uint8Array(300 * 200 * 4).buffer, pkPts: 7500 };
  return { page, toasts };
}

test('zoomed drag projects to the same visible box and preserves small original target dimensions', () => {
  const { page } = setup();
  page.setZoom(6, 120, -40);
  page.data.selecting = true;
  // Eight displayed pixels correspond to less than half a percent of the source width.
  page.onSelectionStart({ touches: [{ clientX: 170, clientY: 330 }] });
  page.onSelectionMove({ touches: [{ clientX: 178, clientY: 338 }] });
  close(page.data.selectionLeft, 150);
  close(page.data.selectionTop, 90);
  close(page.data.selectionWidth, 8);
  close(page.data.selectionHeight, 8);
  page.onSelectionEnd({ touches: [], changedTouches: [{ clientX: 178, clientY: 338 }] });
  close(page._tracker.box.width, 8 / 1800);
  close(page._tracker.box.height, 8 / 1200);
  close(page.data.markerLeft, 130);
  close(page.data.markerTop, 105);
  close(page.data.markerWidth, 8 / 6);
  close(page.data.currentTime, 7.5);
  page.resetZoom();
  close(page.data.markerWidth, 8 / 6);
  const center = page.selectionPoint({ clientX: page.data.markerLeft + page.data.markerWidth / 2 + 20, clientY: page.data.markerTop + page.data.markerHeight / 2 + 240 });
  close(center.x, page._tracker.box.x);
  close(center.y, page._tracker.box.y);
});

test('client, page and local coordinates agree after the page scrolls', () => {
  const { page } = setup();
  page._stageScrollTop = 100;
  page.onPageScroll({ scrollTop: 180 });
  for (const touch of [{ clientX: 170, clientY: 260 }, { pageX: 170, pageY: 440 }, { x: 150, y: 100 }]) {
    const point = page.selectionPoint(touch);
    close(point.x, .5); close(point.y, .5);
  }
  assert.equal(page.selectionPoint({}), null);
  assert.equal(page.selectionPoint({ clientX: NaN, clientY: 100 }), null);
});

test('pinch keeps the image under the finger midpoint fixed and never commits an accidental box', () => {
  const { page } = setup();
  page.data.selecting = true;
  page.onSelectionStart({ touches: [{ clientX: 70, clientY: 300 }] });
  page.onSelectionMove({ touches: [{ clientX: 90, clientY: 320 }] });
  page.onSelectionStart({ touches: [{ clientX: 70, clientY: 340 }, { clientX: 170, clientY: 340 }] });
  assert.equal(page.data.selectionWidth, 0);
  const anchor = page.selectionPoint({ clientX: 120, clientY: 340 });
  page.onSelectionMove({ touches: [{ clientX: 40, clientY: 340 }, { clientX: 220, clientY: 340 }] });
  const after = page.selectionPoint({ clientX: 130, clientY: 340 });
  close(after.x, anchor.x); close(after.y, anchor.y);
  page.onSelectionEnd({ touches: [{ clientX: 220, clientY: 340 }], changedTouches: [{ clientX: 40, clientY: 340 }] });
  page.onSelectionStart({ touches: [{ clientX: 220, clientY: 340 }] });
  page.onSelectionMove({ touches: [{ clientX: 250, clientY: 360 }] });
  page.onSelectionEnd({ touches: [], changedTouches: [{ clientX: 250, clientY: 360 }] });
  assert.equal(page._tracker, undefined);
  assert.equal(page.data.selecting, true);
  assert.equal(page._gestureMode, null);
});

test('drag works in either direction; tapping and cancelled gestures preserve the prior target', () => {
  const { page, toasts } = setup();
  page.data.selecting = true;
  page.onSelectionStart({ touches: [{ clientX: 200, clientY: 380 }] });
  page.onSelectionEnd({ touches: [], changedTouches: [{ clientX: 140, clientY: 320 }] });
  close(page.data.markerLeft, 120); close(page.data.markerTop, 80);
  const previous = page._tracker;
  Object.assign(page.data, { selecting: true, selectionFrameReady: true });
  page.onSelectionStart({ touches: [{ clientX: 150, clientY: 320 }] });
  page.onSelectionEnd({ touches: [], changedTouches: [{ clientX: 150, clientY: 320 }] });
  assert.equal(page._tracker, previous);
  assert.equal(toasts.length, 1);
  page.onSelectionStart({ touches: [{ clientX: 150, clientY: 320 }] });
  page.onSelectionMove({ touches: [{ clientX: 190, clientY: 350 }] });
  page.onSelectionCancel();
  page.onSelectionEnd({ touches: [], changedTouches: [{ clientX: 190, clientY: 350 }] });
  assert.equal(page._tracker, previous);
  assert.equal(page.data.selectionWidth, 0);
});

test('pan and zoom are bounded to the image; returning to 1x removes all offset', () => {
  const { page } = setup();
  page.setZoom(100, 10000, -10000);
  assert.equal(page.data.zoomScale, 6);
  assert.equal(page.data.zoomPanX, 750);
  assert.equal(page.data.zoomPanY, -500);
  page.setZoom(2, 0, 0);
  page.data.selecting = true;
  page.onSelectionStart({ touches: [{ x: 100, y: 100 }, { x: 200, y: 100 }] });
  page.onSelectionMove({ touches: [{ x: 130, y: 90 }, { x: 230, y: 90 }] });
  assert.equal(page.data.zoomPanX, 30);
  assert.equal(page.data.zoomPanY, -10);
  page.onSelectionEnd({ touches: [] });
  page.setZoom(0, 10000, -10000);
  close(page.data.zoomScale, 1);
  close(page.data.zoomPanX, 0);
  close(page.data.zoomPanY, 0);
});

test('seeking invalidates the previous frame before another target can be selected', async () => {
  const { page } = setup();
  let sought;
  page.decoder = {};
  page.data.duration = 40;
  page.data.selecting = true;
  page.resetDecodePosition = (seconds) => { sought = seconds; return Promise.resolve(); };
  page.seekDecode({ detail: { value: 12 } });
  assert.equal(sought, 12);
  assert.equal(page.data.previewSettled, false);
  assert.equal(page._lastFrame, null);
  await page.beginSelection();
  assert.equal(page.data.selecting, false);
});

test('reselecting immediately replaces the marker even inside the status throttle interval', () => {
  const { page } = setup();
  for (const x of [80, 180]) {
    Object.assign(page.data, { selecting: true, selectionFrameReady: true });
    page.onSelectionStart({ touches: [{ x, y: 80 }] });
    page.onSelectionEnd({ touches: [], changedTouches: [{ x: x + 20, y: 100 }] });
    close(page.data.markerLeft, x);
  }
});

test('a four-pixel car retains its appearance instead of disappearing during full-frame downsampling', () => {
  const width = 1920, height = 1080;
  const data = new Uint8Array(width * height * 4);
  for (let y = 502; y < 506; y++) for (let x = 1001; x < 1005; x++) {
    const i = (y * width + x) * 4;
    data[i] = 250; data[i + 1] = 20; data[i + 2] = 10; data[i + 3] = 255;
  }
  const tracker = new track.RobustLocalTracker();
  tracker.initialize({ width, height, data }, { x: 1002.5 / width, y: 503.5 / height, width: 3 / width, height: 3 / height });
  assert.ok(tracker.referenceTemplate.every((pixel) => pixel[2] > .9 && pixel[3] < .1));
  assert.equal(tracker.image.pixels.buffer, data.buffer, 'original pixels are read without duplicating the full RGBA frame');
});

test('truncated decoder frames cannot initialize a target against fabricated black pixels', () => {
  const tracker = new track.RobustLocalTracker();
  assert.equal(tracker.initialize({ width: 1920, height: 1080, data: new Uint8Array(4) }, { x: .5, y: .5, width: .01, height: .01 }), null);
});
