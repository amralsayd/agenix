import Anthropic from '@anthropic-ai/sdk';
import { AppError, invalid } from '../domain/errors.js';

const TOTAL_LIMIT_MS = 30 * 60_000;
export const NO_KEY = 'لا يوجد مفتاح Claude API في الملف \u2066.env\u2069';

/** What went wrong, in words the user can act on. Never the raw error: it carries request details. */
function explain(err) {
  if (err instanceof AppError) return err;
  const said = err.error?.error?.message;
  const detail = said ? ` التفاصيل: ${String(said).slice(0, 300)}` : '';
  if (err instanceof Anthropic.APIConnectionTimeoutError || err instanceof Anthropic.APIUserAbortError) return invalid('استغرق Claude وقتاً أطول من الحد. أعد المحاولة، أو اختر جهداً أقل.');
  if (err instanceof Anthropic.APIConnectionError) return invalid('تعذّر الاتصال بخدمة Claude. تأكد من اتصال الجهاز بالإنترنت ثم أعد المحاولة.');
  const known = {
    400: 'رفضت خدمة Claude الطلب.',
    401: 'مفتاح Claude غير صحيح أو أُلغي. راجع ANTHROPIC_API_KEY في الملف .env.',
    402: 'رصيد حساب Claude لا يكفي، أو توجد مشكلة في الدفع.',
    403: 'لا يملك مفتاح Claude صلاحية استخدام هذا النموذج.',
    404: 'هذا النموذج غير متاح لحسابك.',
    413: 'البيانات المرسلة إلى Claude أكبر من الحد. قلّل الملفات أو الصفوف المرسلة.',
    429: 'تجاوزت حد الاستخدام في حساب Claude. انتظر قليلاً ثم أعد المحاولة.',
    529: 'خدمة Claude مزدحمة الآن. أعد المحاولة بعد قليل.',
  }[err.status];
  if (known) return invalid([400, 402, 403, 404, 429].includes(err.status) ? known + detail : known);
  if (err.status >= 500) return invalid('حدث خطأ مؤقت في خدمة Claude. أعد المحاولة بعد قليل.');
  if (err instanceof Anthropic.AnthropicError) return invalid('انقطع رد Claude قبل أن يكتمل. أعد المحاولة.');
  return err;
}

const STOPPED = {
  refusal: 'اعتذر Claude عن هذا الطلب لأسباب تتعلق بالسلامة. راجع التعليمات والبيانات، أو اختر نموذجاً آخر.',
  max_tokens: 'انقطع النص لأنه بلغ أقصى طول مسموح. اطلب نتيجة أقصر، أو اختر جهداً أقل.',
  model_context_window_exceeded: 'البيانات أطول مما يستوعبه النموذج. قلّل الملفات أو الصفوف المرسلة.',
  schema_enforcement_failed: 'لم يُرجع Claude رداً بالشكل المطلوب. أعد المحاولة.',
};

/** Null without a key: the application works fully without Claude. */
export function createClaude({ apiKey, baseURL, maxRetries = 2 }) {
  if (!apiKey) return null;
  const client = new Anthropic({ apiKey, ...(baseURL && { baseURL }), maxRetries, logLevel: 'off', openTelemetry: false });

  /** Yields text as it is written and `{ usage }` whenever the service reports it, so an interrupted answer is still counted. */
  async function* stream({ model, effort, maxTokens, system, content, format }) {
    let stop = null;
    try {
      const events = client.messages.stream({
        model, max_tokens: maxTokens, system, messages: [{ role: 'user', content }],
        output_config: { effort, ...(format && { format }) },
      }, { signal: AbortSignal.timeout(TOTAL_LIMIT_MS) });
      for await (const e of events) {
        if (e.type === 'message_start') yield { usage: e.message.usage };
        if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') yield e.delta.text;
        if (e.type === 'message_delta') { stop = e.delta.stop_reason; yield { usage: e.usage }; }
      }
    } catch (err) {
      throw explain(err);
    }
    if (stop !== 'end_turn') throw invalid(STOPPED[stop] ?? 'انقطع رد Claude قبل أن يكتمل. أعد المحاولة.');
  }

  return {
    stream,
    /** Asks the service about each model. Free: nothing is generated. */
    check: (ids) => Promise.all(ids.map(async (id) => {
      try {
        await client.models.retrieve(id);
        return { id, ok: true, message: 'متاح' };
      } catch (err) {
        const known = explain(err);
        if (!known.statusCode) throw err;
        return { id, ok: false, message: known.message };
      }
    })),
  };
}

const sum = (u) => (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
/** Later reports replace earlier ones; the service sends running totals. */
export const readUsage = (old, usage) => ({ input: sum(usage) || old?.input || 0, output: usage.output_tokens ?? old?.output ?? 0 });

export function costOf(model, { input, output }) {
  const rate = model.longPrompt && input > model.longPrompt.over ? model.longPrompt : model;
  return Number(((input * rate.inputPerMTok + output * rate.outputPerMTok) / 1e6).toFixed(6));
}
