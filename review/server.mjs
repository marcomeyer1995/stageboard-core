// Night review: a small LAN page to review the nightly PRs per issue.
// Serves the review UI, the report files of this branch, and stores Marco's
// notes (notes.json) and marked screenshots (marked/*.png) next to them.
// Changes are committed and pushed to the night-reports branch after a short pause.
//
// Run: node review/server.mjs  (from the root of the night-reports worktree)
// Env: PORT (default 8787), HOST (default 0.0.0.0), NO_GIT=1 to skip commits.

import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '0.0.0.0';
const NO_GIT = process.env.NO_GIT === '1';
const COMMIT_DELAY_MS = 20_000;
const MAX_BODY = 25 * 1024 * 1024;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISSUE_RE = /^\d{1,6}$/;
const FILE_RE = /^[A-Za-z0-9._-]{1,120}$/;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

function log(level, msg, extra = {}) {
  process.stdout.write(JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra }) + '\n');
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(data);
}

/** Resolve a path below ROOT; refuses anything that escapes it. */
function safeJoin(...parts) {
  const p = path.resolve(ROOT, ...parts);
  if (p !== ROOT && !p.startsWith(ROOT + path.sep)) throw new Error('path outside root');
  return p;
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    log('error', 'bad json', { file, err: String(err) });
    return fallback;
  }
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new Error('body too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function writeAtomic(file, data) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, file);
}

// ---------- git: commit + push after a quiet period ----------
let commitTimer = null;
let committing = false;
let pendingAgain = false;

function git(args) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { cwd: ROOT, timeout: 60_000 }, (err, stdout, stderr) => {
      if (err) reject(Object.assign(err, { stdout, stderr }));
      else resolve(stdout.trim());
    });
  });
}

function scheduleCommit() {
  if (NO_GIT) return;
  clearTimeout(commitTimer);
  commitTimer = setTimeout(runCommit, COMMIT_DELAY_MS);
}

async function runCommit() {
  if (committing) {
    pendingAgain = true;
    return;
  }
  committing = true;
  try {
    await git(['add', '-A', '--', '.']);
    const staged = await git(['diff', '--cached', '--name-only']);
    if (staged) {
      await git(['commit', '-q', '-m', 'Night review: notes and markings']);
      for (let i = 0; i < 4; i++) {
        try {
          await git(['pull', '-q', '--rebase', 'origin', 'night-reports']);
          await git(['push', '-q', 'origin', 'HEAD:night-reports']);
          log('info', 'pushed', { files: staged.split('\n').length });
          break;
        } catch (err) {
          log('warn', 'push failed, retrying', { attempt: i + 1, err: String(err.stderr || err) });
          await new Promise((r) => setTimeout(r, 2000 * 2 ** i));
        }
      }
    }
  } catch (err) {
    log('error', 'commit failed', { err: String(err.stderr || err) });
  } finally {
    committing = false;
    if (pendingAgain) {
      pendingAgain = false;
      scheduleCommit();
    }
  }
}

// ---------- data ----------
async function listNights() {
  const entries = await fs.readdir(ROOT, { withFileTypes: true });
  const nights = [];
  for (const e of entries) {
    if (!e.isDirectory() || !DATE_RE.test(e.name)) continue;
    nights.push(await loadNight(e.name, false));
  }
  nights.sort((a, b) => b.date.localeCompare(a.date));
  return nights;
}

async function loadNight(date, full = true) {
  const dir = safeJoin(date);
  const night = await readJson(path.join(dir, 'night.json'), {});
  const nightNotes = await readJson(path.join(dir, 'night-notes.json'), {});
  const issues = [];
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (!e.isDirectory() || !ISSUE_RE.test(e.name)) continue;
    const issue = await readJson(path.join(dir, e.name, 'issue.json'), null);
    if (!issue) continue;
    const notes = await readJson(path.join(dir, e.name, 'notes.json'), {});
    const item = { ...issue, number: Number(e.name), review: notes.review ?? 'open' };
    if (full) {
      item.notes = notes;
      item.files = await listFiles(path.join(dir, e.name));
    }
    issues.push(item);
  }
  const order = Array.isArray(night.order) ? night.order.map(Number) : [];
  issues.sort((a, b) => {
    const ia = order.indexOf(a.number);
    const ib = order.indexOf(b.number);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.number - b.number;
  });
  return { date, ...night, notes: full ? nightNotes : undefined, issues };
}

