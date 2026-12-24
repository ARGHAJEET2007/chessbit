import { DARK, START, boardPicture, drawMen, svg, unpack, xy } from './board.js';
import { closeCamera, startCamera, takePhoto, toggleTimer } from './camera.js';
import { lock, strength, unlock } from './lock.js';

const TOKEN = new URLSearchParams(location.search).get('t') || '';
const MAX = 3000000,
  ONE_GAME = 120,
  PIECE = 58;
const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)');

const S = {
  tab: 'text',
  image: null,
  dtab: 'script',
  busy: '',
  history: [],
  undo: [],
  pop: false,
  item: null,
  game: 0,
  list: null,
  script: '',
  ply: 0,
  playing: false,
  speed: 420,
  after: null,
  view: 'board',
  scriptOpen: false,
  note: '',
  bad: false,
  details: '',
  original: null,
};
S.list = [{ b: START, san: '', from: 4, to: 4 }];

const failure = ({ error, details = '' }) =>
  Object.assign(new Error(error || 'That did not work. Try again'), { details });
async function call(path, body, headers = {}) {
  let r;
  try {
    r = await fetch('/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      body,
      headers: { 'X-Token': TOKEN, ...headers },
    });
  } catch (e) {
    throw new Error('ChessBit has stopped. Run chessbit.py again');
  }
  if (!r.ok) throw failure(await r.json().catch(() => ({})));
  return r;
}
const json = async (...a) => (await call(...a)).json();
async function job(path, body, word, headers) {
  const { job: id } = await json(path, body, headers);
  for (;;) {
    const j = await json('job/' + id);
    if (j.state === 'done') return j.item;
    if (j.state === 'error') throw failure(j);
    S.busy = j.part > 0 ? `${word} ${Math.floor(j.part * 100)}%` : word;
    render();
    await new Promise((ok) => setTimeout(ok, 120));
  }
}
async function stayAlive() {
  try {
    const reader = (await call('alive')).body.getReader();
    while (!(await reader.read()).done);
  } catch (e) {}
}

$('dark').setAttribute('d', DARK);
[...'abcdefgh'].forEach((t, i) => {
  svg('text', { x: i * 45 + 22.5, y: 378 }, $('labels')).textContent = t;
});
[...'87654321'].forEach((t, i) => {
  svg('text', { x: -14, y: i * 45 + 26 }, $('labels')).textContent = t;
});

let timer = 0;
function stop() {
  clearTimeout(timer);
  S.playing = false;
  S.after = null;
}
function go(ply) {
  stop();
  S.ply = Math.max(0, Math.min(S.list.length - 1, ply));
  S.view = 'board';
  render();
}
function play(from, speed = 420, after = null) {
  stop();
  Object.assign(S, {
    view: 'board',
    speed,
    after,
    playing: true,
    ply: calm.matches && after ? S.list.length - 1 : from,
  });
  render();
  const step = () => {
    if (S.ply >= S.list.length - 1) {
      const then = S.after;
      stop();
      render();
      if (then) then();
      return;
    }
    S.ply += 1;
    render();
    timer = setTimeout(step, S.speed);
  };
  timer = setTimeout(step, S.speed);
}
async function loadGame(item, number) {
  const g = await json(`game/${item.id}/${number}`);
  stop();
  if (!S.item || S.item.id !== item.id) forgetOriginal();
  Object.assign(S, {
    item,
    game: number,
    list: unpack(g.moves),
    script: g.script,
    view: 'board',
    note: '',
    bad: false,
  });
  S.ply = S.list.length - 1;
  buildRows();
}

function forgetOriginal() {
  if (S.original && S.original.url) URL.revokeObjectURL(S.original.url);
  S.original = null;
  $('tryPass').value = '';
  $('sealNote').textContent = '';
}
function keepOriginal(item, data, name) {
  if (item.kind === 'image') {
    const type = /\.svg$/i.test(name) ? 'image/svg+xml' : '';
    S.original = { data, name, url: URL.createObjectURL(new Blob([data], { type })) };
  } else S.original = { data, name, text: new TextDecoder().decode(data) };
}
async function showOriginal() {
  const item = S.item;
  if (!item) return;
  stop();
  S.view = 'original';
  render();
  if (!item.locked && !S.original) {
    const r = await call('original/' + item.id),
      data = new Uint8Array(await r.arrayBuffer());
    if (S.item !== item) return;
    keepOriginal(item, data, decodeURIComponent(r.headers.get('X-Name') || ''));
    render();
  }
  if (item.locked && !S.original) $('tryPass').focus();
}

