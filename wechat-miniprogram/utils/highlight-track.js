const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

function normalizeBox(box) {
  const width = clamp(Number(box && box.width) || 0.035, 0.001, 0.7);
  const height = clamp(Number(box && box.height) || 0.026, 0.001, 0.7);
  return {
    x: clamp(Number(box && box.x) || 0, width / 2, 1 - width / 2),
    y: clamp(Number(box && box.y) || 0, height / 2, 1 - height / 2),
    width,
    height,
  };
}

function sampleImage(frame, maxWidth = 480) {
  const width = Number(frame && frame.width) || 0;
  const height = Number(frame && frame.height) || 0;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || !frame.data) return null;
  const source = ArrayBuffer.isView(frame.data)
    ? new Uint8Array(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength)
    : new Uint8Array(frame.data);
  if (source.length < width * height * 4) return null;
  const scale = Math.min(1, maxWidth / width);
  // Sample patches directly from decoder pixels; shrinking a full frame can erase a tiny car.
  if (scale === 1) return { width, height, pixels: source, scale };
  const sampleWidth = Math.max(1, Math.round(width * scale));
  const sampleHeight = Math.max(1, Math.round(height * scale));
  const pixels = new Uint8Array(sampleWidth * sampleHeight * 4);
  for (let y = 0; y < sampleHeight; y += 1) {
    const sourceY = Math.min(height - 1, Math.floor(y / scale));
    for (let x = 0; x < sampleWidth; x += 1) {
      const sourceX = Math.min(width - 1, Math.floor(x / scale));
      const sourceIndex = (sourceY * width + sourceX) * 4;
      const targetIndex = (y * sampleWidth + x) * 4;
      pixels[targetIndex] = source[sourceIndex] || 0;
      pixels[targetIndex + 1] = source[sourceIndex + 1] || 0;
      pixels[targetIndex + 2] = source[sourceIndex + 2] || 0;
      pixels[targetIndex + 3] = 255;
    }
  }
  return { width: sampleWidth, height: sampleHeight, pixels, scale };
}

function featureAt(pixels, width, height, x, y) {
  const ix = clamp(Math.round(x), 0, width - 1);
  const iy = clamp(Math.round(y), 0, height - 1);
  const index = (iy * width + ix) * 4;
  const r = pixels[index] || 0;
  const g = pixels[index + 1] || 0;
  const b = pixels[index + 2] || 0;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return [(r * 0.299 + g * 0.587 + b * 0.114) / 255, (max - min) / 255, r / 255, g / 255, b / 255];
}

function patchFeature(image, box, size = 12) {
  const left = (box.x - box.width / 2) * image.width;
  const top = (box.y - box.height / 2) * image.height;
  const patch = [];
  for (let row = 0; row < size; row += 1) {
    for (let column = 0; column < size; column += 1) {
      patch.push(featureAt(image.pixels, image.width, image.height, left + ((column + 0.5) / size) * box.width * image.width, top + ((row + 0.5) / size) * box.height * image.height));
    }
  }
  return patch;
}

function comparePatch(template, candidate) {
  if (!template || !candidate || template.length !== candidate.length) return 0;
  let difference = 0;
  let contrast = 0;
  for (let index = 0; index < template.length; index += 1) {
    const a = template[index];
    const b = candidate[index];
    difference += Math.abs(a[0] - b[0]) * 0.48 + Math.abs(a[1] - b[1]) * 0.18 + Math.abs(a[2] - b[2]) * 0.11 + Math.abs(a[3] - b[3]) * 0.11 + Math.abs(a[4] - b[4]) * 0.12;
    contrast += Math.abs(a[0] - 0.5);
  }
  return clamp(1 - difference / template.length + Math.min(0.08, contrast / template.length * 0.12), 0, 1);
}

function centerDistance(a, b) {
  const dx = (Number(a.x) || 0) - (Number(b.x) || 0);
  const dy = (Number(a.y) || 0) - (Number(b.y) || 0);
  return Math.sqrt(dx * dx + dy * dy);
}

class RobustLocalTracker {
  constructor(options = {}) {
    this.patchSize = options.patchSize || 12;
    this.maxSampleWidth = options.maxSampleWidth || Infinity;
    this.maxLostFrames = options.maxLostFrames || 14;
    this.reset();
  }

  reset() {
    this.image = null;
    this.box = null;
    this.template = null;
    this.referenceTemplate = null;
    this.velocity = { x: 0, y: 0 };
    this.lostFrames = 0;
    this.lastTimestamp = 0;
  }

