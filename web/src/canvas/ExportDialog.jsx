import { useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { Dialog } from '../lib/ui.jsx';

/** `url` is the workflow, as saved on the server. */
export function ExportDialog({ url, name, onClose }) {
  const [files, setFiles] = useState(true);
  return (
    <Dialog title="تصدير الآلية" onClose={onClose}>
      <div className="stack">
        <p>يُحفظ تصميم «<bdi>{name}</bdi>» كاملاً في ملف واحد، تستورده في مشروع آخر أو على جهاز آخر.</p>
        <label className="check-line"><input type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} /><span>ضمّن الملفات المرفقة بالتصميم وملفات الأمثلة</span></label>
        <p className="note"><Icon name="key" /> <span>لا تُصدَّر الاتصالات ومفاتيحها، ولا نتائج التشغيل. وتُفرَّغ القيم التي تبدو سرية في الترويسات والمعاملات. إن كتبت مفتاحاً داخل تعليمات أو نص، فاحذفه قبل مشاركة الملف.</span></p>
        <div className="actions"><a className="btn primary" href={`/api${url}/export?files=${files ? 'yes' : 'no'}`} download onClick={() => setTimeout(onClose, 300)}><Icon name="download" /> تنزيل الملف</a></div>
      </div>
    </Dialog>
  );
}
