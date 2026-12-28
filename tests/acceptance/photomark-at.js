// PhotoMark acceptance tests (browser build).
// Run with the dev server up (`npm run dev`), open http://localhost:1420/ and in the console:
//   const { runAll } = await import('/tests/acceptance/photomark-at.js'); await runAll();
// Drives the real UI (keyboard shortcuts, pointer drags on the canvas, dialog buttons) and checks
// the full-resolution export pixels via the dev-only window.__pm handle.

const pm = () => window.__pm;
const st = () => pm().useStore.getState();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// setTimeout, not requestAnimationFrame: rAF stalls when the page is in a background tab.
const frame = () => sleep(40);

// ---------- input helpers ----------
function key(k, mods = {}) {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...mods }));
}
const cmd = (k, extra = {}) => key(k, { metaKey: true, ...extra });

function stageEl() {
  return document.querySelector('.konvajs-content');
}
function toClient(ix, iy) {
  // ix, iy in output-image px (no rotation assumed by callers)
  const s = st();
  const R = stageEl().getBoundingClientRect();
  return [R.x + s.pan.x + ix * s.zoom, R.y + s.pan.y + iy * s.zoom];
}
function fire(type, x, y, target, extra = {}) {
  const P = type.startsWith('pointer') ? PointerEvent : MouseEvent;
  (target || stageEl()).dispatchEvent(new P(type, {
    clientX: x, clientY: y, bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse',
    button: 0, buttons: type.endsWith('up') ? 0 : 1, isPrimary: true, ...extra,
  }));
}
async function drag(a, b, extra = {}) {
  const [x1, y1] = toClient(...a), [x2, y2] = toClient(...b);
  fire('pointerdown', x1, y1, null, extra); fire('mousedown', x1, y1, null, extra);
  for (let i = 1; i <= 6; i++) {
    const x = x1 + ((x2 - x1) * i) / 6, y = y1 + ((y2 - y1) * i) / 6;
    fire('pointermove', x, y, null, extra); fire('mousemove', x, y, null, extra);
    fire('pointermove', x, y, window, extra); fire('mousemove', x, y, window, extra);
    await sleep(16);
  }
  fire('pointerup', x2, y2, null, extra); fire('mouseup', x2, y2, null, extra);
  fire('pointerup', x2, y2, window, extra); fire('mouseup', x2, y2, window, extra);
  await sleep(60);
}
async function click(p, extra = {}) {
  const [x, y] = toClient(...p);
  fire('pointerdown', x, y, null, extra); fire('mousedown', x, y, null, extra);
  fire('pointerup', x, y, null, extra); fire('mouseup', x, y, null, extra);
  fire('pointerup', x, y, window, extra); fire('mouseup', x, y, window, extra);
  fire('click', x, y, null, extra);
  await sleep(60);
}
function buttonByText(text, root = document) {
  return [...root.querySelectorAll('button')].find((b) => b.textContent.trim() === text);
}
function setInput(el, value) {
  const proto = el.type === 'checkbox' ? null : Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  proto.set.call(el, String(value));
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

// ---------- pixel helpers ----------
async function output(opaque = false, scale = 1) {
  const c = await pm().renderOutput(opaque, scale);
  return c;
}
function px(c, x, y) {
  const d = c.getContext('2d').getImageData(Math.round(x), Math.round(y), 1, 1).data;
  return [d[0], d[1], d[2], d[3]];
}
function regionStats(c, r) {
  const d = c.getContext('2d').getImageData(r.x, r.y, r.w, r.h).data;
  let dark = 0, n = 0, sum = 0, sum2 = 0;
  for (let i = 0; i < d.length; i += 4) {
    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    if (l < 40) dark++;
    sum += l; sum2 += l * l; n++;
  }
  const mean = sum / n;
  return { darkFrac: dark / n, mean, std: Math.sqrt(sum2 / n - mean * mean) };
}
const close = (a, b, tol = 12) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const hexRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

// The test image: 3000×2000 gradient, black "SECRET 1234-5678" (bold 120px at 200,400), white box 1800..2600 × 900..1500.
const TEXT_BOX = { x: 180, y: 290, w: 1300, h: 140 };
async function fresh() {
  st().setDialog(null);
  st().setTool('select');
  await pm().testImage();
  await sleep(250);
  st().fit();
  await frame();
}
async function blankWithSquare() {
  const c = document.createElement('canvas');
  c.width = 800; c.height = 600;
  const x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, 800, 600);
  x.fillStyle = '#1040c0'; x.fillRect(300, 200, 200, 200);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  await pm().loadBlob(blob, 'square', null, true);
  await sleep(250);
  st().fit();
  await frame();
}

// ---------- text helpers ----------
const editor = () => document.querySelector('.text-editor');
function typeText(t) {
  editor().focus();
  document.execCommand('insertText', false, t);
}
async function finishText() {
  editor().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await sleep(120);
}
async function highlight(from, to) {
  const spots = [];
  const walk = document.createTreeWalker(editor(), NodeFilter.SHOW_TEXT);
  let at = 0;
  while (walk.nextNode()) {
    const n = walk.currentNode, len = n.nodeValue.length;
    for (const o of [from, to]) if (o >= at && o <= at + len && spots.length < 2 && (o === from ? spots.length === 0 : spots.length === 1)) spots.push([n, o - at]);
    at += len;
  }
  getSelection().setBaseAndExtent(...spots[0], ...spots[1]);
  await frame();
}
const titled = (t) => [...document.querySelectorAll('button')].find((b) => b.title.startsWith(t));
const boldLetters = (a) => (a.props.runs ?? [{ t: a.props.text }]).filter((r) => r.f?.bold ?? a.style.bold).map((r) => r.t).join('|');

