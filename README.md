# PhotoMark

Personal macOS app for editing and annotating photos and screenshots (Tauri 2 + React + Konva).

Paste (⌘V), drop or open an image (or File → New blank image, ⌘N) → crop / rotate / resize → draw, annotate, remove the background → blur, pixelate or redact → export or copy (⇧⌘C).
The window is laid out like Windows 11 Paint: a ribbon (Clipboard, Image, Tools, Transparency, Brushes, Shapes, Annotate, Size, Colours), a floating options bar for the current tool (text formatting, outline/fill, sliders), rulers and gridlines (View menu), and a status bar with a zoom slider.
The original is never modified: all edits are stored as data and applied at full resolution on export.

## Run and build

Rust comes from Homebrew's `rustup`, which is not on PATH by default. Add it once:

```bash
echo 'export PATH="$(brew --prefix rustup)/bin:$PATH"' >> ~/.zshrc
```

```bash
npm install
```

```bash
npm run tauri dev
```

```bash
npm run dmg
```

Builds the release app and a drag-to-Applications `.dmg` in `src-tauri/target/release/bundle/dmg/`. It uses `hdiutil` directly, because Tauri's own DMG step scripts Finder and can time out. It finds Rust even when cargo isn't on PATH.

```bash
npm run install-app
```

Does the same, then installs the app into `/Applications` (quit PhotoMark first). The app is ad-hoc signed, not notarised: a copy downloaded from elsewhere needs right-click → Open on first launch.

```bash
npm run build:fedora
```

Builds the Fedora x86_64 package in a Fedora container (needs Docker): the `.rpm` lands in `releases/fedora/` and is committed with the code. Install it on Fedora with `sudo dnf install ./PhotoMark-*.x86_64.rpm`. On Apple silicon the container is emulated, so the first build is slow; later builds reuse the cached toolchain and crates.

### Android

The Android app is the same editor with a phone layout (`src/ui/mobile/`): tool tabs at the bottom, an options sheet, two-finger pinch to zoom and pan, an edge-to-edge canvas whose top and bottom bars can be hidden (the round arrow buttons), and Save to gallery (`Pictures/PhotoMark`) and Share instead of file dialogs and the clipboard. It needs Android 10 or newer.

Building needs Android Studio's SDK and NDK, and Rust's Android targets (`rustup target add aarch64-linux-android armv7-linux-androideabi`):

```bash
NDK_HOME="$ANDROID_HOME/ndk/<version>" npx tauri android build --apk --target aarch64 --target armv7
```

The signed APK is written to `src-tauri/gen/android/app/build/outputs/apk/universal/release/`; released copies go in `releases/android/`. Signing reads `../android-signing/keystore.properties` (next to this repo, never committed), or the file named by `PHOTOMARK_KEYSTORE_PROPERTIES`. Keep a backup of that keystore: updates only install over an existing copy when they are signed with the same key.

`npm run dev -- --open '/?mobile'` shows the phone layout in a browser.

`npm run dev` runs the editor in a plain browser (no native menu, clipboard plugin or file dialogs) for quick UI work.

## Shortcuts

