import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { MobileApp } from "./ui/mobile/MobileApp";
import { isMobileLayout } from "./io/mobile";
import "./App.css";

const Root = isMobileLayout() ? MobileApp : App;

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>,
);

if (import.meta.env.DEV) {
  // Dev-only handle for debugging in the browser console.
  Promise.all([import('./doc/store'), import('./io/import'), import('./io/export'), import('./io/project')]).then(([store, imp, exp, project]) => {
    const testImage = async () => {
      const c = document.createElement('canvas');
      c.width = 3000;
      c.height = 2000;
      const x = c.getContext('2d')!;
      const g = x.createLinearGradient(0, 0, 3000, 2000);
      g.addColorStop(0, '#3a7bd5');
      g.addColorStop(1, '#f9d423');
      x.fillStyle = g;
      x.fillRect(0, 0, 3000, 2000);
      x.fillStyle = '#000';
      x.font = 'bold 120px sans-serif';
      x.fillText('SECRET 1234-5678', 200, 400);
      x.fillStyle = '#fff';
      x.fillRect(1800, 900, 800, 600);
      const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'));
      await imp.loadBlob(blob, 'test', null, true);
    };
    (window as unknown as Record<string, unknown>).__pm = {
      useStore: store.useStore, loadBlob: imp.loadBlob, renderOutput: exp.renderOutput, loadFile: imp.loadFile, project, testImage,
    };
  });
}
