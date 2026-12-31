// What changed between two states of a design, in words. Shared by the server and the web client.
import { EFFORT_NAMES, WAYS } from './ai.js';
import { describeBranch } from './conditions.js';
import { INPUT_ID, isCondition, nodesOf, sameSettings, sourceName, sourcesOf } from './graph.js';
import { describeOutput, outputOf } from './output.js';
import { titleOf } from './tables.js';

const LONG = 20_000;
/** Settings of a component as the user knows them. What is not here is told as «إعدادات أخرى». */
const SETTINGS = {
  name: 'الاسم', label: 'الاسم', hint: 'التوضيح', accept: 'نوع الملف', multiple: 'عدد الملفات', required: 'هل الملف مطلوب', sampleIds: 'ملف المثال', fileIds: 'الملفات', share: 'السماح بإرسال المحتوى إلى Claude',
  url: 'العنوان', connectionId: 'الاتصال', method: 'نوع الطلب', query: 'متغيرات العنوان', headers: 'الترويسات', body: 'محتوى الطلب', bodyType: 'نوع المحتوى', form: 'حقول النموذج', access: 'القراءة أو التعديل',
  steps: 'خطوات الصفحة', self: 'تصفح الوكيل بنفسه', list: 'القائمة المجلوبة', values: 'القيم', images: 'صور الصفحة', text: 'النص', sql: 'الاستعلام', tool: 'الأداة', args: 'مدخلات الأداة', to: 'المرسل إليه', template: 'القالب', params: 'قيم القالب',
  code: 'الكود', language: 'لغة الكود', uses: 'مصادر البيانات', output: 'نوع الناتج', columns: 'أعمدة الناتج', table: 'الجدول المقروء', other: 'الجدول الثاني', image: 'الصورة', fields: 'الحقول', from: 'المصدر أو البداية', rules: 'شروط التصفية', match: 'طريقة جمع الشروط',
  by: 'التجميع حسب', measures: 'الحسابات', column: 'العمود', direction: 'اتجاه الترتيب', limit: 'عدد الصفوف', a: 'المعادلة', op: 'المعادلة', b: 'المعادلة', with: 'المعادلة', number: 'المعادلة', times: 'المعادلة',
  place: 'عمود المكان', write: 'النص على الصورة', shape: 'شكل العلامة', color: 'لون العلامة', caption: 'العنوان على الصورة', ranges: 'المدى المسموح', period: 'عمود الفترة', left: 'العمود المشترك', right: 'العمود المشترك',
  workflowId: 'الآلية المستخدمة', input: 'ما يُرسل إليها', files: 'الملفات المرسلة إليها',
};
/** Texts worth reading side by side. */
const TEXTS = ['code', 'text', 'sql', 'body', 'url', 'input'];
const cut = (text) => String(text ?? '').slice(0, LONG);

/**
 * Returns [{ kind: added | removed | changed | moved, nodeId, node, note, before?, after? }], in the order of the cards.
 * `modelName` turns the id of a model into its name.
 */
