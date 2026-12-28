/**
 * Just enough ZIP for project files: writes a standard archive any unzip tool can open, and reads
 * archives made here or re-zipped by hand (stored or deflated entries, no encryption, no ZIP64).
 */
import { deflateRaw, inflateRaw } from 'pako';

export type ZipEntry = { name: string; data: Uint8Array; compress?: boolean };

const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50;
const UTF8_NAMES = 0x0800;
const DOS_DATE = (1 << 5) | 1; // 1 January 1980: the same project always gives the same bytes

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

function crc32(d: Uint8Array) {
  let c = 0xffffffff;
  for (let i = 0; i < d.length; i++) c = CRC_TABLE[(c ^ d[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zip(entries: ZipEntry[]): Uint8Array {
  const parts = entries.map((e) => {
    const body = e.compress ? deflateRaw(e.data) : e.data;
    return { name: new TextEncoder().encode(e.name), body, method: e.compress ? 8 : 0, crc: crc32(e.data), size: e.data.length };
  });
  const total = parts.reduce((n, p) => n + 76 + p.name.length * 2 + p.body.length, 22);
  if (total > 0xffffffff) throw new Error('the project is larger than 4 GB');
  const out = new Uint8Array(total);
  const v = new DataView(out.buffer);
  const offsets: number[] = [];
  let at = 0;
  /** The fields that the local and the central header share. */
  const common = (p: (typeof parts)[number], o: number) => {
    v.setUint16(o, 20, true);
    v.setUint16(o + 2, UTF8_NAMES, true);
    v.setUint16(o + 4, p.method, true);
    v.setUint16(o + 8, DOS_DATE, true);
    v.setUint32(o + 10, p.crc, true);
    v.setUint32(o + 14, p.body.length, true);
    v.setUint32(o + 18, p.size, true);
    v.setUint16(o + 22, p.name.length, true);
  };
  for (const p of parts) {
    offsets.push(at);
    v.setUint32(at, LOCAL, true);
    common(p, at + 4);
    out.set(p.name, at + 30);
    out.set(p.body, at + 30 + p.name.length);
    at += 30 + p.name.length + p.body.length;
  }
  const start = at;
  parts.forEach((p, i) => {
    v.setUint32(at, CENTRAL, true);
    v.setUint16(at + 4, 20, true);
    common(p, at + 6);
    v.setUint32(at + 42, offsets[i], true);
    out.set(p.name, at + 46);
    at += 46 + p.name.length;
  });
  v.setUint32(at, END, true);
  v.setUint16(at + 8, parts.length, true);
  v.setUint16(at + 10, parts.length, true);
  v.setUint32(at + 12, at - start, true);
  v.setUint32(at + 16, start, true);
  return out;
}

/** Reads every file in the archive and checks it against its checksum. Throws when the archive is damaged. */
export function unzip(bytes: Uint8Array): Map<string, Uint8Array> {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== END) end--;
  if (end < 0) throw new Error('the file is damaged or incomplete');
  const files = new Map<string, Uint8Array>();
  let at = v.getUint32(end + 16, true);
  for (let n = v.getUint16(end + 10, true); n > 0; n--) {
    if (v.getUint32(at, true) !== CENTRAL) throw new Error('the file is damaged');
    const method = v.getUint16(at + 10, true);
    const crc = v.getUint32(at + 16, true);
    const packed = v.getUint32(at + 20, true);
    const nameLen = v.getUint16(at + 28, true);
    const local = v.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen));
    at += 46 + nameLen + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
    if (name.endsWith('/')) continue;
    const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const body = bytes.subarray(from, from + packed);
    if (method !== 0 && method !== 8) throw new Error(`${name} uses an unsupported compression`);
    const data = method === 8 ? inflateRaw(body) : body;
    if (!data || crc32(data) !== crc) throw new Error(`${name} is damaged`);
    files.set(name, data);
  }
  return files;
}
