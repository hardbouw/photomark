import type React from 'react';
import type { BrushKind, ShapeKind } from '../doc/model';
import { traceShape } from '../canvas/shapes';

/** 20×20 line icons in the spirit of Windows 11 Paint (outline in text colour, accents in --accent-icon). */
const svg = (children: React.ReactNode, size = 20) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.3"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);
const A = 'var(--accent-icon)';

export const Icon = {
  paste: svg(<>
    <rect x="4" y="3.5" width="12" height="14" rx="1.5" />
    <rect x="7" y="2" width="6" height="3" rx="1" fill="var(--panel)" />
    <path d="M7 9h6M7 12h6M7 15h3.5" stroke={A} />
  </>),
  cut: svg(<>
    <circle cx="6" cy="14.5" r="2.5" /><circle cx="14" cy="14.5" r="2.5" />
    <path d="M7.6 12.6 14 3M12.4 12.6 6 3" stroke={A} />
  </>),
  copy: svg(<>
    <rect x="6.5" y="6.5" width="10" height="11" rx="1.5" />
    <path d="M4 13V4.5A1.5 1.5 0 0 1 5.5 3H13" />
  </>),
  select: svg(<rect x="3" y="4" width="14" height="12" strokeDasharray="2.2 1.8" />),
  freeSelect: svg(<path d="M5 4c5-2.5 12 0 10.5 5-1 3 1.5 6.5-4 6.5S1.5 13 3.5 9C4.3 7.4 2.5 5.5 5 4Z" strokeDasharray="2.2 1.8" />),
  crop: svg(<path d="M6 2v12h12M2 6h12v12" />),
  resize: svg(<>
    <rect x="2.5" y="8.5" width="9" height="9" rx="1" />
    <path d="M10 3.5h6.5V10M16.5 3.5 11 9" stroke={A} />
  </>),
  rotate: svg(<>
    <path d="M4 16.5h11.5a1 1 0 0 0 1-1V10" />
    <path d="M4 16.5V12l7.5-7.5" stroke={A} />
    <path d="M3.5 7A6 6 0 0 1 13 3.5l1.5 1.5M14.5 2v3h-3" />
  </>),
  rotateLeft: svg(<><path d="M4.5 9A6 6 0 1 1 6 14.2" /><path d="M2.5 6v3.5H6" stroke={A} /></>),
  rotateRight: svg(<><path d="M15.5 9A6 6 0 1 0 14 14.2" /><path d="M17.5 6v3.5H14" stroke={A} /></>),
  rotate180: svg(<><path d="M4 10a6 6 0 1 1 6 6" /><path d="M4 6v4h4" stroke={A} /></>),
  flip: svg(<>
    <path d="M10 2v16" strokeDasharray="1.6 1.6" />
    <path d="M8 4 3 15h5Z" fill={A} stroke={A} />
    <path d="M12 4l5 11h-5Z" />
  </>),
  flipH: svg(<><path d="M10 2v16" strokeDasharray="1.6 1.6" /><path d="M8 5 3 15h5Z" fill={A} stroke={A} /><path d="M12 5l5 10h-5Z" /></>),
  flipV: svg(<><path d="M2 10h16" strokeDasharray="1.6 1.6" /><path d="M5 8 15 3v5Z" fill={A} stroke={A} /><path d="M5 12l10 5v-5Z" /></>),
  pencil: svg(<>
    <path d="M3 17l1-4L13.5 3.5a1.8 1.8 0 0 1 2.5 0l.5.5a1.8 1.8 0 0 1 0 2.5L7 16Z" fill="#f6c343" stroke="currentColor" />
    <path d="M3 17l1-4 3 3Z" fill="currentColor" />
    <path d="M12 5l3 3" />
  </>),
  bucket: svg(<>
    <path d="M3.5 9 9 3.5l6 6-5.5 5.5a1.5 1.5 0 0 1-2 0l-4-4a1.5 1.5 0 0 1 0-2Z" />
    <path d="M3.5 9.5h11" />
    <path d="M16.5 12s-1.8 2.3-1.8 3.4a1.8 1.8 0 0 0 3.6 0c0-1.1-1.8-3.4-1.8-3.4Z" fill={A} stroke={A} />
  </>),
  text: svg(<path d="M4 17 10 3l6 14M6.3 12h7.4" strokeWidth="1.5" />),
  eraser: svg(<>
    <path d="M7.5 17 3 12.5a1.5 1.5 0 0 1 0-2l7-7a1.5 1.5 0 0 1 2 0l5 5a1.5 1.5 0 0 1 0 2L10 17Z" fill="#f4a7b9" />
    <path d="M6 7l7 7M7.5 17H17" />
  </>),
  picker: svg(<>
    <path d="M12 3.5a2 2 0 0 1 3 0l1.5 1.5a2 2 0 0 1 0 3L15 9.5 10.5 5Z" fill={A} stroke={A} />
    <path d="M11.5 6 4 13.5 3 17l3.5-1L14 8.5" />
  </>),
  magnifier: svg(<><circle cx="8.5" cy="8.5" r="5.5" /><path d="M12.5 12.5 17 17M6 8.5h5M8.5 6v5" /></>),
  brush: svg(<>
    <path d="M7 3h6v5.5a3 3 0 0 1-6 0Z" fill="#c9cfd6" />
    <path d="M8.5 11.5v4a1.5 1.5 0 0 0 3 0v-4" fill="currentColor" />
    <path d="M7 6h6" />
  </>),
  shapes: svg(<><circle cx="7.5" cy="7.5" r="4.5" stroke={A} /><rect x="8" y="8" width="9" height="9" rx="1.5" fill="var(--panel)" /></>),
  size: svg(<><path d="M3 5h14" strokeWidth="1" /><path d="M3 9.5h14" strokeWidth="2" /><path d="M3 15h14" strokeWidth="3.2" /></>),
  move: svg(<path d="M5 3v12.5l3.3-3.2 2.4 5 2-.9-2.3-5H15Z" fill="currentColor" strokeLinejoin="round" />),
  step: svg(<><circle cx="10" cy="10" r="7" fill={A} stroke={A} /><path d="M9 7.5 10.5 6.5V14" stroke="#fff" strokeWidth="1.6" /></>),
  callout: svg(<path d="M3 4.5A1.5 1.5 0 0 1 4.5 3h11A1.5 1.5 0 0 1 17 4.5v7a1.5 1.5 0 0 1-1.5 1.5H9l-4 4v-4h-.5A1.5 1.5 0 0 1 3 11.5Z" />),
  blur: svg(<><circle cx="10" cy="10" r="7" strokeDasharray="2 2" /><circle cx="10" cy="10" r="3" fill={A} stroke="none" opacity="0.6" /></>),
  pixelate: svg(<>
    <rect x="3" y="3" width="14" height="14" rx="1" />
    <path d="M3 3h4.7v4.7H3zM12.3 3H17v4.7h-4.7zM7.7 7.7h4.6v4.6H7.7zM3 12.3h4.7V17H3zM12.3 12.3H17V17h-4.7z" fill={A} stroke="none" opacity="0.7" />
  </>),
  redact: svg(<><rect x="3" y="6" width="14" height="8" rx="1" fill="currentColor" /></>),
  highlighter: svg(<>
    <path d="M6 12 13 5l2.5 2.5-7 7Z" fill="#ffe14d" />
    <path d="M6 12l-1.5 4 4-1.5M11.5 6.5l2.5 2.5" />
    <path d="M3 18h7" stroke="#e6c200" strokeWidth="2.4" />
  </>),
  arrow: svg(<><path d="M4 16 16 4M9 4h7v7" /></>),
  line: svg(<path d="M4 16 16 4" />),
  rect: svg(<rect x="3" y="5" width="14" height="10" rx="0.5" />),
  roundRect: svg(<rect x="3" y="5" width="14" height="10" rx="3" />),
  ellipse: svg(<ellipse cx="10" cy="10" rx="7" ry="5.2" />),
  transparent: svg(<>
    <rect x="3" y="3" width="14" height="14" strokeDasharray="2.2 1.8" />
    <path d="M6 6h4v4H6zM10 10h4v4h-4z" fill="currentColor" stroke="none" opacity="0.55" />
  </>),
  imagePreparer: svg(<>
    <rect x="2.5" y="3.5" width="12" height="13" rx="1.5" />
    <path d="m3 14 3.5-4 2.5 2.5 2-2 3.5 3.5" />
    <circle cx="6.5" cy="7" r="1.2" fill={A} stroke={A} />
    <path d="M16.5 2v5M14 4.5h5" stroke={A} strokeWidth="1.6" />
  </>),
  removeBg: svg(<>
    <rect x="2.5" y="2.5" width="15" height="15" rx="1" strokeDasharray="2 1.7" />
    <path d="M5 5h3v3H5zM11 5h3v3h-3zM8 8h3v3H8zM5 11h3v3H5zM11 11h3v3h-3z" fill="currentColor" stroke="none" opacity="0.22" />
    <path d="M7 16c0-3 1.3-5 3-5s3 2 3 5" fill={A} stroke={A} />
    <circle cx="10" cy="7.5" r="2.2" fill={A} stroke={A} />
  </>),
  wand: svg(<>
    <path d="M3.5 16.5 12 8" strokeWidth="1.8" />
    <path d="M12 8l1.5-1.5" stroke={A} strokeWidth="1.8" />
    <path d="M14.5 2.5v2.5M17.5 5.5H15M16.6 3.4l-1.4 1.4M12.6 3.4l.9.9M16.6 7.6l-.9-.9" stroke={A} />
  </>),
  maskEraser: svg(<>
    <rect x="2.5" y="11" width="8" height="6.5" strokeDasharray="1.6 1.4" />
    <path d="M7 13.5 13.5 4l4 3-6.5 9.5Z" fill="var(--panel)" />
    <path d="M7 13.5 9.6 9.7l4 3-2.6 3.8Z" fill={A} stroke={A} />
  </>),
  save: svg(<>
    <path d="M4 3h9.5L17 6.5V16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z" />
    <path d="M6.5 3v4h6V3M6 17v-5.5h8V17" />
  </>),
  undo: svg(<><path d="M5 8h7.5a4 4 0 0 1 0 8H8" /><path d="M8 4.5 4.5 8 8 11.5" /></>),
  redo: svg(<><path d="M15 8H7.5a4 4 0 0 0 0 8H12" /><path d="M12 4.5 15.5 8 12 11.5" /></>),
  chevron: svg(<path d="M6 8l4 4 4-4" />, 12),
  selectAll: svg(<><rect x="3" y="3" width="14" height="14" strokeDasharray="2.2 1.8" /><rect x="6" y="6" width="8" height="8" fill={A} stroke="none" opacity="0.5" /></>),
  invert: svg(<><rect x="3" y="3" width="14" height="14" fill={A} stroke="none" opacity="0.45" /><rect x="7" y="7" width="6" height="6" fill="var(--panel)" strokeDasharray="1.8 1.5" /></>),
  trash: svg(<><path d="M4 5.5h12M8 5.5V4h4v1.5M5.5 5.5l.8 11h7.4l.8-11" /></>),
  check: svg(<path d="M4.5 10.5 8 14l7.5-8" strokeWidth="1.6" />),
  bold: svg(<path d="M6 4h5a3 3 0 0 1 0 6H6Zm0 6h5.8a3 3 0 0 1 0 6H6Z" strokeWidth="1.8" />),
  italic: svg(<path d="M9 4h6M5 16h6M12 4 8 16" strokeWidth="1.5" />),
  underline: svg(<path d="M6 3.5v6a4 4 0 0 0 8 0v-6M5 17h10" strokeWidth="1.5" />),
  strike: svg(<path d="M14 6c-.6-1.5-2-2.5-4-2.5-2.5 0-4 1.3-4 3 0 3.5 8 2.5 8 6.5 0 1.7-1.6 3.5-4 3.5-2.2 0-3.6-1-4.2-2.5M3.5 10h13" strokeWidth="1.4" />),
  alignLeft: svg(<path d="M3 5h14M3 9h9M3 13h14M3 17h9" />),
  alignCenter: svg(<path d="M3 5h14M5.5 9h9M3 13h14M5.5 17h9" />),
  alignRight: svg(<path d="M3 5h14M8 9h9M3 13h14M8 17h9" />),
  pointer: svg(<path d="M5 3v12.5l3.3-3.2 2.4 5 2-.9-2.3-5H15Z" strokeLinejoin="round" />, 14),
  selSize: svg(<rect x="3" y="4" width="14" height="12" strokeDasharray="2.2 1.8" />, 14),
  canvasSize: svg(<><path d="M5 2v13h13" /><path d="M2 5h13v13" /></>, 14),
  minus: svg(<path d="M5 10h10" />, 14),
  plus: svg(<path d="M5 10h10M10 5v10" />, 14),
  rainbow: <span className="rainbow" aria-hidden><span className="rainbow-plus">+</span></span>,
  adjust: svg(<>
    <path d="M3 5h14M3 10h14M3 15h14" />
    <circle cx="7" cy="5" r="1.8" fill="var(--panel)" stroke={A} />
    <circle cx="13" cy="10" r="1.8" fill="var(--panel)" stroke={A} />
    <circle cx="9" cy="15" r="1.8" fill="var(--panel)" stroke={A} />
  </>),
  canvasGrow: svg(<>
    <rect x="2.5" y="2.5" width="15" height="15" rx="1" strokeDasharray="2 1.7" />
    <rect x="6" y="6" width="8" height="8" fill={A} stroke={A} opacity="0.5" />
    <path d="M10 2.5V5M10 15v2.5M2.5 10H5M15 10h2.5" stroke={A} />
  </>),
  aiCutout: svg(<>
    <rect x="2.5" y="2.5" width="15" height="15" rx="1" strokeDasharray="2 1.7" />
    <path d="M6 16c0-3 1.6-5 3.5-5s3.5 2 3.5 5" fill={A} stroke={A} />
    <circle cx="9.5" cy="7.5" r="2.2" fill={A} stroke={A} />
    <path d="M15.5 2.8v2.4M14.3 4h2.4" stroke={A} strokeWidth="1.1" />
  </>),
  form: svg(<>
    <rect x="2.5" y="3" width="6" height="6" rx="1" />
    <path d="M3.8 6.1l1.4 1.4 2.4-3" stroke={A} strokeWidth="1.6" />
    <path d="M11 6h6.5" />
    <rect x="2.5" y="11.5" width="6" height="6" rx="1" />
    <path d="M11 14.5h6.5" />
  </>),
};

