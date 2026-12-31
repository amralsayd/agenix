const MASK = '••••••';

/** Hides secret values wherever they appear: plain, URL-encoded or JSON-escaped. */
export function redactor(secrets) {
  const forms = new Set();
  for (const s of secrets) {
    if (!s || s.length < 4) continue;
    forms.add(s).add(encodeURIComponent(s)).add(new URLSearchParams([['', s]]).toString().slice(1)).add(JSON.stringify(s).slice(1, -1));
  }
  const ordered = [...forms].sort((a, b) => b.length - a.length);
  return (text) => ordered.reduce((t, s) => t.replaceAll(s, MASK), text);
}
