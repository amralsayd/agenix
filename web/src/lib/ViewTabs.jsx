import { Icon } from './icons.jsx';
import { Link } from './router.jsx';

/** Switches between the two screens of a workflow. `onLeave` may take over the click. */
export function ViewTabs({ url, view, onLeave }) {
  const tabs = [['design', url, 'pen-nib', 'التصميم'], ['run', `${url}/run`, 'play', 'التشغيل والاختبار']];
  return (
    <nav className="tabs view-tabs" aria-label="شاشات الآلية">
      {tabs.map(([key, to, icon, label]) => (
        <Link key={key} to={to} aria-current={view === key ? 'page' : undefined}
          onClickCapture={onLeave && view !== key ? (e) => { e.preventDefault(); e.stopPropagation(); onLeave(to); } : undefined}>
          <Icon name={icon} /> <span>{label}</span>
        </Link>
      ))}
    </nav>
  );
}
