import { ALL_OPS, MEASURES, SUBJECTS } from '../domain/conditions.js';
import { CONNECTION_TYPES, METHODS, SHAPES, SHOWS } from '../domain/components.js';
import { COLUMN_TYPES, OUTPUT_KINDS } from '../domain/output.js';
import { WAYS } from '../domain/ai.js';
import { CHANNELS, FAMILIES, SERVICES, SSL } from '../domain/services.js';
import { ACCEPT } from '../domain/tables.js';
import { LANGUAGES, SCRIPT_OUTPUTS, SOURCE_KINDS } from '../domain/script.js';
import { PAGE_STEPS, SELF_STEPS } from '../domain/browser.js';
import { AUTHS, TRIGGERS } from '../domain/triggers.js';

export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

const text = (maxLength, minLength = 0) => ({ type: 'string', minLength, maxLength });
const title = { ...text(120, 1), pattern: '\\S' };
const uuid = { type: 'string', pattern: '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' };
const object = (properties, required = Object.keys(properties)) => ({
  type: 'object', additionalProperties: false, properties, required,
});
const position = object({ x: { type: 'number' }, y: { type: 'number' } });

export const params = (...names) => object(Object.fromEntries(names.map((n) => [n, uuid])));

const projectFields = {
  name: title,
  description: text(1000),
  color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
  defaultModel: text(80, 1),
  defaultEffort: { enum: EFFORTS },
  sharedInstructions: text(20000),
};
/** How the project reaches Claude; left out, the defaults of AI_DEFAULTS apply. */
const aiFields = { aiVia: { enum: Object.keys(WAYS) }, sharedContext: { type: 'boolean' }, aiTools: { type: 'boolean' } };
export const createProject = object({ ...projectFields, ...aiFields }, Object.keys(projectFields));
export const updateProject = { ...object({ ...projectFields, ...aiFields, archived: { type: 'boolean' } }, []), minProperties: 1 };

export const createWorkflow = object({ name: title, description: text(1000) });

