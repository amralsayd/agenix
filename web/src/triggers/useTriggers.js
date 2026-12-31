import { useMemo } from 'react';
import { useEditor } from '../canvas/store.js';
import { useResources } from '../lib/resources.js';

/** Triggers of the workflow that is open in the editor. */
export function useTriggers() {
  const wid = useEditor((s) => s.url?.split('/')[4]);
  const all = useResources((s) => s.triggers);
  return useMemo(() => (all ?? []).filter((t) => t.wid === wid), [all, wid]);
}
