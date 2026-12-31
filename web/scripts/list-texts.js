// Lists the texts that have no English yet: `npm run texts`. Exits with an error when there are any.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { findTexts, keysOf } from './texts.js';

const root = path.resolve(import.meta.dirname, '../..');
const files = (dir) => readdirSync(dir).flatMap((n) => { const f = path.join(dir, n); return statSync(f).isDirectory() ? files(f) : /\.jsx?$/.test(n) ? [f] : []; });
/** What only a model reads, and names that are the same in every language. */
const SKIP = /providers\/(prompt|context)\.js$|domain\/names\.js$|domain\/lang\//;
const FOR_MODEL = /^(أنت مصمم آليات|\n\nهذه المرة توجد آلية قائمة|‹سر|<workflow>|<description>|السكربت يعمل في مكان معزول|أنت تكتب سكربتاً|\n\nنتيجة السكربت هي نتيجة|أعد text|أعد table|، وصفاً واحداً|\. الأعمدة: \{0\}$|لا مصادر غير input|<script>|<problem>|اللغة: \{0\}\.\{1\}|اختر الأنسب، والأصل|أنت تتصفح مواقع ويب|جملة قصيرة تقول للمستخدم|رقم العنصر، أو 0|معلومات من هذه الصفحة تلزم|<before>|<page url|\n\nما جمعته:|\n\nعدد الصور المحفوظة|الصفحة فارغة أو لم تكتمل|\[للصفحة بقية|\[نهاية الصفحة|الخطوة \{0\} من \{1\}\.\{2\}| هذه آخر خطوة| اقترب الحد|لم يصل اختيارك|رد غير واضح|\. لم ينجح: |كررت الخطوة|\[\{0\} (صورة|قائمة|خانة|حقل)|، معطّل| \(مختارة\)|\[حقل كلمة مرور|: فيه «)/;
const dictionary = JSON.parse(existsSync(`${root}/project/src/domain/lang/en.json`) ? readFileSync(`${root}/project/src/domain/lang/en.json`, 'utf8') : '{}');
const missing = new Map();
for (const file of ['web/src', 'project/src'].flatMap((d) => files(path.join(root, d))).filter((f) => !SKIP.test(f))) {
  for (const key of keysOf(findTexts(file, readFileSync(file, 'utf8')))) if (!FOR_MODEL.test(key) && !Object.hasOwn(dictionary, key) && !missing.has(key)) missing.set(key, path.relative(root, file));
}
const configs = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(configs) : []);
for (const name of ['models', 'agent-templates']) for (const key of configs(JSON.parse(readFileSync(`${root}/project/config/${name}.json`, 'utf8')))) if (/[\u0600-\u06ff]/.test(key) && !Object.hasOwn(dictionary, key) && !missing.has(key)) missing.set(key, `config/${name}`);
if (process.argv.includes('--json')) console.log(JSON.stringify([...missing].map(([key, file]) => ({ key, file }))));
else for (const [key, file] of missing) console.log(`${file}: ${key.replace(/\n/g, '\\n')}`);
process.exitCode = missing.size ? 1 : 0;
