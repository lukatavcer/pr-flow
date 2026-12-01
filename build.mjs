#!/usr/bin/env node
// Usage: node build.mjs flow.json [out.html]  (run inside the repo)
// Fills every pane's lines from git, marks lines the PR added, maps changed files to steps.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [input, output = input.replace(/\.json$/, '') + '.html'] = process.argv.slice(2);
if (!input) throw new Error('usage: node build.mjs flow.json [out.html]');
const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).trim();
const git = (...args) => run('git', args);
const D = JSON.parse(readFileSync(input, 'utf8'));
const errors = [];
const warnings = [];

if (D.pr && !(D.head && D.base)) {
  const pr = JSON.parse(run('gh', ['pr', 'view', String(D.pr), '--json', 'headRefOid,baseRefOid,baseRefName,url']));
  git('fetch', '-q', 'origin', pr.baseRefName, `pull/${D.pr}/head`);
  D.head = pr.headRefOid;
  // baseRefOid, not the branch tip: once merged, the tip contains the head and the diff is empty.
  D.base = git('merge-base', pr.baseRefOid, pr.headRefOid);
  D.prUrl = pr.url;
  D.repo ??= pr.url.replace(/\/pull\/\d+$/, '');
}
if (!D.head || !D.base) throw new Error('flow.json needs "pr", or "head" and "base"');
D.head = git('rev-parse', D.head);
D.base = git('rev-parse', D.base);

const blobs = new Map();
const blob = (sha, path) => {
  const key = `${sha}:${path}`;
  if (!blobs.has(key)) {
    try { blobs.set(key, git('show', key).split('\n')); } catch { blobs.set(key, null); }
  }
  return blobs.get(key);
};
const memo = (fn) => { const cache = new Map(); return (key) => { if (!cache.has(key)) cache.set(key, fn(key)); return cache.get(key); }; };
const diffOf = (path, context) => git('diff', `-U${context}`, '--no-renames', D.base, D.head, '--', path);

// Each hunk as a range of new-side lines; a pure deletion sits on the line before it.
const hunksIn = memo((path) => [...diffOf(path, 0).matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)]
  .map(([, start, count = '1']) => {
    const a = Math.max(Number(start), 1);
    return Number(count) ? [a, a + Number(count) - 1] : [a, a, 'del'];
  }));

// Side by side rows of the whole file: [oldNo, oldText, newNo, newText, kind].
const splitRows = memo((path) => {
  const text = diffOf(path, 100000000);
  if (!text) return null;
  const rows = [];
  let o = 0, n = 0, dels = [], adds = [];
  const flush = () => {
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) {
      const d = dels[i], a = adds[i];
      rows.push([d?.[0] ?? null, d?.[1] ?? null, a?.[0] ?? null, a?.[1] ?? null, d && a ? 'mod' : d ? 'del' : 'add']);
    }
    dels = []; adds = [];
  };
  let body = false;
  for (const line of text.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (h) { flush(); o = Number(h[1]) - 1; n = Number(h[2]) - 1; body = true; continue; }
    if (!body || line.startsWith('\\')) continue;
    const t = line.slice(1);
    if (line[0] === '-') dels.push([++o, t]);
    else if (line[0] === '+') adds.push([++n, t]);
    else { flush(); rows.push([++o, t, ++n, t, 'ctx']); }
  }
  flush();
  return rows;
});

const shown = new Map();
const show = (path, range) => { if (!shown.has(path)) shown.set(path, []); shown.get(path).push(range); };
const covered = new Map();
D.steps.forEach((s, i) => {
  const where = `step ${i + 1} "${s.title}"`;
  let touched = false;
  for (const p of s.panes) {
    p.ref ??= 'head';
    p.sha = p.ref === 'head' ? D.head : p.ref === 'base' ? D.base : git('rev-parse', p.ref);
    p.hl ??= [];
    p.notes ??= [];
    const file = blob(p.sha, p.path);
    if (!file) { errors.push(`${where}: ${p.path} does not exist at ${p.ref}`); continue; }
    p.to = Math.min(p.to ?? p.from + 40, file.length);
    if (!(p.from >= 1 && p.from <= p.to)) errors.push(`${where}: ${p.path} bad range ${p.from}-${p.to} (file has ${file.length} lines)`);
    for (const [a, b] of p.hl) if (a < p.from || b > p.to || a > b) errors.push(`${where}: ${p.path} highlight ${a}-${b} is outside ${p.from}-${p.to}`);
    if (p.notes.length !== p.hl.length) errors.push(`${where}: ${p.path} has ${p.hl.length} highlights but ${p.notes.length} notes`);
    p.lines = file.slice(p.from - 1, p.to);
    if (p.ref === 'head') {
      p.added = hunksIn(p.path).filter(([a, b, k]) => !k && b >= p.from && a <= p.to);
      if (p.added.length) touched = true;
      const rows = splitRows(p.path);
      if (rows) {
        const first = rows.findIndex((r) => r[2] >= p.from);
        const last = rows.findLastIndex((r) => r[2] !== null && r[2] <= p.to);
        p.split = rows.slice(first, last + 1);
        if (p.split.some((r) => r[4] !== 'ctx')) touched = true;
      }
      show(p.path, [p.from, p.to]);
    }
    if (p.ref === 'base') { touched = true; show(p.path, 'all'); }
    if (!covered.has(p.path)) covered.set(p.path, new Set());
    covered.get(p.path).add(i + 1);
  }
  s.changed ??= touched;
});