// ---------- tests ----------
const tests = [];
const T = (id, name, fn) => tests.push({ id, name, fn });
function expect(cond, msg) { if (!cond) throw new Error(msg); }

T('AT-01', 'Open image: document loads at full resolution and fits the view', async () => {
  await fresh();
  const s = st();
  expect(s.doc && s.doc.naturalWidth === 3000 && s.doc.naturalHeight === 2000, `doc size ${s.doc?.naturalWidth}×${s.doc?.naturalHeight}`);
  expect(s.zoom > 0 && s.zoom < 1, `zoom ${s.zoom}`);
  expect(!s.dirty, 'freshly opened image is not dirty');
  expect(document.title.includes('test'), `title "${document.title}"`);
  const status = document.querySelector('footer, [role=contentinfo]')?.textContent ?? '';
  expect(/3000\s*×\s*2000/.test(status), `status bar shows size: "${status.slice(0, 120)}"`);
});

T('AT-02', 'Tool shortcuts select the matching tool', async () => {
  await fresh();
  const map = { r: 'rect', a: 'arrow', e: 'ellipse', t: 'text', b: 'blur', x: 'pixelate', d: 'redact', s: 'rect-select', c: 'crop', v: 'select', n: 'step', w: 'wand' };
  for (const [k, id] of Object.entries(map)) {
    key(k); await frame();
    expect(st().tool === id, `key ${k} → ${st().tool}, expected ${id}`);
    if (id === 'crop') { key('Escape'); await frame(); }
  }
});

T('AT-03', 'Rectangle: drawn, marks document edited, rendered on export', async () => {
  await fresh();
  key('r');
  await drag([500, 1000], [1200, 1600]);
  const a = st().annotations;
  expect(a.length === 1 && a[0].type === 'rect', `annotations ${JSON.stringify(a.map((x) => x.type))}`);
  expect(st().dirty, 'document should be dirty');
  expect(document.title.includes('edited'), `title "${document.title}"`);
  const out = await output();
  const stroke = hexRgb(a[0].style.stroke);
  const r = a[0];
  const edge = px(out, r.x + 2, r.y + r.props.h / 2);
  expect(close(edge.slice(0, 3), stroke, 40), `left edge pixel ${edge} vs stroke ${stroke}`);
});

T('AT-04', 'Undo / redo (⌘Z / ⇧⌘Z)', async () => {
  await fresh();
  key('e');
  await drag([400, 400], [900, 900]);
  expect(st().annotations.length === 1, 'ellipse drawn');
  cmd('z'); await frame();
  expect(st().annotations.length === 0, 'undo removes it');
  expect(!st().dirty, 'undo back to the opened state is clean');
  cmd('z', { shiftKey: true }); await frame();
  expect(st().annotations.length === 1, 'redo restores it');
});

T('AT-05', 'Redact hides text completely in the export', async () => {
  await fresh();
  const before = regionStats(await output(), TEXT_BOX);
  expect(before.darkFrac > 0.1, `test text present before (${before.darkFrac.toFixed(2)})`);
  key('d');
  await drag([TEXT_BOX.x - 20, TEXT_BOX.y - 20], [TEXT_BOX.x + TEXT_BOX.w + 20, TEXT_BOX.y + TEXT_BOX.h + 20]);
  const out = await output();
  const after = regionStats(out, TEXT_BOX);
  expect(after.std < 2, `redacted area should be one flat colour (std ${after.std.toFixed(2)})`);
});

T('AT-06', 'Blur makes text unreadable in the export (from original pixels)', async () => {
  await fresh();
  const before = regionStats(await output(), TEXT_BOX);
  key('b');
  await drag([TEXT_BOX.x - 20, TEXT_BOX.y - 20], [TEXT_BOX.x + TEXT_BOX.w + 20, TEXT_BOX.y + TEXT_BOX.h + 20]);
  expect(st().annotations[0]?.type === 'blur', 'blur region added');
  const after = regionStats(await output(), TEXT_BOX);
  expect(after.std < before.std * 0.6, `contrast should drop a lot: ${before.std.toFixed(1)} → ${after.std.toFixed(1)}`);
  expect(after.darkFrac < 0.05, `few solid-black pixels left (${after.darkFrac.toFixed(3)})`);
});

T('AT-07', 'Pixelate turns the area into uniform blocks', async () => {
  await fresh();
  key('x');
  await drag([TEXT_BOX.x - 20, TEXT_BOX.y - 20], [TEXT_BOX.x + TEXT_BOX.w + 20, TEXT_BOX.y + TEXT_BOX.h + 20]);
  const out = await output();
  const ctx = out.getContext('2d');
  // Count distinct colours along a row: pixelation leaves long runs of identical pixels.
  const row = ctx.getImageData(TEXT_BOX.x, TEXT_BOX.y + 70, TEXT_BOX.w, 1).data;
  let changes = 0;
  for (let i = 4; i < row.length; i += 4) if (row[i] !== row[i - 4] || row[i + 1] !== row[i - 3] || row[i + 2] !== row[i - 2]) changes++;
  expect(changes < TEXT_BOX.w / 8, `row should be blocky: ${changes} colour changes in ${TEXT_BOX.w}px`);
});