function tell(text, bad = false) {
  S.note = text;
  S.bad = bad;
  render();
}
const guard =
  (work, fail = (m) => tell(m, true)) =>
  async (...a) => {
    S.details = '';
    try {
      await work(...a);
    } catch (e) {
      S.busy = '';
      S.details = e.details || '';
      fail(e.message);
      render();
    }
  };
const encodeFail = (m) => {
  $('encodeError').textContent = m;
};
function decodeSay(m, bad) {
  $('decodeNote').textContent = m;
  $('decodeNote').className = bad ? 'err' : 'ok';
}

async function runEncode(data, name, zip) {
  encodeFail('');
  decodeSay('');
  const image = S.tab === 'image',
    password = $('pass').value;
  if (data.size > MAX) throw new Error('That is too big. The limit is 3 MB');
  stop();
  S.busy = 'Encoding';
  render();
  const body = password ? await lock(data, name, password) : data;
  const item = await job(
    `encode/${image ? 'image' : 'text'}${password ? '/locked' : ''}`,
    body,
    'Encoding',
    { 'X-Name': encodeURIComponent(name), 'X-Zip': encodeURIComponent(zip) },
  );
  await loadGame(item, 0);
  S.busy = '';
  S.scriptOpen = false;
  $('pass').value = '';
  if (item.zip) zipSaved(item);
  if (calm.matches) render();
  else play(0, 260);
}
const encode = guard(async () => {
  if (S.busy) return;
  if (S.tab === 'image') await askImageZip();
  else await runEncode(new Blob([$('text').value]), '', '');
}, encodeFail);

const Z = { mode: 'small', files: {}, make: null };
const stem = (name) => name.replace(/\.[^.]*$/, '') || name;
const zipSaved = (item) => tell(`Saved ${item.zip}, ${size(item.zip_size)}`);
function openZip(name, modes, note, make) {
  if (S.playing) stop();
  render();
  Object.assign(Z, { files: {}, make });
  $('zipName').value = name.slice(0, 60);
  $('zipNote').textContent = note;
  show('zipModes', modes);
  openDialog('zipOver');
  $('zipName').focus();
  $('zipName').select();
  drawZip();
}
function drawZip() {
  const ready = $('zipModes').hidden || Z.files[Z.mode];
  $('zipCreate').disabled = !ready || !$('zipName').value.trim();
  pressed('modeSmall', Z.mode === 'small');
  pressed('modeExact', Z.mode === 'exact');
}
function describe(mode, file, note) {
  const fits = file && file.size <= MAX,
    zip = fits && file.size * 1.38 + 400 + ($('pass').value ? 50 : 0);
  Z.files[mode] = fits ? file : null;
  $(`mode${mode === 'small' ? 'Small' : 'Exact'}`).disabled = !fits;
  $(`${mode}Size`).textContent = fits ? `About ${size(Math.round(zip))}` : 'Not available';
  $(`${mode}Note`).textContent = file && !fits ? 'Over 3 MB. Shrink it first' : note;
}
async function askImageZip() {
  const { blob, name, url } = S.image;
  const locked = $('pass').value
    ? 'Your password will lock it.'
    : 'No password, so anyone with ChessBit can open it.';
  openZip(
    $('pass').value ? 'locked' : stem(name),
    true,
    `Your image is ${size(blob.size)}. ${locked}`,
    (zip) => {
      const file = Z.files[Z.mode];
      return runEncode(file, file.name.slice(-120), zip);
    },
  );
  for (const id of ['smallSize', 'exactSize']) $(id).textContent = 'Checking';
  for (const id of ['modeSmall', 'modeExact']) $(id).disabled = true;
  const small = await toWebp(blob, name, url);
  if ($('zipOver').hidden || S.image.blob !== blob) return;
  describe('exact', new File([blob], name), 'Identical to your image');
  describe('small', small, small ? 'Looks the same, not identical' : 'Cannot be made smaller');
  Z.mode = Z.files.small ? 'small' : 'exact';
  drawZip();
}
async function toWebp(blob, name, url) {
  if (/gif|svg|webp/.test(blob.type)) return null;
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch (e) {
    return null;
  }
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext('2d').drawImage(image, 0, 0);
  const small = await new Promise((ok) => canvas.toBlob(ok, 'image/webp', 0.8));
  if (!small || small.type !== 'image/webp' || small.size >= blob.size * 0.95) return null;
  return new File([small], `${stem(name)}.webp`);
}
function askSavedZip() {
  const item = S.item,
    games = `${item.games.toLocaleString()} ${item.games === 1 ? 'game' : 'games'}`;
  const note = item.locked ? 'locked with your password' : 'no password';
  openZip(
    item.label || (item.locked ? 'locked' : stem(item.name)),
    false,
    `${games}, ${note}.`,
    async (zip) => {
      S.busy = 'Saving';
      render();
      const done = await job('save-zip/' + item.id, '', 'Saving', {
        'X-Name': encodeURIComponent(zip),
      });
      S.busy = '';
      zipSaved(done);
    },
  );
}
async function createZip(e) {
  e.preventDefault();
  if ($('zipCreate').disabled) return;
  const { make } = Z,
    fail = $('zipModes').hidden ? undefined : encodeFail;
  closeDialog('zipOver', $('zipModes').hidden ? 'saveZip' : 'encode');
  const name = $('zipName')
    .value.trim()
    .replace(/\.zip$/i, '');
  await guard(make, fail)(name || 'chessbit');
}
function openDialog(id) {
  $(id).hidden = false;
  $('work').inert = true;
  document.querySelector('.bar').inert = true;
}
function closeDialog(id, back) {
  $(id).hidden = true;
  $('work').inert = false;
  document.querySelector('.bar').inert = false;
  $(back).focus();
}

