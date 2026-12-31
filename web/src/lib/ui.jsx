import { locale } from './i18n.js';
import { useEffect, useId, useRef } from 'react';
import { create } from 'zustand';
import { Icon } from './icons.jsx';

export function LoadState({ loading, error, reload }) {
  if (loading) return <div className="center-state" role="status">جارٍ التحميل…</div>;
  return (
    <div className="center-state" role="alert">
      <p>{error?.message}</p>
      <button className="btn" onClick={reload}>إعادة المحاولة</button>
    </div>
  );
}

export function IconButton({ label, children, ...props }) {
  return <button type="button" className="icon-btn" aria-label={label} title={label} {...props}>{children}</button>;
}

export function Dialog({ title, onClose, wide, children }) {
  const ref = useRef(null);
  const titleId = useId();
  useEffect(() => { ref.current.showModal(); }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? 'dialog wide' : 'dialog'}
      aria-labelledby={titleId}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onMouseDown={(e) => e.target === ref.current && onClose()}
    >
      <div className="dialog-body">
        <header className="dialog-head">
          <h2 id={titleId}>{title}</h2>
          <IconButton label="إغلاق" onClick={onClose}><Icon name="xmark" /></IconButton>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Field({ label, hint, children }) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children(id)}
      {hint && <p className="hint">{hint}</p>}
    </div>
  );
}

const useToast = create(() => ({ toast: null }));
let toastTimer;
export function showToast(message, { tone = 'info', action } = {}) {
  clearTimeout(toastTimer);
  useToast.setState({ toast: { message, tone, action } });
  toastTimer = setTimeout(() => useToast.setState({ toast: null }), action ? 7000 : 5000);
}
export function ToastHost() {
  const toast = useToast((s) => s.toast);
  return (
    <div className="toast-host" role="status" aria-live="polite">
      {toast && (
        <div className={`toast ${toast.tone}`}>
          <span>{toast.message}</span>
          {toast.action && (
            <button onClick={() => { useToast.setState({ toast: null }); toast.action.run(); }}>{toast.action.label}</button>
          )}
        </div>
      )}
    </div>
  );
}

const useConfirm = create(() => ({ request: null }));
export const askConfirm = (options) =>
  new Promise((resolve) => useConfirm.setState({ request: { ...options, resolve } }));
export function ConfirmHost() {
  const request = useConfirm((s) => s.request);
  if (!request) return null;
  const answer = (value) => { useConfirm.setState({ request: null }); request.resolve(value); };
  return (
    <Dialog title={request.title} onClose={() => answer(false)}>
      <div className="stack tight">{typeof request.body === 'string' ? <p>{request.body}</p> : request.body}</div>
      <div className="actions">
        <button className={`btn ${request.tone ?? 'danger'}`} onClick={() => answer(true)}>{request.action}</button>
        <button className="btn" onClick={() => answer(false)}>إلغاء</button>
      </div>
    </Dialog>
  );
}

/** Runs a server action and reports failure; returns undefined when it failed. */
export async function attempt(task) {
  try {
    return await task();
  } catch (err) {
    showToast(err.message, { tone: 'error' });
    return undefined;
  }
}

export const formatDate = (iso) =>
  new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short', numberingSystem: 'latn', calendar: 'gregory' }).format(new Date(iso));

export function countLabel(n, [zero, one, two, few, many]) {
  if (n === 0) return zero;
  if (n === 1) return one;
  if (n === 2) return two;
  const rest = n % 100;
  return `${n} ${rest >= 3 && rest <= 10 ? few : many}`;
}
export const AGENT_WORDS = ['بلا وكلاء', 'وكيل واحد', 'وكيلان', 'وكلاء', 'وكيلاً'];
export const WORKFLOW_WORDS = ['بلا آليات', 'آلية واحدة', 'آليتان', 'آليات', 'آلية'];
