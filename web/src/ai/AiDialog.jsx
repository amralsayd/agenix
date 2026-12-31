import { WAYS } from '@domain/ai.js';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { api } from '../lib/api.js';
import { useConfig } from '../lib/config.js';
import { Icon } from '../lib/icons.jsx';
import { attempt, Dialog } from '../lib/ui.jsx';

const useOpen = create(() => ({ open: false }));
export const openAi = () => useOpen.setState({ open: true });

export function AiButton() {
  const { ways } = useConfig();
  const ready = ways.bridge.ready || ways.api.ready;
  return <button type="button" className="btn" onClick={openAi}><Icon name={ready ? 'circle-check' : 'plug'} /> {ready ? 'Claude جاهز' : 'تشغيل Claude'}</button>;
}

/** Whether a way of reaching Claude works now. */
export function WayState({ via }) {
  const { ready } = useConfig().ways[via];
  return <span className={`way-state ${ready ? 'on' : ''}`}><Icon name={ready ? 'circle-check' : 'circle-xmark'} /> {ready ? 'جاهز' : 'غير جاهز'}</span>;
}

function Bridge() {
  const { ways: { bridge }, refresh } = useConfig();
  // Started in a terminal, so the page finds out by itself.
  useEffect(() => {
    if (bridge.ready) return undefined;
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
  }, [bridge.ready, refresh]);
  return (
    <section className="way">
      <h3><Icon name="terminal" /> {WAYS.bridge} <span className="chip">الافتراضي</span> <WayState via="bridge" /></h3>
      <p>يعمل من خلال Claude Code المسجَّل على جهازك، فلا يحتاج إلى مفتاح، ويُحسب على حدود الاستخدام في اشتراكك.</p>
      {bridge.ready ? <p className="hint">Claude Code {bridge.version}. للإيقاف: <code>./agent-bridge stop</code></p> : (
        <>
          <p className="note warn"><span>{bridge.reason}</span></p>
          <p className="hint">في الطرفية، من مجلد أجينيكس:</p>
          <pre dir="ltr" className="output">./agent-bridge start</pre>
          <p className="hint">تتحدث هذه النافذة وحدها عندما يعمل. شغّله مرة بعد كل إعادة تشغيل للجهاز.</p>
        </>
      )}
      <p className="hint">يعمل كل وكيل في مجلد مؤقت، ويقرأ منه فقط. لا يستطيع التعديل ولا تنفيذ أوامر ولا فتح ملفات أخرى على جهازك.</p>
    </section>
  );
}

function Key() {
  const { ways: { api: key }, models } = useConfig();
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState(null);
  const check = async () => {
    setBusy(true);
    setResults((await attempt(() => api('POST', '/claude/check'))) ?? null);
    setBusy(false);
  };
  return (
    <section className="way">
      <h3><Icon name="key" /> {WAYS.api} <WayState via="api" /></h3>
      <p>يتصل بخدمة Claude مباشرة، وتُدفع تكلفته من رصيد حسابك في platform.claude.com.</p>
      {key.ready ? (
        <>
          {results && (
            <ul className="checks-list">
              {results.map((r) => <li key={r.id} className={r.ok ? 'yes' : 'no'}><Icon name={r.ok ? 'circle-check' : 'circle-xmark'} /><div><strong>{models.find((m) => m.id === r.id).name}</strong><small>{r.message}</small></div></li>)}
            </ul>
          )}
          <div className="actions"><button type="button" className="btn" disabled={busy} onClick={check}><Icon name={busy ? 'spinner' : 'plug'} spin={busy} /> فحص الاتصال</button><span className="hint">مجاني، ولا يرسل أي بيانات.</span></div>
        </>
      ) : (
        <details className="fold">
          <summary>كيف أضيف المفتاح</summary>
          <ol className="steps">
            <li>أنشئ مفتاحاً من <a href="https://platform.claude.com" target="_blank" rel="noopener">platform.claude.com</a> في صفحة API keys. يحتاج هذا الحساب رصيداً، وهو منفصل عن اشتراك claude.ai.</li>
            <li>في مجلد أجينيكس أضف هذا السطر إلى الملف <code>.env</code> (إن لم يوجد فأنشئه)، وضع مفتاحك مكان النقاط:<pre dir="ltr" className="output">ANTHROPIC_API_KEY=…</pre></li>
            <li>في المجلد نفسه نفّذ:<pre dir="ltr" className="output">docker compose up -d</pre></li>
          </ol>
          <p className="hint">لا تكتب المفتاح في أي حقل هنا. مكانه الملف فقط، ولا يظهر في الواجهة أو السجل أو التقرير.</p>
        </details>
      )}
    </section>
  );
}

export function AiHost() {
  const { open } = useOpen();
  if (!open) return null;
  return (
    <Dialog title="طريقتان لتشغيل Claude" onClose={() => useOpen.setState({ open: false })}>
      <div className="stack">
        <Bridge />
        <Key />
        <p className="note"><Icon name="gear" /> <span>اختر الطريقة لكل مشروع من إعداداته، ويمكن أن يخالفها أي وكيل. «اختبار آمن» لا يستخدم Claude أبداً.</span></p>
      </div>
    </Dialog>
  );
}