const decode = guard(
  async (data) => {
    if (S.busy) return;
    decodeSay('');
    encodeFail('');
    stop();
    S.busy = 'Decoding';
    render();
    const item = await job('decode', data, 'Decoding');
    await loadGame(item, 0);
    forgetOriginal();
    S.busy = '';
    S.scriptOpen = false;
    decodeSay(item.locked ? 'Locked. Enter the password' : 'Decoded. Nothing missing');
    play(0, Math.min(45, 2500 / S.list.length), guard(showOriginal));
  },
  (m) => decodeSay(m, true),
);

function setImage(file) {
  if (!file) return;
  if (S.image) URL.revokeObjectURL(S.image.url);
  S.image = { blob: file, name: file.name || 'image.png', url: URL.createObjectURL(file) };
  S.tab = 'image';
  encodeFail('');
  $('preview').src = S.image.url;
  render();
}
const shrink = guard(async () => {
  const old = S.image,
    img = new Image();
  img.src = old.url;
  try {
    await img.decode();
  } catch (e) {
    throw new Error('This image type cannot be shrunk here');
  }
  const scale = Math.min(1, 640 / Math.max(img.naturalWidth, img.naturalHeight)),
    c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.naturalWidth * scale));
  c.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  const blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.7));
  if (blob.size >= old.blob.size) throw new Error('This image is already small');
  setImage(new File([blob], old.name.replace(/\.\w+$/, '') + '-small.jpg'));
}, encodeFail);

async function dropped(file, where) {
  if (!file || S.busy) return;
  let read = where === 'decode' || /\.(zip|moves|pgn|txt)$/i.test(file.name);
  if (!read && !where && file.type === 'image/png')
    read = new TextDecoder('latin1').decode(await file.arrayBuffer()).includes('chSt');
  if (!read) return file.type.startsWith('image/') || where ? setImage(file) : undefined;
  S.dtab = 'file';
  return decode(file);
}

async function copyScript() {
  const box = $('script');
  let ok = false;
  try {
    await navigator.clipboard.writeText(S.script);
    ok = true;
  } catch (e) {
    box.focus();
    box.select();
    try {
      ok = document.execCommand('copy');
    } catch (e2) {
      ok = false;
    }
  }
  $('copy').textContent = ok ? 'Copied' : 'Press Ctrl+C to copy';
  setTimeout(() => {
    $('copy').textContent = 'Copy script';
  }, 1600);
}
const saved = (r) => tell(`Saved in your folder: ${r.join(', ')}`);
const saveFirst = guard(async () => {
  const item = S.item;
  if (S.view === 'board') {
    const png = await boardPicture(S.list[S.ply]);
    return saved(await json('save-board/' + item.id, png));
  }
  if (!S.original) return tell('Unlock it first', true);
  return saved(
    await json('save-original/' + item.id, item.locked ? S.original.data : '', {
      'X-Name': encodeURIComponent(S.original.name),
    }),
  );
});

