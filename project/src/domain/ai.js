// The two ways a Claude model can be reached, shared by the server and the web client.
export const WAYS = { bridge: 'agent-bridge', api: 'مفتاح Claude API' };
export const EFFORT_NAMES = { low: 'منخفض', medium: 'متوسط', high: 'عالٍ', xhigh: 'عالٍ جداً', max: 'أقصى' };
/** What a project uses until its owner chooses otherwise. */
export const AI_DEFAULTS = { aiVia: 'bridge', sharedContext: true, aiTools: true };

/** A card follows its project unless it was given its own way. */
export const viaOf = (node, project) => (node.via in WAYS ? node.via : project?.aiVia ?? AI_DEFAULTS.aiVia);
