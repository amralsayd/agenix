// The example project: ready workflows that show how the tools work together.
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ARABIC_ONLY } from '../domain/lang/index.js';

const DATA = path.join(import.meta.dirname, 'data');
const FILES = ['درجات المتعلمين.csv', 'درجات فصل مستقر.csv', 'درجات فصل متفوق.csv', 'بيانات الدوري.xlsx'];
const COLUMN = 420;

export const tool = (type, config) => ({ id: randomUUID(), type, config });
export const from = (component, sheet = '') => ({ id: component.id, sheet });
export const test = (column, op, value) => ({ column, op, value: String(value) });
export const m = (measure, column, name, where = null) => ({ measure, column, name, where });
const ask = (label, hint, sampleIds) => tool('ask', { label, hint, accept: 'table', multiple: false, required: true, sampleIds });
const check = (name, table, ranges) => tool('check', { name, table, ranges, titles: ['رقم الصف', 'العمود', 'القيمة', 'المشكلة'] });
export const filter = (name, table, match, ...rules) => tool('filter', { name, table, match, rules });
export const group = (name, table, by, ...measures) => tool('group', { name, table, by, measures });
const formula = (name, table, a, op, b, times = 1) => tool('formula', { name, table, a, op, with: 'column', b, number: '', times: String(times) });
export const sort = (name, table, column, direction = 'desc', limit = '') => tool('sort', { name, table, column, direction, limit: String(limit) });
const compare = (name, table, by, period, a, b, value) => tool('compare', { name, table, by, period, from: a, to: b, value, change: 'التغيّر' });
const join = (name, table, other, left, right) => tool('join', { name, table, other, left, right });
const get = (url, query = []) => tool('http', { connectionId: null, method: 'GET', url, query, headers: [], bodyType: 'none', body: '', form: [] });
const post = (url, body) => tool('http', { connectionId: null, method: 'POST', url, query: [], headers: [], bodyType: 'json', body: JSON.stringify(body, null, 2), form: [] });
export const rows = (name, reply, place, fields) => tool('rows', { name, table: from(reply, place), fields: Object.entries(fields).map(([field, title]) => ({ field, name: title })) });

const FIXED = 'اعتمد على الجداول المحسوبة كما هي، ولا تغيّر أي رقم ولا تضف أرقاماً من عندك.';

/** Cards are placed by column (from the right) and row, like the board draws them. */
export function board(defaults) {
  const at = (column, row) => ({ x: -COLUMN * column, y: row * 330 });
  return {
    agent: ([column, row], name, icon, role, prompt, expectedOutput, sources, components = [], mode = 'auto') => ({
      id: randomUUID(), name, icon, role, systemPrompt: `${prompt} ${components.length ? FIXED : ''}`.trim(), expectedOutput, mode, ...defaults, components,
      inputs: { initial: sources.includes('input'), agentIds: sources.filter((s) => s !== 'input').map((s) => s.id ?? s) }, position: at(column, row),
    }),
    condition: ([column, row], name, source, branches, elseLabel) => ({
      id: randomUUID(), name, kind: 'rules', inputs: { initial: false, agentIds: [source.id] }, elseLabel, position: at(column, row),
      branches: branches.map(([label, ...rules]) => ({ id: randomUUID(), label, match: 'all', rules })),
    }),
    flow: (name, description, text, columns, agents, conditions = []) => ({ name, description, input: { text, fileIds: [], position: at(0, 0) }, report: { position: at(columns, 0) }, agents, conditions }),
  };
}
const countOf = (component, op, value) => ({ subject: 'table', fileId: component.id, sheet: '', componentId: '', path: '', measure: 'rows', column: '', where: null, op, value: String(value) });

