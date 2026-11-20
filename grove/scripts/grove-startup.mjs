// Local Node 24 launcher. No cloud imports, task context, persisted AI tokens or LAN listener.
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { createCompanion } from './local-ai-companion.mjs';

export const GROVE_ORIGIN = 'https://grove.studyhaven.workers.dev';
export function browserExecutable(browser = 'default', env = process.env) {
  if (typeof browser !== 'string')
    throw new Error('Choose default, Brave or Opera.');
  browser = browser.toLowerCase();
  if (!['default', 'brave', 'opera'].includes(browser))
    throw new Error('Choose default, Brave or Opera.');
  if (browser === 'default') return null;
  const candidates =
    browser === 'brave'
      ? [
          env.LOCALAPPDATA &&
            path.join(
              env.LOCALAPPDATA,
              'BraveSoftware/Brave-Browser/Application/brave.exe',
            ),
          env.ProgramFiles &&
            path.join(
              env.ProgramFiles,
              'BraveSoftware/Brave-Browser/Application/brave.exe',
            ),
        ]
      : [
          env.LOCALAPPDATA &&
            path.join(env.LOCALAPPDATA, 'Programs/Opera/opera.exe'),
        ];
  const executable = candidates.find((file) => file && fs.existsSync(file));
  if (!executable)
    throw new Error(`Install ${browser} or choose your default browser.`);
  return executable;
}
// Production listener. Tests pass another loopback port so they never touch it.
export const STARTUP_PORT = 43177;
const endpoint = (port = STARTUP_PORT) => `http://127.0.0.1:${port}`;
export function startupUrl(pair, now = Date.now()) {
  const hash = new URLSearchParams({
    'grove-startup': randomBytes(16).toString('hex'),
    expires: String(now + 5 * 60_000),
  });
  if (pair) {
    if (!/^\d{8}$/.test(pair.code)) throw new Error('Invalid startup pairing');
    hash.set('pair', pair.code);
    hash.set('expires', String(Math.min(pair.expiresAt, now + 5 * 60_000)));
  }
  return `${GROVE_ORIGIN}/?pilot=1#${hash}`;
}
export async function warmModel({ status, execute, wait, lmsPath }) {
  // One startup owner and one load attempt. Never unload another model or download one.
  let current = await status();
  if (current.state === 'ready' || !lmsPath) return current.state;
  await wait(15_000);
  current = await status();
  if (current.state === 'server_offline') {
    await execute(lmsPath, [
      'server',
      'start',
      '--port',
      '1235',
      '--bind',
      '127.0.0.1',
    ]);
    for (let i = 0; i < 12; i++) {
      current = await status();
      if (current.state !== 'server_offline') break;
      await wait(5000);
    }
  }
  if (current.state === 'model_unloaded') {
    await execute(lmsPath, [
      'load',
      'qwen/qwen3.5-9b',
      '--identifier',
      'qwen/qwen3.5-9b',
      '--context-length',
      '16384',
      '--yes',
    ]);
    current = await status();
  }
  return current.state;
}
function execute(file, args, signal) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.GROVE_LM_API_KEY;
    delete env.LMS_SERVER_HOST;
    const child = spawn(file, args, {
      windowsHide: true,
      shell: false,
      stdio: 'ignore',
      env,
      signal,
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Startup command timed out'));
    }, 120_000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error('Local startup command failed'));
    });
  });
}
export async function startupControl(dataDir, action) {
  const file = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'running.json'), 'utf8'),
  );
  const port = file.port ?? STARTUP_PORT;
  if (
    !/^[\w-]{43}$/.test(file.key) ||
    !Number.isInteger(port) ||
    port <= 1024 ||
    port >= 65536
  )
    throw new Error('Invalid local controller');
  const r = await fetch(`${endpoint(port)}/startup/${action}`, {
    method: 'POST',
    redirect: 'error',
    headers: { Origin: GROVE_ORIGIN, 'X-Grove-Startup-Key': file.key },
    signal: AbortSignal.timeout(action === 'status' ? 8000 : 5000),
  });
  if (!r.ok) throw new Error('Startup controller unavailable');
  return r.json();
}
export async function runStartup({
  dataDir,
  port = STARTUP_PORT,
  noOpen = false,
  noModelStart = false,
  openBrowser,
  executeCommand = execute,
  wait = (ms, signal) => sleep(ms, undefined, { signal }),
}) {
  const settings = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'settings.json'), 'utf8'),
  );
  if (
    settings.version !== 1 ||
    typeof settings.autoConnect !== 'boolean' ||
    typeof settings.startModel !== 'boolean'
  )
    throw new Error('Review startup setup first');
  if (
    settings.startModel &&
    (!path.isAbsolute(settings.lmsPath || '') ||
      !fs.existsSync(settings.lmsPath) ||
      !/lms\.exe$/i.test(settings.lmsPath))
  )
    throw new Error('Review the LM Studio CLI path');
  const key = randomBytes(32).toString('base64url');
  const runningFile = path.join(dataDir, 'running.json');
  const log = (event) => {
    const file = path.join(dataDir, 'startup.log');
    if (fs.existsSync(file) && fs.statSync(file).size > 64_000)
      fs.writeFileSync(file, '');
    fs.appendFileSync(file, `${new Date().toISOString()} ${event}\n`, {
      mode: 0o600,
    });
  };
  let stopping = false;
  const lifecycle = new AbortController();
  const stop = () => {
    if (stopping) return;
    stopping = true;
    lifecycle.abort();
    for (const event of ['SIGINT', 'SIGTERM']) process.off(event, stop);
    companion.server.closeAllConnections();
    companion.server.close();
    try {
      if (JSON.parse(fs.readFileSync(runningFile, 'utf8')).key === key)
        fs.unlinkSync(runningFile);
    } catch {}
    log('stopped');
  };
  const open = async () => {
    await openBrowser(
      startupUrl(settings.autoConnect ? companion.startupPairing() : null),
      settings.browser ?? 'default',
    );
    log('home_open_requested');
  };
  const companion = createCompanion({
    dataDir,
    port,
    lmPort: 1235,
    apiKey: process.env.GROVE_LM_API_KEY || '',
    log: () => {}, // Pairing codes and model output never go to the startup log.
    startupControl: {
      key,
      handle: async (action) => {
        if (action === 'stop') {
          setTimeout(stop, 100);
          return { stopping: true };
        }
        if (action === 'open') {
          await open();
          return { opened: true };
        }
        const status = await companion.status();
        return {
          running: true,
          listener: endpoint(port),
          lmStudio: 'http://127.0.0.1:1235',
          model: status.state,
          autoConnect: settings.autoConnect,
          autoModel: settings.startModel,
        };
      },
    },
  });
  await companion.listen(); // Exclusive fixed loopback bind prevents duplicate instances.
  fs.writeFileSync(runningFile, JSON.stringify({ key, pid: process.pid, port }), {
    mode: 0o600,
  });
  log('companion_ready');
  if (!noOpen) await open().catch(() => log('home_open_failed_use_Open'));
  if (settings.startModel && !noModelStart)
    void warmModel({
      status: () => {
        lifecycle.signal.throwIfAborted();
        return companion.status(lifecycle.signal);
      },
      execute: (file, args) => {
        lifecycle.signal.throwIfAborted();
        return executeCommand(file, args, lifecycle.signal);
      },
      wait: (ms) => {
        lifecycle.signal.throwIfAborted();
        return wait(ms, lifecycle.signal);
      },
      lmsPath: settings.lmsPath,
    })
      .then((s) => {
        if (!stopping) log(`model_${s}`);
      })
      .catch(() => {
        if (!stopping) log('model_start_failed_run_Diagnose');
      });
  for (const event of ['SIGINT', 'SIGTERM']) process.once(event, stop);
  return { companion, stop };
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const command = process.argv[2],
    at = process.argv.indexOf('--data-dir');
  const dataDir = at >= 0 ? process.argv[at + 1] : '';
  if (!dataDir || !path.isAbsolute(dataDir))
    throw new Error('Use the Windows startup controller.');
  try {
    if (command === 'run') {
      await runStartup({
        dataDir,
        noOpen: process.argv.includes('--no-open'),
        noModelStart: process.argv.includes('--no-model-start'),
        openBrowser: (url, browser) => {
          if (process.platform !== 'win32')
            throw new Error('Windows launcher required');
          const executable = browserExecutable(browser);
          if (executable)
            return new Promise((resolve, reject) => {
              const child = spawn(executable, [url], {
                windowsHide: true,
                shell: false,
                detached: true,
                stdio: 'ignore',
              });
              child.once('error', reject);
              child.once('spawn', () => {
                child.unref();
                resolve();
              });
            });
          const env = { ...process.env, GROVE_STARTUP_URL: url };
          delete env.GROVE_LM_API_KEY;
          return new Promise((resolve, reject) => {
            const child = spawn(
              path.join(
                process.env.SystemRoot,
                'System32/WindowsPowerShell/v1.0/powershell.exe',
              ),
              [
                '-NoProfile',
                '-NonInteractive',
                '-Command',
                'Start-Process -FilePath $env:GROVE_STARTUP_URL',
              ],
              { windowsHide: true, shell: false, stdio: 'ignore', env },
            );
            child.once('error', reject);
            child.once('exit', (code) =>
              code === 0 ? resolve() : reject(new Error('Open Grove manually')),
            );
          });
        },
      });
    } else if (['status', 'stop', 'open'].includes(command))
      console.log(JSON.stringify(await startupControl(dataDir, command)));
    else throw new Error('Unknown startup command');
  } catch (error) {
    console.error(
      error?.code === 'EADDRINUSE'
        ? 'A companion already owns port 43177. No second instance or browser was started.'
        : 'Grove startup is unavailable. Run Diagnose; normal Grove is unaffected.',
    );
    process.exitCode = error?.code === 'EADDRINUSE' ? 42 : 1;
  }
}
