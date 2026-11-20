// Standalone ARC service: its own process, data folder, memory, credentials,
// tool registry and loopback API. It does not need Grove open or installed.
// Clients (CLI now; tray, hotkey and voice later) authenticate with a local
// control token; browsers are refused, so web pages cannot drive ARC.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createMemoryStore } from './core/memory.mjs';
import { createMemoryImports } from './core/memory-import.mjs';
import { createSecretStore } from './core/secrets.mjs';
import { createModel } from './core/model.mjs';
import { createAgent } from './core/agent.mjs';
import { createGroveConnector, validGroveUrl } from './connectors/grove.mjs';
import { createCalendarConnector } from './connectors/calendar.mjs';
import { createGoogleCalendar, calendarStore, CALLBACK_PATH } from './connectors/google-calendar.mjs';
import { createSettings } from './core/settings.mjs';
import { createScheduler } from './core/scheduler.mjs';
import { createDesktopConnector } from './connectors/desktop.mjs';
import { createFilesConnector } from './connectors/files.mjs';
import { createGithubConnector } from './connectors/github.mjs';
import { createSpeechEngine } from '../../grove/scripts/local-speech.mjs';
import { createWindowsSpeech } from '../../grove/scripts/windows-speech.mjs';

export const ARC_PORT = 43190;
export const defaultDataDir = () =>
  path.join(process.env.LOCALAPPDATA || path.join(process.env.HOME || '.', '.local', 'share'), 'ARC');