function firstSteps({ agent, flow }, ids) {
  const file = ask('ملف الدرجات', 'ملف CSV أو Excel، صف لكل درجة. جرّب ملف المثال أولاً.', [ids[0]]);
  const bySubject = group('متوسط كل مادة', from(file), ['المادة'], m('avg', 'الدرجة', 'المتوسط'), m('rows', '', 'عدد الدرجات'));
  const a = agent([1, 0], 'محلل المواد', 'chart-column', 'يطلب ملف الدرجات ويحسب متوسط كل مادة', 'اعرض متوسط كل مادة، وبيّن الأعلى والأدنى.', 'جدول متوسطات المواد', ['input'], [file, bySubject]);
  const b = agent([2, 0], 'كاتب الملخص', 'pen-nib', 'يكتب ملخصاً قصيراً من نتيجة المحلل', 'اكتب ملخصاً من ثلاث جمل عن النتيجة التي وصلتك.', 'ملخص قصير', [a]);
  return flow('1. ابدأ من هنا: ملف ونتيجة', 'أبسط آلية: وكيل يطلب منك ملفاً أثناء التشغيل ويحسب منه، ووكيل يكتب الملخص.', 'أريد معرفة مستوى الطلاب في كل مادة.', 3, [a, b]);
}

function learners({ agent, condition, flow }, ids) {
  const file = ask('ملف درجات المتعلمين', 'صف لكل متعلم في كل مادة وامتحان. جرّب الملفات الثلاثة: كل منها يقود إلى مسار مختلف.', ids.slice(0, 3));
  const flaws = check('مشكلات الملف', from(file), [{ column: 'الدرجة', min: '0', max: '100' }]);
  const valid = filter('الدرجات السليمة', from(file), 'all', test('الدرجة', 'gte', 0), test('الدرجة', 'lte', 100));
  const auditor = agent([1, 0], 'مدقق البيانات', 'clipboard-check', 'يطلب الملف ويفحصه ويستبعد القيم الخاطئة', 'اذكر المشكلات التي وُجدت في الملف وأثرها على التحليل.', 'قائمة المشكلات، والبيانات السليمة لبقية الوكلاء', ['input'], [file, flaws, valid]);

  const byClass = group('مستوى الصفوف والمواد', from(valid), ['الصف', 'المادة'], m('avg', 'الدرجة', 'المتوسط'), m('percent', '', 'نسبة النجاح', test('الدرجة', 'gte', 60)));
  const classes = agent([2, -0.6], 'محلل الصفوف والمواد', 'chart-column', 'يحسب المتوسط ونسبة النجاح لكل صف ومادة', 'قارن بين الصفوف والمواد، وبيّن أين المستوى أعلى وأين أدنى.', 'جدول الصفوف والمواد', [auditor], [byClass]);

  const averages = group('متوسط كل متعلم', from(valid), ['المتعلم', 'الصف'], m('avg', 'الدرجة', 'المتوسط'));
  const change = compare('التغيّر بين الامتحانين', from(valid), ['المتعلم'], 'الامتحان', 'الأول', 'الثالث', 'الدرجة');
  const profile = join('ملخص المتعلمين', from(averages), from(change), 'المتعلم', 'المتعلم');
  const people = agent([2, 0.6], 'محلل المتعلمين', 'users', 'يحسب متوسط كل متعلم وتغيّره بين الامتحانين الأول والثالث', 'صف مستوى المتعلمين واتجاههم بين الامتحانات.', 'جدول بمتوسط كل متعلم وتغيّره', [auditor], [averages, change, profile]);

  const struggling = filter('المتعثرون', from(profile), 'any', test('المتوسط', 'lt', 60), test('التغيّر', 'lt', -10));
  const ranked = sort('المتعثرون بالترتيب', from(struggling), 'المتوسط', 'asc');
  const finder = agent([3, 0.6], 'كاشف التعثر', 'search', 'يحدد من متوسطه دون 60 أو تراجع أكثر من 10 نقاط', 'اذكر المتعثرين وسبب إدراج كل منهم: انخفاض المتوسط أو التراجع.', 'قائمة المتعثرين مرتبة', [people], [struggling, ranked], 'approval');

  const where = group('تركّز التعثر', from(struggling), ['الصف'], m('rows', '', 'عدد المتعثرين'), m('avg', 'المتوسط', 'متوسطهم'));
  const gaps = agent([4, 0], 'محلل الفجوات', 'chart-line', 'يبيّن أين يتركز المتعثرون', 'اربط بين أماكن التعثر ومستوى الصفوف والمواد الذي وصلك.', 'أين يتركز التعثر', [classes, finder], [where]);

  const decision = condition([5, 0], 'كم عدد المتعثرين؟', gaps, [['12 فأكثر', countOf(struggling, 'gte', 12)], ['عدد قليل', countOf(struggling, 'gt', 0)]], 'لا يوجد متعثرون');
  const path = (i) => `${decision.id}/${decision.branches[i]?.id ?? 'else'}`;
  const wide = agent([6, -1], 'خطة تدخل شاملة', 'list-check', 'يضع خطة على مستوى الصفوف والمواد', 'ضع خطة علاجية على مستوى الصفوف والمواد الأكثر تعثراً، بخطوات ومسؤول ومدة.', 'خطة تدخل شاملة', [path(0)]);
  const single = agent([6, 0], 'خطط دعم فردية', 'headset', 'يضع خطة لكل متعلم متعثر', 'ضع خطة دعم قصيرة لكل متعلم متعثر.', 'خطة لكل متعلم', [path(1)]);
  const top = sort('أبرز المتفوقين', from(profile), 'المتوسط', 'desc', 10);
  const praise = agent([6, 1], 'تقرير التميّز', 'graduation-cap', 'يبرز المتفوقين وما نجح', 'اذكر أبرز المتفوقين، واقترح كيف يستمر هذا المستوى.', 'قائمة المتفوقين', [path(2)], [top]);
  const writer = agent([7, 0], 'كاتب التقرير', 'file-text', 'يجمع النتائج في تقرير للإدارة', 'اكتب تقريراً للإدارة: المستوى العام، ثم التعثر، ثم التوصية.', 'تقرير للإدارة', [classes, wide, single, praise]);
  return flow('2. تحليل نتائج المتعلمين', 'يطلب ملف الدرجات، يفحصه، يحسب مستوى الصفوف والمتعلمين، ثم يختار خطة مناسبة حسب عدد المتعثرين.',
    'نريد معرفة مستوى المتعلمين هذا الفصل، ومن يحتاج إلى دعم، وما الخطة المناسبة.', 8, [auditor, classes, people, finder, gaps, wide, single, praise, writer], [decision]);
}