function sendFile(data, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([data]));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  tell(`Downloading ${name}`);
}
async function convert(url, type) {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const pen = canvas.getContext('2d');
  if (type === 'image/jpeg') {
    pen.fillStyle = '#fff';
    pen.fillRect(0, 0, canvas.width, canvas.height);
  }
  pen.drawImage(image, 0, 0);
  return new Promise((ok) => canvas.toBlob(ok, type, 0.92));
}
const FORMATS = {
  asJpg: { type: 'image/jpeg', end: 'jpg', same: /\.jpe?g$/i, note: 'Opens anywhere' },
  asPng: { type: 'image/png', end: 'png', same: /\.png$/i, note: 'No quality lost, bigger file' },
};
const download = guard(async () => {
  if (!S.original) await showOriginal();
  const original = S.original;
  if (!original) return;
  const { data, name, url } = original;
  if (!url) {
    sendFile(data, name || `${S.item.label || 'message'}.txt`);
    return;
  }
  if (S.playing) stop();
  render();
  const offer = (id, bytes, note, work) => {
    $(id).disabled = !work;
    $(`${id}Size`).textContent = bytes;
    $(`${id}Note`).textContent = note;
    $(id).onclick = () => {
      closeDialog('downOver', 'download');
      work();
    };
  };
  const kind = /\.(\w+)$/.exec(name);
  offer(
    'asOriginal',
    size(data.length),
    kind ? `As saved, ${kind[1].toUpperCase()}` : 'As saved',
    () => sendFile(data, name),
  );
  for (const [id, format] of Object.entries(FORMATS)) {
    show(id, !format.same.test(name));
    offer(id, 'Checking', format.note);
  }
  openDialog('downOver');
  $('asOriginal').focus();
  for (const [id, format] of Object.entries(FORMATS)) {
    if (format.same.test(name)) continue;
    const file = await convert(url, format.type).catch(() => null);
    if ($('downOver').hidden || S.original !== original) return;
    if (file)
      offer(id, size(file.size), format.note, () => sendFile(file, `${stem(name)}.${format.end}`));
    else offer(id, 'Not available', 'This image cannot be converted');
  }
});

const PATHS = {
  lock: 'M7 10V7a5 5 0 0 1 10 0v3h2v11H5V10zm2.500 0h5V7a2.500 2.500 0 0 0-5 0z',
  folder: 'M3 5h7l2 3h9v11H3z',
  bin: 'M9 3h6v2h5v2H4V5h5zM6 9h12l-1 12H7z',
};
function when(t) {
  const d = new Date(t * 1000),
    now = new Date(),
    clock = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const days = Math.round(
    (new Date(now.getFullYear(), now.getMonth(), now.getDate()) -
      new Date(d.getFullYear(), d.getMonth(), d.getDate())) /
      864e5,
  );
  return (
    (days === 0
      ? 'Today'
      : days === 1
        ? 'Yesterday'
        : d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })) +
    ', ' +
    clock
  );
}
const node = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const loadHistory = async () => {
  S.history = await json('history');
};
const historyFail = (m) => {
  $('count').textContent = m;
};
function drawHistory() {
  const want = $('find').value.trim().toLowerCase(),
    cards = $('cards'),
    hits = S.history.filter((i) => i.name.toLowerCase().includes(want));
  cards.replaceChildren();
  for (const i of hits) {
    const slot = node('div', S.item && S.item.id === i.id ? 'slot slot-on' : 'slot'),
      open = node('button', 'open'),
      info = node('span'),
      name = node('strong');
    open.type = 'button';
    const pic = svg('svg', { viewBox: '0 0 360 360', 'aria-hidden': 'true' }, open);
    svg('rect', { class: 's-l', width: 360, height: 360 }, pic);
    svg('path', { class: 's-d', d: DARK }, pic);
    drawMen(svg('g', {}, pic), i.thumb, false);
    if (i.locked)
      svg(
        'path',
        { d: PATHS.lock },
        svg(
          'svg',
          {
            class: 'lk',
            viewBox: '0 0 24 24',
            fill: 'currentColor',
            'fill-rule': 'evenodd',
            role: 'img',
            'aria-label': 'Locked',
          },
          name,
        ),
      );
    name.append(i.name);
    name.title = i.name;
    info.append(
      name,
      node(
        'span',
        'sub',
        `${i.kind === 'image' ? 'Image' : 'Text'}, ${i.games.toLocaleString()} ${i.games === 1 ? 'game' : 'games'}`,
      ),
      node('span', 'sub', when(i.when)),
    );
    open.append(info);
    open.onclick = guard(async () => {
      if (S.busy) return;
      closeHistory();
      decodeSay('');
      await loadGame(i, 0);
      S.scriptOpen = false;
      render();
    });
    const icon = (cls, label, path, work) => {
      const button = node('button', cls);
      button.type = 'button';
      button.title = label;
      button.setAttribute('aria-label', `${label} ${i.name}`);
      const box = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'currentColor' };
      svg('path', { d: path }, svg('svg', { ...box, 'aria-hidden': 'true' }, button));
      button.onclick = guard(work, historyFail);
      return button;
    };
    const reveal = icon('bin show', 'Open folder', PATHS.folder, () =>
      call('open-folder/' + i.id, ''),
    );
    const bin = icon('bin', 'Delete', PATHS.bin, async () => {
      await call('delete/' + i.id, '');
      S.undo.push(i.id);
      await loadHistory();
      drawHistory();
      $('undo').focus();
    });
    slot.append(open, reveal, bin);
    cards.append(slot);
  }
  if (!hits.length)
    cards.append(
      node(
        'p',
        'sub',
        want
          ? 'Nothing with that name.'
          : 'Nothing saved yet. Encode something and it will appear here.',
      ),
    );
  $('count').textContent = `${S.history.length} ${S.history.length === 1 ? 'item' : 'items'} saved`;
  $('undo').hidden = !S.undo.length;
}
const openHistory = guard(async () => {
  if (S.playing) {
    stop();
    render();
  }
  await loadHistory();
  $('find').value = '';
  drawHistory();
  openDialog('over');
  $('closeHistory').focus();
});
const closeHistory = () => closeDialog('over', 'openHistory');