T('AT-08', 'Step numbers count 1, 2, 3', async () => {
  await fresh();
  key('n');
  await click([300, 1200]); await click([600, 1200]); await click([900, 1200]);
  const seqs = st().annotations.filter((a) => a.type === 'step').map((a) => a.props.seq);
  expect(JSON.stringify(seqs) === '[1,2,3]', `seqs ${JSON.stringify(seqs)}`);
});

T('AT-09', 'Text tool: click, type, finish', async () => {
  await fresh();
  key('t');
  await click([600, 1300]);
  await sleep(150);
  const ed = editor();
  expect(ed, 'a text editor opens');
  typeText('Hello AT');
  await finishText();
  const t = st().annotations.find((a) => a.type === 'text');
  expect(t && t.props.text === 'Hello AT', `text annotation: ${JSON.stringify(t?.props)}`);
  expect(t.props.w === undefined, 'a click makes free-standing text, not a box');
});

T('AT-10', 'Select, duplicate (⌘D) and delete (⌫) objects', async () => {
  await fresh();
  key('r');
  await drag([400, 1100], [900, 1500]);
  key('v');
  const id = st().annotations[0].id;
  st().setSelection([id]); await frame();
  cmd('d'); await frame();
  expect(st().annotations.length === 2, `duplicate → ${st().annotations.length}`);
  key('Backspace'); await frame();
  expect(st().annotations.length === 1, `delete → ${st().annotations.length}`);
});

T('AT-11', 'Crop tool (C, Enter) changes the output size', async () => {
  await fresh();
  key('c'); await frame();
  expect(st().cropDraft, 'crop draft active');
  st().setCropDraft({ x: 100, y: 100, w: 1000, h: 800 });
  key('Enter'); await frame();
  const out = await output();
  expect(out.width === 1000 && out.height === 800, `export ${out.width}×${out.height}`);
  cmd('z'); await frame();
  const back = await output();
  expect(back.width === 3000, `undo crop → ${back.width}`);
});

T('AT-12', 'Rotate right / flip', async () => {
  await fresh();
  key('r', { metaKey: true, altKey: true }); await frame();
  let s = st();
  if (s.transforms.rotation !== 90) { // ⌥⌘R may belong to the native menu only; fall back to the ribbon
    const { run } = await import('/src/commands.ts');
    await run('rotate-right');
  }
  const out = await output();
  expect(out.width === 2000 && out.height === 3000, `rotated export ${out.width}×${out.height}`);
  const { run } = await import('/src/commands.ts');
  await fresh();
  const p0 = px(await output(), 10, 10);
  await run('flip-h');
  const p1 = px(await output(), 2989, 10);
  expect(close(p0, p1, 4), `flipped corner ${p1} should equal original corner ${p0}`);
});

T('AT-13', 'Resize dialog: half width with locked ratio', async () => {
  await fresh();
  cmd('i', { altKey: true }); await sleep(100);
  if (!document.querySelector('.modal')) { const { run } = await import('/src/commands.ts'); await run('resize'); await sleep(100); }
  const modal = document.querySelector('.modal');
  expect(modal && modal.textContent.includes('Resize image'), 'resize dialog opens');
  const [w] = modal.querySelectorAll('input[type=number]');
  setInput(w, 1500); await frame();
  expect(modal.textContent.includes('1500 × 1000'), `result line: ${modal.textContent.match(/Result:[^A-Z]*/)?.[0]}`);
  buttonByText('Apply', modal).click(); await frame();
  const out = await output();
  expect(out.width === 1500 && out.height === 1000, `export ${out.width}×${out.height}`);
});

T('AT-14', 'Canvas size: add 100 px on every side', async () => {
  await fresh();
  cmd('c', { altKey: true }); await sleep(100);
  const modal = document.querySelector('.modal');
  expect(modal, 'canvas size dialog opens');
  setInput(modal.querySelector('input[type=number]'), 100); await frame();
  buttonByText('Apply', modal).click(); await frame();
  const out = await output();
  expect(out.width === 3200 && out.height === 2200, `export ${out.width}×${out.height}`);
  const corner = px(out, 5, 5);
  expect(close(corner, [255, 255, 255, 255], 2), `added area is white: ${corner}`);
});

T('AT-15', 'Adjust panel: brightness raises pixel values', async () => {
  await fresh();
  const p0 = px(await output(), 1500, 1700);
  cmd('a', { shiftKey: true }); await sleep(150);
  const range = [...document.querySelectorAll('.adjust-row')].find((r) => r.querySelector('.adjust-label')?.textContent === 'Brightness')?.querySelector('input[type=range]');
  expect(range, 'brightness slider present');
  setInput(range, 50); await sleep(150);
  const p1 = px(await output(), 1500, 1700);
  expect(p1[0] + p1[1] + p1[2] > p0[0] + p0[1] + p0[2] + 30, `brighter: ${p0} → ${p1}`);
  st().setDialog(null);
});