function league({ agent, flow }, ids) {
  const file = ask('ملف بيانات الدوري', 'ملف Excel بورقتين: «اللاعبون» و«المباريات».', [ids[3]]);
  const [players, matches] = [from(file, 'اللاعبون'), from(file, 'المباريات')];
  const flaws = check('مشكلات ورقة اللاعبين', players, [{ column: 'الدقائق', min: '0', max: '90' }]);
  const scored = group('أهداف اللاعبين حسب النادي', players, ['النادي'], m('sum', 'الأهداف', 'من اللاعبين'));
  const official = group('أهداف المباريات حسب النادي', matches, ['النادي'], m('sum', 'له', 'من المباريات'));
  const both = join('أهداف الورقتين', from(scored), from(official), 'النادي', 'النادي');
  const gap = formula('الفرق', from(both), 'من المباريات', 'sub', 'من اللاعبين');
  const mismatch = filter('أندية لا تتطابق أهدافها', from(gap), 'all', test('الفرق', 'neq', 0));
  const auditor = agent([1, 0], 'مدقق البيانات', 'clipboard-check', 'يطلب ملف الدوري ويفحص تطابق الورقتين', 'اذكر القيم الناقصة أو المستحيلة، والأندية التي لا تتطابق أهدافها بين الورقتين.', 'قائمة المشكلات', ['input'], [file, flaws, scored, official, both, gap, mismatch]);

  const totals = group('نتائج الأندية', matches, ['النادي'], m('rows', '', 'لعب'), m('sum', 'له', 'له'), m('sum', 'عليه', 'عليه'), m('sum', 'النقاط', 'النقاط'));
  const goalGap = formula('الفارق', from(totals), 'له', 'sub', 'عليه');
  // Sorting keeps the previous order of equal rows, so points decide first and goal difference breaks ties.
  const byGap = sort('مرتبة بالفارق', from(goalGap), 'الفارق');
  const standings = sort('جدول الدوري', from(byGap), 'النقاط');
  const clubs = agent([2, -0.6], 'محلل الأندية', 'futbol', 'يحسب جدول الدوري', 'اعرض جدول الدوري، وعلّق على المتصدر والمتأخر وأقوى هجوم ودفاع.', 'جدول الدوري', [auditor], [totals, goalGap, byGap, standings]);

  const sums = group('أرقام اللاعبين', players, ['اللاعب', 'النادي', 'المركز'], m('sum', 'الدقائق', 'الدقائق'), m('sum', 'الأهداف', 'الأهداف'), m('sum', 'التمريرات الحاسمة', 'الصناعة'));
  const involved = formula('المساهمات', from(sums), 'الأهداف', 'add', 'الصناعة');
  const scorers = sort('الهدافون', from(involved), 'الأهداف', 'desc', 10);
  const people = agent([2, 0.6], 'محلل اللاعبين', 'users', 'يجمع أهداف كل لاعب ودقائقه ومساهماته', 'اعرض الهدافين، وعلّق على توزيعهم بين الأندية.', 'قائمة الهدافين', [auditor], [sums, involved, scorers]);

  const enough = filter('لعبوا 270 دقيقة فأكثر', from(involved), 'all', test('الدقائق', 'gte', 270));
  const per90 = formula('لكل 90 دقيقة', from(enough), 'المساهمات', 'div', 'الدقائق', 90);
  const efficient = sort('الأكثر كفاءة', from(per90), 'لكل 90 دقيقة', 'desc', 10);
  const efficiency = agent([3, 1], 'محلل الكفاءة', 'chart-line', 'يقيس المساهمات لكل 90 دقيقة', 'بيّن من يقدم أكثر مما تعكسه أهدافه، ومن يستحق دقائق أكثر.', 'أكثر عشرة لاعبين كفاءة', [people], [enough, per90, efficient]);

  const withClub = join('اللاعبون مع أنديتهم', from(involved), from(totals), 'النادي', 'النادي');
  const share = formula('حصته من أهداف ناديه %', from(withClub), 'الأهداف', 'div', 'له', 100);
  const influence = sort('الأكثر تأثيراً', from(share), 'حصته من أهداف ناديه %', 'desc', 10);
  const impact = agent([3, 0], 'محلل التأثير', 'brain', 'يحسب نسبة أهداف كل لاعب من أهداف ناديه', 'بيّن أي الأندية تعتمد على لاعب واحد، وما خطر ذلك.', 'أكثر عشرة لاعبين تأثيراً', [clubs, people], [withClub, share, influence], 'approval');

  const writer = agent([4, 0], 'كاتب التقرير الفني', 'file-text', 'يجمع التحليلات في تقرير فني', 'اكتب تقريراً فنياً: حال الأندية، أفضل اللاعبين، ومن يستحق دقائق أكثر.', 'تقرير فني', [clubs, efficiency, impact]);
  return flow('3. أداء لاعبي كرة القدم', 'يطلب ملف Excel بورقتين، يتأكد من تطابقهما، ثم يحسب جدول الدوري والهدافين والكفاءة والتأثير.',
    'نريد تقييم أداء الأندية واللاعبين، ومعرفة من يستحق دقائق لعب أكثر.', 5, [auditor, clubs, people, impact, efficiency, writer]);
}

