// PhotoMark Android acceptance tests: drive the installed release APK on an emulator like a user
// (taps and swipes found through Android's accessibility tree), then check the screen and the
// images saved to the gallery.
//   npm run test:android            # tests what is installed
//   npm run test:android -- path/to/PhotoMark.apk   # installs it first (as an update)
// Uses ANDROID_SERIAL (default emulator-5554) and refuses to run on a real phone, because each
// test clears the app's data.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';

const SERIAL = process.env.ANDROID_SERIAL ?? 'emulator-5554';
const ADB = join(process.env.ANDROID_HOME ?? `${process.env.HOME}/Library/Android/sdk`, 'platform-tools', 'adb');
const PKG = 'com.hardus.photomark';
const GALLERY = '/sdcard/Pictures/PhotoMark';
const TMP = mkdtempSync(join(tmpdir(), 'photomark-android-at-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (!SERIAL.startsWith('emulator-')) {
  console.error(`Refusing to run on ${SERIAL}: the tests clear PhotoMark's data. Use an emulator.`);
  process.exit(2);
}

// ---------- adb ----------
function adb(...args) {
  return execFileSync(ADB, ['-s', SERIAL, ...args], { maxBuffer: 64 << 20 });
}
const sh = (cmd) => adb('shell', cmd).toString();

// ---------- accessibility tree ----------
function ui() {
  sh('uiautomator dump /sdcard/pm-ui.xml >/dev/null');
  const xml = sh('cat /sdcard/pm-ui.xml');
  const nodes = [];
  for (const m of xml.matchAll(/<node ([^>]*?)\/?>/g)) {
    const a = Object.fromEntries([...m[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((x) => [x[1], x[2]]));
    const b = a.bounds.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/).slice(1).map(Number);
    nodes.push({
      text: a.text.replace(/&amp;/g, '&'), desc: a['content-desc'], cls: a.class,
      enabled: a.enabled === 'true', checked: a.checked === 'true',
      x: b[0], y: b[1], w: b[2] - b[0], h: b[3] - b[1], cx: (b[0] + b[2]) >> 1, cy: (b[1] + b[3]) >> 1,
    });
  }
  return nodes;
}
const named = (nodes, name) => nodes.find((n) => n.text === name || n.desc === name);
async function waitFor(name, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const n = named(ui(), name);
    if (n) return n;
    await sleep(300);
  }
  throw new Error(`"${name}" never appeared`);
}
async function tap(name) {
  const n = await waitFor(name);
  sh(`input tap ${n.cx} ${n.cy}`);
  await sleep(450);
  return n;
}
const tapAt = async (x, y) => { sh(`input tap ${Math.round(x)} ${Math.round(y)}`); await sleep(350); };
const swipe = async (a, b, ms = 450) => {
  sh(`input swipe ${a.map(Math.round).join(' ')} ${b.map(Math.round).join(' ')} ${ms}`);
  await sleep(450);
};

// ---------- PNG decoding (8-bit RGB/RGBA, non-interlaced: what screencap and the app write) ----------
function decodePng(buf) {
  let p = 8, w = 0, h = 0, type = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), kind = buf.toString('ascii', p + 4, p + 8);
    const d = buf.subarray(p + 8, p + 8 + len);
    if (kind === 'IHDR') {
      w = d.readUInt32BE(0); h = d.readUInt32BE(4); type = d[9];
      if (d[8] !== 8 || d[12] !== 0 || (type !== 2 && type !== 6)) throw new Error('unsupported PNG');
    } else if (kind === 'IDAT') idat.push(d);
    else if (kind === 'IEND') break;
    p += 12 + len;
  }
  const bpp = type === 6 ? 4 : 3, stride = w * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const out = Buffer.alloc(w * h * 4);
  const prev = Buffer.alloc(stride), cur = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    raw.copy(cur, 0, y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = cur[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[i] = v & 255;
    }
    cur.copy(prev);
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      out[o] = cur[x * bpp]; out[o + 1] = cur[x * bpp + 1]; out[o + 2] = cur[x * bpp + 2];
      out[o + 3] = bpp === 4 ? cur[x * bpp + 3] : 255;
    }
  }
  return { w, h, data: out };
}
const screen = () => decodePng(adb('exec-out', 'screencap', '-p'));
function px(img, x, y) {
  const o = (Math.round(y) * img.w + Math.round(x)) * 4;
  return [img.data[o], img.data[o + 1], img.data[o + 2], img.data[o + 3]];
}
const isRed = ([r, g, b]) => r > 180 && g < 110 && b < 110;
function stats(img, r) {
  let n = 0, red = 0, sum = 0, sum2 = 0;
  for (let y = Math.round(r.y); y < r.y + r.h; y += 2) {
    for (let x = Math.round(r.x); x < r.x + r.w; x += 2) {
      const p = px(img, x, y);
      const l = 0.299 * p[0] + 0.587 * p[1] + 0.114 * p[2];
      if (isRed(p)) red++;
      sum += l; sum2 += l * l; n++;
    }
  }
  const mean = sum / n;
  return { redFrac: red / n, mean, std: Math.sqrt(Math.max(0, sum2 / n - mean * mean)) };
}

