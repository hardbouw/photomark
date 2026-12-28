# PhotoMark

Edit and annotate photos and screenshots on macOS, Windows, Fedora and Android, without ever changing the original.

## Description
PhotoMark is a photo editing and annotation app built with Tauri 2, React and Konva. You paste, drop or open an image, then crop, rotate, resize, draw, annotate, blur or redact parts of it, remove the background and export the result. All edits are stored as data and applied to the full-resolution original on export, so the original is never modified. The desktop window is laid out like Windows 11 Paint, and Android gets the same editor with a phone layout.

## Download
The [latest release](https://github.com/hardbouw/photomark/releases/latest) is 0.3.2, for macOS, Windows, Fedora and Android:

| Platform | Download |
|---|---|
| macOS (Apple silicon) | [PhotoMark-0.3.2-mac-arm64.dmg](https://github.com/hardbouw/photomark/releases/download/v0.3.2/PhotoMark-0.3.2-mac-arm64.dmg) (12 MB) |
| Windows 10 or 11 (x64) | [PhotoMark-0.3.2-windows-x64-setup.exe](https://github.com/hardbouw/photomark/releases/download/v0.3.2/PhotoMark-0.3.2-windows-x64-setup.exe) (11 MB) |
| Fedora (x86_64) | [PhotoMark-0.3.2-1.x86_64.rpm](https://github.com/hardbouw/photomark/releases/download/v0.3.2/PhotoMark-0.3.2-1.x86_64.rpm) (13 MB) |
| Android | [PhotoMark-0.3.2.apk](https://github.com/hardbouw/photomark/releases/download/v0.3.2/PhotoMark-0.3.2.apk) (25 MB) |

The Mac app is not notarised, so macOS blocks it the first time. Open it once, then go to **System Settings → Privacy & Security** and choose **Open Anyway** (on macOS 14 and older, right-click the app and choose **Open**).

The Windows installer needs no administrator rights. It is not signed, so SmartScreen may warn the first time: choose **More info**, then **Run anyway**.

## Features
- **Open and paste:** paste (⌘V, or Ctrl+V on Windows and Linux), drop or open an image, create a blank image (⌘N), or start a new image from the clipboard.
- **Image:** crop, rotate, flip, resize, and canvas size (add or trim space per side, or to a new total size with an anchor; fill with white, Colour 2, transparency or a smart fill that stretches and blurs the edges outward).
- **Draw and annotate:** pen, pencil, highlighter, line, arrow, rectangle, ellipse, a shapes gallery, text, numbered steps and callouts.
- **Text:** click to type, or drag a text box of that size. Point at text to see its nodes and resize it. Highlight letters to style just those; **Aa Bb** turns them into Proper or Sentence case with the first letters bold.
- **Redact:** blur, pixelate and redact regions. Export re-processes these from the original pixels, so hidden content is never in the output.
- **Selections:** rectangular, free-form and magic wand selections that move, stretch, rotate, copy and cut like Microsoft Paint, with a transparent-selection option. With it off, *Background* changes the background colour of the selected area.
- **Transparency:** remove background (tolerance and feather), transparency eraser with restore, and an AI cut-out that runs the small U²-Net model on the device through onnxruntime-web (no account, no internet, the photo never leaves the machine).
- **Adjust:** exposure, brightness, contrast, highlights, shadows, saturation, vibrance, warmth, tint and sharpness, applied non-destructively.
- **Fill in form:** place a tick, cross, dot, today's date or text, or stamp a signature you draw once and keep on the device.
- **Image Preparer (Mac, Windows and Linux):** the button next to View opens it in its own window: remove a background, position the subject and export a PNG of an exact size. AI Assist there is optional and online.
- **Projects:** save your work as a `.photomark` project (⌥⌘S) and open it later with every object still selectable, movable and editable. On the Mac, double-click a project in Finder to open it. A project contains the whole original, also under redactions, so share an exported image instead. The file is a ZIP with JSON and PNGs: see [the format](docs/project-format.md).
- **Export:** save at full size, 75 %, 50 %, 25 % or a custom width, or copy the result to the clipboard (⇧⌘C). The editor also has rulers, gridlines, a colour picker, undo/redo and a zoom slider.
- **Android:** tool tabs at the bottom, an options sheet, pinch to zoom and pan, hideable top and bottom bars, and Save to gallery (`Pictures/PhotoMark`) and Share instead of file dialogs and the clipboard.

## Screenshots
**Desktop**

![Annotating a photo with numbered steps](docs/screenshots/desktop-editor.png)

**Android**

<img src="docs/screenshots/android-editor.png" alt="Drawing on a photo on Android" width="270">

## Project structure
```
photomark/
├── src/                 # React + TypeScript editor
│   ├── doc/             # Document model, zustand store, undo history
│   ├── canvas/          # Konva stage, transparency, effects, adjust, AI cut-out
│   ├── tools/           # Tool definitions and form filling
│   ├── ui/              # Ribbon, options bar, dialogs, status bar
│   │   └── mobile/      # Phone layout
│   ├── io/              # Import, export, project files and native/mobile bridges
│   └── image-preparer/  # Copy of the Image-Preparer repo (don't edit here)
├── src-tauri/           # Tauri 2 (Rust) shell
│   ├── src/lib.rs       # Native menu, clipboard image and PNG-to-WebP commands
│   ├── src/image_preparer.rs  # Image Preparer window and its native commands
│   ├── tauri.conf.json  # App config (macOS 13+ and Android 10+ minimums)
│   ├── tauri.macos.conf.json  # Mac only: the .photomark file type
│   └── gen/android/     # Generated Android Gradle project
├── public/models/       # u2netp.onnx model for AI cut-out
├── scripts/             # make-dmg.sh, build-fedora.sh
├── releases/            # Built apps for each platform
├── tests/acceptance/    # Headless and Android acceptance tests
└── CLAUDE.md            # Project workflow notes
```

## Tech stack
- Tauri 2 (Rust, edition 2024) with the dialog, fs and clipboard-manager plugins
- React 19, TypeScript 6, Vite 8
- Konva 10 with react-konva 19 for the canvas
- zustand 5 for state
- onnxruntime-web (U²-Net small model) for AI cut-out
- exifr for image metadata
- Rust `image` crate (PNG and WebP) for native encoding

## Build & run locally
Prerequisites: Node.js with npm, and Rust. On macOS, Rust comes from Homebrew's `rustup`, which is not on PATH by default:

```bash
echo 'export PATH="$(brew --prefix rustup)/bin:$PATH"' >> ~/.zshrc
```

Install dependencies and run the desktop app:

```bash
npm install
npm run tauri dev
```

Run the editor in a plain browser (no native menu, clipboard plugin or file dialogs), for quick UI work:

```bash
npm run dev
npm run dev -- --open '/?mobile'   # phone layout in a browser
```

Build the macOS app and a drag-to-Applications `.dmg` (written to `src-tauri/target/release/bundle/dmg/`):

```bash
npm run dmg
npm run install-app   # same, then installs into /Applications (quit PhotoMark first)
```

Build the Fedora x86_64 `.rpm` in a Fedora container (needs Docker; output goes to `releases/fedora/`):

```bash
npm run build:fedora
```

Build the Windows installer on a Windows PC with Rust, Node.js and the Visual Studio C++ build tools:

```powershell
npx tauri build --target x86_64-pc-windows-msvc --bundles nsis
```

Build the Android APKs. This needs Android Studio's SDK and NDK and the Rust Android targets (`rustup target add aarch64-linux-android armv7-linux-androideabi`):

```bash
NDK_HOME="$ANDROID_HOME/ndk/<version>" npx tauri android build --apk --target aarch64 --target armv7   # needs the Android NDK and the release key (not run for this README)
```

Bring in a newer Image Preparer from its own repo (`../../Image-Preparer`, or pass another path):

```bash
npm run sync:image-preparer
```

Acceptance tests:

```bash
npm run test:at        # needs the dev server running (npm run dev)
npm run test:android   # needs a connected phone or emulator
```

Android signing: the release key is never in the repo. `src-tauri/gen/android/app/build.gradle.kts` reads a `keystore.properties` file (keys `storeFile`, `storePassword`, `keyAlias`, `keyPassword`) from an `android-signing/` folder next to the repo, or from the file named by the `PHOTOMARK_KEYSTORE_PROPERTIES` environment variable. Keep a backup of the keystore: updates only install over an existing copy when signed with the same key.

## Deployment notes
- **macOS:** the app is ad-hoc signed, not notarised. A downloaded copy must be allowed once under System Settings → Privacy & Security (macOS 14 and older: right-click, then Open).
- **Fedora:** install the RPM with `sudo dnf install ./PhotoMark-*.x86_64.rpm`. It is built on Fedora 43 so it also installs on newer releases. On Apple silicon the build container is emulated, so the first build is slow.
- **Android:** sideload the APK from `releases/android/`. It needs Android 10 or newer.

## About
PhotoMark is a free app by Hardus Bouwer.

- **Support my work:** a small gift keeps these apps free. Pay any amount with PayShap (ShapID `0723755590@fnb`), or e-mail for bank details.
- **Get in touch:** [apps@hbit.co.za](mailto:apps@hbit.co.za) · [hbit.co.za](https://hbit.co.za). Questions, ideas or a bug? No sign-up, it goes straight to me.
- **Built with Claude:** designed and directed by Hardus Bouwer; the code was written with Claude Code by Anthropic.
- **More apps:** Free: [Disk Scout](https://github.com/hardbouw/diskscout), [DroidDeck](https://github.com/hardbouw/droiddeck), [Photo Measure](https://github.com/hardbouw/photo-measure), [ImagePrinter](https://github.com/hardbouw/ImagePrinter), [PhotoMark](https://github.com/hardbouw/photomark), [ReaderDeck](https://github.com/hardbouw/readerdeck), [Sonoff Dashboard](https://github.com/hardbouw/sonoff-dashboard), [ScanDeck](https://github.com/hardbouw/scandeck), [CodeDeck](https://github.com/hardbouw/codedeck), [SpeedDeck](https://github.com/hardbouw/speeddeck), [Keyboard Cleaner](https://github.com/hardbouw/keyboard-cleaner), WatchDesk, YoutubeDeck. For businesses: ServiceDeck, Toolify, MailDeck.
- **Need a custom app?** [E-mail me](mailto:apps@hbit.co.za?subject=I%20need%20a%20custom%20app).
- **Changelog:** in the app's About page (`about-page.json`). Before a release, update it and run AboutKit's `aboutkit.py sync`; don't edit `public/aboutkit/`.

## Licence
[MIT](LICENSE). Third-party software it uses or includes keeps its own licences, listed on the app's About page, with texts in [licenses/](licenses/).

## Author
Hardus Bouwer ([hardbouw](https://github.com/hardbouw)).