function feasibility({ agent, flow }, _, templates) {
  const cards = ['idea-analyst', 'market-researcher', 'financial-analyst', 'report-writer'].map((id) => templates.find((t) => t.id === id)).filter(Boolean);
  const agents = [];
  for (const [i, t] of cards.entries()) agents.push(agent([i + 1, 0], t.name, t.icon, t.role, t.systemPrompt, t.expectedOutput, i ? agents.slice() : ['input'], [], t.mode));
  return flow('4. دراسة جدوى (نص فقط)', 'أربعة وكلاء يبني كل منهم على من قبله. لا تصبح دراسة فعلية إلا بعد ربط نموذج حقيقي.',
    'أريد افتتاح مقهى صغير قرب الجامعة يستهدف الطلاب، بمساحة 60 متراً ورأس مال محدود.', cards.length + 1, agents);
}

/** reqres.in is a public service made for trying requests; its people and colours are invented. */
export function apiCalls({ agent, condition, flow }) {
  const API = 'https://reqres.in/api';
  const all = [{ name: 'per_page', value: '12' }];
  const usersReply = get(`${API}/users`, all);
  const users = rows('المستخدمون', usersReply, 'data', { id: 'الرقم', first_name: 'الاسم الأول', last_name: 'اسم العائلة', email: 'البريد' });
  const reader = agent([1, 0], 'جالب المستخدمين', 'cloud-arrow-down', 'يطلب قائمة المستخدمين ويحوّل الرد إلى جدول', 'اذكر عدد المستخدمين الذين وصلوا، ونطاق البريد المشترك بينهم.', 'جدول المستخدمين', ['input'], [usersReply, users]);

  const inReply = { fileId: '', sheet: '', componentId: usersReply.id, column: '', where: null };
  const arrived = condition([2, 0], 'هل وصلت البيانات؟', reader, [['وصلت', { ...inReply, subject: 'list', path: 'data', measure: 'rows', op: 'gte', value: '1' }, { ...inReply, subject: 'field', path: 'page', measure: 'rows', op: 'eq', value: '1' }]], 'الرد فارغ');

  const coloursReply = get(`${API}/unknown`, all);
  const colours = rows('الألوان', coloursReply, 'data', { id: 'رقم اللون', name: 'اللون', year: 'السنة', color: 'رمز اللون' });
  const pairs = join('لون كل مستخدم', from(users), from(colours), 'الرقم', 'رقم اللون');
  const recent = filter('ألوان 2005 وما بعدها', from(pairs), 'all', test('السنة', 'gte', 2005));
  const latest = sort('الأحدث أولاً', from(recent), 'السنة');
  const matcher = agent([3, -0.6], 'رابط البيانات', 'object-group', 'يطلب قائمة الألوان ويربطها بالمستخدمين حسب الرقم', 'اذكر صاحب أحدث لون واسم اللون وسنته، وعدد من بقوا بعد التصفية.', 'جدول من مصدرين', [`${arrived.id}/${arrived.branches[0].id}`], [coloursReply, colours, pairs, recent, latest]);
  const alarm = agent([3, 0.6], 'منبّه غياب البيانات', 'triangle-exclamation', 'يعمل فقط إذا وصل الرد بلا سجلات', 'اكتب تنبيهاً من جملة واحدة: الخدمة ردّت لكن بلا سجلات.', 'تنبيه قصير', [`${arrived.id}/else`]);

  const sender = agent([4, -0.6], 'مُنشئ السجل', 'paper-plane', 'يرسل طلب إنشاء مستخدم تجريبي بعد موافقتك', 'اكتب باللغة الإنجليزية مسمى وظيفياً خيالياً من كلمتين أو ثلاث، مستوحى من اسم أحدث لون في الجدول. اكتب المسمى وحده، بلا شرح ولا علامات.', 'مسمى وظيفي قصير يُرسل في الطلب', [matcher], [post(`${API}/users`, { name: 'Agenix demo', job: '{{النتيجة}}' })], 'approval');
  return flow('5. طلبات API وقراءة الرد', 'يجلب من خدمة reqres.in التجريبية، ويحوّل الرد إلى جداول، ويربط بين مصدرين، ثم يرسل طلب إنشاء بعد موافقتك. يحتاج إلى الإنترنت.',
    'تأكد أن الآلية تطلب من الخدمة، وتقرأ الرد، وترسل إليها.', 5, [reader, matcher, alarm, sender], [arrived]);
}

