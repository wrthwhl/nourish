// Looks for anything private in what is about to become public: node scripts/check-private.ts <commits…> [--not <commits…>]
// Compares every new file and commit message with the real data (last backup, private/, settings) and with the usual forms of keys and addresses.
// Run by .githooks/pre-push. Without the private files, or with an old backup, it refuses instead of saying that all is well.
// What it finds is only shown here. Findings that are fine go into private/allowed.txt, pictures that were looked at into private/pictures.txt.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** This many words in a row that are also in a private text are no accident. */
const RUN = 6;
const BACKUP_DAYS = 7;

export type Secrets = { /** Found as whole words, whatever the case. */ terms: Map<string, string>; /** Found anywhere, exactly. */ exact: Map<string, string>; /** Texts of which no piece may be public. */ texts: [where: string, text: string][]; /** Numbers that only belong together in the real data. */ pairs: [what: string, form: RegExp][]; words: RegExp[]; allowed: Set<string>; pictures: Set<string> };
export type Part = { where: string; text: string };
export type Finding = { where: string; what: string; found: string };

const wordsOf = (s: string) => s.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) ?? [];
const plain = (s: string) => wordsOf(s).join(' ');

const FORMS: [what: string, form: RegExp][] = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY/g],
  ['key', /\b(sk-|gh[pousr]_|github_pat_|xox[abp]-|AKIA|AIza|glpat-|npm_)[\w-]{12,}/g],
  ['login token', /\beyJ[\w-]{15,}\.[\w-]{10,}/g],
  ['key or password', /\b(password|passwd|secret|api_?key|token)\b["']?\s*[:=]\s*["'][^"'\s$]{12,}["']/gi],
  ['e-mail address', /\b(?!noreply@)[\w.+-]+@(?!example\.|users\.noreply\.github\.com)[\w-]+(\.[\w-]+)*\.[a-z]{2,}\b/gi],
  ['path on a computer', /(\/Users\/|\/home\/|[A-Z]:\\Users\\)[\w.-]+/g],
  ['address in the home network', /\b(192\.168|10\.\d{1,3}|172\.(1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b/g],
  ['phone number', /(?<![\w.])(\+41|0041|\+49|\+43)[ \d/-]{8,14}\d/g],
  ['place on the map', /\b4[5-7]\.\d{4,},\s*\d{1,2}\.\d{4,}/g],
];
/** Files that never belong into the repository, whatever is in them. */
const FILES = /(^|\/)(private|data)\/|(^|\/)(\.env[^/]*|\.mcp\.json|CLAUDE\.local\.md|wrangler\.live\.jsonc|settings\.local\.json)$|\.(db|sqlite|db-wal|log|pem|p12|key)$/i;
const PICTURE = /\.(png|jpe?g|webp|gif|avif|heic|pdf|mp4|mov|ico)$/i;

/** Finds private things in texts. `Part.where` names the file or commit. */
export function search(parts: Part[], s: Secrets): Finding[] {
  const runs = new Map<string, string>();
  for (const [where, text] of s.texts) {
    const w = wordsOf(text);
    for (let i = 0; i + RUN <= w.length; i++) runs.set(w.slice(i, i + RUN).join(' '), where);
  }
  const longest = Math.max(1, ...[...s.terms.keys()].map((t) => t.split(' ').length));
  const out = new Map<string, Finding>();
  for (const { where, text } of parts) {
    const add = (what: string, found: string) => {
      if (!s.allowed.has(plain(found)) && !s.allowed.has(found)) out.set(`${where}\n${what}\n${found}`, { where, what, found });
    };
    for (const [what, form] of FORMS) for (const m of text.matchAll(form)) add(what, m[0]);
    for (const [what, form] of s.pairs) for (const m of text.matchAll(form)) add(what, m[0]);
    for (const word of s.words) for (const line of text.split('\n')) if (word.test(line)) add('word in private/words.txt', word.source);
    for (const [value, what] of s.exact) if (text.includes(value)) add(what, value);
    const w = wordsOf(text);
    let from = -1;
    for (let i = 0; i < w.length; i++) {
      for (let n = 1; n <= longest && i + n <= w.length; n++) {
        const t = w.slice(i, i + n).join(' ');
        if (s.terms.has(t)) add(s.terms.get(t)!, t);
      }
      if (!runs.has(w.slice(i, i + RUN).join(' '))) continue;
      if (from < 0) from = i;
      // The whole passage: one that grows is a new finding, also when its start was allowed.
      if (!runs.has(w.slice(i + 1, i + 1 + RUN).join(' '))) {
        add(`same words as in ${runs.get(w.slice(from, from + RUN).join(' '))}`, w.slice(from, i + RUN).join(' '));
        from = -1;
      }
    }
  }
  return [...out.values()];
}

/** What a picture carries besides what can be seen: place, camera, comments. */
export function hiddenIn(file: Uint8Array): string[] {
  const b = Buffer.from(file);
  const out: string[] = [];
  if (b.subarray(1, 4).toString() === 'PNG') {
    for (let at = 8; at + 8 <= b.length; at += 12 + b.readUInt32BE(at)) {
      const kind = b.toString('latin1', at + 4, at + 8);
      if (['tEXt', 'zTXt', 'iTXt', 'eXIf'].includes(kind)) out.push(kind);
    }
  } else if (b.includes('Exif\0') || b.includes('http://ns.adobe.com/xap')) out.push('Exif');
  return out;
}

/** The words of "- BEFORE:" and "- REMOVED:" lines that are not in the "AFTER:" line below. */
function takenOut(text: string): string[] {
  const lines = text.split('\n');
  return lines.flatMap((l, i) => {
    const before = l.match(/^- (?:BEFORE|REMOVED): (.*)$/)?.[1];
    if (!before) return [];
    const after = ` ${plain(lines[i + 1]?.match(/^\s+AFTER: (.*)$/)?.[1] ?? '')} `;
    const w = wordsOf(before);
    const old = w.map((_, k) => k + RUN <= w.length && !after.includes(` ${w.slice(k, k + RUN).join(' ')} `));
    // Pieces around what was changed.
    const out: string[] = [];
    for (let k = 0; k < w.length; k++) if (old[k]) out.push(w.slice(k, k + RUN).join(' '));
    return out;
  });
}

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 30 });

/** Every file as it was in any of these commits, also in merges, and all messages. */
function changes(range: string[]) {
  const parts: Part[] = [];
  const pictures: { where: string; file: Buffer }[] = [];
  const bad: Finding[] = [];
  const commits = git('log', '--format=%H%x00%an <%ae>%x00%cn <%ce>%x00%B%x01', ...range).split('\x01\n').filter((c) => c.trim());
  for (const c of commits) {
    const [hash, author, committer, message] = c.split('\0');
    for (const who of new Set([author!, committer!])) if (!/<[^>]*@users\.noreply\.github\.com>|<noreply@(github|anthropic)\.com>/.test(who)) bad.push({ where: `commit ${hash!.slice(0, 7)}`, what: 'real e-mail address as author', found: who });
    parts.push({ where: `message of ${hash!.slice(0, 7)}`, text: message! });
  }
  const objects = git('rev-list', '--objects', ...range).split('\n').flatMap((l) => (l.includes(' ') ? [[l.slice(0, 40), l.slice(41)] as const] : []));
  if (objects.length) {
    const all = execFileSync('git', ['cat-file', '--batch'], { input: objects.map(([h]) => h).join('\n'), maxBuffer: 1 << 30 });
    let at = 0;
    for (const [hash, path] of objects) {
      const end = all.indexOf(10, at);
      const [, type, size] = all.toString('utf8', at, end).split(' ');
      const file = all.subarray(end + 1, end + 1 + Number(size));
      at = end + 2 + Number(size);
      if (type !== 'blob') continue;
      const where = `${path} (${hash.slice(0, 7)})`;
      if (FILES.test(path)) bad.push({ where, what: 'file that must stay private', found: path });
      parts.push({ where: `name of ${where}`, text: path });
      if (PICTURE.test(path) || file.includes(0)) pictures.push({ where, file });
      else parts.push({ where, text: file.toString('utf8') });
    }
  }
  return { parts, pictures, bad, commits: commits.length };
}

/** Everything that is private, read from the main folder. */
function secrets(): Secrets {
  const read = (f: string) => readFileSync(f, 'utf8');
  const need = (f: string) => { if (!existsSync(f)) throw new Error(`${f} is missing, so nothing can be compared`); return f; };
  const lines = (f: string) => (existsSync(f) ? read(f).split('\n').map((l) => l.replace(/\s+#\s.*$/, '').trim()).filter((l) => l && !l.startsWith('#')) : []);
  const backup = readdirSync(need('data/backups')).filter((f) => /^nourish-\d{4}-\d\d-\d\dT.*\.json$/.test(f)).sort().at(-1);
  if (!backup) throw new Error('There is no backup to compare with. Run node scripts/backup.ts');
  if (Date.now() - Date.parse(`${backup.slice(8, 18)}T12:00:00Z`) > BACKUP_DAYS * 86_400_000) throw new Error('The last backup is too old to know what is private now. Run node scripts/backup.ts');
  const data = JSON.parse(read(join('data/backups', backup)));
  const terms = new Map<string, string>();
  const exact = new Map<string, string>();
  const texts: Secrets['texts'] = [];
  const pairs: Secrets['pairs'] = [];
  /** One word is only a name when nothing else is called that, such as a supplement. */
  const term = (v: unknown, what: string, least = 2) => { const t = plain(String(v ?? '')); if (t.split(' ').length >= least && t.length > 3) terms.set(t, what); };
  const every = (list: any[] | undefined, f: (r: any) => void) => (list ?? []).forEach(f);
  const { plan } = data;
  every(plan?.supplements, (r) => { term(r.name, 'supplement or medicine', 1); term(r.product, 'supplement or medicine', 1); term(r.strength, 'strength of a real supplement'); });
  every(plan?.targets, (r) => { for (const n of ['kcal', 'protein', 'fat', 'carbs']) if (r[`${n}_min`] && r[`${n}_max`]) pairs.push(['real target', new RegExp(`${n}\\w*\\W{1,6}${r[`${n}_min`]}\\b.{0,20}?\\b${r[`${n}_max`]}\\b`, 'gi')]); });
  every(plan?.batches, (r) => { if (r.basis_g && r.cooked_g) pairs.push(['weights of a real batch', new RegExp(`\\b${r.basis_g} ?g\\b.{0,60}?\\b${r.cooked_g} ?g\\b`, 'gi')]); });
  every(plan?.meals, (r) => term(r.title, 'title of a real meal'));
  every(plan?.tasks, (r) => term(r.title, 'title of a real task'));
  every(plan?.shopping, (r) => term(r.name, 'on the real shopping list'));
  every(data.recipes, (r) => term(r.title, 'title of a real recipe'));
  every(data.ingredients, (r) => { term(r.name, 'name of a real food'); if (r.migros_id) exact.set(String(r.migros_id), 'product number of a real food'); });
  // Everything that was typed: notes, steps, rules, sources.
  const strings = (v: unknown): string[] => (typeof v === 'string' ? (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(v) ? [] : [v]) : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
  for (const t of new Set(strings(data))) if (wordsOf(t).length >= RUN) texts.push(['the real data', t]);
  const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
  const inQuotes = (text: string) => [...text.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
  /** Only what somebody wrote. Code and names of fields are the same everywhere. */
  const written = (f: string): string[] => {
    const text = read(f);
    if (f.endsWith('.json')) return strings(JSON.parse(text));
    if (f.endsWith('.jsonl')) return text.split('\n').filter((l) => l.trim()).flatMap((l) => strings(JSON.parse(l)));
    if (f.endsWith('.ts')) return inQuotes(text);
    // This list also quotes what is public now. Private is what was taken out.
    if (f.endsWith('history-changes.md')) return takenOut(text);
    return text.split('\n');
  };
  for (const f of [...walk(need('private')), 'CLAUDE.local.md']) {
    if (!existsSync(f) || /(words|allowed|pictures)\.txt$|\.(html|css|svg)$/.test(f) || PICTURE.test(f)) continue;
    for (const t of written(f)) if (wordsOf(t).length >= RUN) texts.push([f, t]);
  }
  // Settings: the id of the login, the owner. The name of the app is public.
  const live = read(need('wrangler.live.jsonc'));
  for (const name of ['AUD', 'OWNERS', 'TEAM']) for (const v of live.match(new RegExp(`"${name}":\\s*"([^"]+)"`))?.[1]?.split(',') ?? []) exact.set(v.trim(), `${name} from the real settings`);
  const words = lines(need('private/words.txt')).map((w) => new RegExp(w, 'i'));
  if (!words.length) throw new Error('private/words.txt is empty');
  return { terms, exact, texts, pairs, words, allowed: new Set(lines('private/allowed.txt').flatMap((l) => [l, plain(l)])), pictures: new Set(lines('private/pictures.txt').map((l) => l.split(' ')[0]!)) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const range = process.argv.slice(2);
    if (!range.length) throw new Error('Say which commits, such as main --not origin/main');
    const s = secrets();
    const { parts, pictures, bad, commits } = changes(range);
    const found = [...bad, ...search(parts, s)];
    for (const { where, file } of pictures) {
      const hash = createHash('sha256').update(file).digest('hex').slice(0, 16);
      for (const h of hiddenIn(file)) found.push({ where, what: 'picture with hidden information', found: h });
      if (!s.pictures.has(hash)) found.push({ where, what: 'picture nobody has looked at yet', found: hash });
    }
    const by = Map.groupBy(found, (f) => `${f.what}: ${f.found}`);
    for (const [what, list] of by) console.log(`${what}\n    ${[...new Set(list.map((f) => f.where))].slice(0, 4).join(', ')}${list.length > 4 ? ` and ${list.length - 4} more` : ''}`);
    console.log(`${commits} commits, ${parts.length} texts and ${pictures.length} pictures compared with ${s.terms.size} names, ${s.exact.size} numbers and ${s.texts.length} private texts: ${by.size ? `${by.size} findings` : 'nothing private found'}.`);
    process.exitCode = by.size ? 1 : 0;
  } catch (e) {
    console.error(`Not checked: ${(e as Error).message}`);
    process.exitCode = 2;
  }
}
