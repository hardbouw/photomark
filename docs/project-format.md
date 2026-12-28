# PhotoMark project format (`.photomark`)

A project keeps the picture and everything placed on it editable. The file is an ordinary ZIP archive, so any
unzip tool can open it and any program that can write a ZIP can make one. On macOS its type is
`com.hardus.photomark.project`.

| File | Contents |
|---|---|
| `project.json` | The objects and settings, as UTF-8 JSON |
| `original.png`, `.jpg` or `.webp` | The original picture, never edited. PNG, JPEG and WebP files are kept byte for byte; other formats (HEIC, TIFF…) and clipboard images are stored as PNG |
| `images/N.png` | Pixels of objects made of pixels (moved or pasted selections, bucket fills, signatures) |
| `mask.bin` | Only with a removed background: one byte per preview pixel, row by row, 0 = transparent, 255 = opaque |

**Privacy:** a project holds the whole original, including anything under a blur or redaction, the area outside a crop,
and the photo's metadata. To share a picture with hidden details, export an image instead.

## project.json

| Key | Meaning |
|---|---|
| `format` | Always `photomark-project` |
| `version` | `1`. PhotoMark refuses a higher number than it knows |
| `name` | Project name (the file name wins when opening) |
| `original` | `file`, and its `width` and `height` in pixels after EXIF rotation |
| `transforms` | `crop` (`x`, `y`, `w`, `h` or null), `rotation` (0, 90, 180, 270), `flipH`, `flipV`, `resize` (`w`, `h` or null), `canvasFill` |
| `adjust` | Photo adjustments, or null |
| `matte` | Colour under transparent areas on export, or null |
| `mask` | `file`, `w`, `h`, `bg`, `tolerance`, `feather`, `ai`, or null. The size is the preview's: the original, scaled down to 2560 px on its longest side when larger |
| `annotations` | The objects, bottom to top |
| `stepSeq` | Number the next step marker gets |

Each object has `id`, `type`, `x`, `y`, `rotation` (degrees), `scaleX` and `scaleY` (1 or −1), `props` (geometry and
text, in original pixels relative to `x`, `y`) and `style`. Style values left out get the tool's defaults. In `props`,
`img` is the name of a file in the archive. The types are `AnnotationType`, `AnnotationProps` and `Style` in
[`src/doc/model.ts`](../src/doc/model.ts).

Undo history, zoom and the current selection are not saved.

New optional keys do not change `version`; raise it only when an older PhotoMark would open the file wrongly.
