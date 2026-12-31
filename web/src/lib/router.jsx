import { useSyncExternalStore } from 'react';

const listeners = new Set();
const notify = () => listeners.forEach((l) => l());
window.addEventListener('popstate', notify);

export function navigate(to) {
  history.pushState(null, '', to);
  window.scrollTo(0, 0);
  notify();
}

export const usePath = () =>
  useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => location.pathname);

export function Link({ to, ...props }) {
  const onClick = (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(to);
  };
  return <a href={to} onClick={onClick} {...props} />;
}
