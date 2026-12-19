/* Typed wrapper around the vendored UPNG.js PNG encoder/decoder. */
import UPNG from "./upng.js";

export interface UPNGImage {
  width: number;
  height: number;
  depth: number;
  ctype: number;
  data: Uint8Array;
  tabs: Record<string, Uint8Array | undefined>;
  frames?: Array<Record<string, unknown>>;
}

export interface UPNGModule {
  decode(buff: ArrayBuffer | Uint8Array): UPNGImage;
  toRGBA8(out: UPNGImage): ArrayBuffer[];
  encode(
    bufs: Array<Uint8Array | Uint8ClampedArray | ArrayBuffer>,
    w: number,
    h: number,
    ps?: number,
    dels?: number[],
    forbidPlte?: boolean,
  ): ArrayBuffer;
}

const upng = UPNG as unknown as UPNGModule;
export default upng;