let rowButtons = [];
function buildRows() {
  const body = $('rows');
  body.replaceChildren();
  rowButtons = [null];
  for (let i = 1; i < S.list.length; i += 2) {
    const tr = node('tr'),
      th = node('th', '', String((i + 1) / 2));
    th.scope = 'row';
    tr.append(th);
    for (const ply of [i, i + 1]) {
      const td = node('td');
      if (S.list[ply]) {
        const b = node('button', '', S.list[ply].san);
        b.type = 'button';
        b.onclick = () => go(ply);
        rowButtons.push(b);
        td.append(b);
      }
      tr.append(td);
    }
    body.append(tr);
  }
}
const pressed = (id, on) => $(id).setAttribute('aria-pressed', String(on));
const show = (id, on) => {
  $(id).toggleAttribute('hidden', !on);
};
const size = (n) =>
  n < 1000
    ? `${n} ${n === 1 ? 'byte' : 'bytes'}`
    : n < 1e6
      ? `${(n / 1000).toFixed(1)} KB`
      : `${(n / 1e6).toFixed(1)} MB`;
function guess(bytes, name) {
  const total = bytes + 6 + ($('pass').value ? 32 : 0) + new TextEncoder().encode(name).length;
  const n = total <= ONE_GAME ? 1 : Math.ceil(total / PIECE);
  return n === 1 ? '1 game' : `up to ${n.toLocaleString()} games`;
}
let litRow = null;
function render() {
  const { item, list, ply, view } = S,
    pos = list[ply],
    n = list.length - 1,
    text = S.tab === 'text',
    board = view === 'board';
  const sealed = !board && item && item.locked && !S.original,
    open = S.scriptOpen && item;
  $('status').textContent =
    S.busy ||
    (S.playing
      ? S.after
        ? 'Decoding'
        : `Playing move ${Math.ceil(ply / 2) || 1}`
      : sealed
        ? 'Locked'
        : board
          ? 'Ready'
          : 'Showing the original');

  show('details', S.details);

  pressed('tabText', text);
  pressed('tabImage', !text);
  show('textField', text);
  show('imageField', !text);
  const bytes = text
    ? new TextEncoder().encode($('text').value).length
    : S.image
      ? S.image.blob.size
      : 0;
  $('textSize').textContent = bytes ? `${size(bytes)}, ${guess(bytes, '')}` : '0 bytes';
  show('preview', S.image);
  show('pickImage', !S.image);
  show('openCamera', !S.image);
  show('imageFoot', S.image);
  show('shrink', S.image && S.image.blob.size > 100000);
  if (S.image) {
    $('imageSize').textContent =
      `${size(S.image.blob.size)}, ${guess(S.image.blob.size, S.image.name)}`;
    $('imageSize').title = S.image.name;
  }
  const pass = $('pass').value,
    grade = strength(pass);
  show('strength', pass);
  show('showPass', pass);
  $('strength').textContent = grade;
  $('strength').className = grade.toLowerCase();
  if (!pass) {
    $('pass').type = 'password';
    $('showPass').textContent = 'Show';
  }
  $('encode').disabled = Boolean(S.busy) || !bytes;
  show('encodeError', $('encodeError').textContent);

  const byScript = S.dtab === 'script';
  pressed('tabScript', byScript);
  pressed('tabFile', !byScript);
  show('paste', byScript);
  show('fileHelp', !byScript && !$('decodeNote').textContent);
  show('decodeNote', $('decodeNote').textContent);
  $('decode').textContent = byScript ? 'Decode script' : 'Choose a file';
  $('decode').disabled = Boolean(S.busy) || (byScript && !$('paste').value.trim());

  $('title').textContent = item ? item.name : 'Board';
  $('title').title = item ? item.name : '';
  pressed('tabBoard', board);
  pressed('tabOriginal', !board);
  $('tabOriginal').disabled = !item;
  show('download', item);
  $('download').textContent = item && item.kind === 'image' ? 'Download image' : 'Download text';
  $('download').disabled = Boolean(S.busy);
  show('board', board);
  show('seal', sealed);
  show('picture', !board && S.original && S.original.url && !S.original.broken);
  const words =
    !board &&
    S.original &&
    (S.original.text !== undefined
      ? S.original.text
      : S.original.broken
        ? 'This browser cannot show this image type. Press Save original, then open the file.'
        : '');
  show('words', words);
  if (words && $('words').textContent !== words) {
    $('words').textContent = words;
    $('words').classList.toggle('long', words.length > 140 || words.includes('\n'));
  }
  if (S.original && S.original.url && $('picture').src !== S.original.url)
    $('picture').src = S.original.url;
  if (board) {
    const [tx, ty] = xy(pos.to),
      [fx, fy] = xy(pos.from),
      files = $('labels').children;
    if ($('men').dataset.b !== pos.b) {
      drawMen($('men'), pos.b, true);
      $('men').dataset.b = pos.b;
    }
    document.querySelectorAll('.gx').forEach((g) => {
      g.style.transform = `translateX(${tx + 22.5}px)`;
    });
    document.querySelectorAll('.gy').forEach((g) => {
      g.style.transform = `translateY(${ty + 22.5}px)`;
    });
    $('from').setAttribute('x', fx + 2);
    $('from').setAttribute('y', fy + 2);
    show('from', ply);
    for (let i = 0; i < 16; i++)
      files[i].setAttribute(
        'class',
        i === pos.to % 8 || i === 15 - Math.floor(pos.to / 8) ? 'tick tick-on' : 'tick',
      );
  }
  for (const id of ['first', 'prev', 'toggle', 'next', 'last'])
    $(id).disabled = !item || Boolean(S.busy);
  $('toggle').textContent = S.playing ? 'Pause' : 'Play';

  $('gameTitle').textContent = open
    ? 'Script'
    : item
      ? `Game ${(S.game + 1).toLocaleString()} of ${item.games.toLocaleString()}`
      : 'Moves';
  show('back', open);
  for (const id of ['prevGame', 'nextGame']) show(id, item && (!open || item.games > 1));
  $('prevGame').disabled = !item || S.game === 0 || Boolean(S.busy);
  $('nextGame').disabled = !item || S.game >= item.games - 1 || Boolean(S.busy);
  $('why').textContent = open
    ? 'Copy this to share the game. Paste it into Decode to get the data back.' +
      (item.games > 1
        ? ` This is only game ${S.game + 1} of ${item.games.toLocaleString()}, so use the zip to share everything.`
        : '')
    : ply
      ? `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '…'} ${pos.san} was choice ${pos.pick} of ${pos.legal}`
      : item
        ? 'Start position'
        : '';
  show('moves', !open);
  show('script', open);
  show('save', !open);
  show('copy', open);
  $('moves').classList.toggle('blank', !item);
  if (open && $('script').value !== S.script) $('script').value = S.script;
  if (litRow) litRow.className = '';
  litRow = item && rowButtons[ply] ? rowButtons[ply] : null;
  if (litRow) {
    litRow.className = 'on';
    const box = $('moves');
    if (!open) box.scrollTop = litRow.closest('tr').offsetTop - box.clientHeight / 2;
  } else $('moves').scrollTop = 0;
  show('note', !open);
  $('note').textContent =
    S.note ||
    (item
      ? item.locked
        ? 'Locked. A lost password can’t be recovered.'
        : `All ${n} moves are legal`
      : '');
  $('note').className = S.bad ? 'err line' : 'ok line';
  $('saveFirst').textContent = board ? 'Save board image' : 'Save original';
  for (const id of ['saveFirst', 'saveMoves', 'saveZip', 'openItem', 'openScript'])
    $(id).disabled = !item || Boolean(S.busy);
}