const pairs = { type: 'array', maxItems: 100, items: object({ name: text(500), value: text(20000) }) };
const fileIds = { type: 'array', maxItems: 200, uniqueItems: true, items: uuid };
/** Whether raw content may be sent to a real model. Missing means no. */
const share = { type: 'boolean' };
/** A value read from an opened page: where it is, and what of it. */
const taken = object({ name: text(120), css: text(2000), what: { enum: ['text', 'link', 'image', 'value'] } });
const typed = (type, config) => object({ id: uuid, type: { const: type }, config });
const testOp = { enum: Object.keys(ALL_OPS) };
const test = object({ column: text(300), op: testOp, value: text(1000) });
const maybeTest = { anyOf: [{ type: 'null' }, test] };
const columns = { type: 'array', maxItems: 20, items: text(300) };
const list = (items, maxItems = 20) => ({ type: 'array', maxItems, items });
const tableRef = object({ id: { type: 'string', pattern: `^(${uuid.pattern.slice(1, -1)})?$` }, sheet: text(300) });
const dataTool = (type, config, required) => typed(type, object({ name: text(120), table: tableRef, ...config }, required && ['name', 'table', ...required]));
export const component = {
  oneOf: [
    typed('ask', object({ label: text(120), hint: text(1000), accept: { enum: Object.keys(ACCEPT) }, multiple: { type: 'boolean' }, required: { type: 'boolean' }, sampleIds: fileIds, share }, ['label', 'hint', 'accept', 'multiple', 'required', 'sampleIds'])),
    dataTool('rows', { fields: list(object({ field: text(300), name: text(120) }), 50) }),
    dataTool('extract', { from: { enum: ['received', 'reply', 'step'] }, fields: list(object({ field: text(300), name: text(120) }), 50), sample: text(20000) }),
    typed('template', object({ name: text(120), text: text(50000), values: list(object({ name: text(120), table: tableRef, show: { enum: Object.keys(SHOWS) }, column: text(300) }), 50) })),
    typed('draw', object({ name: text(120), image: tableRef, table: tableRef, place: text(300), write: text(300), shape: { enum: Object.keys(SHAPES) }, color: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }, caption: text(300) })),
    typed('save', object({ name: text(120), table: tableRef, column: text(300) })),
    typed('script', object({
      name: text(120), language: { enum: Object.keys(LANGUAGES) }, code: text(100000), uses: list(object({ name: text(40), kind: { enum: Object.keys(SOURCE_KINDS) }, table: tableRef }), 20),
      output: { enum: Object.keys(SCRIPT_OUTPUTS) }, columns: list(text(300), 50),
      // The designer read this very code and agreed to it. Nothing runs in a workflow without it.
      approved: { type: 'boolean' },
    })),
    // `files` pairs a file request of the used workflow with files that this one already has.
    typed('workflow', object({
      name: text(120), workflowId: { type: 'string', pattern: `^(${uuid.pattern.slice(1, -1)})?$` }, input: text(20000), files: list(object({ ask: uuid, table: tableRef }), 50),
      output: { enum: Object.keys(SCRIPT_OUTPUTS) }, columns: list(text(300), 50),
    })),
    dataTool('check', { ranges: list(object({ column: text(300), min: text(40), max: text(40) })), titles: { type: 'array', minItems: 4, maxItems: 4, uniqueItems: true, items: text(80, 1) } }, ['ranges']),
    dataTool('filter', { match: { enum: ['all', 'any'] }, rules: list(test) }),
    dataTool('group', { by: columns, measures: list(object({ name: text(120), measure: { enum: Object.keys(MEASURES) }, column: text(300), where: maybeTest })) }),
    dataTool('formula', { a: text(300), op: { enum: ['add', 'sub', 'mul', 'div'] }, with: { enum: ['column', 'number'] }, b: text(300), number: text(300), times: text(40) }),
    dataTool('sort', { column: text(300), direction: { enum: ['asc', 'desc'] }, limit: text(300) }),
    dataTool('compare', { by: columns, period: text(300), from: text(300), to: text(300), value: text(300), change: text(80, 1) }, ['by', 'period', 'from', 'to', 'value']),
    dataTool('join', { other: tableRef, left: text(300), right: text(300) }),
    typed('files', object({ fileIds, share }, ['fileIds'])),
    typed('web', object({ url: text(4000) })),
    typed('browser', object({
      name: text(120), url: text(4000), connectionId: { anyOf: [uuid, { type: 'null' }] }, access: { enum: ['read', 'write'] },
      steps: list(object({ do: { enum: Object.keys(PAGE_STEPS) }, target: text(1000), value: text(20000) }), 40),
      text: { type: 'boolean' }, images: { type: 'boolean' }, values: list(taken, 30), share,
      self: { anyOf: [{ type: 'null' }, object({ task: text(20000), sites: list(text(300), 20), max: { type: 'integer', minimum: SELF_STEPS.min, maximum: SELF_STEPS.max }, goOn: { type: 'boolean' } })] },
      list: { anyOf: [{ type: 'null' }, object({ row: text(2000, 1), columns: list(taken, 30), next: text(1000), pages: { type: 'integer', minimum: 1, maximum: 30 } })] },
    }, ['name', 'url', 'connectionId', 'access', 'steps', 'text', 'list', 'values'])),
    typed('mcp', object({
      name: text(120), service: { enum: FAMILIES }, connectionId: { anyOf: [uuid, { type: 'null' }] }, access: { enum: ['read', 'write'] },
      tool: text(200), args: list(object({ name: text(200), kind: { enum: ['text', 'json'] }, value: text(100000) }), 100), sql: text(50000),
      // The server did not say whether this tool only reads, and the user vouched for it.
      vouched: { type: 'boolean' }, share,
    }, ['name', 'service', 'connectionId', 'access', 'tool', 'args', 'sql'])),
    typed('message', object({
      name: text(120), service: { enum: Object.keys(CHANNELS) }, connectionId: { anyOf: [uuid, { type: 'null' }] }, to: text(500), format: { enum: ['text', 'template'] },
      text: text(20000), template: text(512), language: text(20), params: list(object({ name: text(120), value: text(2000) }), 20),
    })),
    typed('http', object({
      connectionId: { anyOf: [uuid, { type: 'null' }] },
      method: { enum: METHODS },
      url: text(4000),
      query: pairs,
      headers: pairs,
      bodyType: { enum: ['none', 'json', 'form', 'text'] },
      body: text(500000),
      form: pairs,
      share,
    }, ['connectionId', 'method', 'url', 'query', 'headers', 'bodyType', 'body', 'form'])),
  ],
};
/** The shape of an agent's result. Missing means free text. */
const output = object({
  kind: { enum: Object.keys(OUTPUT_KINDS) },
  choices: { type: 'array', maxItems: 10, items: text(80) },
  columns: { type: 'array', maxItems: 20, items: object({ name: text(120), type: { enum: Object.keys(COLUMN_TYPES) }, hint: text(500) }) },
});
const outputs = { type: 'array', maxItems: 100, items: object({ id: uuid, name: text(120), output }) };
/** `related` holds the other components of the workflow, which a data component may read from. */
export const tryComponent = object({ component, related: { type: 'array', maxItems: 2000, items: component }, outputs, input: text(100000) }, ['component']);
/** What a script should do, and the names of what it can read. The data itself is never part of it. */
export const suggestScript = object({
  task: { ...text(20000, 1), pattern: '\\S' }, language: { enum: ['auto', ...Object.keys(LANGUAGES)] }, code: text(100000), problem: text(2000), agentOutput: { anyOf: [{ type: 'null' }, output] },
  sources: list(object({ name: text(40, 1), kind: { enum: Object.keys(SOURCE_KINDS) }, label: text(500), columns: list(text(300), 200) }), 100), model: text(80, 1), effort: { enum: EFFORTS }, via: { enum: ['project', ...Object.keys(WAYS)] },
}, ['task', 'language', 'sources', 'model', 'effort']);

