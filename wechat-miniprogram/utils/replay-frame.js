function freezeFrame(frame) {
  if (!frame || !frame.data) throw new Error("请等待当前视频帧准备完成");
  const view = ArrayBuffer.isView(frame.data)
    ? new Uint8Array(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength)
    : new Uint8Array(frame.data);
  return { ...frame, data: new Uint8Array(view).buffer };
}

// Prepare an opaque still for selection. Decoder buffers can have an unused alpha byte.
function paintSelectionFrame(canvas, frame, maxEdge = 2048) {
  const sourceWidth = Number(frame && frame.width);
  const sourceHeight = Number(frame && frame.height);
  if (!Number.isInteger(sourceWidth) || !Number.isInteger(sourceHeight) || sourceWidth < 1 || sourceHeight < 1 || !frame.data) throw new Error("当前视频帧不完整，请换一帧重试");
  const source = ArrayBuffer.isView(frame.data)
    ? new Uint8Array(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength)
    : new Uint8Array(frame.data);
  if (source.byteLength < sourceWidth * sourceHeight * 4) throw new Error("当前视频帧数据不完整");
  const ratio = Math.min(1, maxEdge / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * ratio));
  const height = Math.max(1, Math.round(sourceHeight * ratio));
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(sourceHeight - 1, Math.floor(y * sourceHeight / height));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(sourceWidth - 1, Math.floor(x * sourceWidth / width));
      const sourceIndex = (sy * sourceWidth + sx) * 4;
      const targetIndex = (y * width + x) * 4;
      image.data[targetIndex] = source[sourceIndex];
      image.data[targetIndex + 1] = source[sourceIndex + 1];
      image.data[targetIndex + 2] = source[sourceIndex + 2];
      image.data[targetIndex + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return { width, height };
}

module.exports = { freezeFrame, paintSelectionFrame };