T('AT-16', 'Pixel selection: select the white box and delete fills Colour 2', async () => {
  await fresh();
  st().setPaintPrefs({ bgColor: '#ff0000' });
  key('s');
  await drag([1900, 1000], [2500, 1400]);
  expect(st().pixelSel, 'pixel selection made');
  key('Backspace'); await sleep(100);
  key('Escape'); await frame();
  const p = px(await output(), 2200, 1200);
  const c2 = hexRgb(st().bgColor);
  expect(close(p.slice(0, 3), c2, 10), `deleted area ${p} should be Colour 2 ${c2}`);
});

T('AT-17', 'Fill with colour (bucket) fills the white box only', async () => {
  await fresh();
  key('g');
  await click([2200, 1200]); await sleep(150);
  const out = await output();
  const inside = px(out, 2200, 1200), outside = px(out, 1700, 1200);
  expect(!close(inside, [255, 255, 255, 255], 10), `box filled: ${inside}`);
  expect(!close(outside, inside, 10), `gradient untouched: ${outside}`);
});

T('AT-18', 'Remove background (⇧⌘B) makes the plain backdrop transparent', async () => {
  await blankWithSquare();
  cmd('b', { shiftKey: true }); await sleep(300);
  expect(st().mask, 'mask created');
  const out = await output();
  expect(px(out, 20, 20)[3] < 10, `corner alpha ${px(out, 20, 20)[3]}`);
  expect(px(out, 400, 300)[3] > 245, `subject alpha ${px(out, 400, 300)[3]}`);
});

T('AT-19', 'AI cut-out runs on the device', async () => {
  await blankWithSquare();
  const { run } = await import('/src/commands.ts');
  const p = run('ai-cutout');
  const t0 = performance.now();
  while (!st().mask && performance.now() - t0 < 60000) await sleep(250);
  await p;
  expect(st().mask && st().mask.ai, `AI mask made (toast: ${st().toast})`);
  const out = await output();
  expect(px(out, 20, 20)[3] < 60, `corner alpha ${px(out, 20, 20)[3]}`);
  expect(px(out, 400, 300)[3] > 200, `subject alpha ${px(out, 400, 300)[3]}`);
  return `${Math.round(performance.now() - t0)} ms`;
});

T('AT-20', 'Export dialog: PNG at 50 % downloads a correctly sized file', async () => {
  await fresh();
  key('r');
  await drag([500, 1000], [1200, 1600]);
  cmd('s', { shiftKey: true }); await sleep(150);
  const modal = document.querySelector('.modal');
  expect(modal, 'export dialog opens');
  buttonByText('PNG', modal)?.click();
  const half = [...modal.querySelectorAll('button')].find((b) => b.textContent.includes('50'));
  expect(half, '50 % option present');
  half.click(); await frame();
  let captured = null;
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { captured = { href: this.href, name: this.download }; };
  try {
    buttonByText('Save…', modal).click();
    const t0 = performance.now();
    while (!captured && performance.now() - t0 < 15000) await sleep(100);
  } finally { HTMLAnchorElement.prototype.click = orig; }
  expect(captured, 'a download was triggered');
  expect(/\.png$/.test(captured.name), `file name ${captured.name}`);
  const blob = await (await fetch(captured.href)).blob();
  const bmp = await createImageBitmap(blob);
  expect(bmp.width === 1500 && bmp.height === 1000, `exported ${bmp.width}×${bmp.height}`);
  expect(!st().dirty, 'export marks the document saved');
  return `${captured.name}, ${(blob.size / 1024).toFixed(0)} KB`;
});

T('AT-21', 'View: zoom 100 %, fit, gridlines and rulers toggle', async () => {
  await fresh();
  cmd('1'); await frame();
  expect(Math.abs(st().zoom - 1) < 0.01 || st().zoom > 0.9, `100 % → ${st().zoom}`);
  cmd('0'); await frame();
  expect(st().zoom < 0.5, `fit → ${st().zoom}`);
  const g0 = st().showGrid, r0 = st().showRulers;
  cmd('g'); cmd('r'); await frame();
  expect(st().showGrid !== g0, 'gridlines toggled');
  expect(st().showRulers !== r0, 'rulers toggled');
  cmd('g'); cmd('r'); await frame();
});

T('AT-22', 'Original is never modified by edits', async () => {
  await fresh();
  const before = st().doc.original;
  key('d');
  await drag([TEXT_BOX.x, TEXT_BOX.y], [TEXT_BOX.x + 400, TEXT_BOX.y + 100]);
  key('c'); st().setCropDraft({ x: 0, y: 0, w: 1500, h: 1000 }); key('Enter'); await frame();
  expect(st().doc.original === before && before.width === 3000, 'original bitmap unchanged');
});

