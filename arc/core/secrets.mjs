// Connector credentials for the local ARC profile. On Windows each secret is
// protected with DPAPI (CurrentUser) before it touches disk; secrets never go
// on a command line, into logs or into model prompts.
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

const SCRIPT = `
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$r=[Console]::In.ReadToEnd()|ConvertFrom-Json
$b=[Convert]::FromBase64String($r.value)
$e=[Text.Encoding]::UTF8.GetBytes('ARC.Agent.Credentials.v1')
$s=[Security.Cryptography.DataProtectionScope]::CurrentUser
if($r.op -eq 'protect'){$o=[Security.Cryptography.ProtectedData]::Protect($b,$e,$s)}
elseif($r.op -eq 'unprotect'){$o=[Security.Cryptography.ProtectedData]::Unprotect($b,$e,$s)}
else{throw 'op'}
[Console]::Out.Write([Convert]::ToBase64String($o))
`;
function dpapi(op, buffer) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      path.join(
        process.env.SystemRoot || 'C:\\Windows',
        'System32/WindowsPowerShell/v1.0/powershell.exe',
      ),
      ['-NoProfile', '-NonInteractive', '-Command', SCRIPT],
      { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0
        ? resolve(Buffer.from(out.trim(), 'base64'))
        : reject(new Error('Windows credential protection failed.')),
    );
    child.stdin.end(JSON.stringify({ op, value: buffer.toString('base64') }));
  });
}
export function createSecretStore(dir, { protect = process.platform === 'win32' } = {}) {
  const folder = path.join(dir, 'credentials');
  const file = (name) => {
    if (!/^[a-z][\w-]{0,40}$/.test(name)) throw new Error('Invalid secret name.');
    return path.join(folder, name + (protect ? '.dpapi' : '.secret'));
  };
  return {
    async set(name, value) {
      await fs.mkdir(folder, { recursive: true });
      const bytes = Buffer.from(String(value), 'utf8');
      const stored = protect ? await dpapi('protect', bytes) : bytes;
      const tmp = file(name) + '.tmp';
      await fs.writeFile(tmp, stored, { mode: 0o600 });
      await fs.rename(tmp, file(name));
    },
    async get(name) {
      let stored;
      try {
        stored = await fs.readFile(file(name));
      } catch (e) {
        if (e.code === 'ENOENT') return null;
        throw e;
      }
      return (protect ? await dpapi('unprotect', stored) : stored).toString('utf8');
    },
    async remove(name) {
      await fs.rm(file(name), { force: true });
    },
  };
}