/** An SVG path string recorded from the same tracing code the canvas uses. */
function shapeD(kind: ShapeKind, w: number, h: number): string {
  const d: string[] = [];
  const f = (n: number) => n.toFixed(2);
  const rec = {
    beginPath: () => {},
    moveTo: (x: number, y: number) => d.push(`M${f(x)} ${f(y)}`),
    lineTo: (x: number, y: number) => d.push(`L${f(x)} ${f(y)}`),
    bezierCurveTo: (a: number, b: number, c: number, e: number, x: number, y: number) =>
      d.push(`C${f(a)} ${f(b)} ${f(c)} ${f(e)} ${f(x)} ${f(y)}`),
    quadraticCurveTo: (a: number, b: number, x: number, y: number) => d.push(`Q${f(a)} ${f(b)} ${f(x)} ${f(y)}`),
    closePath: () => d.push('Z'),
  };
  traceShape(rec as unknown as CanvasRenderingContext2D, kind, w, h);
  return d.join('');
}

export function shapeIcon(kind: ShapeKind, size = 20) {
  return svg(<g transform="translate(3 3)"><path d={shapeD(kind, 14, 14)} /></g>, size);
}

export function brushIcon(kind: BrushKind | 'marker') {
  const stroke = (w: number, extra?: React.SVGProps<SVGPathElement>) => (
    <path d="M3 14c3-6 5 2 8-3s4-4 6-5" strokeWidth={w} {...extra} />
  );
  switch (kind) {
    case 'calligraphy':
      return svg(<path d="M3 15 6 12 9 9.5 12 8l3-2 2 0-1 1.5-3 2.5L10 12 7 14Z" fill="currentColor" stroke="none" />);
    case 'calligraphy2':
      return svg(<path d="M3 8 6 9l3 2 3 1.5 3 1.5 2 0-1-1.5-3-1.5-3-2L7 7Z" fill="currentColor" stroke="none" />);
    case 'airbrush':
      return svg(<g fill="currentColor" stroke="none">
        {[[5, 13], [6, 11], [7, 14], [8, 12], [9, 10], [10, 12], [11, 9], [12, 11], [13, 8], [14, 10], [15, 7], [16, 9], [7.5, 10], [12.5, 13], [15.5, 11]]
          .map(([x, y], i) => <circle key={i} cx={x} cy={y} r="0.7" />)}
      </g>);
    case 'crayon':
      return svg(<>{stroke(2.4, { opacity: 0.5 })}{stroke(1, { strokeDasharray: '1.2 0.8', transform: 'translate(0 1)' })}</>);
    case 'pencil':
      return svg(stroke(1));
    case 'marker':
      return svg(stroke(4.5, { stroke: '#ffd400', opacity: 0.8, strokeLinecap: 'butt' }));
    default:
      return svg(stroke(2.4));
  }
}
