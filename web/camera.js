const $ = (id) => document.getElementById(id);
const REASONS = {
  NotAllowedError: 'The camera is blocked. Allow it for ChessBit in your browser, then try again',
  NotFoundError: 'No camera found. Connect one and try again',
  OverconstrainedError: 'That camera is not available. Choose another one',
  NotReadableError: 'Another app is using the camera. Close it and try again',
};
const C = { stream: null, visit: 0, state: 'off', timed: false, photo: null, url: '', wait: 0 };

function stopStream() {
  if (C.stream) C.stream.getTracks().forEach((track) => track.stop());
  C.stream = null;
  $('camLive').srcObject = null;
}
function draw(note = '') {
  const live = C.state === 'live',
    counting = C.state === 'counting',
    taken = C.state === 'taken';
  $('camLive').hidden = !(live || counting);
  $('camShot').hidden = !taken;
  $('camCount').hidden = !counting;
  $('camNote').textContent = note;
  $('camNote').hidden = !note;
  $('camTimer').hidden = $('camPick').parentElement.hidden = taken;
  $('camTimer').setAttribute('aria-pressed', C.timed);
  $('camAgain').hidden = !(taken || C.state === 'failed');
  $('camAgain').textContent = taken ? 'Retake' : 'Try again';
  $('camGo').textContent = taken ? 'Use photo' : 'Capture';
  $('camGo').disabled = !(live || taken);
}
async function listCameras() {
  const all = await navigator.mediaDevices.enumerateDevices(),
    cameras = all.filter((device) => device.kind === 'videoinput'),
    current = C.stream && C.stream.getVideoTracks()[0].getSettings().deviceId;
  $('camPick').replaceChildren(
    ...cameras.map((camera, i) => new Option(camera.label || `Camera ${i + 1}`, camera.deviceId)),
  );
  if (current) $('camPick').value = current;
  $('camPick').disabled = cameras.length < 2;
}
export async function startCamera(id) {
  closeCamera();
  const visit = C.visit;
  C.state = 'starting';
  draw('Starting the camera. Allow it if your browser asks');
  try {
    if (!navigator.mediaDevices) throw new Error('This browser cannot use the camera');
    const size = { width: { ideal: 1280 }, height: { ideal: 720 } };
    const stream = await navigator.mediaDevices.getUserMedia({
      video: id ? { ...size, deviceId: { exact: id } } : size,
    });
    if (visit !== C.visit) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    C.stream = stream;
    stream.getVideoTracks()[0].onended = () => {
      if (visit === C.visit) fail('The camera was disconnected');
    };
    $('camLive').srcObject = stream;
    await $('camLive').play();
    if (visit !== C.visit) return;
    C.state = 'live';
    draw();
    $('camGo').focus();
    await listCameras();
  } catch (error) {
    if (visit === C.visit) fail(REASONS[error.name] || error.message);
  }
}
function fail(reason) {
  closeCamera();
  C.state = 'failed';
  draw(reason);
}
export function closeCamera() {
  C.visit += 1;
  clearTimeout(C.wait);
  stopStream();
  if (C.url) URL.revokeObjectURL(C.url);
  Object.assign(C, { state: 'off', photo: null, url: '' });
  $('camShot').removeAttribute('src');
}
function photoName() {
  const now = new Date(),
    two = (n) => String(n).padStart(2, '0');
  const day = [now.getFullYear(), two(now.getMonth() + 1), two(now.getDate())].join('-');
  return `photo-${day}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}.jpg`;
}
async function capture() {
  const visit = C.visit,
    video = $('camLive'),
    canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  canvas.getContext('2d').drawImage(video, 0, 0);
  C.state = 'saving';
  stopStream();
  const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.92));
  if (visit !== C.visit) return;
  if (!blob) {
    fail('The photo could not be taken. Try again');
    return;
  }
  C.photo = new File([blob], photoName(), { type: 'image/jpeg' });
  C.url = URL.createObjectURL(blob);
  C.state = 'taken';
  $('camShot').src = C.url;
  draw();
  $('camGo').focus();
}
function countdown(left) {
  if (!left) {
    capture();
    return;
  }
  C.state = 'counting';
  $('camCount').textContent = left;
  draw();
  C.wait = setTimeout(countdown, 1000, left - 1);
}
export function takePhoto() {
  if (C.state === 'taken') return C.photo;
  if (C.state === 'live') countdown(C.timed ? 3 : 0);
  return null;
}
export function toggleTimer() {
  C.timed = !C.timed;
  $('camTimer').setAttribute('aria-pressed', C.timed);
}
