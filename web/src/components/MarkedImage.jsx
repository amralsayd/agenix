import { useEffect, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { fileName } from '@domain/zip.js';
import { saveBlob } from '../lib/download.js';
import { fileUrl, useResources } from '../lib/resources.js';

function write(ctx, text, x, y, size, color) {
  ctx.font = `600 ${size}px "IBM Plex Sans Arabic", "IBM Plex Sans", sans-serif`;
  ctx.direction = 'rtl';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const { width, height } = ctx.canvas;
  const half = Math.min(ctx.measureText(text).width / 2 + size * 0.4, width / 2);
  const [cx, cy] = [Math.min(Math.max(x, half), width - half), Math.min(Math.max(y, size * 0.75), height - size * 0.75)];
  ctx.fillStyle = 'rgba(34, 37, 31, 0.82)';
  ctx.fillRect(cx - half, cy - size * 0.7, half * 2, size * 1.4);
  ctx.fillStyle = color;
  ctx.fillText(text, cx, cy, half * 2);
}

function paint(canvas, picture, { marks, shape, color, caption }) {
  const [W, H] = [picture.naturalWidth, picture.naturalHeight];
  Object.assign(canvas, { width: W, height: H });
  const ctx = canvas.getContext('2d');
  ctx.drawImage(picture, 0, 0);
  const size = Math.max(12, Math.round(Math.min(W, H) * 0.045));
  ctx.lineWidth = Math.max(2, size / 5);
  for (const m of marks) {
    const [x, y, w, h] = [m.x * W, m.y * H, m.w * W, m.h * H].map((n) => n / 100);
    ctx.strokeStyle = color;
    ctx.beginPath();
    if (shape === 'circle') ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    else if (shape !== 'none') ctx.rect(x, y, w, h);
    if (shape === 'fill') { ctx.globalAlpha = 0.4; ctx.fillStyle = color; ctx.fill(); ctx.globalAlpha = 1; }
    ctx.stroke();
  }
  // Names last, so no mark covers them.
  for (const m of marks) if (m.label) write(ctx, m.label, ((m.x + m.w / 2) * W) / 100, (shape === 'none' ? (m.y + m.h / 2) * H : m.y * H) / 100, size, color);
  if (caption) write(ctx, caption, W / 2, H - size * 1.2, Math.round(size * 1.3), color);
}

const loaded = (src) => new Promise((resolve, reject) => {
  const picture = new Image();
  picture.onload = () => resolve(picture);
  picture.onerror = () => reject(new Error('الصورة الأصلية حُذفت من ملفات المشروع، فلا يمكن تنزيل الصورة الناتجة.'));
  picture.src = src;
});
const ready = () => document.fonts.load('600 16px "IBM Plex Sans Arabic"', 'أ').catch(() => {});
const png = (canvas) => new Promise((resolve) => { canvas.toBlob(resolve, 'image/png'); });
/** The same picture without showing it, for downloads. */
export async function paintedPng(pid, output) {
  const [picture] = await Promise.all([loaded(fileUrl(pid, output.file.id)), ready()]);
  const canvas = document.createElement('canvas');
  paint(canvas, picture, output);
  return png(canvas);
}

/** The picture with its marks. It is painted here, so saving it gives exactly what is shown. */
export function MarkedImage({ output }) {
  const pid = useResources((s) => s.pid);
  const canvas = useRef(null);
  const [state, setState] = useState('loading');
  const { file, marks, caption } = output;
  useEffect(() => {
    let wanted = true;
    Promise.all([loaded(fileUrl(pid, file.id)), ready()]).then(([picture]) => { if (wanted) { paint(canvas.current, picture, output); setState('ready'); } }, () => wanted && setState('gone'));
    return () => { wanted = false; };
  }, [pid, JSON.stringify(output)]);
  const save = async () => saveBlob(await png(canvas.current), fileName(output.name, '.png'));
  if (state === 'gone') return <p className="note warn"><span>الصورة الأصلية «{file.name}» حُذفت من ملفات المشروع، فلا يمكن عرضها.</span></p>;
  const names = [...marks.map((m) => m.label), caption].filter(Boolean).join('، ');
  return (
    <figure className="marked">
      <canvas ref={canvas} role="img" aria-label={`${output.name}${names ? `: ${names}` : ''}`} data-state={state} />
      <button type="button" className="btn small" disabled={state !== 'ready'} onClick={save}><Icon name="download" /> تنزيل الصورة</button>
    </figure>
  );
}