const on = (id, f, type = 'click') => $(id).addEventListener(type, f);
on('tabText', () => {
  S.tab = 'text';
  encodeFail('');
  render();
});
on('tabImage', () => {
  S.tab = 'image';
  encodeFail('');
  render();
});
on('text', render, 'input');
on('pass', render, 'input');
on('clearText', () => {
  $('text').value = '';
  $('text').focus();
  render();
});
on('showPass', () => {
  const hidden = $('pass').type === 'password';
  $('pass').type = hidden ? 'text' : 'password';
  $('showPass').textContent = hidden ? 'Hide' : 'Show';
});
for (const id of ['pickImage', 'changeImage']) on(id, () => $('imageInput').click());
on(
  'imageInput',
  (e) => {
    setImage(e.target.files[0]);
    e.target.value = '';
  },
  'change',
);
on('shrink', shrink);
const leaveCamera = () => {
  closeCamera();
  closeDialog('camOver', S.image ? 'encode' : 'openCamera');
};
for (const id of ['openCamera', 'againCamera'])
  on(id, () => {
    if (S.busy) return;
    if (S.playing) stop();
    render();
    encodeFail('');
    openDialog('camOver');
    $('camCancel').focus();
    startCamera();
  });
for (const id of ['camCancel', 'camVeil']) on(id, leaveCamera);
on('camAgain', () => startCamera($('camPick').value));
on('camPick', () => startCamera($('camPick').value), 'change');
on('camTimer', toggleTimer);
on(
  'camForm',
  (e) => {
    e.preventDefault();
    const photo = takePhoto();
    if (!photo) return;
    setImage(photo);
    leaveCamera();
  },
  'submit',
);
on(
  'camOver',
  (e) => {
    if (e.key === 'Escape') leaveCamera();
  },
  'keydown',
);
on('encode', encode);
on('tabScript', () => {
  S.dtab = 'script';
  decodeSay('');
  render();
});
on('tabFile', () => {
  S.dtab = 'file';
  decodeSay('');
  render();
});
on(
  'paste',
  () => {
    decodeSay('');
    render();
  },
  'input',
);
on('decode', () =>
  S.dtab === 'script' ? decode(new Blob([$('paste').value])) : $('fileInput').click(),
);
on(
  'fileInput',
  (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) decode(f);
  },
  'change',
);
on('tabBoard', () => {
  stop();
  S.view = 'board';
  S.note = '';
  render();
});
on(
  'tabOriginal',
  guard(async () => {
    S.note = '';
    await showOriginal();
  }),
);
on(
  'picture',
  () => {
    if (S.original) {
      S.original.broken = true;
      render();
    }
  },
  'error',
);
on('first', () => go(0));
on('prev', () => go(S.ply - 1));
on('next', () => go(S.ply + 1));
on('last', () => go(S.list.length - 1));
on('toggle', () => (S.playing ? go(S.ply) : play(S.ply >= S.list.length - 1 ? 0 : S.ply)));
const turn = (by) =>
  guard(async () => {
    await loadGame(S.item, S.game + by);
    render();
  });