export async function createArcService({
  dataDir = defaultDataDir(),
  port = ARC_PORT,
  model = createModel({ apiKey: process.env.ARC_LM_API_KEY || '' }),
  fetchImpl = fetch,
  protectSecrets,
  // Tests may supply a synthetic Calendar reader; real Calendar OAuth stays paused.
  calendarReader = null,
  // Real Google sign-in stays off unless explicitly enabled (owner approval).
  googleOptions = {
    enabled: process.env.ARC_GOOGLE_OAUTH === '1',
    clientId: process.env.ARC_GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.ARC_GOOGLE_CLIENT_SECRET || '',
  },
  // Local voice engines: whisper.cpp speech-to-text and Windows speech output.
  stt = createSpeechEngine(),
  tts = createWindowsSpeech(),
  // Tests replace the real app launcher and GitHub transport.
  desktopOptions = {},
  githubFetch = fetch,
  now = Date.now,
} = {}) {
  if (!Number.isInteger(port) || port <= 1024 || port >= 65536) throw new Error('Invalid ARC port.');
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const memory = createMemoryStore(dataDir, { now });
  const imports = createMemoryImports(dataDir, memory, { now });
  const secrets = createSecretStore(dataDir, protectSecrets === undefined ? {} : { protect: protectSecrets });
  const configFile = path.join(dataDir, 'connectors.json');
  const readConfig = () => {
    try {
      return JSON.parse(fs.readFileSync(configFile, 'utf8'));
    } catch {
      return {};
    }
  };
  const settings = createSettings(dataDir);
  const google = createGoogleCalendar({ ...googleOptions, port, store: calendarStore(secrets), now });
  const connectors = {
    'google-calendar': createCalendarConnector({ reader: calendarReader, google: calendarReader ? null : google }),
    desktop: createDesktopConnector({ dataDir, ...desktopOptions }),
    files: createFilesConnector({ dataDir }),
    github: createGithubConnector({ dataDir, secrets, fetchImpl: githubFetch, now }),
  };
  async function loadGrove() {
    const cfg = readConfig().grove;
    const token = cfg ? await secrets.get('grove') : null;
    if (cfg && token && validGroveUrl(cfg.baseUrl))
      connectors.grove = createGroveConnector({ baseUrl: cfg.baseUrl, token, fetchImpl, now });
    else delete connectors.grove;
  }
  await loadGrove();
  const agent = createAgent({ model, memory, connectors, dataDir, settings: settings.get, now });
  // Daily briefing at the time set in settings (off by default). It only reads.
  const scheduler = createScheduler({
    dataDir,
    settings: settings.get,
    now,
    run: async () => {
      // Nobody may be there to answer, so a scheduled briefing proposes nothing.
      const r = await agent.message('/today');
      if (r.proposal) await agent.reject(r.proposal.id);
      return r.reply.replace(/ I can add it to your Grove Clock: confirm or reject\.$/, ' Ask “what’s my plan today?” to schedule it.');
    },
  });
  const control = randomBytes(32).toString('base64url');
  let speaking = null;
  const same = (a, b) => {
    const x = Buffer.from(String(a ?? '')),
      y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  };
  const server = http.createServer(async (req, res) => {
    const send = (code, value) => {
      res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    if ((req.url ?? '').split('?')[0] === CALLBACK_PATH) return google.callback(req, res);
    if (
      req.headers.origin ||
      ![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host) ||
      !same(req.headers.authorization, `Bearer ${control}`)
    )
      return send(403, { error: 'Not allowed.' });
    // Push-to-talk audio arrives as WAV bytes; transcribed locally in memory.
    if (req.method === 'POST' && req.url === '/v1/voice/transcribe') {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 960044) return send(413, { error: 'Recordings are limited to 30 seconds.' });
        chunks.push(chunk);
      }
      try {
        const heard = await stt.transcribe(Buffer.concat(chunks), AbortSignal.timeout(60000));
        return send(200, typeof heard === 'string' ? { text: heard } : { text: heard.text, milliseconds: heard.milliseconds });
      } catch (e) {
        return send(400, { error: e.message || 'Speech could not be transcribed.' });
      }
    }
    let body = {};
    if (req.method === 'POST' || req.method === 'DELETE') {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        // Memory import files may be larger than ordinary requests.
        if (raw.length > (req.url === '/v1/memory/import' ? 300000 : 20000)) return send(413, { error: 'Too large.' });
      }
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {
        return send(400, { error: 'Invalid JSON.' });
      }
    }
    const url = req.url ?? '';
    try {
      if (req.method === 'GET' && url === '/v1/status') {
        const out = { model: await model.status(), connectors: {} };
        for (const [name, c] of Object.entries(connectors)) out.connectors[name] = await c.status();
        if (!connectors.grove) out.connectors.grove = { state: 'not-connected' };
        out.pending = agent.pending();
        return send(200, out);
      }
      if (req.method === 'POST' && url === '/v1/message') return send(200, await agent.message(body.text, body.conversationId));
      // Spoken replies: one at a time, interruptible with /v1/voice/stop.
      if (req.method === 'POST' && url === '/v1/voice/speak') {
        const text = String(body.text ?? '').trim().slice(0, 1600);
        if (!text) return send(400, { error: 'Nothing to say.' });
        speaking?.abort();
        const abort = new AbortController();
        speaking = abort;
        let started = false;
        try {
          await tts.speak(text, Math.max(0, Math.min(1, Number(body.volume ?? 0.9))), abort.signal, (e) => e === 'started' && (started = true));
          return send(200, { state: 'completed' });
        } catch (e) {
          return send(200, { state: abort.signal.aborted ? 'stopped' : 'error', started, error: abort.signal.aborted ? undefined : e.message });
        } finally {
          if (speaking === abort) speaking = null;
        }
      }
      if (req.method === 'POST' && url === '/v1/voice/stop') {
        const was = !!speaking;
        speaking?.abort();
        return send(200, { stopped: was });
      }
      if (req.method === 'GET' && url.startsWith('/v1/notifications')) {
        const after = new URL(url, 'http://x').searchParams.get('after') || undefined;
        return send(200, { notifications: scheduler.notifications(after), briefing: scheduler.receipt() });
      }
      if (req.method === 'GET' && url === '/v1/voice/status') return send(200, { stt: stt.status(), speaking: !!speaking });
      if (url === '/v1/settings') {
        if (req.method === 'GET') return send(200, settings.get());
        if (req.method === 'POST') return send(200, settings.set(body));
      }
      let m = /^\/v1\/proposals\/([\w-]{36})\/(confirm|reject)$/.exec(url);
      if (req.method === 'POST' && m) return send(200, await agent[m[2]](m[1]));
      m = /^\/v1\/undo\/([\w-]{36})$/.exec(url);
      if (req.method === 'POST' && m) return send(200, await agent.undo(m[1]));
      if (req.method === 'GET' && url === '/v1/memory') return send(200, await memory.export());
      // Reviewed memory import: stage → decide each record → commit → optional undo.
      if (req.method === 'POST' && url === '/v1/memory/import') {
        try {
          return send(200, await imports.stage(body.file));
        } catch (e) {
          return send(400, { error: e.message });
        }
      }
      const im = /^\/v1\/memory\/import\/([\w-]{36})(?:\/(items\/(\d{1,3})|commit|undo))?$/.exec(url);
      if (im) {
        try {
          if (req.method === 'GET' && !im[2]) return send(200, await imports.get(im[1]));
          if (req.method === 'POST' && im[3]) return send(200, await imports.decide(im[1], im[3], body));
          if (req.method === 'POST' && im[2] === 'commit') return send(200, await imports.commit(im[1]));
          if (req.method === 'POST' && im[2] === 'undo') return send(200, await imports.undo(im[1]));
        } catch (e) {
          return send(400, { error: e.message });
        }
      }
      m = /^\/v1\/memory\/([\w-]{1,80})$/.exec(url);
      if (req.method === 'DELETE' && m) return send(200, { removed: await memory.remove(m[1]) });
      if (req.method === 'POST' && m) return send(200, await memory.update(m[1], body));
      if (req.method === 'POST' && url === '/v1/connectors/google-calendar/connect') {
        if (!google.configured) return send(409, { error: 'Google Calendar sign-in is disabled until the owner approves it.' });
        return send(200, google.begin());
      }
      if (req.method === 'DELETE' && url === '/v1/connectors/google-calendar') return send(200, await google.disconnect());
      // Owner-managed lists: only these local, token-authenticated routes change them.
      if (url === '/v1/apps') {
        if (req.method === 'GET') return send(200, connectors.desktop.list());
        if (req.method === 'POST') return send(200, connectors.desktop.add(body.name, body.path));
        if (req.method === 'DELETE') return send(200, { removed: connectors.desktop.remove(body.name) });
      }
      if (url === '/v1/folders') {
        if (req.method === 'GET') return send(200, connectors.files.folders());
        if (req.method === 'POST') return send(200, connectors.files.allow(body.path));
        if (req.method === 'DELETE') return send(200, connectors.files.deny(body.path));
      }
      if (url === '/v1/github/repos') {
        if (req.method === 'GET') return send(200, connectors.github.repos());
        if (req.method === 'POST') return send(200, connectors.github.add(body.repo));
        if (req.method === 'DELETE') return send(200, connectors.github.remove(body.repo));
      }
      if (url === '/v1/github/token') {
        if (req.method === 'POST') {
          await connectors.github.setToken(body.token);
          return send(200, { saved: true });
        }
        if (req.method === 'DELETE') {
          await connectors.github.removeToken();
          return send(200, { removed: true });
        }
      }
      if (url === '/v1/connectors/grove') {
        if (req.method === 'POST') {
          if (!validGroveUrl(body.baseUrl) || typeof body.token !== 'string' || !/^gv1\.[\w.-]{40,500}$/.test(body.token))
            return send(400, { error: 'Send a Grove https address and a Grove connector token.' });
          await secrets.set('grove', body.token);
          fs.writeFileSync(configFile, JSON.stringify({ ...readConfig(), grove: { baseUrl: new URL(body.baseUrl).origin + '/' } }), { mode: 0o600 });
          await loadGrove();
          return send(200, { grove: await connectors.grove.status() });
        }
        if (req.method === 'DELETE') {
          await secrets.remove('grove');
          const cfg = readConfig();
          delete cfg.grove;
          fs.writeFileSync(configFile, JSON.stringify(cfg), { mode: 0o600 });
          await loadGrove();
          return send(200, { grove: { state: 'not-connected' } });
        }
      }
      return send(404, { error: 'Not found.' });
    } catch (e) {
      return send(500, { error: e.message || 'ARC failed. Nothing was changed.' });
    }
  });
  return {
    agent,
    memory,
    connectors,
    server,
    port,
    async listen() {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', resolve);
      });
      // Local clients read the control token from the private ARC folder.
      fs.writeFileSync(path.join(dataDir, 'control.json'), JSON.stringify({ port, token: control, pid: process.pid }), { mode: 0o600 });
      scheduler.start();
    },
    scheduler,
    async close() {
      scheduler.stop();
      speaking?.abort();
      stt.close?.();
      google.close();
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
      try {
        const c = JSON.parse(fs.readFileSync(path.join(dataDir, 'control.json'), 'utf8'));
        if (c.token === control) fs.unlinkSync(path.join(dataDir, 'control.json'));
      } catch {}
    },
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = process.argv.indexOf('--data-dir');
  const service = await createArcService({
    ...(at >= 0 ? { dataDir: path.resolve(process.argv[at + 1]) } : {}),
    ...(process.env.ARC_PORT ? { port: Number(process.env.ARC_PORT) } : {}),
  });
  await service.listen();
  console.log(`ARC is running on 127.0.0.1:${service.port}. Use: node arc/cli.mjs "your request"`);
  for (const s of ['SIGINT', 'SIGTERM']) process.once(s, () => service.close().then(() => process.exit(0)));
}
