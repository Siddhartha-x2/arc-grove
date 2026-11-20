// Read-only files connector: only folders you add, only small text files.
// Never writes, moves or deletes. Secret-looking files and tool folders are
// invisible, and real paths are checked so links can't lead outside a folder.
import fs from 'node:fs';
import path from 'node:path';

const TEXT = new Set(['.txt', '.md', '.markdown', '.json', '.csv', '.log', '.js', '.mjs', '.ts', '.tsx', '.jsx', '.py', '.java', '.c', '.cpp', '.h', '.html', '.css', '.yml', '.yaml', '.sql']);
const HIDDEN = [/^\.env/i, /\.(pem|key|pfx|p12|dpapi|kdbx|crt|cer)$/i, /^id_(rsa|ed25519|ecdsa)/i, /credential/i, /secret/i, /password/i, /token/i];
const SKIP_DIRS = new Set(['.git', 'node_modules', '.wrangler', '.next', 'dist', '.local-speech', 'secrets', '$recycle.bin', 'appdata']);
const MAX_BYTES = 64 * 1024;
const norm = (s) => String(s).toLowerCase();
const words = (s) => norm(s).match(/[\p{L}\p{N}]{2,}/gu) ?? [];
export const hiddenName = (name) => HIDDEN.some((r) => r.test(name));

export function createFilesConnector({ dataDir }) {
  const file = path.join(dataDir, 'folders.json');
  const roots = () => {
    try {
      const list = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(list) ? list.filter((d) => typeof d === 'string' && path.isAbsolute(d) && fs.existsSync(d)) : [];
    } catch {
      return [];
    }
  };
  const within = (root, p) => {
    const rel = path.relative(fs.realpathSync(root), p);
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  };
  function* walk(root) {
    const queue = [[root, 0]];
    let visited = 0;
    while (queue.length && visited < 5000) {
      const [dir, depth] = queue.shift();
      let entries;
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const e of entries) {
        if (++visited > 5000) return;
        if (hiddenName(e.name)) continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) {
          if (depth < 4 && !SKIP_DIRS.has(norm(e.name)) && !e.name.startsWith('.')) queue.push([full, depth + 1]);
        } else if (e.isFile() && TEXT.has(path.extname(e.name).toLowerCase())) yield full;
      }
    }
  }
  function search(query, max = 10) {
    const q = words(query).filter((w) => !['file', 'files', 'my', 'the', 'notes', 'summarize', 'summarise', 'find', 'open', 'read'].includes(w));
    if (!q.length) return [];
    const hits = [];
    for (const root of roots())
      for (const full of walk(root)) {
        const name = words(path.basename(full, path.extname(full)));
        const score = q.filter((w) => name.includes(w)).length;
        if (score) hits.push({ full, root, score });
      }
    return hits
      .sort((a, b) => b.score - a.score || a.full.length - b.full.length)
      .slice(0, max)
      .map(({ full, root, score }) => {
        const st = fs.statSync(full);
        return { name: path.basename(full), relative: path.relative(root, full), full, score, size: st.size, modified: st.mtime.toISOString().slice(0, 10) };
      });
  }
  return {
    name: 'files',
    capabilities: [
      { tool: 'files.find', scope: 'approved folders, read-only', effect: 'read' },
      { tool: 'files.summarize', scope: 'approved folders, read-only', effect: 'read' },
    ],
    async status() {
      const r = roots();
      return r.length ? { state: 'connected', folders: r.length } : { state: 'not-connected', message: 'No folders shared with ARC yet.' };
    },
    folders: roots,
    search,
    read(full) {
      const real = fs.realpathSync(full);
      if (!roots().some((r) => within(r, real))) throw new Error('That file is outside the folders you shared with ARC.');
      if (hiddenName(path.basename(real)) || !TEXT.has(path.extname(real).toLowerCase())) throw new Error('ARC only reads text files and never secret-looking files.');
      const st = fs.statSync(real);
      if (st.size > MAX_BYTES) throw new Error('That file is larger than 64 KB; ARC reads only small text files.');
      return fs.readFileSync(real, 'utf8');
    },
    allow(dir) {
      const full = path.resolve(String(dir ?? ''));
      if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new Error('Use an existing folder.');
      if (full === path.parse(full).root || /\\(windows|program files[^\\]*|appdata)(\\|$)/i.test(full))
        throw new Error('Share a specific folder, not a drive root or a system folder.');
      const list = [...new Set([...roots(), full])];
      fs.writeFileSync(file, JSON.stringify(list, null, 2), { mode: 0o600 });
      return list;
    },
    deny(dir) {
      const full = path.resolve(String(dir ?? ''));
      const list = roots().filter((d) => d !== full);
      fs.writeFileSync(file, JSON.stringify(list, null, 2), { mode: 0o600 });
      return list;
    },
  };
}
