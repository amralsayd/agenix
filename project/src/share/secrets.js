// Keeps keys that were typed straight into a design away from a model that reads the design.
import { hasToken } from '../domain/templates.js';

export const SECRET_NAME = /auth|token|secret|passw|api[-_]?key|^key$|[-_]key$|cookie|signature|credential/i;
/** Each finds a value in the text: the group named `value` is what is hidden. */
const PATTERNS = [
  /(?<=:\/\/)(?<value>[^/?#@\s"']+)(?=@)/g,
  /(?<=[?&](?<name>[^=&#\s"']{1,80})=)(?<value>[^&#\s"']+)/g,
  /(?<=["']?(?<name>[A-Za-z][\w-]{0,60})["']?\s*[:=]\s*["'])(?<value>[^"'\n]{4,})(?=["'])/g,
  /(?<=\b(?:Bearer|Basic)\s+)(?<value>(?=[\w.~+/-]*\d)[\w.~+/-]{8,}=*)/g,
  /(?<value>\b(?:sk-[\w-]{12,}|gh[pousr]_\w{16,}|github_pat_\w{16,}|glpat-[\w-]{10,}|xox[abeprs]-[\w-]{10,}|AKIA[A-Z0-9]{12,}|\d{6,}:[\w-]{30,}))/g,
];
const MARK = /‹سر (\d+)›/g;

const mapStrings = (value, change) => (typeof value === 'string' ? change(value) : Array.isArray(value) ? value.map((v) => mapStrings(v, change)) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, change)])) : value);

/**
 * Hides secrets in a plan. Returns { plan, reveal }: `reveal` puts each back into an answer, but only in the step or
 * tool it came from, so it can never be moved to a place that shows it or sends it elsewhere.
 */
export function hideSecrets(plan) {
  const secrets = [];
  const hide = (owner) => (text) => PATTERNS.reduce((sofar, pattern) => sofar.replace(pattern, (...args) => {
    const { name, value } = args.at(-1);
    if ((name !== undefined && !SECRET_NAME.test(name)) || hasToken(value) || value.startsWith('{{') || MARK.test(value)) { MARK.lastIndex = 0; return args[0]; }
    secrets.push({ owner, value });
    return `‹سر ${secrets.length}›`;
  }), text);
  const show = (owner) => (text) => text.replace(MARK, (_, n) => { const s = secrets[Number(n) - 1]; return s?.owner === owner ? s.value : ''; });
  const walk = (steps, by) => steps.map(({ tools, ...s }) => ({ ...mapStrings(s, by(s.id)), tools: tools.map((t) => mapStrings(t, by(t.id))) }));
  return { plan: { ...plan, description: hide('')(plan.description), steps: walk(plan.steps, hide) }, reveal: (answer) => ({ ...answer, description: show('')(String(answer.description ?? '')), name: String(answer.name ?? ''), steps: walk(answer.steps, show) }) };
}
