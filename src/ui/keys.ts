const platform = typeof navigator === 'undefined' ? '' : navigator.platform;
export const isMac = /Mac/.test(platform);
const isWindows = /Win/.test(platform);

/** Shortcuts are written the Mac way (⌘, ⇧, ⌥, ⌫); other systems get Ctrl, Shift, Alt and Delete. */
export const K = (s: string) =>
  isMac
    ? s
    : s.replace(/⇧⌘/g, 'Ctrl+Shift+').replace(/⌥(?=-| )/g, 'Alt').replace(/⌘/g, 'Ctrl+').replace(/⇧/g, 'Shift+').replace(/⌥/g, 'Alt+').replace(/⌫/g, 'Delete');

export const screenshotHint = isMac
  ? 'Take a screenshot to the clipboard with ⌃⇧⌘4, then paste it here'
  : isWindows
    ? 'Take a screenshot with Win+Shift+S, then paste it here'
    : 'Take a screenshot to the clipboard, then paste it here';
