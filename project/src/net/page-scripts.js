// These run inside the opened page, so they use nothing from this file but themselves.

/** What a person could press, fill or read, and lists of alike things worth taking as a table. */
export function survey() {
  const LIMIT = { act: 250, read: 250 };
  const tidy = (t) => (t ?? '').replace(/\s+/g, ' ').trim();
  const visible = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 3 && r.height > 3 && s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
  const boxOf = (el) => { const r = el.getBoundingClientRect(); return [r.x + scrollX, r.y + scrollY, r.width, r.height].map(Math.round); };
  // Generated names change with every release of a site, so they are avoided.
  const steady = (n) => /^[a-zA-Z][\w-]{1,40}$/.test(n) && !/\d{3,}|^(css|sc|jsx|_)-|[a-z]\d[a-z]\d|__[\w-]{5}$/i.test(n);
  const one = (css, root = document) => { try { return root.querySelectorAll(css).length === 1; } catch { return false; } };
  const partOf = (el) => {
    const tag = el.tagName.toLowerCase();
    const names = [...el.classList].filter(steady).slice(0, 2).map((c) => `.${CSS.escape(c)}`).join('');
    return tag + names;
  };
  const placed = (el) => { const alike = [...el.parentElement.children].filter((x) => x.tagName === el.tagName); return alike.length > 1 ? `:nth-of-type(${alike.indexOf(el) + 1})` : ''; };
  const pathOf = (el, root = document) => {
    let css = '';
    for (let at = el; at && at !== root && at !== document.documentElement; at = at.parentElement) {
      if (at.id && steady(at.id)) { const byId = `#${CSS.escape(at.id)}${css && ` > ${css}`}`; if (one(byId, root)) return byId; }
      const short = partOf(at) + (css && ` > ${css}`);
      if (one(short, root)) return short;
      css = partOf(at) + placed(at) + (css && ` > ${css}`);
      if (one(css, root)) return css;
    }
    return css;
  };
  const labelOf = (el) => tidy(el.labels?.[0]?.innerText || el.getAttribute('aria-label') || document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.innerText || el.placeholder || el.title || el.name).slice(0, 80);

  const elements = [];
  const acts = [...document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button], [role=link], [role=tab], summary, [contenteditable=true]')].filter(visible).slice(0, LIMIT.act);
  const counts = {};
  const named = acts.map((el) => {
    const field = el.matches('select, textarea, [contenteditable=true], input:not([type=submit], [type=button], [type=reset], [type=image], [type=checkbox], [type=radio])');
    const name = field ? labelOf(el) : el.matches('[type=checkbox], [type=radio]') ? labelOf(el) : tidy(el.innerText || el.value || el.getAttribute('aria-label') || el.title || el.querySelector('img')?.alt).slice(0, 80);
    const key = `${field}/${name}`;
    counts[key] = (counts[key] ?? 0) + 1;
    return { el, field, name, key };
  });
  for (const { el, field, name, key } of named) {
    elements.push({ kind: el.matches('select') ? 'select' : field ? 'type' : 'click', name: name || el.tagName.toLowerCase(), target: name && counts[key] === 1 ? name : `css:${pathOf(el)}`, box: boxOf(el), ...(el.matches('select') && { options: [...el.options].slice(0, 50).map((o) => tidy(o.text)) }), ...(el.type === 'password' && { secret: true }) });
  }
  const ownText = (el) => tidy([...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(' '));
  for (const el of document.querySelectorAll('body *')) {
    if (elements.length >= LIMIT.act + LIMIT.read) break;
    if (el.closest('script, style, noscript, svg, a, button, select, textarea') || !ownText(el) || !visible(el)) continue;
    elements.push({ kind: 'read', name: tidy(el.innerText).slice(0, 80), target: pathOf(el), box: boxOf(el) });
  }

  const lists = [];
  const example = (el, what) => (what === 'link' ? el.href : what === 'image' ? el.currentSrc || el.src : tidy(el.innerText).slice(0, 200)) ?? '';
  for (const table of document.querySelectorAll('table')) {
    const body = [...table.querySelectorAll('tr')].filter((r) => r.querySelector('td') && visible(r));
    if (body.length < 2) continue;
    const heads = [...(table.querySelector('tr:has(th)')?.children ?? [])].map((h) => tidy(h.innerText));
    const cells = [...body[0].children];
    lists.push({
      count: body.length, row: `${pathOf(table)} tr:has(td)`, table: true, score: 1e6 + body.length * cells.length,
      columns: cells.slice(0, 20).map((c, i) => ({ name: heads[i] || `عمود ${i + 1}`, css: `:scope > :nth-child(${i + 1})`, what: 'text', example: example(c, 'text') })),
    });
  }
  for (const parent of document.querySelectorAll('body, body *')) {
    if (parent.children.length < 3 || parent.closest('table, select, svg, nav, header, footer')) continue;
    const groups = Map.groupBy([...parent.children].filter((c) => !['SCRIPT', 'STYLE', 'BR', 'OPTION'].includes(c.tagName)), partOf);
    for (const [part, items] of groups) {
      const shown = items.filter(visible);
      if (shown.length < 3) continue;
      const first = shown[0];
      const columns = [];
      const seen = new Set();
      for (const el of [first, ...first.querySelectorAll('*')]) {
        if (columns.length >= 12) break;
        const css = el === first ? '' : pathOf(el, first);
        const label = [...el.classList].filter(steady)[0]?.replace(/[-_]+/g, ' ') ?? '';
        const put = (what, name) => { const value = example(el, what); if (!value || seen.has(`${what}${value}`)) return; seen.add(`${what}${value}`); let n = name; for (let i = 2; columns.some((c) => c.name === n); i += 1) n = `${name} ${i}`; columns.push({ name: n, css, what, example: value }); };
        if (ownText(el)) put('text', label || (el.matches('h1, h2, h3, h4, h5, h6') ? 'العنوان' : 'نص'));
        if (el.matches('a[href]')) { if (!ownText(el) && tidy(el.innerText) && !el.querySelector('h1, h2, h3, h4, p, span, div')) put('text', label || 'نص'); put('link', 'الرابط'); }
      }
      const words = shown.reduce((n, el) => n + Math.min(200, tidy(el.innerText).length), 0) / shown.length;
      if (!columns.length || words < 8) continue;
      lists.push({ count: shown.length, row: `${parent === document.body ? 'body' : pathOf(parent)} > ${part}`, columns, score: shown.length * columns.length * Math.min(words, 100) });
    }
  }
  return {
    title: document.title, width: document.documentElement.clientWidth, height: Math.max(document.documentElement.scrollHeight, innerHeight), elements,
    lists: lists.sort((a, b) => b.score - a.score).slice(0, 6).map(({ score, ...l }) => l),
  };
}

/** Values of alike things, one object each. */
export function takeRows({ row, columns, max }) {
  const read = (el, what) => {
    if (!el) return '';
    if (what === 'link') return el.closest('a')?.href ?? el.querySelector('a')?.href ?? '';
    if (what === 'image') { const img = el.matches('img') ? el : el.querySelector('img'); return img?.currentSrc || img?.src || ''; }
    if (what === 'value') return el.value ?? '';
    return (el.innerText ?? el.textContent ?? '').replace(/[ \t\u00a0]+/g, ' ').trim();
  };
  const all = row ? [...document.querySelectorAll(row)].slice(0, max) : [document];
  return all.map((r) => Object.fromEntries(columns.map((c) => [c.name, read(c.css ? r.querySelector(c.css) : r, c.what)])));
}

/** Pictures of the page: the largest file each one offers, measured by loading it. */
export async function takeImages({ max }) {
  const rest = (ms) => new Promise((r) => { setTimeout(r, ms); });
  for (let y = 0, n = 0; y < document.documentElement.scrollHeight && n < 25; y += innerHeight, n += 1) { scrollTo(0, y); await rest(120); }
  scrollTo(0, 0);
  const full = (u) => { try { const x = new URL(u.trim(), document.baseURI); x.hash = ''; return /^https?:$/.test(x.protocol) && x.href.length < 2000 ? x.href : null; } catch { return null; } };
  // «a.jpg 400w, b.jpg 2x»: an address may hold commas, so only a comma followed by a space separates.
  const offers = (set) => (set ?? '').split(/,\s+/).map((p) => p.trim().split(/\s+/)).filter(([u]) => u).map(([u, d]) => ({ url: full(u), weight: parseFloat(d) || 1 })).filter((o) => o.url);
  const found = new Map();
  for (const img of document.querySelectorAll('img')) {
    const sets = [img.srcset || img.dataset.srcset, ...[...(img.closest('picture')?.querySelectorAll('source') ?? [])].map((s) => s.srcset || s.dataset.srcset)];
    const best = sets.flatMap(offers).sort((a, b) => b.weight - a.weight)[0];
    const linked = img.closest('a[href]')?.href;
    const ways = [linked && /\.(jpe?g|png|webp|gif)$/i.test(linked.split(/[?#]/)[0]) && linked, best?.url, img.dataset.src, img.dataset.original, img.currentSrc, img.src].map((u) => u && full(u)).filter(Boolean);
    const key = ways.at(-1);
    if (key && !found.has(key)) found.set(key, { ways: [...new Set(ways)], alt: (img.alt ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) });
  }
  const measure = (url) => new Promise((done) => {
    const pic = new Image();
    const end = (size) => { clearTimeout(timer); done(size); };
    const timer = setTimeout(() => { pic.src = ''; end(null); }, 8000);
    pic.onload = () => end(pic.naturalWidth ? [pic.naturalWidth, pic.naturalHeight] : null);
    pic.onerror = () => end(null);
    pic.src = url;
  });
  const queue = [...found.values()].slice(0, max);
  const images = new Map();
  const until = Date.now() + 40000;
  let failed = 0;
  let at = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let i = at++; i < queue.length; i = at++) {
      let size = null;
      let url = null;
      for (url of queue[i].ways) { if (Date.now() > until) break; size = await measure(url); if (size) break; }
      if (size) images.set(i, { url, width: size[0], height: size[1], size: `${size[0]}×${size[1]}`, alt: queue[i].alt }); else failed += 1;
    }
  }));
  const seen = new Set();
  return { images: [...images].sort((a, b) => a[0] - b[0]).map(([, v]) => v).filter((v) => !seen.has(v.url) && seen.add(v.url)), failed, more: found.size - queue.length };
}

/**
 * The page as an agent reads it: its words in order, from where it is scrolled to, with a number on whatever can be
 * pressed, filled or kept. The numbers stay valid until the next look.
 */
export function observe({ screens, maxText, maxItems }) {
  const tidy = (t) => (t ?? '').replace(/\s+/g, ' ').trim();
  const items = [];
  const end = innerHeight * screens;
  let out = '';
  let cut = false;
  const say = (t) => { if (out.length > maxText) { cut = true; return; } out += t; };
  const line = () => { if (out && !out.endsWith('\n')) out += '\n'; };
  const inRange = (r) => r.bottom > 0 && r.top < end && r.right > 0 && r.left < innerWidth;
  const number = (el) => { items.push(el); return items.length; };
  const ACTS = 'a[href], button, input, select, textarea, summary, [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=checkbox], [contenteditable=true]';
  const named = (el) => tidy(el.labels?.[0]?.innerText || el.getAttribute('aria-label') || document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.innerText || el.placeholder || el.title || el.name).slice(0, 100);
  const pictures = (el) => { for (const img of el.matches('img') ? [el] : el.querySelectorAll('img')) picture(img); };
  function picture(img) {
    const r = img.getBoundingClientRect();
    if (r.width < 90 || r.height < 90 || !inRange(r) || !/^https?:/.test(img.currentSrc || img.src) || items.length >= maxItems) return;
    line(); say(`[${number(img)} صورة] ${tidy(img.alt).slice(0, 140) || 'بلا وصف'} (${Math.max(img.naturalWidth, Math.round(r.width))}×${Math.max(img.naturalHeight, Math.round(r.height))})\n`);
  }
  function act(el) {
    if (items.length >= maxItems) { cut = true; return; }
    const off = el.disabled || el.getAttribute('aria-disabled') === 'true' ? '، معطّل' : '';
    if (el.matches('select')) { line(); say(`[${number(el)} قائمة${off}] ${named(el)}: المختار «${tidy(el.selectedOptions[0]?.text)}»، والخيارات: ${[...el.options].slice(0, 20).map((o) => tidy(o.text)).join(' | ')}\n`); return; }
    if (el.matches('input[type=checkbox], input[type=radio], [role=checkbox]')) { line(); say(`[${number(el)} خانة${off}] ${named(el) || tidy(el.innerText).slice(0, 100)}${el.checked || el.getAttribute('aria-checked') === 'true' ? ' (مختارة)' : ''}\n`); return; }
    if (el.matches('input[type=password]')) { line(); say('[حقل كلمة مرور، لا تستخدمه]\n'); return; }
    if (el.matches('input[type=hidden], input[type=file]')) return;
    if (el.matches('textarea, [contenteditable=true], input:not([type=submit], [type=button], [type=reset], [type=image])')) { line(); say(`[${number(el)} حقل${off}] ${named(el) || 'بلا اسم'}${el.value ? `: فيه «${tidy(el.value).slice(0, 80)}»` : ''}\n`); return; }
    const name = tidy(el.innerText || el.value || named(el) || el.querySelector('img')?.alt).slice(0, 160);
    line();
    if (name) say(`[${number(el)} ${el.matches('a[href], [role=link]') ? 'رابط' : 'زر'}${off}] ${name}\n`);
    pictures(el);
  }
  function walk(node) {
    if (cut) return;
    if (node.nodeType === 3) { const t = tidy(node.data); if (!t) return; const range = document.createRange(); range.selectNodeContents(node); if (inRange(range.getBoundingClientRect())) say(`${t} `); return; }
    if (node.nodeType !== 1 || node.matches('script, style, noscript, template, svg, iframe, head')) return;
    const style = getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0' || node.getAttribute('aria-hidden') === 'true') return;
    const r = node.getBoundingClientRect();
    if (r.height > 0 && r.width > 0 && !inRange(r) && style.overflow !== 'visible') return;
    if (node.matches(ACTS)) { if (r.width > 2 && r.height > 2 && inRange(r)) act(node); return; }
    if (node.matches('img')) { picture(node); return; }
    const block = !/^inline/.test(style.display);
    if (block) line();
    if (node.matches('h1, h2, h3')) say('## ');
    for (const child of node.shadowRoot?.childNodes ?? []) walk(child);
    for (const child of node.childNodes) walk(child);
    if (block) line();
  }
  walk(document.body);
  window.__agenix = items;
  const pages = Math.max(1, Math.ceil(document.documentElement.scrollHeight / innerHeight));
  return { title: tidy(document.title).slice(0, 300), text: out.replace(/\n{2,}/g, '\n').trim(), cut, at: Math.min(pages, Math.round(scrollY / innerHeight) + 1), of: pages, more: scrollY + end < document.documentElement.scrollHeight - 20 };
}

/** Why an agent working alone may not do this, or null: it looks around, and never buys, signs in, deletes or sends. */
export function refusal(el, { what, enter }) {
  const tidy = (t) => (t ?? '').replace(/\s+/g, ' ').trim();
  const form = el.form ?? el.closest('form');
  const fields = form ? [...form.elements].filter((f) => f.matches('input:not([type=hidden], [type=submit], [type=button], [type=reset], [type=image], [type=checkbox], [type=radio]), textarea')) : [];
  const search = !form || form.matches('[role=search]') || form.closest('[role=search], search') || (!fields.some((f) => f.matches('textarea, [type=password], [type=email], [type=tel], [type=file]')) && (fields.some((f) => f.matches('[type=search], [role=searchbox], [role=combobox]')) || /search|بحث/i.test(`${form.action} ${form.id} ${form.className} ${fields.map((f) => `${f.name} ${f.placeholder}`).join(' ')}`) || (form.method === 'get' && fields.length <= 3)));
  if (what === 'type') {
    if (el.matches('[type=password], [type=file], [autocomplete^=cc-]')) return 'secret';
    return enter && !search ? 'form' : null;
  }
  const submits = el.matches('button:not([type]), button[type=submit], input[type=submit], input[type=image]') && form;
  if (submits && !search) return 'form';
  const plainLink = el.matches('a[href]') && !/^(#|javascript:)/i.test(el.getAttribute('href').trim());
  const name = tidy(el.innerText || el.value || el.getAttribute('aria-label') || el.title).slice(0, 80);
  const risky = /(اشتر|شراء|(أضف|اضف|إضافة|اضافة).{0,8}(سلة|عربة|حقيبة)|ادفع|الدفع|إتمام|اتمام|تأكيد|اطلب ا|احجز|احذف|حذف|تسجيل (ال)?دخول|تسجيل (ال)?خروج|إنشاء حساب|اشترك|إرسال|ارسال|أرسل|تبرع)|\b(buy|add to (cart|bag|basket)|check ?out|place order|pay|purchase|delete|remove|sign ?(in|up|out)|log ?(in|out)|register|subscribe|send|submit|donate|book now|reserve|confirm)\b/i;
  return !submits && !plainLink && risky.test(name) ? 'risky' : null;
}

/** The largest file a picture offers. */
export function sourceOf(el) {
  const img = el.matches('img') ? el : el.querySelector('img');
  if (!img) return null;
  const full = (u) => { try { return new URL(u.trim(), document.baseURI).href; } catch { return null; } };
  const sets = [img.srcset, ...[...(img.closest('picture')?.querySelectorAll('source') ?? [])].map((s) => s.srcset)];
  const best = sets.flatMap((set) => (set ?? '').split(/,\s+/).map((p) => p.trim().split(/\s+/)).filter(([u]) => u).map(([u, d]) => ({ url: full(u), weight: parseFloat(d) || 1 }))).filter((o) => /^https?:/.test(o.url ?? '')).sort((a, b) => b.weight - a.weight)[0];
  return { url: best?.url ?? full(img.currentSrc || img.src), alt: (img.alt ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) };
}
