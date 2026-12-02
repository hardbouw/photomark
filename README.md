# PhotoMark

Personal macOS app for editing and annotating photos and screenshots (Tauri 2 + React + Konva).

Paste (⌘V), drop or open an image → crop / rotate / resize → annotate → blur, pixelate or redact → export or copy (⇧⌘C).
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
npm run tauri build
```

The `.dmg` lands in `src-tauri/target/release/bundle/dmg/`. It is unsigned: on first launch, right-click the app → Open.

`npm run dev` runs the editor in a plain browser (no native menu, clipboard plugin or file dialogs) for quick UI work.

## Shortcuts

| Key | Tool | Key | Action |
|---|---|---|---|
| V | Select | ⌘O | Open |
| C | Crop (Enter applies, Esc cancels) | ⌘V | Paste image |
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

Shift snaps lines and arrows to 45°, makes rectangles square and ellipses round, and makes the highlighter draw a straight line.

## How it works

- `src/doc/` holds the document model, the zustand store and the undo history (snapshots of transforms + annotations).
- Annotations are stored in original-image pixels. The screen draws a ≤2560 px preview copy; export re-renders from the original.
- `src/io/export.ts` clones the live Konva content, swaps in the full-resolution original and re-processes blur/pixelate regions from original pixels (`src/canvas/effects.ts`), so hidden content is never in the output.
- `src-tauri/src/lib.rs` defines the native menu and three raw-bytes commands: clipboard image read/write and PNG→WebP (WKWebView can't encode WebP).