T('AT-23', 'Narrow window: nothing spills off-screen and the ribbon can be scrolled to every group', async () => {
  await fresh();
  const app = document.querySelector('.app');
  expect(app.scrollWidth <= app.clientWidth, `app wider than the window: ${app.scrollWidth} > ${app.clientWidth}`);
  const status = document.querySelector('.status');
  expect(status.scrollWidth <= status.clientWidth + 1, `status bar overflows: ${status.scrollWidth} > ${status.clientWidth}`);
  const zoomIn = status.querySelector('button[title^="Zoom in"]').getBoundingClientRect();
  expect(zoomIn.right <= window.innerWidth, `zoom-in button off-screen at ${zoomIn.right}`);
  const ribbon = document.querySelector('.ribbon');
  if (ribbon.scrollWidth <= ribbon.clientWidth) return 'ribbon fits; nothing to scroll';
  ribbon.scrollLeft = 0; await sleep(80);
  const right = document.querySelector('.ribbon-scroll.right');
  expect(right && !document.querySelector('.ribbon-scroll.left'), 'only the right arrow shows at the start');
  ribbon.dispatchEvent(new WheelEvent('wheel', { deltaY: 200, bubbles: true, cancelable: true }));
  await sleep(80);
  expect(ribbon.scrollLeft > 0, 'mouse wheel scrolls the ribbon sideways');
  for (let i = 0; i < 10 && document.querySelector('.ribbon-scroll.right'); i++) {
    document.querySelector('.ribbon-scroll.right').click();
    await sleep(400);
  }
  const colours = [...document.querySelectorAll('.rgroup-label')].find((l) => l.textContent === 'Colours').getBoundingClientRect();
  expect(colours.right <= window.innerWidth + 1, `Colours group reachable (right edge ${Math.round(colours.right)})`);
  expect(document.querySelector('.ribbon-scroll.left') && !document.querySelector('.ribbon-scroll.right'), 'at the end only the left arrow shows');
  ribbon.scrollLeft = 0;
});

T('AT-24', 'Text tool: dragging makes a text box of that size, and text wraps inside it', async () => {
  await fresh();
  key('t');
  await drag([600, 1200], [1200, 1700]);
  expect(editor(), 'a text editor opens');
  typeText('one two three four five six seven eight nine ten eleven twelve');
  const shown = editor().getBoundingClientRect().height / st().zoom;
  await finishText();
  const a = st().annotations[0];
  expect(Math.abs(a.props.w - 600) < 8 && Math.abs(a.props.h - 500) < 8, `box ${a.props.w}×${a.props.h}`);
  expect(Math.abs(shown - 500) < 12, `editor height ${shown}`);
  const out = await output();
  const red = (r) => { const d = out.getContext('2d').getImageData(r.x, r.y, r.w, r.h).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 220 && d[i + 1] < 90 && d[i + 2] < 90) n++; return n; };
  expect(red({ x: 600, y: 1265, w: 600, h: 60 }) > 50, 'a second line is drawn');
  expect(red({ x: 1210, y: 1200, w: 900, h: 500 }) === 0, 'nothing is drawn outside the box');
});

T('AT-25', 'Text tool: pointing at text shows its nodes; a side node resizes the box, a drag moves it', async () => {
  await fresh();
  key('t');
  await drag([600, 1200], [1200, 1700]);
  typeText('alpha beta gamma delta');
  await finishText();
  const hover = async (p) => { const [x, y] = toClient(...p); fire('pointermove', x, y); fire('mousemove', x, y, null, { buttons: 0 }); await sleep(80); };
  await hover([900, 1400]);
  await drag([1200, 1450], [900, 1450]);
  let a = st().annotations[0];
  expect(Math.abs(a.props.w - 300) < 15 && a.style.fontSize === st().toolStyles.text.fontSize, `resized to ${a.props.w}, font ${a.style.fontSize}`);
  expect(!editor(), 'resizing does not open the editor');
  await drag([700, 1400], [800, 1500]);
  a = st().annotations[0];
  expect(Math.abs(a.x - 700) < 8 && Math.abs(a.y - 1300) < 8, `moved to ${a.x}, ${a.y}`);
  cmd('z'); cmd('z'); await frame();
  expect(Math.abs(st().annotations[0].props.w - 600) < 8, 'both are undoable');
});

T('AT-26', 'Text: letters are styled one by one', async () => {
  await fresh();
  key('t');
  await click([600, 1300]);
  typeText('Hello');
  await highlight(0, 1);
  titled('Bold').click(); await frame();
  expect(getSelection().toString() === 'H', `selection kept: "${getSelection()}"`);
  await finishText();
  const a = st().annotations[0];
  expect(boldLetters(a) === 'H' && !a.style.bold, `bold: ${JSON.stringify(a.props.runs)}`);
  expect(!st().toolStyles.text.bold, 'the next text does not start bold');
});

T('AT-27', 'Text: Proper Case and Sentence case with bold first letters, on the highlighted text', async () => {
  await fresh();
  key('t');
  await click([300, 1300]);
  typeText('the quick fox. it ran to the USA');
  await highlight(4, 13);
  titled('Proper Case').click(); await frame();
  expect(editor().textContent === 'the Quick Fox. it ran to the USA', editor().textContent);
  await highlight(0, 32);
  titled('Proper Case').closest('.split').querySelector('.split-chev').click(); await frame();
  [...document.querySelectorAll('.menu-item')].find((b) => b.textContent.startsWith('Sentence case')).click(); await frame();
  await finishText();
  const a = st().annotations[0];
  expect(a.props.text === 'The quick fox. It ran to the USA', a.props.text);
  expect(boldLetters(a) === 'T|I', `bold: ${boldLetters(a)}`);
});

