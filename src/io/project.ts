/**
 * PhotoMark project files (.photomark): the picture with everything on it still editable.
 * The file is a ZIP with the untouched original, `project.json` (every object, crop, adjustments…)
 * and PNGs for objects made of pixels. The format is described in docs/project-format.md.
 */
import { save } from '@tauri-apps/plugin-dialog';
import { readFile, remove, rename, writeFile } from '@tauri-apps/plugin-fs';
import {
  type AlphaMask, type Annotation, type AnnotationProps, type AnnotationType, type Doc, type Snapshot, NEUTRAL_ADJUST, emptyTransforms,
} from '../doc/model';
import { useStore } from '../doc/store';
import { DEFAULT_STYLES } from '../tools/tools';
import { prepare } from './export';
import { baseName, confirmReplace, decodeBlob, makeDoc } from './import';
import { isTauri } from './native';
import { type ZipEntry, unzip, zip } from './zip';

export const PROJECT_EXT = 'photomark';
export const isProjectFile = (name: string) => name.toLowerCase().endsWith(`.${PROJECT_EXT}`);

const FORMAT = 'photomark-project';
const VERSION = 1; // raise only when older apps could not open the file correctly
const MANIFEST = 'project.json';

type SavedAnnotation = Omit<Annotation, 'props'> & { props: Omit<AnnotationProps, 'img'> & { img?: string } };
type Manifest = {
  format: typeof FORMAT;
  version: number;
  name: string;
  original: { file: string; width: number; height: number };
  transforms: Snapshot['transforms'];
  adjust: Snapshot['adjust'];
  matte: string | null;
  mask: (Omit<AlphaMask, 'data'> & { file: string }) | null;
  annotations: SavedAnnotation[];
  stepSeq: number;
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ── writing ───────────────────────────────────────────────────────

/** Formats every platform can decode are kept byte for byte; others (HEIC, TIFF…) are stored as PNG. */
function keepableExt(b: Uint8Array): 'png' | 'jpg' | 'webp' | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  return null;
}

/** Bitmaps never change, so each is encoded once however often the project is saved. */
const pngs = new WeakMap<object, Uint8Array>();

async function pngOf(src: HTMLCanvasElement | ImageBitmap): Promise<Uint8Array> {
  const hit = pngs.get(src);
  if (hit) return hit;
  let canvas = src as HTMLCanvasElement;
  if (!(src instanceof HTMLCanvasElement)) {
    canvas = document.createElement('canvas');
    canvas.width = src.width;
    canvas.height = src.height;
    canvas.getContext('2d')!.drawImage(src, 0, 0);
  }
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
  if (!blob) throw new Error('a picture could not be encoded');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  pngs.set(src, bytes);
  return bytes;
}

export async function encodeProject(doc: Doc, snap: Snapshot, stepSeq: number, name = doc.name): Promise<Uint8Array> {
  const files: ZipEntry[] = [];
  const source = doc.source ? new Uint8Array(await doc.source.arrayBuffer()) : null;
  const ext = source && keepableExt(source);
  const original = `original.${ext ?? 'png'}`;
  files.push({ name: original, data: ext ? source! : await pngOf(doc.original) });

  let mask: Manifest['mask'] = null;
  if (snap.mask) {
    const { data, ...rest } = snap.mask;
    mask = { ...rest, file: 'mask.bin' };
    files.push({ name: mask.file, data: new Uint8Array(data), compress: true });
  }

  const names = new Map<HTMLCanvasElement, string>(); // copies of an object share one picture
  const annotations: SavedAnnotation[] = [];
  for (const a of snap.annotations) {
    const { img, ...props } = a.props;
    if (!img) {
      annotations.push({ ...a, props });
      continue;
    }
    let file = names.get(img);
    if (!file) {
      file = `images/${names.size + 1}.png`;
      names.set(img, file);
      files.push({ name: file, data: await pngOf(img) });
    }
    annotations.push({ ...a, props: { ...props, img: file } });
  }

  const manifest: Manifest = {
    format: FORMAT, version: VERSION, name,
    original: { file: original, width: doc.naturalWidth, height: doc.naturalHeight },
    transforms: snap.transforms, adjust: snap.adjust, matte: snap.matte, mask, annotations, stepSeq,
  };
  return zip([{ name: MANIFEST, data: new TextEncoder().encode(JSON.stringify(manifest, null, 1)), compress: true }, ...files]);
}

// ── reading ───────────────────────────────────────────────────────

const blobOf = (bytes: Uint8Array, type = '') => new Blob([bytes as BlobPart], { type });

async function canvasOf(png: Uint8Array): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(blobOf(png, 'image/png'));
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  pngs.set(c, png);
  return c;
}

