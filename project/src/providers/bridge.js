import http from 'node:http';
import { invalid } from '../domain/errors.js';

/** Keeps a command readable inside an Arabic sentence. */
const ltr = (text) => `\u2066${text}\u2069`;
export const BRIDGE_OFF = `agent-bridge متوقف. شغّله من مجلد أجينيكس بالأمر: ${ltr('./agent-bridge start')}`;
const CUT = 'انقطع الاتصال بـ agent-bridge قبل أن يكتمل الرد. تأكد أنه يعمل ثم أعد المحاولة.';
const SIGNED_OUT = 'لم تسجل الدخول في Claude Code. افتح الطرفية ونفّذ claude ثم \u2066/login\u2069';
const PROBLEMS = {
  missing: 'Claude Code غير مثبت على جهازك، وagent-bridge يعمل من خلاله.',
  signed_out: SIGNED_OUT,
  limit: 'بلغت حد الاستخدام في حساب Claude Code. انتظر حتى يتجدد، أو اختر نموذجاً أصغر، أو شغّل هذه الخطوة بمفتاح API.',
  too_long: 'البيانات أطول مما يستوعبه النموذج. قلّل الملفات أو الصفوف المرسلة.',
  too_much: 'انقطع النص لأنه بلغ أقصى طول مسموح. اطلب نتيجة أقصر.',
  model: 'هذا النموذج غير متاح في حساب Claude Code على جهازك. اختر نموذجاً آخر.',
  busy: 'خدمة Claude مزدحمة الآن. أعد المحاولة بعد قليل.',
  refusal: 'اعتذر Claude عن هذا الطلب لأسباب تتعلق بالسلامة. راجع التعليمات والبيانات، أو اختر نموذجاً آخر.',
  turns: 'فتح الوكيل ملفات السياق مرات كثيرة دون أن يكتب نتيجة. حدّد تعليماته أكثر ثم أعد المحاولة.',
  no_decision: 'لم يُرجع Claude رداً بالشكل المطلوب. أعد المحاولة.',
  late: 'استغرق Claude وقتاً أطول من الحد. أعد المحاولة، أو اختر جهداً أقل.',
  failed: 'توقف Claude Code قبل أن يكتب النتيجة.',
};
const explain = ({ error, detail }) => invalid(`${PROBLEMS[error] ?? PROBLEMS.failed}${detail && ['failed', 'model', 'limit'].includes(error) ? ` التفاصيل: ${detail}` : ''}`);

/** Talks to the bridge on the user's machine through a socket file in the shared data folder. */
export function createBridgeClient({ socketPath }) {
  const open = (method, path, body, signal) => new Promise((resolve, reject) => {
    const req = http.request({ socketPath, method, path, signal, headers: { host: 'localhost', ...(body && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }) } }, resolve);
    req.on('error', reject);
    req.end(body);
  });

  return {
    /** Ready, or the reason it is not. Asks nothing of Claude, so it is free. */
    async status() {
      try {
        const res = await open('GET', '/health', undefined, AbortSignal.timeout(25_000));
        let text = '';
        for await (const c of res) text += c;
        const { installed, version, signedIn } = JSON.parse(text);
        if (!installed) return { ready: false, reason: PROBLEMS.missing };
        if (signedIn === false) return { ready: false, reason: SIGNED_OUT };
        return { ready: true, version };
      } catch {
        return { ready: false, reason: BRIDGE_OFF };
      }
    },

    async* stream({ model, effort, system, content, format, files = [], tools = false }) {
      const body = JSON.stringify({
        model, effort, system, tools, prompt: content.filter((c) => c.type === 'text').map((c) => c.text).join('\n\n'),
        ...(format && { schema: format.schema }), files: files.map((f) => ({ path: f.path, base64: f.data.toString('base64') })),
      });
      const abort = new AbortController();
      let answered = false;
      let res;
      try {
        res = await open('POST', '/run', body, abort.signal);
      } catch {
        throw invalid(BRIDGE_OFF);
      }
      try {
        if (res.statusCode === 413) throw invalid('ملفات السياق المشترك أكبر من الحد. قلّل الملفات المسموح بإرسالها.');
        if (res.statusCode !== 200) throw invalid('رفض agent-bridge الطلب. تأكد أنه من نسخة أجينيكس نفسها: أوقفه ثم شغّله من جديد.');
        let rest = '';
        res.setEncoding('utf8');
        for await (const chunk of res) {
          const lines = (rest + chunk).split('\n');
          rest = lines.pop();
          for (const line of lines) {
            const e = JSON.parse(line);
            if (e.error) throw explain(e);
            if (e.done) answered = true;
            else yield typeof e.text === 'string' ? e.text : e;
          }
        }
      } catch (err) {
        throw err.statusCode ? err : invalid(CUT);
      } finally {
        abort.abort(); // also ends the work there when nobody listens any more
      }
      if (!answered) throw invalid(CUT);
    },
  };
}