/** The files of an example exist in both languages, with the same rows. */
const fileNames = (language, words) => FILES.map((name) => ({ stored: language === 'en' ? path.join('en', words.say(name)) : name, name: words.say(name) }));

export async function createExamples({ repo, files, config, language = 'ar', words = ARABIC_ONLY }) {
  const defaults = { model: config.defaultModel, effort: 'medium' };
  const uploads = await Promise.all(fileNames(language, words).map(async ({ stored, name }) => ({ name, buffer: await readFile(path.join(DATA, stored)) })));
  const project = await repo.createProject(words.sayAll({
    name: 'أمثلة أجينيكس', description: 'آليات جاهزة تشرح فكرة النظام. افتح أي آلية، ثم «التشغيل والاختبار»، ثم «ابدأ». البيانات خيالية، ويمكنك تعديل كل شيء.',
    color: '#2E6F63', defaultModel: defaults.model, defaultEffort: defaults.effort, sharedInstructions: '',
  }));
  const ids = (await files.save(project.id, uploads)).map((f) => f.id);
  // The list shows the latest first, so the first example is created last.
  for (const make of [apiCalls, feasibility, league, learners, firstSteps]) {
    const { name, description, ...content } = words.sayAll(make(board(defaults), ids, config.agentTemplates));
    const w = await repo.createWorkflow(project.id, { name, description });
    await repo.saveWorkflow(project.id, w.id, { revision: w.revision, name, description, ...content });
  }
  return repo.getProject(project.id);
}