// ---------- gallery ----------
const galleryFiles = () => sh(`ls ${GALLERY} 2>/dev/null`).split(/\s+/).filter(Boolean);
async function saveAndPull() {
  const before = new Set(galleryFiles());
  await tap('Menu');
  await tap('Save to gallery');
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    const added = galleryFiles().filter((f) => !before.has(f));
    if (added.length) {
      await sleep(500); // let the write finish
      const local = join(TMP, added[0]);
      adb('pull', `${GALLERY}/${added[0]}`, local);
      return { name: added[0], img: decodePng(readFileSync(local)) };
    }
    await sleep(300);
  }
  throw new Error('nothing was saved to Pictures/PhotoMark');
}

// ---------- app state ----------
const DOC = { w: 1200, h: 800 };
async function launchClean() {
  sh(`pm clear ${PKG}`);
  sh(`am start -W -n ${PKG}/.MainActivity >/dev/null`);
  await waitFor('New blank image', 15000);
}
async function newBlank() {
  await launchClean();
  await tap('New blank image');
  await tap('Create');
  await waitFor('Draw');
  await sleep(400);
}
/** Where the image sits on screen: the canvas is fitted edge to edge, centred, no padding. */
let density = 0;
/** Device pixels per CSS px. */
function dpr() {
  if (!density) density = Number(sh('wm density').match(/(\d+)\s*$/)[1]) / 160;
  return density;
}
/** `margin`: CSS px kept clear round the photo (the app adds one while cropping). */
function page(nodes = ui(), doc = DOC, margin = 0) {
  const all = nodes.filter((n) => n.cls === 'android.widget.Image').sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (!all) throw new Error('no canvas on screen');
  const m = margin * dpr();
  const c = { ...all, x: all.x + m, y: all.y + m, w: all.w - 2 * m, h: all.h - 2 * m };
  const s = Math.min(c.w / doc.w, c.h / doc.h);
  const x = c.x + (c.w - doc.w * s) / 2, y = c.y + (c.h - doc.h * s) / 2;
  const at = (ix, iy) => [x + ix * s, y + iy * s];
  return { canvas: all, s, x, y, w: doc.w * s, h: doc.h * s, at };
}
async function scribble(pg, ix, iy, iw, ih) {
  await tap('Draw');
  for (let k = 0; k < 4; k++) {
    const yy = iy + (ih * (k + 0.5)) / 4;
    await swipe(pg.at(ix, yy), pg.at(ix + iw, yy), 300);
  }
}

// ---------- tests ----------
const tests = [];
const T = (id, name, fn) => tests.push({ id, name, fn });
const expect = (c, msg) => { if (!c) throw new Error(msg); };