export async function decodeProject(bytes: Uint8Array): Promise<{ doc: Doc; snap: Snapshot; stepSeq: number }> {
  const files = unzip(bytes);
  const file = (name: string) => {
    const f = files.get(name);
    if (!f) throw new Error(`${name} is missing from the project`);
    return f;
  };
  const m = JSON.parse(new TextDecoder().decode(file(MANIFEST))) as Manifest;
  if (m.format !== FORMAT) throw new Error('this is not a PhotoMark project');
  if (m.version > VERSION) throw new Error('it was made with a newer version of PhotoMark');

  // Copied out of the archive, so the document does not keep the whole file in memory.
  const source = blobOf(file(m.original.file).slice());
  const doc = await makeDoc(await decodeBlob(source), m.name, null, source);
  if (doc.naturalWidth !== m.original.width || doc.naturalHeight !== m.original.height) {
    throw new Error('the original picture does not match the project');
  }

  let mask: AlphaMask | null = null;
  if (m.mask) {
    const { file: name, ...rest } = m.mask;
    const data = new Uint8ClampedArray(file(name));
    if (rest.w !== doc.preview.width || rest.h !== doc.preview.height || data.length !== rest.w * rest.h) {
      throw new Error('the transparency does not match the picture');
    }
    mask = { ...rest, data };
  }

  const images = new Map<string, HTMLCanvasElement>();
  const annotations: Annotation[] = [];
  for (const a of m.annotations) {
    const style = DEFAULT_STYLES[a.type as AnnotationType];
    if (!style) throw new Error(`it has an unknown kind of object (${a.type})`);
    const { img, ...props } = a.props;
    let canvas: HTMLCanvasElement | undefined;
    if (img) {
      canvas = images.get(img) ?? await canvasOf(file(img).slice());
      images.set(img, canvas);
    }
    annotations.push({ ...a, style: { ...style, ...a.style }, props: canvas ? { ...props, img: canvas } : props });
  }

  return {
    doc,
    snap: {
      transforms: { ...emptyTransforms(), ...m.transforms }, annotations, mask, matte: m.matte ?? null,
      adjust: m.adjust ? { ...NEUTRAL_ADJUST, ...m.adjust } : null,
    },
    stepSeq: m.stepSeq ?? 1,
  };
}

// ── open and save ─────────────────────────────────────────────────

/** Opens a project from its bytes. `path` is where Save writes it back (null in a browser). */
export async function openProject(bytes: Uint8Array, fileName: string, path: string | null) {
  const s = useStore.getState();
  try {
    const { doc, snap, stepSeq } = await decodeProject(bytes);
    doc.name = baseName(fileName); // the file may have been renamed since it was saved
    s.setDoc(doc, { snap, stepSeq, path });
  } catch (e) {
    s.showToast(`Could not open the project: ${message(e)}`);
  }
}

export async function loadProjectPath(path: string) {
  if (!(await confirmReplace())) return;
  let bytes: Uint8Array;
  try {
    bytes = await readFile(path);
  } catch (e) {
    useStore.getState().showToast(`Could not read the file: ${message(e)}`);
    return;
  }
  await openProject(bytes, path, path);
}

/** Writes next to the file first, so a failed save never damages the project that is already there. */
async function replaceFile(path: string, bytes: Uint8Array) {
  const tmp = `${path}.tmp`;
  try {
    await writeFile(tmp, bytes);
    await rename(tmp, path);
  } catch (e) {
    await remove(tmp).catch(() => {});
    throw e;
  }
}

let saving = false;

/** Saves the project to its own file, asking where the first time (or always, with `as`). */
export async function saveProject(as = false) {
  if (saving || !(await prepare())) return;
  saving = true;
  try {
    const s = useStore.getState();
    const doc = s.doc!;
    let path = as ? null : s.projectPath;
    if (!path && isTauri()) {
      const near = s.projectPath ?? doc.path;
      const dir = near?.replace(/[^\\/]*$/, '') ?? '';
      path = await save({
        defaultPath: `${dir}${doc.name}.${PROJECT_EXT}`,
        filters: [{ name: 'PhotoMark project', extensions: [PROJECT_EXT] }],
      });
      if (!path) return;
      if (!isProjectFile(path)) path += `.${PROJECT_EXT}`;
    }
    const now = useStore.getState(); // what is on the canvas after the dialog
    if (now.doc !== doc) return;
    const snap: Snapshot = {
      transforms: now.transforms, annotations: now.annotations, mask: now.mask, matte: now.matte, adjust: now.adjust,
    };
    const name = path ? baseName(path) : doc.name;
    const bytes = await encodeProject(doc, snap, now.stepSeq, name);
    if (path) {
      await replaceFile(path, bytes);
    } else {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blobOf(bytes));
      a.download = `${name}.${PROJECT_EXT}`;
      a.click();
    }
    if (useStore.getState().doc === doc) now.markProjectSaved(snap, path);
    now.showToast(`Project saved: ${name}.${PROJECT_EXT}`);
  } catch (e) {
    useStore.getState().showToast(`The project was not saved: ${message(e)}`);
  } finally {
    saving = false;
  }
}