D.overview ??= {};
const skip = D.overview.skip || {};
D.overview.files = git('diff', '--numstat', '--no-renames', D.base, D.head).split('\n').filter(Boolean).map((row) => {
  const [add, del, path] = row.split('\t');
  const steps = [...(covered.get(path) || [])];
  const ranges = shown.get(path) || [];
  const missing = skip[path] || ranges.includes('all') ? [] : hunksIn(path)
    .filter(([a, b]) => !ranges.some(([f, t]) => b >= f && a <= t))
    .map(([a, b, k]) => (k ? `−${a}` : a === b ? `${a}` : `${a}–${b}`));
  if (!steps.length && !skip[path]) warnings.push(`not in any step and not in overview.skip: ${path}`);
  else if (missing.length) warnings.push(`${path}: changed lines not in any pane: ${missing.join(', ')}`);
  const href = D.prUrl ? `${D.prUrl}/files#diff-${createHash('sha256').update(path).digest('hex')}` : D.repo ? `${D.repo}/blob/${D.head}/${path}` : '';
  return { path, add, del, steps, skip: skip[path], missing, href };
});

const KINDS = [
  ['gen', /(\.g|\.freezed|\.gr|\.mocks)\.dart$|\/l10n\/app_localizations[^/]*\.dart$|_snapshot\.json$|\/generated\//],
  ['lock', /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|Podfile\.lock|pubspec\.lock)$/],
  ['test', /\.(spec|test|e2e-spec)\.[cm]?[jt]sx?$|_test\.dart$|(^|\/)(test|tests|__tests__|e2e)\//],
  ['docs', /\.md$/],
  ['sql', /\.sql$/],
  ['config', /(^|\/)(package|project)\.json$|(^|\/)tsconfig[^/]*\.json$|\.(ya?ml|plist|xml|gradle|properties)$|\.config\.[cm]?[jt]s$/],
];
const actors = D.actors || [['app'], ['api']];
const kindOf = (path) => (KINDS.find(([, re]) => re.test(path)) || [`code:${(Object.entries(D.sides || {}).find(([prefix]) => path.startsWith(prefix)) || [])[1] || actors[0][0]}`])[0];
const order = [...KINDS.map(([k]) => k).slice(0, 2), 'test', ...actors.map(([a]) => `code:${a}`), 'docs', 'sql', 'config'];
const size = new Map();
for (const f of D.overview.files) {
  const k = kindOf(f.path);
  f.kind = k;
  const r = size.get(k) || { kind: k, add: 0, del: 0, files: 0 };
  r.add += Number(f.add) || 0; r.del += Number(f.del) || 0; r.files += 1;
  size.set(k, r);
}
D.overview.size = [...size.values()].sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind));

if (errors.length) {
  console.error(errors.map((e) => `ERROR ${e}`).join('\n'));
  process.exit(1);
}
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const template = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'template.html'), 'utf8');
const html = template
  .replaceAll('__TITLE__', esc(D.title))
  .replace('__MERMAID__', () => esc(D.overview.mermaid || ''))
  .replace('__DATA__', () => JSON.stringify(D).replace(/</g, '\\u003c'));
writeFileSync(output, html);
if (warnings.length) console.warn(warnings.map((w) => `WARN ${w}`).join('\n'));
console.log(`${output}: ${D.steps.length} steps, ${D.overview.files.length} files, ${(html.length / 1024).toFixed(0)} KB`);
console.log(D.overview.size.map((r) => `${r.kind} ${r.files} files +${r.add} −${r.del}`).join('\n'));