T('A-01', 'Launch: the start screen offers gallery, camera and blank image', async () => {
  await launchClean();
  const n = ui();
  for (const b of ['Open from gallery', 'Take photo', 'New blank image']) expect(named(n, b), `missing "${b}"`);
  return sh(`dumpsys package ${PKG}`).match(/versionName=(\S+)/)?.[1];
});

T('A-02', 'New blank image: white 1200×800 page, Untitled, nothing to undo', async () => {
  await newBlank();
  const n = ui();
  expect(named(n, 'Untitled'), 'title Untitled');
  expect(!named(n, 'Undo').enabled, 'Undo disabled on a new image');
  for (const t of ['Draw', 'Shapes', 'Annotate', 'Select', 'Image']) expect(named(n, t), `tab ${t}`);
  const pg = page(n), img = screen();
  const st = stats(img, { x: pg.x + 20, y: pg.y + 20, w: pg.w - 40, h: pg.h - 40 });
  expect(st.mean > 245 && st.std < 3, `page is white (mean ${st.mean.toFixed(0)}, std ${st.std.toFixed(1)})`);
  expect(Math.abs(pg.w / pg.h - 1.5) < 0.01, 'page keeps 3:2');
});

T('A-03', 'Rectangle: drawn with a drag, in red, Undo becomes available', async () => {
  await newBlank();
  await tap('Shapes'); await tap('Rectangle');
  const pg = page();
  await swipe(pg.at(300, 200), pg.at(900, 600));
  const img = screen();
  const [lx, ly] = pg.at(300, 400);
  let hit = false;
  for (let dx = -8; dx <= 8; dx++) if (isRed(px(img, lx + dx, ly))) hit = true;
  expect(hit, 'red stroke on the left edge');
  const [cx, cy] = pg.at(600, 400);
  expect(!isRed(px(img, cx, cy)), 'inside stays empty (outline only)');
  expect(named(ui(), 'Undo').enabled, 'Undo enabled');
});

T('A-04', 'Undo and Redo buttons', async () => {
  await newBlank();
  await tap('Shapes'); await tap('Rectangle');
  const pg = page();
  await swipe(pg.at(300, 200), pg.at(900, 600));
  const region = { x: pg.x, y: pg.y, w: pg.w, h: pg.h };
  const drawn = stats(screen(), region).redFrac;
  await tap('Undo');
  expect(stats(screen(), region).redFrac < drawn / 10, 'undo removes the rectangle');
  expect(named(ui(), 'Redo').enabled, 'Redo enabled');
  await tap('Redo');
  expect(stats(screen(), region).redFrac > drawn * 0.8, 'redo brings it back');
});

T('A-05', 'Save to gallery: a full-size PNG with the drawing lands in Pictures/PhotoMark', async () => {
  await newBlank();
  await tap('Shapes'); await tap('Rectangle');
  const pg = page();
  await swipe(pg.at(300, 200), pg.at(900, 600));
  const { name, img } = await saveAndPull();
  expect(img.w === 1200 && img.h === 800, `saved ${img.w}×${img.h}`);
  expect(/\.png$/.test(name), `file ${name}`);
  let hit = false;
  for (let dx = -10; dx <= 10; dx++) if (isRed(px(img, 300 + dx, 400))) hit = true;
  expect(hit, 'rectangle edge in the saved file');
  expect(px(img, 600, 400).slice(0, 3).every((v) => v > 245), 'inside is white in the saved file');
  return name;
});

T('A-06', 'Redact covers a scribble completely, on screen and in the saved file', async () => {
  await newBlank();
  let pg = page();
  await scribble(pg, 200, 200, 600, 300);
  expect(stats(screen(), { x: pg.at(200, 0)[0], y: pg.at(0, 200)[1], w: 600 * pg.s, h: 300 * pg.s }).redFrac > 0.02, 'scribble drawn');
  await tap('Annotate'); await tap('Redact');
  pg = page();
  await swipe(pg.at(150, 150), pg.at(850, 550));
  const { img } = await saveAndPull();
  const st = stats(img, { x: 200, y: 200, w: 600, h: 300 });
  expect(st.redFrac === 0 && st.std < 2, `redacted area is one flat colour (red ${st.redFrac.toFixed(3)}, std ${st.std.toFixed(1)})`);
});