on('prevGame', turn(-1));
on('nextGame', turn(1));
on('openScript', () => {
  S.scriptOpen = true;
  S.note = '';
  render();
  $('copy').focus();
});
on('back', () => {
  S.scriptOpen = false;
  render();
});
on('copy', copyScript);
on('saveFirst', saveFirst);
on('download', download);
for (const id of ['downCancel', 'downVeil']) on(id, () => closeDialog('downOver', 'download'));
on(
  'downOver',
  (e) => {
    if (e.key === 'Escape') closeDialog('downOver', 'download');
  },
  'keydown',
);
on(
  'saveMoves',
  guard(async () => {
    S.busy = 'Saving';
    render();
    const files = await job('save-moves/' + S.item.id, '', 'Saving');
    S.busy = '';
    saved(files);
  }),
);
on(
  'seal',
  guard(
    async (e) => {
      e.preventDefault();
      const item = S.item,
        password = $('tryPass').value;
      if (!password) {
        $('sealNote').textContent = 'Enter the password first.';
        return;
      }
      $('unlock').disabled = true;
      $('sealNote').textContent = '';
      try {
        const body = new Uint8Array(await (await call('original/' + item.id)).arrayBuffer());
        let got;
        try {
          got = await unlock(body, password);
        } catch (err) {
          if (!crypto.subtle) throw err;
          $('sealNote').textContent = 'Wrong password. Try again.';
          $('tryPass').select();
          return;
        }
        if (S.item !== item) return;
        keepOriginal(item, got.data, got.name);
        $('tryPass').value = '';
        if ($('decodeNote').textContent) decodeSay('Decoded. Nothing missing');
        render();
      } finally {
        $('unlock').disabled = false;
      }
    },
    (m) => {
      $('sealNote').textContent = m;
    },
  ),
  'submit',
);
on(
  'openItem',
  guard(async () => {
    await call('open-folder/' + S.item.id, '');
  }),
);
on('details', async () => {
  await navigator.clipboard.writeText(S.details).catch(() => {});
  $('details').textContent = 'Copied';
  setTimeout(() => {
    $('details').textContent = 'Copy error details';
  }, 1600);
});
on('saveZip', askSavedZip);
on('zipName', drawZip, 'input');
on('zipForm', createZip, 'submit');
for (const id of ['zipCancel', 'zipVeil'])
  on(id, () => closeDialog('zipOver', $('zipModes').hidden ? 'saveZip' : 'encode'));
