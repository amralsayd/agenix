// A workflow as one file that can be moved to another project or another device. Secrets never leave with it.
import { invalid } from '../domain/errors.js';
import { isCall } from '../domain/components.js';
import { linksIn } from '../domain/linked.js';
import { setupProblems } from '../domain/run.js';
import { titleOf } from '../domain/tables.js';
import { hasToken } from '../domain/templates.js';
import { fileName, zip } from '../domain/zip.js';
import { unzip } from '../storage/files.js';
import { SECRET_NAME } from './secrets.js';

const FORMAT = 'agenix-workflow';
const VERSION = 1;
const MAIN = 'workflow.json';

const componentsOf = (w) => w.agents.flatMap((a) => a.components);
const filesOf = (w) => [...new Set([...w.input.fileIds, ...componentsOf(w).flatMap((c) => c.config.fileIds ?? c.config.sampleIds ?? [])])];
const keepFiles = (w, change) => ({
  ...w, input: { ...w.input, fileIds: change(w.input.fileIds) },
  agents: w.agents.map((a) => ({ ...a, components: a.components.map((c) => (c.type === 'files' ? { ...c, config: { ...c.config, fileIds: change(c.config.fileIds) } } : c.type === 'ask' ? { ...c, config: { ...c.config, sampleIds: change(c.config.sampleIds) } } : c)) })),
});
const mapCalls = (w, change) => ({ ...w, agents: w.agents.map((a) => ({ ...a, components: a.components.map((c) => (isCall(c) ? { ...c, config: change(c.config, c, a) } : c)) })) });