T('AT-28', 'Opaque selection: its background colour can be changed, and undone in one step', async () => {
  await blankWithSquare();
  st().setPaintPrefs({ transparentSel: false });
  key('s');
  await drag([250, 150], [550, 450]);
  const open = async () => { [...document.querySelectorAll('.ob-select .dd-trigger')].find((b) => b.textContent.startsWith('Background')).click(); await frame(); };
  await open();
  document.querySelector('.sel-bg-grid button[title="#22b14c"]').click(); await frame();
  let out = await output();
  expect(close(px(out, 270, 170).slice(0, 3), hexRgb('#22b14c')), `background ${px(out, 270, 170)}`);
  expect(close(px(out, 400, 300).slice(0, 3), hexRgb('#1040c0')), `subject ${px(out, 400, 300)}`);
  expect(close(px(out, 200, 100).slice(0, 3), [255, 255, 255]), 'outside the selection is unchanged');
  document.querySelector('.sel-bg-grid button[title="#fff200"]').click(); await frame();
  out = await output();
  expect(close(px(out, 270, 170).slice(0, 3), hexRgb('#fff200')), `second colour ${px(out, 270, 170)}`);
  cmd('z'); await frame();
  expect(st().annotations.length === 0, 'one undo restores the picture');
});

T('AT-29', 'Image Preparer: the button next to View opens it, and it loads', async () => {
  await fresh();
  const opened = [];
  const real = window.open;
  window.open = (u) => { opened.push(u); return null; };
  try { document.querySelector('.preparer-btn').click(); await frame(); } finally { window.open = real; }
  expect(opened[0] === '/image-preparer.html', `opened ${opened}`);
  const f = document.createElement('iframe');
  f.src = opened[0];
  f.style.cssText = 'position:fixed;inset:0;width:1280px;height:860px';
  document.body.append(f);
  try {
    for (let i = 0; i < 100 && !f.contentDocument?.querySelector('input[type=file]'); i++) await sleep(100);
    expect(f.contentDocument.body.textContent.includes('Image Background & Resize Tool'), 'the editor is shown');
  } finally { f.remove(); }
});

T('AT-30', 'Text tool: the empty field after a click can be resized, and text typed in it stays', async () => {
  for (const [anchor, sx] of [['bottom-right', 1], ['top-left', -1], ['middle-right', 1]]) {
    await fresh();
    key('t');
    await click([1200, 1300]);
    const pull = async (dx, dy) => {
      const n = document.querySelector(`.tf-node.${anchor}`);
      n.setPointerCapture = () => {}; // made-up pointer events have no pointer to capture
      const r = n.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
      const send = (type, cx, cy) => n.dispatchEvent(new PointerEvent(type, { clientX: cx, clientY: cy, button: 0, bubbles: true, cancelable: true, pointerId: 1 }));
      send('pointerdown', x, y); send('pointermove', x + dx, y + dy); send('pointerup', x + dx, y + dy);
      await frame();
    };
    const width = () => editor().getBoundingClientRect().width;
    const w0 = width();
    await pull(150 * sx, 60 * sx);
    expect(Math.abs(width() - w0 - 150) < 3, `${anchor}: empty field went from ${w0} to ${width()}`);
    typeText('hello');
    await pull(-50 * sx, 0);
    expect(Math.abs(width() - w0 - 100) < 3, `${anchor}: with text it is ${width()}`);
    await finishText();
    const a = st().annotations[0];
    expect(a?.props.text === 'hello' && a.style.fontSize === st().toolStyles.text.fontSize, `${anchor}: kept ${JSON.stringify(a?.props)} at ${a?.style.fontSize}`);
  }
});

// ---------- project files ----------
/** Runs `action` and returns the file it downloads. */
async function downloaded(action) {
  let got = null;
  const orig = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { got = { href: this.href, name: this.download }; };
  try {
    action();
    for (let i = 0; i < 200 && !got; i++) await sleep(50);
  } finally { HTMLAnchorElement.prototype.click = orig; }
  expect(got, `a file was saved (toast: ${st().toast})`);
  const file = new File([await (await fetch(got.href)).blob()], got.name);
  await sleep(50);
  return file;
}
const saveProject = () => downloaded(() => key('s', { metaKey: true, altKey: true, code: 'KeyS' }));
const differing = (a, b) => {
  if (a.width !== b.width || a.height !== b.height) return Infinity;
  const p = a.getContext('2d').getImageData(0, 0, a.width, a.height).data, q = b.getContext('2d').getImageData(0, 0, b.width, b.height).data;
  let n = 0;
  for (let i = 0; i < p.length; i += 4) if (p[i] !== q[i] || p[i + 1] !== q[i + 1] || p[i + 2] !== q[i + 2] || p[i + 3] !== q[i + 3]) n++;
  return n;
};

