import { fileName } from '@domain/zip.js';
import { useState } from 'react';
import { folderZip, saveBlob } from '../lib/download.js';
import { fileUrl, useResources } from '../lib/resources.js';
import { attempt } from '../lib/ui.jsx';
import { Icon } from '../lib/icons.jsx';
import { FileThumb } from './FilesField.jsx';
import { MarkedImage } from './MarkedImage.jsx';
import { listIn } from '../lib/lists.js';

const STATUS = { ok: ['circle-check', 'سليم'], note: ['triangle-exclamation', 'يعمل مع ملاحظة'], error: ['circle-xmark', 'فيه خطأ'] };

export function TryResult({ result }) {
  const [icon, label] = STATUS[result.status];
  const { output } = result;
  const View = output && VIEWS[output.type];
  return (
    <section className="try-result" aria-label="نتيجة التجربة">
      <div className={`verdict ${result.status}`} role="status">
        <Icon name={icon} />
        <p><strong>{label}.</strong> {result.message}</p>
        <small><bdi>{result.ms} ms</bdi></small>
      </div>
      {View && (output.type !== 'text' || output.text || !output.log) && <View output={output} />}
      {output?.log && <details className="fold" open={result.status === 'error' || undefined}><summary><Icon name="terminal" /> ما طبعه السكربت</summary><pre className="output" dir="ltr" tabIndex={0}>{output.log}</pre></details>}
    </section>
  );
}

const Text = ({ children, truncated, ltr }) => (
  <>
    <pre className="output" dir={ltr ? 'ltr' : 'auto'} tabIndex={0}>{children || 'لا يوجد نص'}</pre>
    {truncated && <p className="hint">يظهر هنا أول جزء فقط.</p>}
  </>
);

const TYPES = { number: 'رقم', date: 'تاريخ', text: 'نص', empty: 'فارغ' };
/** What a column holds, with a mark when a few values do not fit. */
const ColumnType = ({ type: { type, odd } }) => <small className={odd ? 'odd' : ''} title={odd ? `قيم ليست من هذا النوع: ${odd}` : undefined}>{TYPES[type]}{odd > 0 && ` (مختلف: ${odd})`}</small>;

export function Sheet({ sheet, plain }) {
  return (
    <>
      <p className="hint">{!plain && <><bdi>{sheet.name}</bdi>، </>}عدد الصفوف {sheet.rowCount}{sheet.rowCount > sheet.rows.length ? `، يظهر أول ${sheet.rows.length}` : ''}</p>
      <div className="table-scroll" tabIndex={0}>
        <table>
          <thead><tr>{sheet.columns.map((c, i) => <th key={i} dir="auto">{c}{sheet.types && <ColumnType type={sheet.types[i]} />}</th>)}</tr></thead>
          <tbody>{sheet.rows.map((r, i) => <tr key={i}>{sheet.columns.map((_, j) => <td key={j} dir="auto">{String(r[j] ?? '')}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </>
  );
}

const FilesView = ({ output }) => output.files.map((f) => (
  <article key={f.id} className="result-file">
    <h4><FileThumb file={f} /> <bdi>{f.name}</bdi></h4>
    {f.sheets?.map((s) => <Sheet key={s.name} sheet={s} />)}
    {f.text !== undefined && <Text truncated={f.truncated}>{f.text}</Text>}
    {f.kind === 'other' && <p className="hint">حُفظ الملف، لكن قراءة محتوى هذا النوع غير متاحة بعد.</p>}
  </article>
));

const WebView = ({ output }) => (
  <>
    {output.title && <h4 dir="auto">{output.title}</h4>}
    <Text truncated={output.truncated}>{output.text}</Text>
    {output.links.length > 0 && (
      <details className="fold">
        <summary><Icon name="link" /> روابط الصفحة ({output.links.length})</summary>
        <ul className="links">{output.links.map((l) => <li key={l.href}><a href={l.href} target="_blank" rel="noopener noreferrer" dir="auto">{l.text || l.href}</a></li>)}</ul>
      </details>
    )}
  </>
);

const Headers = ({ title, items }) => items.length > 0 && (
  <details className="fold">
    <summary>{title} ({items.length})</summary>
    <pre className="output" dir="ltr">{items.map((h) => `${h.name}: ${h.value}`).join('\n')}</pre>
  </details>
);

const plainCell = (v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
function HttpView({ output: { request, response } }) {
  const rows = request.method === 'MCP' && response && !response.truncated ? listIn(response.text) : null;
  const columns = rows ? [...new Set(rows.slice(0, 50).flatMap(Object.keys))].slice(0, 30) : [];
  return (
  <>
    <h4>الطلب</h4>
    <pre className={`output short ${request.method === 'MCP' ? 'mixed' : ''}`} dir="ltr" tabIndex={0}>{`${request.method === 'MCP' ? '' : `${request.method} `}${request.url}${request.body ? `\n\n${request.body}` : ''}`}</pre>
    <Headers title="ترويسات الطلب" items={request.headers} />
    {response && (
      <>
        <h4>الرد</h4>
        {rows?.length > 0 && <Sheet plain sheet={{ columns, rowCount: rows.length, rows: rows.slice(0, 50).map((r) => columns.map((c) => plainCell(r[c]))) }} />}
        {rows?.length > 0 ? <details className="fold"><summary><Icon name="code" /> الرد كما وصل</summary><Text truncated={response.truncated} ltr>{response.text}</Text></details> : <Text truncated={response.truncated} ltr>{response.text}</Text>}
        <Headers title="ترويسات الرد" items={response.headers} />
      </>
    )}
  </>
  );
}

export const TextView = ({ output }) => <Text>{output.text}</Text>;
/** Files that were saved together. */
export function FolderView({ output }) {
  const pid = useResources((s) => s.pid);
  const [busy, setBusy] = useState(false);
  const save = async () => { setBusy(true); await attempt(async () => saveBlob(await folderZip(pid, output), fileName(output.name, '.zip'))); setBusy(false); };
  return (
    <>
      {output.files.length > 0 && <button type="button" className="btn small take" disabled={busy} onClick={save}><Icon name={busy ? 'spinner' : 'download'} spin={busy} /> تنزيل المجلد ({output.files.length})</button>}
      <ul className="gallery">{output.files.map((f) => <li key={f.id}><a href={fileUrl(pid, f.id)} target="_blank" rel="noopener" title={f.name}>{f.kind === 'image' ? <img src={fileUrl(pid, f.id)} alt={f.name} loading="lazy" /> : <span className="file-tile"><Icon name="file-text" /></span>}<small dir="auto">{f.name}</small></a></li>)}</ul>
      {output.failed.length > 0 && <details className="fold"><summary>صور لم تُحفظ ({output.failed.length})</summary><ul className="links">{output.failed.map((f) => <li key={f.url}><bdi dir="ltr">{f.url}</bdi><small>{f.reason}</small></li>)}</ul></details>}
    </>
  );
}
const VIEWS = { folder: FolderView, image: MarkedImage, text: TextView, table: ({ output }) => (output.columns.length > 0 ? <Sheet sheet={output} /> : null), files: FilesView, web: WebView, http: HttpView };