T('A-07', 'Blur softens a scribble in the saved file', async () => {
  await newBlank();
  let pg = page();
  await scribble(pg, 200, 200, 600, 300);
  const before = (await saveAndPull()).img;
  const b = stats(before, { x: 200, y: 200, w: 600, h: 300 });
  await tap('Annotate'); await tap('Blur');
  pg = page();
  await swipe(pg.at(150, 150), pg.at(850, 550));
  const after = (await saveAndPull()).img;
  const a = stats(after, { x: 200, y: 200, w: 600, h: 300 });
  expect(a.std < b.std * 0.7, `contrast drops: ${b.std.toFixed(1)} → ${a.std.toFixed(1)}`);
  expect(a.redFrac < b.redFrac * 0.5, `strong red pixels drop: ${b.redFrac.toFixed(3)} → ${a.redFrac.toFixed(3)}`);
});

T('A-08', 'Number tool: three taps place three markers', async () => {
  await newBlank();
  await tap('Annotate'); await tap('Number');
  const pg = page();
  const spots = [[300, 400], [600, 400], [900, 400]];
  for (const s of spots) await tapAt(...pg.at(...s));
  const img = screen();
  for (const s of spots) {
    const [x, y] = pg.at(...s);
    const st = stats(img, { x: x - 15, y: y - 15, w: 30, h: 30 });
    expect(st.mean < 235, `marker at ${s} (mean ${st.mean.toFixed(0)})`);
  }
});

T('A-09', 'Image → Right rotates the saved image to 800×1200', async () => {
  await newBlank();
  await tap('Image'); await tap('Right');
  const { img } = await saveAndPull();
  expect(img.w === 800 && img.h === 1200, `saved ${img.w}×${img.h}`);
});

T('A-10', 'Crop: drag the corner in and apply', async () => {
  await newBlank();
  await tap('Image'); await tap('Crop');
  await sleep(500);
  const pg = page(ui(), DOC, 40);
  const edge = pg.at(1200, 800)[0];
  expect(edge < pg.canvas.x + pg.canvas.w - 30 * dpr(), `corner handle clear of the screen edge (x ${Math.round(edge)} of ${pg.canvas.x + pg.canvas.w})`);
  const [x1, y1] = pg.at(1200, 800);
  const [x2, y2] = pg.at(600, 400);
  await swipe([x1 - 4, y1 - 4], [x2, y2], 600);
  const labels = ui().map((n) => n.text || n.desc);
  expect(labels.includes('Draw') || labels.includes('Image'), `still in the editor after dragging the corner (saw: ${labels.filter(Boolean).slice(0, 12).join(', ')})`);
  const confirm = ['Apply', 'Done', 'Apply crop'].find((l) => labels.includes(l));
  expect(confirm, `a button to apply the crop (saw: ${labels.filter(Boolean).join(', ')})`);
  await tap(confirm);
  const { img } = await saveAndPull();
  expect(img.w < 1100 && img.h < 760 && img.w > 300, `cropped to ${img.w}×${img.h}`);
  return `${img.w}×${img.h}`;
});

T('A-11', 'Hide and show the top and tool bars: the canvas grows and comes back', async () => {
  await newBlank();
  const c0 = page().canvas;
  await tap('Hide top bar');
  await tap('Hide tool bars');
  await sleep(400);
  const n = ui();
  const c1 = page(n).canvas;
  expect(c1.h > c0.h + 200, `canvas grows: ${c0.h} → ${c1.h}`);
  expect(!named(n, 'Draw'), 'tool tabs hidden');
  const shows = n.filter((x) => /^Show/.test(x.text || x.desc));
  expect(shows.length >= 1, 'buttons to bring the bars back');
  for (const s of shows) { sh(`input tap ${s.cx} ${s.cy}`); await sleep(400); }
  expect(named(ui(), 'Draw'), 'tool tabs back');
});

