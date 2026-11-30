function elapsedMs(timer, now) {
  const base = Math.max(0, Number(timer.elapsedMs) || 0);
  if (timer.status !== "running") return base;
  return base + Math.max(0, now - (Number(timer.startedAt) || now));
}

function displayTime(milliseconds) {
  const tenths = Math.floor(Math.max(0, milliseconds) / 100);
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0") + "." + tenths % 10;
}

function pause(timer, now) {
  if (timer.status !== "running") return timer;
  return { status: "paused", elapsedMs: elapsedMs(timer, now), startedAt: 0, finishedAt: "" };
}

function resume(timer, now) {
  if (timer.status !== "idle" && timer.status !== "paused") return timer;
  return { status: "running", elapsedMs: timer.status === "paused" ? elapsedMs(timer, now) : 0, startedAt: now, finishedAt: "" };
}

function finish(timer, now) {
  if (timer.status !== "running" && timer.status !== "paused") return timer;
  return { status: "finished", elapsedMs: elapsedMs(timer, now), startedAt: 0, finishedAt: new Date(now).toISOString() };
}

module.exports = { elapsedMs, displayTime, pause, resume, finish };
