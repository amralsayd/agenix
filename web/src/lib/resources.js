import { create } from 'zustand';
import { api } from './api.js';

/** Files and connections of the open project, shared by the cards, the dialogs and the project tabs. */
export const useResources = create((set, get) => ({
  pid: null, files: null, connections: null, triggers: null, error: null,

  open(pid) {
    if (get().pid !== pid) set({ pid, files: null, connections: null, triggers: null, error: null });
    get().refresh('files');
    get().refresh('connections');
    get().refresh('triggers');
  },
  async refresh(kind) {
    const { pid } = get();
    if (!pid) return;
    try {
      const data = await api('GET', `/projects/${pid}/${kind}`);
      if (get().pid === pid) set({ [kind]: data, error: null });
    } catch (error) {
      if (get().pid === pid) set({ error });
    }
  },
  async upload(fileList) {
    const { pid } = get();
    const form = new FormData();
    for (const f of fileList) form.append('files', f);
    const saved = await api('POST', `/projects/${pid}/files`, form);
    if (get().pid === pid) set((s) => ({ files: [...saved, ...(s.files ?? [])] }));
    return saved;
  },
}));

// The OAuth window tells the app that an account was just linked.
new BroadcastChannel('agenix').onmessage = () => useResources.getState().refresh('connections');

export const fileUrl = (pid, id) => `/api/projects/${pid}/files/${id}/content`;
export function fileIcon({ kind, name }) {
  if (kind === 'image') return 'file-image';
  if (kind === 'table') return /\.xlsx$/i.test(name) ? 'file-excel' : 'file-csv';
  if (/\.pdf$/i.test(name)) return 'file-pdf';
  return kind === 'text' ? 'file-lines' : 'file';
}
export const formatSize = (n) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`);