async function listFiles(dir) {
  const out = [];
  async function walk(d, rel) {
    const entries = await fs.readdir(d, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(path.join(d, e.name), r);
      else if (!e.name.endsWith('.json') && !e.name.includes('.tmp-')) out.push(r);
    }
  }
  await walk(dir, '');
  return out.sort();
}

// ---------- routes ----------
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent);

  if (req.method === 'GET' && (parts.length === 0 || parts[0] === 'index.html')) {
    return send(res, 200, await fs.readFile(safeJoin('review', 'index.html')), MIME['.html']);
  }

  if (parts[0] === 'api') {
    if (req.method === 'GET' && parts[1] === 'nights' && parts.length === 2) {
      return send(res, 200, await listNights());
    }
    if (req.method === 'GET' && parts[1] === 'night' && DATE_RE.test(parts[2] ?? '')) {
      return send(res, 200, await loadNight(parts[2]));
    }
    // PUT /api/notes/<date>            -> night-notes.json
    // PUT /api/notes/<date>/<issue>    -> <issue>/notes.json
    if (req.method === 'PUT' && parts[1] === 'notes' && DATE_RE.test(parts[2] ?? '')) {
      const body = JSON.parse((await readBody(req)).toString('utf8'));
      body.updatedAt = new Date().toISOString();
      let file;
      if (parts.length === 3) file = safeJoin(parts[2], 'night-notes.json');
      else if (parts.length === 4 && ISSUE_RE.test(parts[3])) file = safeJoin(parts[2], parts[3], 'notes.json');
      else return send(res, 400, { error: 'bad path' });
      await writeAtomic(file, JSON.stringify(body, null, 2) + '\n');
      log('info', 'notes saved', { file: path.relative(ROOT, file) });
      scheduleCommit();
      return send(res, 200, { ok: true, updatedAt: body.updatedAt });
    }
    // PUT /api/file/<date>/<issue>/<dir>/<name>  (dir: marked | attachments), body = PNG bytes
    if (req.method === 'PUT' && parts[1] === 'file' && parts.length === 6) {
      const [, , date, issue, dir, name] = parts;
      if (!DATE_RE.test(date) || !ISSUE_RE.test(issue) || !['marked', 'attachments'].includes(dir) || !FILE_RE.test(name) || !/\.(png|jpe?g|webp)$/i.test(name)) {
        return send(res, 400, { error: 'bad path' });
      }
      const file = safeJoin(date, issue, dir, name);
      await writeAtomic(file, await readBody(req));
      log('info', 'file saved', { file: path.relative(ROOT, file) });
      scheduleCommit();
      return send(res, 200, { ok: true, path: `${date}/${issue}/${dir}/${name}` });
    }
    if (req.method === 'DELETE' && parts[1] === 'file' && parts.length === 6) {
      const [, , date, issue, dir, name] = parts;
      if (!DATE_RE.test(date) || !ISSUE_RE.test(issue) || !['marked', 'attachments'].includes(dir) || !FILE_RE.test(name)) {
        return send(res, 400, { error: 'bad path' });
      }
      await fs.rm(safeJoin(date, issue, dir, name), { force: true });
      scheduleCommit();
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'not found' });
  }

  // GET /files/<path below root>
  if (req.method === 'GET' && parts[0] === 'files' && parts.length > 1) {
    if (parts.some((p) => p.startsWith('.'))) return send(res, 404, 'not found', 'text/plain');
    const file = safeJoin(...parts.slice(1));
    const type = MIME[path.extname(file).toLowerCase()];
    if (!type) return send(res, 404, 'not found', 'text/plain');
    try {
      return send(res, 200, await fs.readFile(file), type);
    } catch {
      return send(res, 404, 'not found', 'text/plain');
    }
  }

  return send(res, 404, 'not found', 'text/plain');
}

http
  .createServer((req, res) => {
    handle(req, res).catch((err) => {
      log('error', 'request failed', { method: req.method, url: req.url, err: String(err?.stack || err) });
      if (!res.headersSent) send(res, 500, { error: 'internal' });
    });
  })
  .listen(PORT, HOST, () => log('info', 'night review listening', { host: HOST, port: PORT, root: ROOT }));

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, async () => {
    if (commitTimer) {
      clearTimeout(commitTimer);
      await runCommit();
    }
    process.exit(0);
  });
}
