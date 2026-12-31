import multipart from '@fastify/multipart';
import { lookAtPage } from '../components/browser.js';
import { checkChannel } from '../components/message.js';
import { mcpAuth } from '../components/mcp.js';
import { runComponent } from '../components/run.js';
import { trialTables } from '../components/trial.js';
import { invalid } from '../domain/errors.js';
import { CHANNELS } from '../domain/services.js';
import { listTables, listTools } from '../net/mcp.js';
import { LIMITS } from '../storage/files.js';
import * as schema from './schemas.js';

const MAX_UPLOAD = 100 * 1024 * 1024;
const MAX_FILES = 20;

/** Files, connections and trying a single component. */
export async function toolRoutes(app, { files, connections, cases, scripts }) {
  await app.register(multipart, { limits: { fileSize: LIMITS.archive, files: MAX_FILES, fields: 0 } });
  const P = { params: schema.params('pid') };
  const item = { params: schema.params('pid', 'id') };
  const base = '/projects/:pid';

  app.get(`${base}/files`, { schema: P }, (req) => files.list(req.params.pid));
  app.post(`${base}/files`, { schema: P }, async (req, reply) => {
    const uploads = [];
    let total = 0;
    try {
      for await (const part of req.files()) {
        const buffer = await part.toBuffer();
        total += buffer.length;
        if (total > MAX_UPLOAD) throw invalid('مجموع الملفات أكبر من 100MB. ارفعها على دفعات.');
        uploads.push({ name: (part.filename || 'ملف بلا اسم').slice(0, 250), buffer });
      }
    } catch (err) {
      if (err.code === 'FST_REQ_FILE_TOO_LARGE') throw invalid('أحد الملفات أكبر من الحد (10MB للملف، و50MB للملف المضغوط).');
      if (err.code === 'FST_FILES_LIMIT') throw invalid(`يمكن رفع ${MAX_FILES} ملفاً في المرة. ارفع البقية بعدها، أو اجمعها في ملف ZIP.`);
      throw err;
    }
    if (!uploads.length) throw invalid('لم يصل أي ملف.');
    return reply.code(201).send(await files.save(req.params.pid, uploads));
  });
  app.get(`${base}/files/:id/content`, { schema: item }, async (req, reply) => {
    const { pid, id } = req.params;
    const meta = await files.get(pid, id);
    // Only verified raster images open in the page; anything else could carry scripts, so it downloads.
    const inline = meta.kind === 'image';
    return reply
      .header('content-type', meta.mime)
      .header('content-disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(meta.name.split('/').at(-1))}`)
      .header('content-security-policy', "default-src 'none'; sandbox")
      .send(await files.read(pid, id));
  });
  app.delete(`${base}/files/:id`, { schema: item }, async (req, reply) => {
    await files.remove(req.params.pid, req.params.id);
    return reply.code(204).send();
  });

  app.get(`${base}/connections`, { schema: P }, (req) => connections.list(req.params.pid));
  app.post(`${base}/connections`, { schema: { ...P, body: schema.connection } }, async (req, reply) =>
    reply.code(201).send(await connections.create(req.params.pid, req.body)));
  app.put(`${base}/connections/:id`, { schema: { ...item, body: schema.connection } }, (req) =>
    connections.update(req.params.pid, req.params.id, req.body));
  app.delete(`${base}/connections/:id`, { schema: item }, async (req, reply) => {
    await connections.remove(req.params.pid, req.params.id);
    return reply.code(204).send();
  });
  // What a connected service offers: tables of a database, or tools of a server. It also shows that the connection works.
  app.get(`${base}/connections/:id/explore`, { schema: item }, async ({ params: { pid, id } }) => {
    const auth = await mcpAuth({ connections, pid }, id);
    if (CHANNELS[auth.connection.service]) return checkChannel(auth);
    return auth.connection.type === 'database' ? listTables(auth, { files, pid }) : { tools: await listTools(auth) };
  });
  app.post(`${base}/connections/:id/link`, { schema: item }, (req) =>
    connections.startLink(req.params.pid, req.params.id, `http://${req.headers.host}/oauth/callback`));

  const W = { params: schema.params('pid', 'wid') };
  const C = { params: schema.params('pid', 'wid', 'id') };
  const casesUrl = `${base}/workflows/:wid/cases`;
  app.get(casesUrl, { schema: W }, (req) => cases.list(req.params));
  app.post(casesUrl, { schema: { ...W, body: schema.saveCase } }, async (req, reply) => reply.code(201).send(await cases.save(req.params, req.body)));
  app.post(`${casesUrl}/check`, { schema: { ...W, body: schema.checkCases } }, (req) => cases.check(req.params, req.body.component));
  app.put(`${casesUrl}/:id`, { schema: { ...C, body: schema.checkCases } }, (req) => cases.accept(req.params, req.params.id, req.body.component));
  app.delete(`${casesUrl}/:id`, { schema: C }, async (req, reply) => {
    await cases.remove(req.params, req.params.id);
    return reply.code(204).send();
  });

  app.post(`${base}/pages/look`, { schema: { ...P, body: schema.lookAtPage } }, async (req) => {
    if (req.body.component.type !== 'browser') throw invalid('هذا المكوّن لا يفتح صفحات.');
    return lookAtPage(req.body.component.config, { pid: req.params.pid, connections });
  });
  app.post(`${base}/components/try`, { schema: { ...P, body: schema.tryComponent } }, (req) => {
    const { pid } = req.params;
    const { component: asked, related = [], outputs = [], input } = req.body;
    // Trying a script is how its designer decides, and it works in its closed place. Other scripts it reads need their yes.
    const component = asked.type === 'script' ? { ...asked, config: { ...asked.config, approved: true } } : asked;
    const tables = trialTables({ pid, files, connections, related, outputs, scripts, input });
    return runComponent(component, { pid, live: false, files, connections, tables });
  });
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (title, text) => `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>
<body style="font:18px/1.7 system-ui;background:#f7f6f2;color:#22251f;display:grid;place-content:center;min-height:90vh;text-align:center;padding:20px">
<h1 style="font-size:1.4rem">${title}</h1><p>${escapeHtml(text)}</p><script>new BroadcastChannel('agenix').postMessage('connections')</script></body></html>`;

/** The page an OAuth service sends the user back to. */
export async function oauthCallback(app, { connections }) {
  app.get('/oauth/callback', async (req, reply) => {
    reply.type('text/html; charset=utf-8').header('cache-control', 'no-store');
    const query = Object.fromEntries(Object.entries(req.query).map(([k, v]) => [k, String(v)]));
    try {
      const connection = await connections.finishLink(query);
      return reply.send(page('تم ربط الحساب', `الاتصال «${connection.name}» جاهز. يمكنك إغلاق هذه النافذة.`));
    } catch (err) {
      if (!err.statusCode) throw err;
      return reply.code(400).send(page('لم يكتمل الربط', err.message));
    }
  });
}
