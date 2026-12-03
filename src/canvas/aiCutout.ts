/**
 * AI cut-out: finds the main subject with U²-Net (the small "u2netp" model, ~4.6 MB) and makes
 * everything else transparent. Runs entirely on the device through onnxruntime-web (WebAssembly):
 * no network, no account, the photo never leaves the computer or phone.
 */
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import type { AlphaMask } from '../doc/model';
import { useStore } from '../doc/store';
import { estimateBackgroundColor, previewPixels, rgbToHex } from './transparency';

const SIZE = 320;
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

type Ort = typeof import('onnxruntime-web/wasm');
let sessionP: Promise<{ ort: Ort; session: import('onnxruntime-web/wasm').InferenceSession }> | null = null;

function load() {
  sessionP ??= (async () => {
    const ort = await import('onnxruntime-web/wasm');
    ort.env.wasm.wasmPaths = { wasm: wasmUrl };
    ort.env.wasm.numThreads = 1; // threads need cross-origin isolation, which the app's WebView doesn't have
    const res = await fetch(`${import.meta.env.BASE_URL}models/u2netp.onnx`);
    if (!res.ok) throw new Error(`model not found (${res.status})`);
    const session = await ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
    return { ort, session };
  })();
  sessionP.catch(() => (sessionP = null)); // let a later attempt retry
  return sessionP;
}

/** Subject mask at preview resolution (0 = background … 255 = subject). */
async function subjectMask(src: CanvasImageSource, w: number, h: number): Promise<Uint8ClampedArray> {
  const { ort, session } = await load();
  const c = document.createElement('canvas');
  c.width = SIZE;
  c.height = SIZE;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#fff'; // transparent areas read as white, not black
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.drawImage(src, 0, 0, SIZE, SIZE);
  const d = ctx.getImageData(0, 0, SIZE, SIZE).data;
  let max = 1;
  for (let i = 0; i < d.length; i += 4) max = Math.max(max, d[i], d[i + 1], d[i + 2]);
  const n = SIZE * SIZE;
  const input = new Float32Array(3 * n);
  for (let p = 0; p < n; p++) {
    for (let ch = 0; ch < 3; ch++) input[ch * n + p] = (d[p * 4 + ch] / max - MEAN[ch]) / STD[ch];
  }
  const feeds = { [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) };
  const out = await session.run(feeds);
  const pred = out[session.outputNames[0]].data as Float32Array;
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) {
    lo = Math.min(lo, pred[i]);
    hi = Math.max(hi, pred[i]);
  }
  const span = hi - lo || 1;
  // Normalise, then firm up the soft U²-Net output so the subject is solid and the edge stays smooth.
  const small = new ImageData(SIZE, SIZE);
  for (let i = 0; i < n; i++) {
    const v = (pred[i] - lo) / span;
    const t = Math.min(1, Math.max(0, (v - 0.12) / 0.76));
    small.data[i * 4 + 3] = Math.round(t * t * (3 - 2 * t) * 255);
  }
  const sc = document.createElement('canvas');
  sc.width = SIZE;
  sc.height = SIZE;
  sc.getContext('2d')!.putImageData(small, 0, 0);
  const big = document.createElement('canvas');
  big.width = w;
  big.height = h;
  const bctx = big.getContext('2d', { willReadFrequently: true })!;
  bctx.imageSmoothingEnabled = true;
  bctx.imageSmoothingQuality = 'high';
  bctx.drawImage(sc, 0, 0, w, h);
  const a = bctx.getImageData(0, 0, w, h).data;
  const mask = new Uint8ClampedArray(w * h);
  for (let p = 0; p < mask.length; p++) mask[p] = a[p * 4 + 3];
  return mask;
}

let busy = false;

/** Cuts out the main subject (one undo step). Erase / restore with the mask eraser to touch it up. */
export async function aiCutout() {
  const s = useStore.getState();
  if (!s.doc || busy) return;
  busy = true;
  const doc = s.doc;
  s.showToast('Finding the subject… (on this device)');
  try {
    await new Promise((r) => setTimeout(r, 30)); // let the toast paint before the heavy work
    const px = previewPixels(doc);
    const data = await subjectMask(doc.preview, px.w, px.h);
    for (let p = 0; p < data.length; p++) data[p] = Math.min(data[p], px.rgba[p * 4 + 3]);
    const cur = useStore.getState();
    if (cur.doc !== doc) return; // a different image was opened meanwhile
    const mask: AlphaMask = {
      w: px.w, h: px.h, data, ai: true,
      bg: rgbToHex(estimateBackgroundColor(px)), tolerance: cur.removeTolerance, feather: cur.removeFeather,
    };
    cur.commit((sn) => ({ ...sn, mask }));
    cur.setWandSel(null);
    cur.showToast('Subject cut out — touch up edges with the Transparency eraser');
  } catch (e) {
    console.error(e);
    useStore.getState().showToast(`AI cut-out failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    busy = false;
  }
}
