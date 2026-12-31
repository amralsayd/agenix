// Services reached through MCP: what each one needs to be connected. Shared by the server and the web client.
const google = 'https://www.googleapis.com/auth/';

/** `types` are the ways to sign in, the usual one first. `settings` fills the connection form. */
export const SERVICES = {
  postgres: { name: 'PostgreSQL', icon: 'database', database: true, types: ['database'], port: '5432', ssl: 'disable' },
  // Since MySQL 8 the password only travels over an encrypted link, and the server has one ready.
  mysql: { name: 'MySQL', icon: 'database', database: true, types: ['database'], port: '3306', ssl: 'require' },
  sqlite: { name: 'SQLite', icon: 'database', database: true, types: ['database'] },
  gmail: {
    name: 'Gmail', icon: 'envelope', types: ['oauthCode'], baseUrl: 'https://gmailmcp.googleapis.com/mcp/v1self',
    settings: { authorizeUrl: 'https://accounts.google.com/o/oauth2/v2/auth', tokenUrl: 'https://oauth2.googleapis.com/token', scope: ['gmail.readonly', 'gmail.compose', 'gmail.modify'].map((s) => google + s).join(' '), clientAuth: 'body' },
    // Without these Google gives no refresh token, and the link would end after an hour.
    authorize: { access_type: 'offline', prompt: 'consent' },
  },
  slack: {
    name: 'Slack', icon: 'hashtag', types: ['bearer', 'oauthCode'], baseUrl: 'https://mcp.slack.com/mcp',
    settings: { authorizeUrl: 'https://slack.com/oauth/v2_user/authorize', tokenUrl: 'https://slack.com/api/oauth.v2.user.access', scope: 'search:read.public,search:read.users,channels:read,channels:history,users:read,chat:write', clientAuth: 'body' },
  },
  github: { name: 'GitHub', icon: 'code', types: ['bearer'], baseUrl: 'https://api.githubcopilot.com/mcp/' },
  gitlab: {
    name: 'GitLab', icon: 'branch', types: ['bearer', 'oauthCode'], baseUrl: 'https://gitlab.com/api/v4/mcp',
    settings: { authorizeUrl: 'https://gitlab.com/oauth/authorize', tokenUrl: 'https://gitlab.com/oauth/token', scope: 'mcp', clientAuth: 'body' },
  },
  telegram: { name: 'Telegram', icon: 'telegram', channel: true, limit: 4096, types: ['bearer'], baseUrl: 'https://api.telegram.org' },
  // The version is part of the address, so it can be raised without a new release.
  whatsapp: { name: 'WhatsApp', icon: 'whatsapp', channel: true, limit: 4096, types: ['bearer'], extra: ['appSecret'], account: 'معرّف رقم الهاتف (Phone number ID)', baseUrl: 'https://graph.facebook.com/v26.0' },
  messenger: { name: 'Messenger', icon: 'messenger', channel: true, limit: 2000, types: ['bearer'], extra: ['appSecret'], account: 'معرّف الصفحة (Page ID)', baseUrl: 'https://graph.facebook.com/v26.0' },
  mcp: { name: 'خادم MCP آخر', icon: 'plug', types: ['bearer', 'none', 'apiKey', 'basic', 'oauthClient', 'oauthCode'], baseUrl: '' },
};
/** What a component is made for: one of the services, or any database. */
export const familyOf = (service) => (SERVICES[service]?.database ? 'database' : service);
/** Services that carry messages; the others are reached through MCP. */
export const CHANNELS = Object.fromEntries(Object.entries(SERVICES).filter(([, s]) => s.channel));
export const FAMILIES = [...new Set(Object.keys(SERVICES).filter((s) => !CHANNELS[s]).map(familyOf))];
export const servicesIn = (family) => Object.keys(SERVICES).filter((s) => familyOf(s) === family);
export const SSL = { disable: 'بلا تشفير (شبكة محلية)', require: 'مشفّر', 'verify-full': 'مشفّر مع التحقق من الشهادة' };