on(
  'zipOver',
  (e) => {
    if (e.key === 'Escape') $('zipCancel').click();
  },
  'keydown',
);
for (const mode of ['small', 'exact'])
  on(`mode${mode === 'small' ? 'Small' : 'Exact'}`, () => {
    Z.mode = mode;
    drawZip();
  });
on('openHistory', openHistory);
on('closeHistory', closeHistory);
on('veil', closeHistory);
on('find', drawHistory, 'input');
on(
  'undo',
  guard(async () => {
    await call('restore/' + S.undo.pop(), '');
    await loadHistory();
    drawHistory();
  }),
);
on(
  'openFolder',
  guard(async () => {
    await call('open-folder', '');
    $('openFolder').textContent = 'Opened';
    setTimeout(() => {
      $('openFolder').textContent = 'Open folder';
    }, 1500);
  }, historyFail),
);
on(
  'over',
  (e) => {
    if (e.key === 'Escape') closeHistory();
  },
  'keydown',
);
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => {
  e.preventDefault();
  if (!$('work').inert)
    dropped(
      e.dataTransfer.files[0],
      e.target.closest('#decodePanel')
        ? 'decode'
        : e.target.closest('#encodePanel')
          ? 'encode'
          : '',
    );
});
$('over').hidden = true;
$('zipOver').hidden = true;
$('setupOver').hidden = true;
$('downOver').hidden = true;
$('camOver').hidden = true;
render();
stayAlive();

const setupSay = (m, bad = false) => {
  $('setupNote').textContent = m;
  $('setupNote').className = bad ? 'err line' : 'sub line';
};
const setupFail = (m) => setupSay(m, true);
guard(async () => {
  const setup = await json('setup');
  if (setup.ready) return;
  $('setupFolder').value = setup.folder;
  setupSay(setup.used ? 'Your saved items are already in this folder.' : '');
  openDialog('setupOver');
  $('useFolder').focus();
}, setupFail)();
on(
  'browse',
  guard(async () => {
    $('browse').disabled = true;
    try {
      const { folder } = await json('browse', '');
      if (folder) $('setupFolder').value = folder;
      setupSay('');
    } finally {
      $('browse').disabled = false;
    }
  }, setupFail),
);
on(
  'setupForm',
  guard(async (e) => {
    e.preventDefault();
    await call('setup', $('setupFolder').value);
    closeDialog('setupOver', 'text');
  }, setupFail),
  'submit',
);