T('A-12', 'Turning the phone sideways and back keeps the drawing', async () => {
  await newBlank();
  await tap('Shapes'); await tap('Rectangle');
  let pg = page();
  await swipe(pg.at(300, 200), pg.at(900, 600));
  sh('settings put system accelerometer_rotation 0');
  try {
    sh('settings put system user_rotation 1');
    await sleep(2500);
    sh('settings put system user_rotation 0');
    await sleep(2500);
  } finally {
    sh('settings put system user_rotation 0');
  }
  const n = ui();
  pg = page(n);
  expect(stats(screen(), { x: pg.x, y: pg.y, w: pg.w, h: pg.h }).redFrac > 0.002, 'rectangle still there');
  expect(named(n, 'Undo')?.enabled, 'undo history kept');
});

T('A-13', 'Leaving the app and coming back keeps the drawing', async () => {
  await newBlank();
  await tap('Shapes'); await tap('Rectangle');
  let pg = page();
  await swipe(pg.at(300, 200), pg.at(900, 600));
  sh('input keyevent KEYCODE_HOME');
  await sleep(1500);
  sh(`am start -W -n ${PKG}/.MainActivity >/dev/null`);
  await waitFor('Draw');
  await sleep(500);
  pg = page();
  expect(stats(screen(), { x: pg.x, y: pg.y, w: pg.w, h: pg.h }).redFrac > 0.002, 'rectangle still there');
});

T('A-14', 'Share opens the Android share sheet', async () => {
  await newBlank();
  await tap('Share');
  await sleep(1500);
  const top = sh('dumpsys activity activities').match(/topResumedActivity=.*?\{[^}]*\s(\S+\/\S+)/)?.[1] ?? '';
  const n = ui();
  const sheet = !top.startsWith(PKG) || n.some((x) => /share|chooser|resolver/i.test(`${x.text} ${x.desc} ${x.cls}`) && !/^Share$/.test(x.text));
  sh('input keyevent KEYCODE_BACK');
  await sleep(800);
  expect(sheet, `share sheet shown (top activity ${top})`);
});

T('A-15', 'Open from gallery: pick a photo with the system picker', async () => {
  // A 3000×2000 test photo with a black bar, made on the device's own storage.
  const local = join(TMP, 'pm-at-photo.png');
  writeTestPng(local, 3000, 2000);
  adb('push', local, '/sdcard/Pictures/pm-at-photo.png');
  sh("am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/pm-at-photo.png >/dev/null");
  await sleep(1500);
  await launchClean();
  await tap('Open from gallery');
  await sleep(2500);
  // System photo picker: tap the newest item (ours).
  let n = ui();
  const item = n.find((x) => /photo|image/i.test(x.desc) && /pm-at|Photo taken|Image|Photo/.test(x.desc) && x.w > 100 && x.w < 600)
    ?? n.filter((x) => x.cls.endsWith('ImageView') && x.w > 150 && x.w < 600 && x.y > 300).sort((a, b) => a.y - b.y || a.x - b.x)[0];
  expect(item, `a photo in the picker (saw: ${n.map((x) => x.text || x.desc).filter(Boolean).slice(0, 15).join(' | ')})`);
  sh(`input tap ${item.cx} ${item.cy}`);
  await sleep(1500);
  n = ui();
  const add = n.find((x) => /^(Add|Done|Select)$/i.test(x.text));
  if (add) { sh(`input tap ${add.cx} ${add.cy}`); await sleep(1500); }
  await waitFor('Draw', 10000);
  const { img } = await saveAndPull();
  expect(img.w === 3000 && img.h === 2000, `opened photo saved at full size: ${img.w}×${img.h}`);
  expect(px(img, 1500, 1000).slice(0, 3).every((v) => v < 30), 'black bar kept');
});