T('AT-31', 'Project: every kind of object is saved and reopened, and the picture is identical', async () => {
  await fresh();
  let y = 100;
  for (const k of ['a', 'l', 'r', 'e', 'p', 'h', 'b', 'x', 'd', 'q', 'u', 'y', 'k']) {
    key(k);
    await drag([1500, y], [1900, y + 100]);
    if (editor()) { typeText('callout'); await finishText(); }
    y += 130;
  }
  key('n'); await click([300, 1200]); await click([500, 1200]);
  key('t'); await click([300, 1500]); typeText('Hello project'); await highlight(0, 5); titled('Bold').click(); await finishText();
  key('g'); await click([2500, 1000]); await sleep(150);
  key('s'); await drag([200, 300], [700, 430]); key('ArrowDown', { shiftKey: true }); await sleep(100); key('Escape'); await frame();
  const { run } = await import('/src/commands.ts');
  await run('remove-background');
  await run('rotate-right');
  st().commit((s) => ({ ...s, matte: '#ddeeff', adjust: { ...(s.adjust ?? {}), exposure: 0, brightness: 20, contrast: 10, highlights: 0, shadows: 0, saturation: 0, vibrance: 0, warmth: 0, tint: 0, sharpness: 0 }, transforms: { ...s.transforms, crop: { x: 100, y: 50, w: 2700, h: 1900 } } }));
  await sleep(150);
  const kinds = st().annotations.map((a) => a.type);
  for (const t of ['arrow', 'line', 'rect', 'ellipse', 'text', 'pen', 'highlighter', 'step', 'callout', 'blur', 'pixelate', 'redact', 'patch', 'area', 'eraser', 'shape']) expect(kinds.includes(t), `${t} drawn (${kinds})`);
  const plain = () => JSON.stringify(st().annotations);
  const objects = plain(), before = await output(), maskBefore = st().mask.data;
  const file = await saveProject();
  expect(file.name === 'test.photomark', file.name);
  expect(!st().dirty, 'saving the project leaves nothing unsaved');

  await blankWithSquare();
  window.confirm = () => true;
  await pm().loadFile(file); await sleep(300);
  expect(st().isProject && !st().dirty && !st().canUndo, 'opens clean');
  expect(plain() === objects, 'objects are the same');
  expect(maskBefore.every((v, i) => v === st().mask.data[i]), 'transparency is the same');
  const n = differing(before, await output());
  expect(n === 0, `${n} pixels differ after reopening`);
  key('n'); await click([1000, 1500]);
  expect(st().annotations.at(-1).props.seq === 3, 'numbering carries on at 3');
  return `${kinds.length} objects, ${(file.size / 1024).toFixed(0)} KB`;
});

T('AT-32', 'Project: a reopened object can be clicked, dragged, restyled, retyped and saved again', async () => {
  await fresh();
  key('r'); await drag([500, 900], [1100, 1300]);
  key('t'); await click([500, 1600]); typeText('Before'); await finishText();
  window.confirm = () => true;
  await pm().loadFile(await saveProject()); await sleep(300);
  expect(st().tool === 'select' && !st().selection.length, `starts with Move objects (${st().tool})`);
  const [r0, t0] = st().annotations;
  await click([500, 1100]);
  expect(st().selection[0] === r0.id, `click selects the rectangle: ${st().selection}`);
  await drag([500, 1000], [700, 1100]); // on the outline, clear of the resize handles
  let r = st().annotations[0];
  expect(Math.abs(r.x - r0.x - 200) < 8 && Math.abs(r.y - r0.y - 100) < 8, `moved by ${r.x - r0.x}, ${r.y - r0.y}`);
  expect(st().dirty && document.title.includes('edited'), 'marked as edited');
  st().setStyle({ stroke: '#22b14c' });
  st().setSelection([]);
  key('t'); await click([t0.x + 60, t0.y + 20]); await sleep(150);
  expect(editor()?.textContent === 'Before', `the text opens for editing: ${editor()?.textContent}`);
  await highlight(0, 6); typeText('After'); await finishText();
  const again = await downloaded(() => cmd('s'));
  expect(/\.photomark$/.test(again.name), `⌘S saves the project: ${again.name}`);
  await pm().loadFile(again); await sleep(300);
  r = st().annotations[0];
  expect(r.style.stroke === '#22b14c' && Math.abs(r.x - r0.x - 200) < 8 && st().annotations[1].props.text === 'After', JSON.stringify(st().annotations));
});

T('AT-33', 'Project: exporting an image does not count as saving it; undo back to the saved state does', async () => {
  await fresh();
  key('r'); await drag([500, 900], [1100, 1300]);
  await saveProject();
  key('e'); await drag([1300, 900], [1700, 1300]);
  st().markSaved('/x.png');
  expect(st().dirty, 'still unsaved after an export');
  cmd('z'); await frame();
  expect(!st().dirty, 'back at the saved state');
});

T('AT-34', 'Project: the original photo file is kept byte for byte; damaged files are refused', async () => {
  const c = document.createElement('canvas');
  c.width = 640; c.height = 480;
  c.getContext('2d').fillRect(100, 100, 200, 200);
  const jpg = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
  await pm().loadBlob(jpg, 'photo', null, true); await sleep(200);
  const file = await saveProject();
  const { unzip } = await import('/src/io/zip.ts');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kept = unzip(bytes).get('original.jpg'), src = new Uint8Array(await jpg.arrayBuffer());
  expect(kept?.length === src.length && kept.every((v, i) => v === src[i]), 'original.jpg is the file that was opened');
  window.confirm = () => true;
  const doc = st().doc;
  const broken = bytes.slice(); broken[Math.floor(bytes.length / 2)] ^= 255;
  for (const [what, b] of [['cut off', bytes.slice(0, bytes.length - 40)], ['corrupt', broken], ['not a project', src]]) {
    await pm().loadFile(new File([b], 'bad.photomark'));
    expect(st().doc === doc && /Could not open the project/.test(st().toast), `${what}: ${st().toast}`);
  }
});

// ---------- phone layout (open /?mobile): no keyboard shortcuts, tools are picked from the bottom tabs ----------
const mobileTests = [];
const M = (id, name, fn) => mobileTests.push({ id, name, fn });
const btn = (label) => [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || b.textContent.trim()) === label);
async function tap(...labels) {
  for (const l of labels) {
    const b = btn(l);
    if (!b) throw new Error(`no button "${l}"`);
    b.click();
    await sleep(120);
  }
}
const touch = { pointerType: 'touch' };

