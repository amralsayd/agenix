import multipart from '@fastify/multipart';
import { PassThrough } from 'node:stream';
import { invalid } from '../domain/errors.js';
import { LIMITS } from '../storage/files.js';
import * as schema from './schemas.js';

/** Moving a workflow in and out as a file, and building one from a description. */
export async function sharingRoutes(app, { sharing, drafts, edits, scriptDrafts }) {
  await app.register(multipart, { limits: { fileSize: LIMITS.archive, files: 1, fields: 0 } });
  const P = { params: schema.params('pid') };
  const W = { params: schema.params('pid', 'wid') };

  app.get('/projects/:pid/workflows/:wid/export', { schema: { ...W, querystring: schema.exportOptions } }, async (req, reply) => {
    const { name, data } = await sharing.pack(req.params.pid, req.params.wid, req.query.files === 'yes');
    return reply.type('application/zip').header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`).header('cache-control', 'no-store').send(Buffer.from(data));
  });

  app.post('/projects/:pid/workflows/import', { schema: P }, async (req, reply) => {
    let upload;
    try {
      const part = await req.file();
      if (part) upload = { name: part.filename || 'الملف', buffer: await part.toBuffer() };
    } catch (err) {
      if (err.code === 'FST_REQ_FILE_TOO_LARGE') throw invalid('الملف أكبر من 50MB.');
      throw err;
    }
    if (!upload) throw invalid('لم يصل أي ملف.');
    const validate = (content) => { if (!req.validateInput(content, schema.saveWorkflow)) throw invalid('محتوى الآلية في هذا الملف غير صالح. ربما عُدّل يدوياً أو جاء من إصدار آخر.'); };
    return reply.code(201).send(await sharing.unpack(req.params.pid, upload, validate));
  });

  /** One JSON message per line: the steps as Claude names them, then the workflow or the reason there is none. */
  app.post('/projects/:pid/workflows/draft', { schema: { ...P, body: schema.draftWorkflow } }, async (req, reply) => {
    const validate = (content) => { if (!req.validateInput(content, schema.saveWorkflow)) { req.log.warn('A drafted workflow did not fit the schema'); throw invalid('خرج مخطط الآلية غير مكتمل. أعد المحاولة، أو اكتب الشرح بتفصيل أكثر.'); } };
    const work = await drafts.begin(req.params.pid, req.body, validate);
    return answer(req, reply, work);
  });
  /** A proposal for the design that is there. Nothing is stored: the page shows it, and applies it when the designer agrees. */
  app.post('/projects/:pid/workflows/:wid/edit', { schema: { ...W, body: schema.editWorkflow } }, async (req, reply) => {
    const validate = (content) => { if (!req.validateInput(content, schema.saveWorkflow)) { req.log.warn('An edited workflow did not fit the schema'); throw invalid('خرج التعديل غير مكتمل، فلم يتغير شيء. أعد المحاولة، أو اكتب الطلب بتفصيل أكثر.'); } };
    return answer(req, reply, await edits.begin(req.params.pid, req.params.wid, req.body, validate));
  });
  /** The same for one script: a line with the suggestion, or with the reason there is none. */
  app.post('/projects/:pid/scripts/suggest', { schema: { ...P, body: schema.suggestScript } }, async (req, reply) => answer(req, reply, await scriptDrafts.begin(req.params.pid, req.body)));
}

function answer(req, reply, work) {
  const out = new PassThrough();
  const emit = (message) => { if (!out.destroyed) out.write(`${JSON.stringify(message)}\n`); };
  work(emit, () => !out.destroyed)
    .catch((err) => { if (!err.statusCode) req.log.error(err); emit({ type: 'error', message: err.statusCode ? err.message : 'حدث خطأ غير متوقع. التفاصيل في سجل الحاوية.' }); })
    .finally(() => out.end());
  return reply.type('application/x-ndjson; charset=utf-8').header('cache-control', 'no-store').send(out);
}
