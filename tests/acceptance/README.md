# PhotoMark acceptance tests

Browser-build acceptance tests. They drive the real UI (keyboard shortcuts, pointer drags on the canvas, dialog and tab buttons) and check the full-resolution export pixels through the dev-only `window.__pm` handle.

## Run

Start the dev server, then run the whole suite in headless Chrome (desktop, an 800 px window, and the phone layout):

```bash
npm run dev
```

```bash
npm run test:at
```

`ONLY=AT-31,M-01 npm run test:at` runs some tests, and several such runs can go side by side. It exits with code 1 if anything fails. Set `CHROME_PATH` if Chrome is not in the usual place.

To watch it in a browser instead, open http://localhost:1420/ and in the console run:

```js
const m = await import('/tests/acceptance/photomark-at.js'); console.table(await m.runAll());
```

For the phone layout, open http://localhost:1420/?mobile in a phone-sized window and run `m.runMobile()`. Keep that tab in front: background tabs throttle timers and animation frames, and the tests stall.

## Android app

End-to-end on the real APK in an emulator (default `emulator-5554`; it refuses a real phone because every test clears the app's data). It taps buttons by name through Android's accessibility tree, checks the screen, and pulls the images saved to `Pictures/PhotoMark` to check their pixels.

```bash
npm run test:android -- releases/android/PhotoMark-0.2.1.apk
```

Leave out the APK to test what is installed. `ONLY=A-05,A-10` runs some tests. A failing test leaves a screenshot path in the output.

| ID | Check |
|---|---|
| A-01 | Start screen: gallery, camera, blank image; installed version |
| A-02 | New blank image: white 1200×800, Untitled, nothing to undo |
| A-03, A-04 | Rectangle by drag; Undo and Redo buttons |
| A-05 | Save to gallery: full-size PNG with the drawing |
| A-06 | Redact covers a scribble completely in the saved file |
| A-07 | Blur softens a scribble in the saved file |
| A-08 | Number tool: three markers |
| A-09 | Rotate right: saved 800×1200 |
| A-10 | Crop: corner clear of the Back-gesture edge, drag, apply |
| A-11 | Hide and show the bars |
| A-12, A-13 | Drawing survives turning the phone and leaving the app |
| A-14 | Share opens the share sheet |
| A-15 | Open from gallery through the system photo picker, full size kept |
| A-16 | Back with unsaved changes warns, then closes the image; Back on the start screen leaves |
| A-17 | Back while cropping cancels the crop |
| A-18 | Back with no changes closes the image |

## Coverage

| ID | Check |
|---|---|
| AT-01 | Image opens at full resolution, fits the view, title and status bar are right |
| AT-02 | Tool shortcuts (R A E T B X D S C V N W) |
| AT-03 | Rectangle drawn, document marked edited, stroke in the export |
| AT-04 | Undo / redo, and undo back to the opened state is clean |
| AT-05 | Redact: the export area is one flat colour |
| AT-06 | Blur: text unreadable in the export |
| AT-07 | Pixelate: blocky export |
| AT-08 | Step numbers 1, 2, 3 |
| AT-09 | Text tool: place, type, finish |
| AT-10 | Duplicate (⌘D) and delete (⌫) |
| AT-11 | Crop (C, Enter) and undo |
| AT-12 | Rotate right, flip horizontal |
| AT-13 | Resize dialog, locked ratio |
| AT-14 | Canvas size +100 px, white fill |
| AT-15 | Adjust → Brightness |
| AT-16 | Pixel selection, ⌫ fills Colour 2 |
| AT-17 | Bucket fill stays inside the region |
| AT-18 | Remove background (⇧⌘B) |
| AT-19 | AI cut-out on the device |
| AT-20 | Export dialog: PNG at 50 % downloads a 1500×1000 file |
| AT-21 | Zoom 100 % / fit, gridlines, rulers |
| AT-22 | Original bitmap is never modified |
| AT-23 | Narrow window: nothing spills off-screen; ribbon arrows and the mouse wheel reach every group |
| AT-24 | Text tool: drag makes a text box; text wraps inside it |
| AT-25 | Text nodes on hover: resize the box, drag to move, undo |
| AT-26 | Letters styled one by one |
| AT-27 | Proper Case / Sentence case with bold first letters |
| AT-28 | Background colour of an opaque selection, one undo step |
| AT-29 | Image Preparer button next to View, and its window loads |
| AT-30 | Text tool: the empty field after a click can be resized, and its text stays |
| AT-31 | Project: all kinds of objects, crop, rotation, adjustments and transparency reopen the same, pixel for pixel |
| AT-32 | Project: a reopened object is clicked, dragged, restyled and retyped, and ⌘S saves the project |
| AT-33 | Project: exporting does not clear unsaved changes; undo to the saved state does |
| AT-34 | Project: the original file is kept byte for byte; damaged files are refused |
| M-01…M-08 | Phone: rectangle, redact, blur, numbers, rotate + undo, crop, remove bg, hide/show bars |

Not covered: the macOS menu, opening projects from Finder, native clipboard, file dialogs and WebP export (they need the installed Mac app), two-finger pinch zoom on Android (adb can't send multi-touch), and the Fedora package.