export const lookAtPage = object({ component });

export const saveCase = object({ name: text(120, 1), component, related: { type: 'array', maxItems: 2000, items: component }, outputs }, ['name', 'component', 'related']);
export const checkCases = object({ component });

const via = { enum: ['project', ...Object.keys(WAYS)] };
const aiChoice = { model: text(80, 1), effort: { enum: EFFORTS }, via };
/** `external` is the user's yes to sending data to a real model, given for each run. */
export const createRun = object({ mode: { enum: ['test', 'live'] }, external: { type: 'boolean' }, only: uuid, input: text(100000), allPaths: { type: 'boolean' }, choices: { type: 'object', maxProperties: 500, propertyNames: uuid, additionalProperties: object(aiChoice, ['model', 'effort']) } }, ['mode']);
/** Another model for one card, in one run. */
export const chooseModel = object({ ...aiChoice, external: { type: 'boolean' } }, ['model', 'effort']);
export const advanceRun = object({ single: { type: 'boolean' } });
export const provideFiles = object({ files: { type: 'object', maxProperties: 20, propertyNames: uuid, additionalProperties: fileIds }, mapping: { type: 'object', maxProperties: 20, propertyNames: uuid, additionalProperties: list(object({ sheet: text(300), use: text(300), columns: { type: 'object', maxProperties: 200, additionalProperties: text(300) } }), 50) } }, ['files']);
export const chooseBranch = object({ branchId: text(36, 1) });
export const approveStep = object({ output: text(500000), resend: { type: 'boolean' } });

const httpUrl = (minLength) => ({ ...text(2000, minLength), pattern: minLength ? '^https?://[^\\s]+$' : '^(https?://[^\\s]+)?$' });
export const connection = object({
  name: title,
  type: { enum: Object.keys(CONNECTION_TYPES) },
  baseUrl: httpUrl(0),
  service: { enum: Object.keys(SERVICES) },
  settings: object({
    accountId: text(40), host: text(253), port: { type: 'string', pattern: '^\\d{0,5}$' }, database: text(200), ssl: { enum: Object.keys(SSL) }, fileId: { type: 'string', pattern: `^(${uuid.pattern.slice(1, -1)})?$` },
    keyIn: { enum: ['header', 'query'] },
    keyName: text(200),
    username: text(500),
    authorizeUrl: httpUrl(0),
    tokenUrl: httpUrl(0),
    clientId: text(1000),
    scope: text(4000),
    clientAuth: { enum: ['basic', 'body'] },
  }, []),
  secrets: object({ apiKey: text(10000), token: text(10000), password: text(10000), clientSecret: text(10000), appSecret: text(10000) }, []),
}, ['name', 'type', 'baseUrl', 'settings', 'secrets']);

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** An agent, or one path of a condition. */
const source = { type: 'string', pattern: `^${UUID}(/(${UUID}|else))?$` };
const inputs = object({ initial: { type: 'boolean' }, agentIds: { type: 'array', maxItems: 100, items: source } });
const optionalId = { type: 'string', pattern: `^(${UUID})?$` };
const op = { enum: Object.keys(ALL_OPS) };
const rule = object({
  subject: { enum: Object.keys(SUBJECTS) },
  fileId: optionalId,
  sheet: text(300),
  componentId: optionalId,
  path: text(500),
  measure: { enum: Object.keys(MEASURES) },
  column: text(300),
  where: { anyOf: [{ type: 'null' }, object({ column: text(300), op, value: text(1000) })] },
  op,
  value: text(1000),
  /** For a text: the earlier step it is taken from. Missing means what reached the condition. */
  from: optionalId,
}, ['subject', 'fileId', 'sheet', 'componentId', 'path', 'measure', 'column', 'where', 'op', 'value']);
/** Missing means the project's own way. */
const condition = object({
  id: uuid,
  name: text(120),
  kind: { enum: ['rules', 'user', 'model'] },
  model: text(80),
  effort: { enum: EFFORTS },
  via,
  inputs,
  branches: {
    type: 'array', minItems: 1, maxItems: 10,
    items: object({ id: uuid, label: text(80), match: { enum: ['all', 'any'] }, rules: { type: 'array', maxItems: 10, items: rule }, when: text(500) }, ['id', 'label', 'match', 'rules']),
  },
  elseLabel: text(80),
  position,
}, ['id', 'name', 'kind', 'inputs', 'branches', 'elseLabel', 'position']);