| Key | Tool | Key | Action |
|---|---|---|---|
| S | Rectangular selection | ⌘A | Select all (pixels; objects with Move objects) |
| F | Free-form selection | ⇧⌘I | Invert selection |
| G | Fill with colour | ⌘C / ⌘X | Copy / cut selection |
| Q | Eraser (paints Colour 2) | ⌘V | Paste into the image as a selection |
| I | Colour picker (right-click → Colour 2) | ⇧⌘X | Crop to selection |
| V | Move objects | ⌘O | Open |
| C | Crop (Enter applies, Esc cancels) | ⌥⌘V | New image from clipboard |
| A | Arrow | ⌘S / ⇧⌘S | Save / Export as |
| L | Line | ⇧⌘C | Copy result |
| R | Rectangle | ⌘Z / ⇧⌘Z | Undo / Redo |
| E | Ellipse | ⌘D | Duplicate |
| T | Text | ⌘] / ⌘[ | Bring forward / Send backward |
| P | Pen | ⌫ | Delete selection |
| H | Highlighter | Arrows / ⇧Arrows | Nudge 1 / 10 px |
| N | Step number | ⌘0 / ⌘1 | Fit / 100 % |
| K | Callout | ⌘+ / ⌘− | Zoom |
| B | Blur | ⌥⌘L / ⌥⌘R | Rotate left / right |
| X | Pixelate | ⌥⌘I | Resize image |
| D | Redact | Space+drag | Pan |
| Y | Pencil | ⌘N | New blank image |
| U | Shape (last one from the Shapes gallery) | ⇧⌘B | Remove background |
| Z | Magnifier (⌥/right-click zooms out) | ⌘G / ⌘R | Gridlines / Rulers |
| W | Magic wand | Esc | Clear the wand selection |
| M | Transparency eraser | [ / ] | Transparency eraser size |
| O | Fill in form (tick, cross, dot, date, text, signature) | ⇧⌘A | Adjust (brightness, contrast…) |
| | | ⌥⌘C | Canvas size |
| | | ⌥⇧⌘B | AI cut-out |

Selections work like Microsoft Paint: drag inside a selection to move it (⌥-drag moves a copy), drag its handles to stretch or rotate the selected pixels (hold ⇧ on a corner handle to keep the proportions), ⌫ fills it with the background colour (Colour 2), Esc / Enter / clicking outside places it. With a selection active, Rotate and Flip apply to the selection. *Transparent selection* (Selection menu, or the options bar while a selection tool is active) leaves background-coloured pixels out when moving or pasting; near matches count too, so off-white scans and JPEGs key out cleanly. With it off, *Background* in the options bar changes the background colour of the selected area (the main colour along its edges).

### Transparency

Ported from Toolify's Image Preparer:

- **Remove background** (Transparency group, or Image → Remove Background) detects the background colour from the image's edges and flood-fills it from the border, so enclosed areas of the same colour are kept. *Tolerance* (1–160) and *Feather* (0–24 px) in the options bar rebuild the cut live. Rebuilding replaces wand and eraser edits, as in Image Preparer. *Remove Colour 2 instead* uses your background colour rather than the detected one.
- **Magic wand** (W): click to select connected similar colour, ⌥-click to subtract, ⌫ makes the selection transparent.
- **Transparency eraser** (M): drag to erase to transparency, with size, hardness and a round or square tip. *Restore* (or ⌥-drag) brings pixels back.
- Edge pixels are decontaminated so the old background doesn't tint them. Transparent areas show a checkerboard. *Output background* chooses between a transparent PNG/WebP and a Colour 2 fill. JPEG always gets a fill.
- **AI cut-out** (Transparency menu, Image → AI Cut-out, or the phone's Image tab) keeps the main subject and removes everything else, on busy backgrounds too. It runs the small U²-Net model (`public/models/u2netp.onnx`, 4.6 MB) through onnxruntime-web on the device: no account, no internet, the photo never leaves the machine. Touch it up with the transparency eraser.

### Adjust, canvas size, form filling and export size

- **Adjust** (Image group): exposure, brightness, contrast, highlights, shadows, saturation, vibrance, warmth, tint and sharpness. The panel stays beside the image; double-click a slider to reset it. Adjustments are non-destructive and applied to the full-resolution original on export.
- **Canvas size**: add space around the image on all sides, per side (left, right, top, bottom), or to a new total size with an anchor. Fill the new area with white, Colour 2, transparency, or *Smart fill*, which stretches and blurs the image's edges outward. Negative numbers trim. The dialog always shows the original image size.
- **Fill in form** (O): tap to place a tick, cross, dot or today's date centred on the box, type text, or stamp your signature (drawn once, kept on the device). Colour, font and size follow the Text style.
- **Export** can save smaller copies: full size, 75 %, 50 %, 25 % or a custom width.
- AI *generative expand* (inventing new picture content around the photo) is not included: it needs a cloud image model, an API key and an upload of the photo.

### Text

- With the Text tool (T), click to type there, or drag to make a text box of that size (text wraps inside it and the box grows when needed). A click outside, Esc or ⌘↩ finishes.
- Point at existing text to see its nodes. On a text box every node resizes the box (Shift on a corner also scales the letters); on free text the corners scale the letters and the side nodes turn it into a box. Drag the text itself to move it, click it to edit.
- Highlight letters and use the options bar or Colour 1 to style just those; with nothing highlighted, the style applies to what you type next. ⌘B / ⌘I / ⌘U work too.
- **Aa Bb** changes the highlighted text (or all of it) to Proper Case, or from its menu to Sentence case, with the first letters in bold and the rest normal. Words in capitals such as PDF are kept.

### Image Preparer

The Image Preparer button next to the View menu (also in the Mac's File menu) opens Image Preparer in its own window, on Mac and Linux. Its code is a copy of the Image-Preparer repo in `src/image-preparer/`; don't edit it there. To bring in a newer version:

```bash
npm run sync:image-preparer
```

Its native commands are in `src-tauri/src/image_preparer.rs`. AI Assist is optional and online; its settings are kept in `image-preparer-settings.json` in PhotoMark's config folder.

Shift snaps lines and arrows to 45°, makes rectangles square and ellipses round, and makes the highlighter draw a straight line.

## About page

File → About PhotoMark (the PhotoMark menu on macOS, the side menu on the phone) opens the About page shared by all of Hardus's apps. It comes from AboutKit (`../../AboutKit`, i.e. `/Users/hardusb/Documents/Coding Projects/AboutKit`), copied into `public/aboutkit/` with its data bundle; don't edit that folder. This app's own part (changelog, libraries and licences) is `about-page.json`; the MIT licence texts are in `licenses/third-party.txt`; `about-app.json` and `about-icon.png` are how PhotoMark appears in the other apps' lists. Links open through the `open_url` command (desktop) or `PhotoMarkAndroid.openUrl` (Android). Before each release, update the changelog in `about-page.json` and run:

```bash
python3 -I "/Users/hardusb/Documents/Coding Projects/AboutKit/tools/aboutkit.py" sync
```

## How it works

- `src/doc/` holds the document model, the zustand store and the undo history (snapshots of transforms, annotations, the transparency mask and the output matte).
- Transparency is an alpha mask at preview resolution (`src/canvas/transparency.ts`). On export it is scaled up with smoothing onto the full-resolution original and decontaminated (`maskedOriginal`).
- Annotations are stored in original-image pixels. The screen draws a ≤2560 px preview copy; export re-renders from the original.
- Pixel edits never touch the original either: `src/canvas/pixels.ts` renders what is visible under a selection at full resolution and stores it as a `patch` (bitmap) annotation; deleting or moving leaves an `area` annotation in the background colour.
- `src/io/export.ts` clones the live Konva content, swaps in the full-resolution original and re-processes blur/pixelate regions from original pixels (`src/canvas/effects.ts`), so hidden content is never in the output.
- `src-tauri/src/lib.rs` defines the native menu and three raw-bytes commands: clipboard image read/write and PNG→WebP (WKWebView can't encode WebP).