  initialize(frame, box) {
    const image = sampleImage(frame, this.maxSampleWidth);
    if (!image) return null;
    this.image = image;
    this.box = normalizeBox(box);
    this.template = patchFeature(image, this.box, this.patchSize);
    this.referenceTemplate = this.template;
    this.velocity = { x: 0, y: 0 };
    this.lostFrames = 0;
    this.lastTimestamp = Number(frame.pkPts) || 0;
    return this.result(0.96, "tracking");
  }

  update(frame) {
    const image = sampleImage(frame, this.maxSampleWidth);
    if (!image || !this.box || !this.template) return null;
    this.image = image;
    const predicted = normalizeBox({ ...this.box, x: this.box.x + this.velocity.x, y: this.box.y + this.velocity.y });
    const baseRadius = Math.max(predicted.width * 2.8, predicted.height * 3.6, 0.035);
    const recoveryFactor = this.lostFrames ? Math.min(5, 1 + this.lostFrames * 0.45) : 1;
    const radius = Math.min(0.42, baseRadius * recoveryFactor);
    const step = this.lostFrames > 5 ? Math.max(predicted.width * 0.55, 0.012) : Math.max(predicted.width * 0.32, 0.008);
    const scaleOptions = this.lostFrames ? [0.82, 1, 1.22] : [0.9, 1, 1.12];
    let best = null;
    for (let dx = -radius; dx <= radius + step / 2; dx += step) {
      for (let dy = -radius; dy <= radius + step / 2; dy += step) {
        for (const scale of scaleOptions) {
          const candidate = normalizeBox({ x: predicted.x + dx, y: predicted.y + dy, width: this.box.width * scale, height: this.box.height * scale });
          const patch = patchFeature(image, candidate, this.patchSize);
          const appearance = Math.max(comparePatch(this.template, patch), comparePatch(this.referenceTemplate, patch) * 0.94);
          const distancePenalty = Math.min(0.24, centerDistance(candidate, predicted) / Math.max(radius, 0.001) * 0.16);
          const score = appearance - distancePenalty;
          if (!best || score > best.score) best = { candidate, patch, score, appearance };
        }
      }
    }
    if (this.lostFrames >= 2 && (!best || best.score < 0.7)) {
      const globalStep = Math.max(this.box.width * 1.8, 0.025);
      for (let x = globalStep / 2; x < 1; x += globalStep) {
        for (let y = globalStep / 2; y < 1; y += globalStep) {
          for (const scale of [0.85, 1, 1.18]) {
            const candidate = normalizeBox({ x, y, width: this.box.width * scale, height: this.box.height * scale });
            const patch = patchFeature(image, candidate, this.patchSize);
            const appearance = Math.max(comparePatch(this.referenceTemplate, patch), comparePatch(this.template, patch) * 0.94);
            const score = appearance * 0.98;
            if (!best || score > best.score) best = { candidate, patch, score, appearance };
          }
        }
      }
    }
    const recovered = best && best.score >= (this.lostFrames ? 0.7 : 0.7);
    const previous = this.box;
    if (recovered) {
      this.box = best.candidate;
      this.velocity = { x: clamp(this.box.x - previous.x, -0.12, 0.12), y: clamp(this.box.y - previous.y, -0.12, 0.12) };
      this.lostFrames = 0;
      if (best.appearance >= 0.63) this.template = this.template.map((value, index) => value.map((channel, channelIndex) => channel * 0.88 + best.patch[index][channelIndex] * 0.12));
      this.lastTimestamp = Number(frame.pkPts) || this.lastTimestamp;
      return this.result(clamp(best.score, 0.5, 0.98), "tracking");
    }
    this.lostFrames += 1;
    this.box = predicted;
    this.velocity.x *= 0.82;
    this.velocity.y *= 0.82;
    this.lastTimestamp = Number(frame.pkPts) || this.lastTimestamp;
    return this.result(this.lostFrames > this.maxLostFrames ? 0.08 : Math.max(0.12, 0.44 - this.lostFrames * 0.025), this.lostFrames > this.maxLostFrames ? "lost" : "searching");
  }

  result(confidence, state) {
    return { ...this.box, confidence, state, lostFrames: this.lostFrames };
  }
}

module.exports = { RobustLocalTracker, normalizeBox, sampleImage, patchFeature, comparePatch };