/** Empties what looks like a key typed straight into a request. `cleared` collects where. */
function withoutSecrets(config, name, cleared) {
  const clean = (list) => list.map((p) => {
    if (!SECRET_NAME.test(p.name) || !p.value.trim() || hasToken(p.value)) return p;
    cleared.push(`«${p.name}» في «${name}»`);
    return { ...p, value: '' };
  });
  if (config.params) return config;
  if (config.steps) return { ...config, steps: config.steps.map((s) => { if (s.do !== 'type' || !SECRET_NAME.test(s.target) || !s.value.trim() || hasToken(s.value)) return s; cleared.push(`«${s.target}» في «${name}»`); return { ...s, value: '' }; }) };
  if (config.args) return { ...config, args: clean(config.args) };
  const url = config.url.replace(/([?&])([^=&#\s]+)=([^&#\s]*)/g, (whole, mark, key, value) => {
    if (!SECRET_NAME.test(key) || !value || hasToken(value)) return whole;
    cleared.push(`«${key}» في عنوان «${name}»`);
    return `${mark}${key}=`;
  }).replace(/^(\s*https?:\/\/)[^/?#@\s]+@/i, (_, start) => { cleared.push(`بيانات الدخول في عنوان «${name}»`); return start; });
  return { ...config, url, headers: clean(config.headers), query: clean(config.query), form: clean(config.form) };
}

export function createSharing({ repo, files, connections, config }) {
  /** What is left for the user to do before the workflow can run. */
  const openPoints = (w) => setupProblems(w, config.models, 'test').map(({ name, problem }) => (name ? `«${name}»: ${problem}` : problem));

  return {
    openPoints,

    async pack(pid, wid, withFiles) {
      const { name, description, input, report, agents, conditions } = await repo.getWorkflow(pid, wid);
      const known = await connections.list(pid);
      const cleared = [];
      let workflow = mapCalls({ name, description, input, report, agents, conditions }, (c, component, agent) => withoutSecrets(c, `${agent.name}: ${titleOf(component)}`, cleared));
      const used = new Set(componentsOf(workflow).map((c) => c.config.connectionId).filter(Boolean));
      const metas = [];
      for (const id of withFiles ? filesOf(workflow) : []) {
        const meta = await files.get(pid, id).catch((err) => { if (err.statusCode === 404) return null; throw err; });
        if (meta) metas.push(meta);
      }
      workflow = keepFiles(workflow, (ids) => ids.filter((id) => metas.some((m) => m.id === id)));
      const main = {
        format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(), workflow,
        connections: known.filter((c) => used.has(c.id)).map(({ id, name: title, type, baseUrl, service }) => ({ id, name: title, type, baseUrl, ...(service && { service }) })),
        files: metas.map(({ id, name: title }) => ({ id, name: title })), cleared,
        // Workflows it uses stay behind; their names tell what to bring as well.
        workflows: (await repo.listWorkflows(pid)).filter((w) => linksIn(workflow).some((l) => l.component.config.workflowId === w.id)).map(({ id, name: title }) => ({ id, name: title })),
      };
      const encoded = new TextEncoder().encode(JSON.stringify(main, null, 2));
      const data = zip([{ name: MAIN, data: encoded }, ...await Promise.all(metas.map(async (m) => ({ name: `files/${m.id}`, data: await files.read(pid, m.id) })))]);
      return { name: fileName(name, '.agenix.zip'), data };
    },

    /** Everything is checked before anything is stored. `validate` throws when the content has the wrong shape. */
    async unpack(pid, upload, validate) {
      const project = await repo.getProject(pid);
      const entries = await unzip(upload.buffer, upload.name);
      let main;
      try { main = JSON.parse(entries.find((e) => e.name === MAIN)?.buffer.toString('utf8')); } catch { /* handled below */ }
      if (main?.format !== FORMAT || !main.workflow) throw invalid('هذا الملف ليس آلية مصدّرة من أجينيكس.');
      if (main.version > VERSION) throw invalid('هذا الملف من إصدار أحدث من أجينيكس. حدّث التطبيق ثم أعد الاستيراد.');
      validate({ revision: 1, conditions: [], ...main.workflow });
      const notes = (Array.isArray(main.cleared) ? main.cleared : []).slice(0, 50).map((c) => `أُفرغت عند التصدير قيمة تبدو سرية: ${String(c).slice(0, 300)}. أضفها من جديد، والأفضل في «اتصال».`);
      let workflow = { conditions: [], ...main.workflow };
      const models = new Set(config.models.map((m) => m.id));
      const replaced = [...workflow.agents, ...workflow.conditions.filter((c) => c.model)].filter((n) => !models.has(n.model));
      if (replaced.length) {
        const model = (n) => (n.model && !models.has(n.model) ? { ...n, model: n.branches ? '' : project.defaultModel } : n);
        workflow = { ...workflow, agents: workflow.agents.map(model), conditions: workflow.conditions.map(model) };
        notes.push(`نموذج غير متاح هنا استُبدل بنموذج المشروع: ${replaced.map((n) => n.name).join('، ')}.`);
      }

      // Code that someone else approved is not approved here.
      if (componentsOf(workflow).some((c) => c.type === 'script')) {
        workflow = { ...workflow, agents: workflow.agents.map((a) => ({ ...a, components: a.components.map((c) => (c.type === 'script' ? { ...c, config: { ...c.config, approved: false } } : c)) })) };
        notes.push('في هذه الآلية سكربتات. اقرأها واعتمدها من إعداد المكوّن قبل التشغيل.');
      }
      const links = linksIn(workflow).filter((l) => l.component.config.workflowId);
      if (links.length) {
        const own = await repo.listWorkflows(pid);
        const named = Array.isArray(main.workflows) ? main.workflows : [];
        const lostLinks = links.filter((l) => !own.some((w) => w.id === l.component.config.workflowId));
        for (const { agent, component } of lostLinks) {
          const name = named.find((w) => w?.id === component.config.workflowId)?.name;
          notes.push(`«${agent.name}: ${titleOf(component)}» يستخدم آلية أخرى${name ? ` اسمها «${String(name).slice(0, 120)}»` : ''}. استوردها إلى هذا المشروع أو أنشئها، ثم اخترها من إعداد المكوّن.`);
        }
        const gone = new Set(lostLinks.map((l) => l.component.id));
        workflow = { ...workflow, agents: workflow.agents.map((a) => ({ ...a, components: a.components.map((c) => (gone.has(c.id) ? { ...c, config: { ...c.config, workflowId: '', files: [] } } : c)) })) };
      }
      const here = await connections.list(pid);
      const brought = Array.isArray(main.connections) ? main.connections : [];
      workflow = mapCalls(workflow, (c, component, agent) => {
        if (!c.connectionId) return c;
        const old = brought.find((b) => b?.id === c.connectionId);
        const same = old && here.find((h) => h.type === old.type && h.baseUrl === old.baseUrl && h.service === old.service && (h.type !== 'database' || h.name === old.name));
        const where = `«${agent.name}: ${titleOf(component)}»`;
        if (same) { notes.push(`${where} يستخدم اتصال هذا المشروع «${same.name}».`); return { ...c, connectionId: same.id }; }
        notes.push(`${where} يحتاج اتصالاً${old ? ` بالخدمة ${String(old.baseUrl || old.name).slice(0, 200)}` : ''}. أنشئه من إعداد المكوّن، فالمفاتيح لا تُصدَّر.`);
        if (component.type !== 'http') return { ...c, connectionId: null };
        const joined = old && !/^https?:/i.test(c.url) ? `${String(old.baseUrl).replace(/\/+$/, '')}/${c.url.replace(/^\/+/, '')}`.slice(0, 4000) : c.url;
        return { ...c, connectionId: null, url: joined };
      });

      const listed = (Array.isArray(main.files) ? main.files : []).filter((f) => filesOf(workflow).includes(f?.id));
      const uploads = listed.flatMap((f) => { const e = entries.find((x) => x.name === `files/${f.id}`); return e ? [{ id: f.id, name: String(f.name || 'ملف').slice(0, 250), buffer: e.buffer }] : []; });
      const ready = repo.checkWorkflow(workflow);
      // Stored one by one: a ZIP kept as a file would otherwise be opened into several.
      const ids = new Map();
      for (const { id, ...file } of uploads) { const saved = await files.save(pid, [file]); if (saved.length === 1) ids.set(id, saved[0].id); }
      const lost = filesOf(ready).filter((id) => !ids.has(id)).length;
      if (lost) notes.push(`ملفات مرفقة لم تأت مع الآلية: ${lost}. أرفقها من جديد.`);
      const created = await repo.addWorkflow(pid, keepFiles(ready, (list) => list.filter((id) => ids.has(id)).map((id) => ids.get(id))));
      return { id: created.id, name: created.name, notes, missing: openPoints(created) };
    },
  };
}
