import { Icon } from '../lib/icons.jsx';
import { Link } from '../lib/router.jsx';
import { RUN_STATE } from './status.js';

const WAITS = ['input', 'awaiting', 'linked', 'failed'];
/** The workflows a step uses: how far each has come, and the way to its own screen. */
export function LinkedRuns({ project, step }) {
  const links = Object.values(step?.links ?? {});
  return links.map((l) => (
    <section key={l.rid} className="field linked-run">
      <h3><Icon name="sitemap" /> <bdi>{l.name}</bdi></h3>
      {l.state === 'deleted' ? <p className="muted">حُذف تشغيلها. تابع ليبدأ من جديد.</p> : (
        <>
          <progress max={l.total} value={l.done} aria-label={`تقدم ${l.name}`} />
          <p className="muted">{RUN_STATE[l.state]}، أُنجز {l.done} من {l.total}{l.now && l.state !== 'done' && <>، عند «<bdi>{l.now}</bdi>»</>}</p>
          <Link className={`btn small ${WAITS.includes(l.state) ? 'primary' : ''}`} to={`/projects/${project}/workflows/${l.wid}/run#${l.rid}`}><Icon name="eye" /> {['input', 'awaiting'].includes(l.state) ? 'افتحها وأكمل المطلوب' : 'فتح تشغيلها'}</Link>
        </>
      )}
    </section>
  ));
}
