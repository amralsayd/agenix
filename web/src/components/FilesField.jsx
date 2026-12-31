import { useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { fileIcon, fileUrl, formatSize, useResources } from '../lib/resources.js';
import { attempt, IconButton } from '../lib/ui.jsx';

export function FileThumb({ file }) {
  const pid = useResources((s) => s.pid);
  return (
    <span className={`file-thumb ${file.kind}`}>
      {file.kind === 'image' ? <img src={fileUrl(pid, file.id)} alt="" loading="lazy" /> : <Icon name={fileIcon(file)} />}
    </span>
  );
}

const KINDS = { image: 'صورة', table: 'جدول', text: 'نص', other: 'لا يُقرأ محتواه' };
export function FileRow({ file, children }) {
  const pid = useResources((s) => s.pid);
  const rows = file.sheets?.reduce((sum, s) => sum + s.rowCount, 0);
  return (
    <li className="file-row">
      <FileThumb file={file} />
      <div>
        <a href={fileUrl(pid, file.id)} target="_blank" rel="noopener" dir="auto" title={file.name}>{file.name}</a>
        <small>{KINDS[file.kind]}{file.sheets ? `، عدد الصفوف ${rows}` : ''}، <bdi>{formatSize(file.size)}</bdi>{file.archive && <>، من <bdi>{file.archive}</bdi></>}</small>
      </div>
      {children}
    </li>
  );
}

const READS = { any: 'صور وCSV وExcel ونصوص وPDF وملفات ZIP', table: 'CSV أو Excel، أو ملف ZIP يحويه', image: 'صورة، أو ملف ZIP يحويها', text: 'ملف نصي، أو ملف ZIP يحويه' };
/** Drop area and button; hands over the stored files. */
export function Uploader({ onUploaded, multiple = true, accept = 'any' }) {
  const upload = useResources((s) => s.upload);
  const picker = useRef(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const send = async (files) => {
    if (!files.length || busy) return;
    setBusy(true);
    const saved = await attempt(() => upload(files));
    setBusy(false);
    if (saved) onUploaded(saved);
  };
  return (
    <div className={`dropzone ${over ? 'over' : ''}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); send([...e.dataTransfer.files]); }}>
      <input ref={picker} type="file" multiple={multiple} hidden onChange={(e) => { const files = [...e.target.files]; e.target.value = ''; send(files); }} />
      <span className="dropzone-icon"><Icon name={busy ? 'spinner' : 'file-arrow-up'} spin={busy} /></span>
      <p role="status">{busy ? 'جارٍ الرفع والقراءة…' : multiple ? 'اسحب الملفات إلى هنا' : 'اسحب الملف إلى هنا'}</p>
      <button type="button" className="btn" disabled={busy} onClick={() => picker.current.click()}>{multiple ? 'اختيار ملفات' : 'اختيار ملف'}</button>
      <p className="hint">{READS[accept]}. حتى 10MB للملف، و50MB لملف ZIP الذي تُستخرج ملفاته تلقائياً.</p>
    </div>
  );
}

/** Attached files: upload new ones or pick from the project. `onChange` receives an updater. */
export function FilesField({ fileIds, onChange, multiple, accept }) {
  const files = useResources((s) => s.files) ?? [];
  const loaded = useResources((s) => s.files !== null);
  const attached = fileIds.map((id) => files.find((f) => f.id === id) ?? { id, missing: true });
  const rest = files.filter((f) => !fileIds.includes(f.id));
  const add = (ids) => onChange((old) => [...old, ...ids.filter((id) => !old.includes(id))]);
  const remove = (id) => onChange((old) => old.filter((x) => x !== id));
  return (
    <div className="stack tight">
      {loaded && attached.length > 0 && (
        <ul className="files">
          {attached.map((f) => (f.missing ? (
            <li key={f.id} className="file-row gone">
              <span className="file-thumb"><Icon name="ban" /></span><div>ملف حُذف من المشروع</div>
              <IconButton label="إزالة الملف المحذوف" onClick={() => remove(f.id)}><Icon name="xmark" /></IconButton>
            </li>
          ) : (
            <FileRow key={f.id} file={f}><IconButton label={`إزالة ${f.name}`} onClick={() => remove(f.id)}><Icon name="xmark" /></IconButton></FileRow>
          )))}
        </ul>
      )}
      <Uploader multiple={multiple} accept={accept} onUploaded={(saved) => add(saved.map((f) => f.id))} />
      {rest.length > 0 && (
        <details className="fold">
          <summary><Icon name="folder-open" /> اختيار من ملفات المشروع ({rest.length})</summary>
          <ul className="files">
            {rest.map((f) => <FileRow key={f.id} file={f}><IconButton label={`إرفاق ${f.name}`} onClick={() => add([f.id])}><Icon name="plus" /></IconButton></FileRow>)}
          </ul>
        </details>
      )}
    </div>
  );
}
