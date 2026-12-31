import { REPORT_ID } from '@domain/graph.js';
import { BaseEdge, EdgeLabelRenderer, getBezierPath } from '@xyflow/react';
import { Icon } from '../lib/icons.jsx';
import { useEditor } from './store.js';

/** Bows under the cards that sit between the two ends. */
export function pathBelow(sx, sy, tx, ty) {
  const drop = Math.max(220, (sx - tx) * 0.28);
  const path = `M${sx},${sy} C${sx - 100},${sy + drop} ${tx + 100},${ty + drop} ${tx},${ty}`;
  return [path, (sx + tx) / 2, (sy + ty) / 2 + drop * 0.75];
}

function LinkEdge({ target, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, selected, data }) {
  const openAdd = useEditor((s) => s.openAdd);
  const unlink = useEditor((s) => s.unlink);
  const [path, x, y] = data.detour
    ? pathBelow(sourceX, sourceY, targetX, targetY)
    : getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  const automatic = target === REPORT_ID;
  return (
    <>
      <BaseEdge path={path} style={data.color && { stroke: data.color }} markerEnd={markerEnd} interactionWidth={28} className={automatic ? 'automatic' : ''} />
      <EdgeLabelRenderer>
        <div className={`edge-tools nodrag nopan ${selected ? 'selected' : ''}`} style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>
          <button type="button" aria-label={`إضافة وكيل بين ${data.from} و${data.to}`} title="إضافة وكيل هنا" onClick={() => openAdd({ sources: [data.ref], target })}>
            <Icon name="plus" />
          </button>
          {!automatic && (
            <button type="button" className="cut" aria-label={`فك الربط بين ${data.from} و${data.to}`} title="فك الربط" onClick={() => unlink(data.ref, target)}>
              <Icon name="xmark" />
            </button>
          )}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
export const edgeTypes = { link: LinkEdge };