export function changesBetween(before, after, modelName = (id) => id) {
  const found = [];
  const say = (kind, node, note, texts) => found.push({ kind, nodeId: node?.id ?? null, node: node?.name ?? '', note, ...(texts && { before: cut(texts[0]), after: cut(texts[1]) }) });
  const changed = (node, note, texts) => say('changed', node, note, texts);

  if (before.name !== after.name) changed(null, `اسم الآلية من «${before.name}» إلى «${after.name}»`);
  if ((before.description ?? '') !== (after.description ?? '')) changed(null, 'وصف الآلية', [before.description, after.description]);
  const input = { id: INPUT_ID, name: 'المدخل الأولي' };
  if (before.input.text !== after.input.text) changed(input, 'النص', [before.input.text, after.input.text]);
  const files = [before, after].map((w) => w.input.fileIds ?? []);
  if (!sameSettings(...files)) changed(input, `الملفات المرفقة من ${files[0].length} إلى ${files[1].length}`);
  if (Boolean(before.input.share) !== Boolean(after.input.share)) changed(input, after.input.share ? 'سُمح بإرسال محتوى الملفات إلى Claude' : 'أُلغي السماح بإرسال محتوى الملفات إلى Claude');

  const old = new Map(nodesOf(before).map((n) => [n.id, n]));
  for (const node of nodesOf(after)) {
    const was = old.get(node.id);
    if (!was) { say('added', node, isCondition(node) ? 'شرط جديد' : 'وكيل جديد'); continue; }
    if (sameSettings(was, node)) continue;
    if (was.name !== node.name) changed(node, `الاسم من «${was.name}» إلى «${node.name}»`);
    links(was, node);
    (isCondition(node) ? condition : agent)(was, node);
  }
  const left = new Set(nodesOf(after).map((n) => n.id));
  for (const n of old.values()) if (!left.has(n.id)) say('removed', n, isCondition(n) ? 'حُذف الشرط' : 'حُذف الوكيل');
  if (!found.length && positions(before) !== positions(after)) say('moved', null, 'ترتيب البطاقات على اللوحة فقط');
  return found;

  function links(was, node) {
    const [a, b] = [sourcesOf(was), sourcesOf(node)];
    for (const s of b.filter((x) => !a.includes(x))) changed(node, `صار يستقبل من «${sourceName(after, s)}»`);
    // The link of a deleted card went with it, and that is told once.
    for (const s of a.filter((x) => !b.includes(x) && (x === INPUT_ID || nodesOf(after).some((n) => x.startsWith(n.id))))) changed(node, `لم يعد يستقبل من «${sourceName(s.includes('/') || s === INPUT_ID ? before : after, s)}»`);
  }
  function chosenModel(was, node) {
    if (was.model !== node.model) changed(node, `النموذج من ${modelName(was.model) || 'بلا نموذج'} إلى ${modelName(node.model) || 'بلا نموذج'}`);
    if (was.effort !== node.effort && node.effort) changed(node, `الجهد: ${EFFORT_NAMES[node.effort]}`);
    if ((was.via ?? 'project') !== (node.via ?? 'project')) changed(node, `طريقة الوصول إلى Claude: ${WAYS[node.via] ?? 'حسب المشروع'}`);
  }
  function agent(was, node) {
    if (was.role !== node.role) changed(node, 'الدور', [was.role, node.role]);
    if (was.icon !== node.icon) changed(node, 'الأيقونة');
    if (was.systemPrompt !== node.systemPrompt) changed(node, 'التعليمات', [was.systemPrompt, node.systemPrompt]);
    if ((was.by ?? 'model') !== (node.by ?? 'model')) changed(node, { script: 'صار ينفّذ عمله سكربت', workflow: 'صارت تنفّذ عمله آلية أخرى' }[node.by] ?? 'صار ينفّذ عمله النموذج');
    if (was.mode !== node.mode) changed(node, node.mode === 'approval' ? 'صار يتوقف لموافقتك' : 'صار يعمل دون توقف للموافقة');
    if (was.expectedOutput !== node.expectedOutput) changed(node, 'المخرج المتوقع', [was.expectedOutput, node.expectedOutput]);
    if (!sameSettings(outputOf(was), outputOf(node))) changed(node, 'نوع المخرج', [describeOutput(was), describeOutput(node)]);
    chosenModel(was, node);
    const parts = new Map(was.components.map((c) => [c.id, c]));
    for (const c of node.components) {
      const prior = parts.get(c.id);
      if (!prior) changed(node, `أُضيف المكوّن «${titleOf(c)}»`);
      else if (!sameSettings(prior.config, c.config)) component(node, prior, c);
    }
    for (const c of was.components) if (!node.components.some((x) => x.id === c.id)) changed(node, `حُذف المكوّن «${titleOf(c)}»`);
  }
  function component(node, prior, c) {
    const keys = [...new Set([...Object.keys(prior.config), ...Object.keys(c.config)])].filter((k) => !sameSettings(prior.config[k] ?? null, c.config[k] ?? null));
    const text = keys.find((k) => TEXTS.includes(k) && typeof c.config[k] === 'string' && typeof prior.config[k] === 'string');
    const named = [...new Set(keys.filter((k) => k !== 'approved').map((k) => SETTINGS[k] ?? 'إعدادات أخرى'))];
    if (named.length) changed(node, `عُدّل المكوّن «${titleOf(c)}»: ${named.join('، ')}`, text && [prior.config[text], c.config[text]]);
    // Changed code loses its approval by itself; saying so adds nothing.
    else changed(node, c.config.approved ? `اعتُمد السكربت «${titleOf(c)}»` : `أُلغي اعتماد السكربت «${titleOf(c)}»`);
  }
  function condition(was, node) {
    if (was.kind !== node.kind) changed(node, `من يختار المسار: ${{ rules: 'قواعد محسوبة', user: 'قرارك', model: 'Claude' }[node.kind]}`);
    if (node.kind === 'model') chosenModel(was, node);
    const told = (b) => (node.kind === 'model' ? b.when ?? '' : node.kind === 'rules' && b.rules.length ? describeBranch(b) : '');
    const paths = new Map(was.branches.map((b) => [b.id, b]));
    for (const b of node.branches) {
      const prior = paths.get(b.id);
      if (!prior) changed(node, `أُضيف المسار «${b.label}»`);
      else {
        if (prior.label !== b.label) changed(node, `اسم المسار من «${prior.label}» إلى «${b.label}»`);
        if (!sameSettings({ ...prior, label: '' }, { ...b, label: '' })) changed(node, `شرط المسار «${b.label}»`, [told(prior), told(b)]);
      }
    }
    for (const b of was.branches) if (!node.branches.some((x) => x.id === b.id)) changed(node, `حُذف المسار «${b.label}»`);
    const kept = (list, other) => list.map((b) => b.id).filter((id) => other.some((x) => x.id === id)).join();
    if (kept(was.branches, node.branches) !== kept(node.branches, was.branches)) changed(node, 'ترتيب فحص المسارات');
    if (was.elseLabel !== node.elseLabel) changed(node, `اسم المسار الأخير من «${was.elseLabel}» إلى «${node.elseLabel}»`);
  }
}
const positions = (w) => JSON.stringify([w.input.position, w.report.position, ...nodesOf(w).map((n) => [n.id, n.position])]);