const agent = object({
  id: uuid,
  name: text(120),
  role: text(300),
  icon: text(40),
  model: text(80, 1),
  effort: { enum: EFFORTS },
  systemPrompt: text(50000),
  expectedOutput: text(5000),
  output,
  mode: { enum: ['auto', 'approval'] },
  inputs,
  components: { type: 'array', maxItems: 20, items: component },
  position,
  via,
  /** Who makes the result. Missing means the model. */
  by: { enum: ['model', 'script', 'workflow'] },
}, ['id', 'name', 'role', 'icon', 'model', 'effort', 'systemPrompt', 'expectedOutput', 'mode', 'inputs', 'components', 'position']);
export const saveWorkflow = object({
  revision: { type: 'integer', minimum: 1 },
  name: title,
  description: text(1000),
  input: object({ text: text(100000), fileIds, share, position }, ['text', 'fileIds', 'position']),
  report: object({ position }),
  agents: { type: 'array', maxItems: 100, items: agent },
  conditions: { type: 'array', maxItems: 50, items: condition },
}, ['revision', 'name', 'description', 'input', 'report', 'agents']);

export const exportOptions = object({ files: { enum: ['yes', 'no'] } }, []);
/** A description in the user's words, and the model that turns it into a workflow. */
export const draftWorkflow = object({ text: { ...text(20000, 10), pattern: '\\S' }, model: text(80, 1), effort: { enum: EFFORTS }, via });

/** A change to the design, in the user's words. */
export const editWorkflow = object({ text: { ...text(20000, 3), pattern: '\\S' }, model: text(80, 1), effort: { enum: EFFORTS }, via });

/** `note` is what the designer wants to say about the version, beside the changes that are told by themselves. */
export const createVersion = object({ name: title, note: text(1000) }, ['name']);
/** Without `vid` the fork starts from the design as it is now. */
export const forkWorkflow = object({ name: title, vid: uuid }, ['name']);

const triggerFields = {
  name: title, enabled: { type: 'boolean' }, mode: { enum: ['test', 'live'] }, external: { type: 'boolean' }, perDay: { type: 'integer', minimum: 1, maximum: 5000 },
  connectionId: { anyOf: [uuid, { type: 'null' }] }, sample: text(100000),
  settings: object({
    auth: { enum: Object.keys(AUTHS) }, result: { type: 'boolean' },
    every: { enum: ['minutes', 'day', 'week'] }, minutes: { type: 'integer', minimum: 5, maximum: 10080 }, time: { type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' },
    days: { type: 'array', maxItems: 7, uniqueItems: true, items: { type: 'integer', minimum: 0, maximum: 6 } }, zone: text(80),
    workflowId: optionalId, when: { enum: ['done', 'failed', 'any'] },
  }, []),
};
export const createTrigger = object({ kind: { enum: Object.keys(TRIGGERS) }, wid: uuid, ...triggerFields });
export const updateTrigger = object(triggerFields);
export const appSettings = object({ publicUrl: { ...text(500), pattern: '^\\s*(https?://[^\\s]+)?\\s*$' }, language: { enum: ['ar', 'en'] } }, []);
const day = { type: 'string', pattern: '^(\\d{4}-\\d{2}-\\d{2})?$' };
export const usageQuery = object({ from: day, to: day, wid: uuid, zone: text(80, 1) }, []);
