import { startCamera } from './camera.js';
import { GESTURES } from './config.js';
import { Tracker } from './tracking/tracker.js';
import { View } from './view.js';
import { status } from './ui/status.js';
import { drawDebug } from './debug-overlay.js';
import { HandGestures } from './input/gestures.js';
import { connectMouse } from './input/mouse.js';
import { WindowManager } from './windows/manager.js';
import { drawScene, drawCursors } from './windows/render.js';

window.appStarted = true;

const video = document.getElementById('cam');
const info = document.getElementById('info');
const hint = document.getElementById('hint');
const canvas = document.getElementById('stage');
const view = new View(canvas);
const windows = new WindowManager();
const gestures = new HandGestures();
const tracker = new Tracker({
  onProgress: (text) => status.detail(text),
  onNotice: (text) => status.notice(text),
});
connectMouse(canvas, view, windows);

let showPoints = true;
let cursors = [];
let newFrame = false;
let frames = 0;
let busyMs = 0;
let fps = 0;
let trackMs = 0;
let meterStart = performance.now();

// Fires once for each new camera frame, so no frame is analysed twice.
function onCameraFrame() {
  newFrame = true;
  video.requestVideoFrameCallback(onCameraFrame);
}

function updateInfo() {
  const onOff = (value) => (value ? 'on' : 'off');
  info.textContent = [
    `FPS ${fps.toFixed(0)}   TRACK ${trackMs.toFixed(0)} ms`,
    `HANDS ${cursors.length}   PINCH ${cursors.length ? cursors.map((c) => c.pinch.toFixed(2)).join(' ') : '--'}`,
    `WINDOWS ${windows.list.length}`,
    '',
    `[F] face ${onOff(tracker.needs.face)}   [S] outline ${onOff(tracker.needs.segment)}`,
    `[D] points ${onOff(showPoints)}   [R] smoothing ${onOff(tracker.smooth)}`,
    '[C] clear   [I] hide panel',
  ].join('\n');
}

function frame(now) {
  requestAnimationFrame(frame);
  if (video.readyState < 2) return;
  view.setVideoSize(video.videoWidth, video.videoHeight);
  windows.unit = 1 / view.scale;
  windows.bounds = { w: video.videoWidth, h: video.videoHeight };

  if (newFrame) {
    newFrame = false;
    const before = performance.now();
    tracker.detect(video, now);
    busyMs += performance.now() - before;
    frames++;

    const result = gestures.update(tracker.state.hands, now, video.videoWidth);
    cursors = result.cursors;
    for (const a of result.actions) {
      if (a.type === 'down') windows.down(a.id, a.x, a.y, now, GESTURES.drawHoldMs);
      if (a.type === 'move') windows.move(a.id, a.x, a.y);
      if (a.type === 'up') windows.up(a.id, now);
      if (a.type === 'clear') windows.clear();
    }
  }
  windows.tick(now);

  view.begin();
  drawScene(view, video, windows, now, showPoints ? () => drawDebug(view, tracker.state, tracker.vision) : null);
  drawCursors(view, windows, cursors, now);
  hint.hidden = windows.list.length > 0 || windows.drafts().length > 0;

  if (now - meterStart >= 500) {
    fps = (frames * 1000) / (now - meterStart);
    trackMs = frames ? busyMs / frames : 0;
    frames = 0;
    busyMs = 0;
    meterStart = now;
    updateInfo();
  }
}

addEventListener('keydown', (event) => {
  if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
  const key = event.key.toLowerCase();
  const model = { f: 'face', s: 'segment' }[key];
  if (model && tracker.fileset) {
    tracker.setNeeds({ [model]: !tracker.needs[model] })
      .catch((error) => status.notice(error.message))
      .finally(updateInfo);
  }
  if (key === 'r') tracker.smooth = !tracker.smooth;
  if (key === 'd') showPoints = !showPoints;
  if (key === 'c') windows.clear();
  if (key === 'i') info.hidden = !info.hidden;
  updateInfo();
});

async function boot() {
  status.loading('Starting the camera…', 'Choose "Allow" if Chrome asks.');
  await startCamera(video, () =>
    status.error('The camera disconnected', 'Reconnect it, then try again.'));
  video.requestVideoFrameCallback(onCameraFrame);
  status.loading('Loading hand tracking…', 'The first load downloads a few files.');
  await tracker.init();
  // Windows and gestures only need hands, which keeps things fast.
  await tracker.setNeeds({ hands: true });
  status.hide();
  info.hidden = false;
  updateInfo();
  requestAnimationFrame(frame);
}

boot().catch((error) => {
  console.error(error);
  status.error(error.title ?? 'Tracking could not start', error.message);
});