M('M-01', 'Phone: Shapes → Rectangle, drag draws it', async () => {
  await fresh();
  await tap('Shapes', 'Rectangle');
  expect(st().tool === 'rect', `tool ${st().tool}`);
  await drag([500, 1000], [1200, 1600], touch);
  expect(st().annotations.some((a) => a.type === 'rect'), `annotations ${st().annotations.map((a) => a.type)}`);
});

M('M-02', 'Phone: Annotate → Redact hides the text in the saved image', async () => {
  await fresh();
  await tap('Annotate', 'Redact');
  await drag([TEXT_BOX.x - 20, TEXT_BOX.y - 20], [TEXT_BOX.x + TEXT_BOX.w + 20, TEXT_BOX.y + TEXT_BOX.h + 20], touch);
  const s = regionStats(await output(), TEXT_BOX);
  expect(s.std < 2, `redacted std ${s.std.toFixed(2)}`);
});

M('M-03', 'Phone: Annotate → Blur', async () => {
  await fresh();
  await tap('Annotate', 'Blur');
  await drag([TEXT_BOX.x - 20, TEXT_BOX.y - 20], [TEXT_BOX.x + TEXT_BOX.w + 20, TEXT_BOX.y + TEXT_BOX.h + 20], touch);
  const s = regionStats(await output(), TEXT_BOX);
  expect(s.darkFrac < 0.05, `dark pixels left ${s.darkFrac.toFixed(3)}`);
});

M('M-04', 'Phone: Annotate → Number, three taps give 1, 2, 3', async () => {
  await fresh();
  await tap('Annotate', 'Number');
  await click([300, 1200], touch); await click([600, 1200], touch); await click([900, 1200], touch);
  const seqs = st().annotations.filter((a) => a.type === 'step').map((a) => a.props.seq);
  expect(JSON.stringify(seqs) === '[1,2,3]', `seqs ${JSON.stringify(seqs)}`);
});

M('M-05', 'Phone: Image → Right rotates; Undo button reverts', async () => {
  await fresh();
  await tap('Image', 'Right');
  let out = await output();
  expect(out.width === 2000 && out.height === 3000, `rotated ${out.width}×${out.height}`);
  await tap('Undo');
  out = await output();
  expect(out.width === 3000, `after undo ${out.width}×${out.height}`);
});

M('M-06', 'Phone: Image → Crop, then confirm', async () => {
  await fresh();
  await tap('Image', 'Crop');
  expect(st().cropDraft, 'crop mode on');
  st().setCropDraft({ x: 0, y: 0, w: 1200, h: 900 });
  await sleep(100);
  const done = ['Done', 'Apply', 'Apply crop', '✓'].map(btn).find(Boolean);
  expect(done, `a confirm button is shown: ${[...document.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') || b.textContent.trim()).join(' | ')}`);
  done.click(); await sleep(100);
  const out = await output();
  expect(out.width === 1200 && out.height === 900, `cropped ${out.width}×${out.height}`);
});

M('M-07', 'Phone: Image → Remove bg', async () => {
  await blankWithSquare();
  await tap('Image', 'Remove bg');
  await sleep(300);
  const out = await output();
  expect(px(out, 20, 20)[3] < 10 && px(out, 400, 300)[3] > 245, `alpha corner ${px(out, 20, 20)[3]}, subject ${px(out, 400, 300)[3]}`);
});

M('M-08', 'Phone: hide and show the top and tool bars', async () => {
  await fresh();
  const vis = (sel) => !!document.querySelector(sel) && document.querySelector(sel).getBoundingClientRect().height > 0;
  const h0 = document.querySelector('.konvajs-content').getBoundingClientRect().height;
  await tap('Hide top bar', 'Hide tool bars');
  await sleep(300);
  const h1 = document.querySelector('.konvajs-content').getBoundingClientRect().height;
  expect(h1 > h0, `canvas grows when bars are hidden: ${h0} → ${h1}`);
  const show = [...document.querySelectorAll('button')].filter((b) => /show/i.test(b.getAttribute('aria-label') || ''));
  expect(show.length >= 1, 'buttons to bring the bars back');
  for (const b of show) { b.click(); await sleep(150); }
  void vis;
});

export async function runMobile(only) {
  localStorage.clear();
  const results = [];
  for (const t of mobileTests) {
    if (only && !only.includes(t.id)) continue;
    try {
      const note = await t.fn();
      results.push({ id: t.id, name: t.name, result: 'PASS', note: note ?? '' });
    } catch (e) {
      results.push({ id: t.id, name: t.name, result: 'FAIL', note: String(e?.message ?? e) });
    }
  }
  window.__atResults = results;
  return results;
}

export async function runAll(only) {
  localStorage.clear();
  const results = [];
  for (const t of tests) {
    if (only && !only.includes(t.id)) continue;
    const t0 = performance.now();
    try {
      const note = await t.fn();
      results.push({ id: t.id, name: t.name, result: 'PASS', ms: Math.round(performance.now() - t0), note: note ?? '' });
    } catch (e) {
      results.push({ id: t.id, name: t.name, result: 'FAIL', ms: Math.round(performance.now() - t0), note: String(e?.message ?? e) });
    }
  }
  st().setDialog(null);
  window.__atResults = results;
  return results;
}
