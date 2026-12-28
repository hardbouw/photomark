// Runs the acceptance tests in headless Chrome (no extra packages: Chrome DevTools Protocol over
// Node's built-in WebSocket). Needs the dev server: `npm run dev`, then `npm run test:at`.
// `ONLY=AT-31,M-01 npm run test:at` runs some tests. Exits with code 1 when a test fails.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BASE = process.env.PHOTOMARK_URL ?? 'http://localhost:1420';
const CHROME = process.env.CHROME_PATH
  ?? (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'google-chrome');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = mkdtempSync(join(tmpdir(), 'photomark-at-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--window-size=1400,900', 'about:blank',
], { stdio: 'ignore' });

// Chrome picks a free port and writes it to its profile, so this never talks to another program's browser.
async function target() {
  for (let i = 0; i < 50; i++) {
    try {
      const port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error('Chrome did not start');
}

function connect(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  return new Promise((r) => { ws.onopen = () => r({ send, close: () => ws.close() }); });
}

async function evaluate(cdp, expression) {
  const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
  return res.result.value;
}

async function suite(cdp, label, path, fn, mobile, width) {
  if (mobile) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  } else if (width) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false });
  } else {
    await cdp.send('Emulation.clearDeviceMetricsOverride');
  }
  await cdp.send('Page.navigate', { url: BASE + path });
  for (let i = 0; i < 100; i++) {
    if (await evaluate(cdp, '!!window.__pm').catch(() => false)) break;
    await sleep(100);
  }
  const results = await evaluate(cdp, `import('/tests/acceptance/photomark-at.js').then((m) => m.${fn})`);
  console.log(`\n${label}`);
  for (const r of results) {
    console.log(`  ${r.result === 'PASS' ? '✓' : '✗'} ${r.id}  ${r.name}${r.note ? `  — ${r.note}` : ''}`);
  }
  return results;
}

let failed = 0;
try {
  const cdp = await connect(await target());
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  const only = process.env.ONLY?.split(',');
  const list = JSON.stringify(only) ?? '';
  const wants = (prefix) => !only || only.some((id) => id.startsWith(prefix));
  const all = [
    ...(wants('AT-') ? await suite(cdp, 'Desktop layout', '/', `runAll(${list})`, false) : []),
    ...(wants('AT-23') ? await suite(cdp, 'Desktop layout, 800 px window', '/', "runAll(['AT-23'])", false, 800) : []),
    ...(wants('M-') ? await suite(cdp, 'Phone layout', '/?mobile', `runMobile(${list})`, true) : []),
  ];
  failed = all.filter((r) => r.result !== 'PASS').length;
  console.log(`\n${all.length - failed}/${all.length} passed`);
  cdp.close();
} catch (e) {
  console.error(e);
  failed = 1;
} finally {
  chrome.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