T('A-16', 'Back with unsaved changes warns first, then closes the image; Back on the start screen leaves', async () => {
  await newBlank();
  await tap('Shapes'); await tap('Rectangle');
  const pg = page();
  await swipe(pg.at(300, 200), pg.at(900, 600));
  sh('input keyevent KEYCODE_BACK');
  await sleep(700);
  let n = ui();
  expect(named(n, 'Draw'), 'first Back keeps the image open');
  expect(n.some((x) => /Press Back again/.test(x.text)), 'a warning about unsaved changes is shown');
  // Reading the screen takes a moment, so the warning may have expired: press Back twice quickly.
  sh('input keyevent KEYCODE_BACK');
  await sleep(250);
  sh('input keyevent KEYCODE_BACK');
  await sleep(900);
  n = ui();
  expect(named(n, 'New blank image') && !named(n, 'Draw'), 'Back again within the warning goes to the start screen');
  sh('input keyevent KEYCODE_BACK');
  await sleep(1200);
  const top = sh('dumpsys activity activities | grep -m1 topResumedActivity');
  expect(!top.includes(PKG), 'Back on the start screen leaves the app');
});

T('A-17', 'Back while cropping cancels the crop and stays in the editor', async () => {
  await newBlank();
  await tap('Image'); await tap('Crop');
  await sleep(400);
  sh('input keyevent KEYCODE_BACK');
  await sleep(800);
  const n = ui();
  expect(named(n, 'Draw'), 'still in the editor');
  expect(!['Apply', 'Done', 'Apply crop'].some((l) => named(n, l)), 'crop buttons gone');
  const { img } = await saveAndPull();
  expect(img.w === 1200 && img.h === 800, `image unchanged: ${img.w}×${img.h}`);
});

T('A-18', 'Back with no changes closes the image straight away', async () => {
  await newBlank();
  sh('input keyevent KEYCODE_BACK');
  await sleep(900);
  expect(named(ui(), 'New blank image'), 'start screen');
});

/** Writes a simple PNG: light grey with a black horizontal bar through the middle. */
function writeTestPng(path, w, h) {
  const { deflateSync } = require_zlib();
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const bar = y > h * 0.4 && y < h * 0.6;
    for (let x = 0; x < w; x++) raw.fill(bar ? 0 : 200, y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3);
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b) => { let c = 0xffffffff; for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  writeFileSyncBin(path, Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]));
}

// ---------- run ----------
import * as zlib from 'node:zlib';
import { writeFileSync as writeFileSyncBin } from 'node:fs';
function require_zlib() { return zlib; }

const apk = process.argv[2];
if (apk) {
  console.log(`Installing ${apk}…`);
  adb('install', '-r', apk);
}
const only = process.env.ONLY?.split(',');
let failed = 0;
console.log(`PhotoMark Android acceptance tests on ${SERIAL}\n`);
for (const t of tests) {
  if (only && !only.includes(t.id)) continue;
  const t0 = Date.now();
  try {
    const note = await t.fn();
    console.log(`  ✓ ${t.id}  ${t.name}${note ? `  — ${note}` : ''}  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  } catch (e) {
    failed++;
    const shot = join(TMP, `${t.id}-fail.png`);
    try { adb('exec-out', 'screencap', '-p'); writeFileSyncBin(shot, adb('exec-out', 'screencap', '-p')); } catch { /* ignore */ }
    console.log(`  ✗ ${t.id}  ${t.name}  — ${e.message}  [screen: ${shot}]`);
  }
}
const ran = only ? tests.filter((t) => only.includes(t.id)).length : tests.length;
console.log(`\n${ran - failed}/${ran} passed`);
if (!failed) rmSync(TMP, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
