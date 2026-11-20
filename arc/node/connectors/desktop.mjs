// Windows desktop connector: opens apps from an allowlist only. Each entry is a
// full path to an .exe you approved (or a known app found on this PC); the model
// can only name an app, never supply a path, command or arguments. Launching
// runs the program directly (no shell) and always needs your confirmation.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const local = process.env.LOCALAPPDATA || '';
const programs = process.env.ProgramFiles || 'C:\\Program Files';
const win = process.env.SystemRoot || 'C:\\Windows';
// Known apps, enabled only if the file exists on this PC.
export const KNOWN_APPS = [
  { id: 'vscode', name: 'VS Code', aliases: ['vs code', 'vscode', 'visual studio code', 'code editor'], paths: [path.join(local, 'Programs', 'Microsoft VS Code', 'Code.exe'), path.join(programs, 'Microsoft VS Code', 'Code.exe')] },
  { id: 'brave', name: 'Brave', aliases: ['brave', 'brave browser'], paths: [path.join(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'), path.join(programs, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')] },
  { id: 'opera', name: 'Opera', aliases: ['opera', 'opera browser'], paths: [path.join(local, 'Programs', 'Opera', 'opera.exe')] },
  { id: 'notepad', name: 'Notepad', aliases: ['notepad', 'text editor'], paths: [path.join(win, 'System32', 'notepad.exe')] },
  { id: 'calculator', name: 'Calculator', aliases: ['calculator', 'calc'], paths: [path.join(win, 'System32', 'calc.exe')] },
  { id: 'explorer', name: 'File Explorer', aliases: ['file explorer', 'explorer', 'files app'], paths: [path.join(win, 'explorer.exe')] },
  { id: 'lmstudio', name: 'LM Studio', aliases: ['lm studio', 'lmstudio'], paths: [path.join(local, 'Programs', 'LM Studio', 'LM Studio.exe')] },
];
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
export function validAppPath(p) {
  return (
    typeof p === 'string' &&
    path.isAbsolute(p) &&
    /\.exe$/i.test(p) &&
    !p.includes('"') &&
    fs.existsSync(p) &&
    fs.statSync(p).isFile()
  );
}
export function createDesktopConnector({
  dataDir,
  launch = (file) =>
    new Promise((resolve, reject) => {
      const child = spawn(file, [], { detached: true, stdio: 'ignore', shell: false, windowsHide: false });
      child.once('error', reject);
      child.once('spawn', () => {
        child.unref();
        resolve();
      });
    }),
  known = KNOWN_APPS,
} = {}) {
  const file = path.join(dataDir, 'apps.json');
  const custom = () => {
    try {
      const list = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(list) ? list.filter((a) => a && typeof a.name === 'string' && validAppPath(a.path)) : [];
    } catch {
      return [];
    }
  };
  const apps = () => [
    ...known
      .map((a) => ({ id: a.id, name: a.name, aliases: a.aliases, path: a.paths.find((p) => fs.existsSync(p)) }))
      .filter((a) => a.path),
    ...custom().map((a) => ({ id: 'custom:' + norm(a.name), name: a.name, aliases: [norm(a.name)], path: a.path })),
  ];
  return {
    name: 'desktop',
    capabilities: [{ tool: 'desktop.open_app', scope: 'allowlisted apps', effect: 'launch, needs confirmation' }],
    async status() {
      return { state: 'connected', apps: apps().map((a) => a.name) };
    },
    list: () => apps().map(({ name, path: p }) => ({ name, path: p })),
    // Exact match on a name or alias; the model never chooses a path.
    find(query) {
      const q = norm(query);
      if (!q) return { error: 'Which app?' };
      const hits = apps().filter((a) => [a.name, ...a.aliases].some((n) => norm(n) === q || q.includes(norm(n))));
      if (!hits.length) return { error: `“${query}” isn't in ARC's app list. Add it with: node arc/cli.mjs app-add "<name>" "<full path to .exe>"` };
      const best = hits.sort((a, b) => Math.max(...[b.name, ...b.aliases].map((n) => norm(n).length)) - Math.max(...[a.name, ...a.aliases].map((n) => norm(n).length)));
      return { app: best[0] };
    },
    async open(app) {
      if (!validAppPath(app.path) || !apps().some((a) => a.path === app.path)) throw new Error('That app is no longer in the allowlist.');
      await launch(app.path);
    },
    add(name, exe) {
      const clean = String(name ?? '').trim().slice(0, 40);
      if (!clean) throw new Error('Give the app a name.');
      if (!validAppPath(exe)) throw new Error('Use the full path to an existing .exe file.');
      const list = custom().filter((a) => norm(a.name) !== norm(clean));
      list.push({ name: clean, path: exe });
      fs.writeFileSync(file, JSON.stringify(list, null, 2), { mode: 0o600 });
      return { name: clean, path: exe };
    },
    remove(name) {
      const list = custom();
      const next = list.filter((a) => norm(a.name) !== norm(name));
      fs.writeFileSync(file, JSON.stringify(next, null, 2), { mode: 0o600 });
      return list.length !== next.length;
    },
  };
}
