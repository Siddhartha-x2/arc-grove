// CPU-only whisper.cpp. Audio travels stdin -> RAM; no upload file, transcript log,
// network listener, shell, GPU, microphone access or model download at runtime.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fork } from 'node:child_process';
import { createWindowsSpeech } from './windows-speech.mjs';

const root = fileURLToPath(new URL('../.local-speech/', import.meta.url));
export function validateAudio(audio) {
  if (
    audio.length < 8044 ||
    audio.length > 960044 ||
    audio.toString('ascii', 0, 4) !== 'RIFF' ||
    audio.readUInt32LE(4) !== audio.length - 8 ||
    audio.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
    audio.readUInt32LE(16) !== 16 ||
    audio.readUInt16LE(20) !== 1 ||
    audio.readUInt16LE(22) !== 1 ||
    audio.readUInt32LE(24) !== 16000 ||
    audio.readUInt32LE(28) !== 32000 ||
    audio.readUInt16LE(32) !== 2 ||
    audio.readUInt16LE(34) !== 16 ||
    audio.toString('ascii', 36, 40) !== 'data' ||
    audio.readUInt32LE(40) !== audio.length - 44 ||
    (audio.length - 44) % 2
  )
    throw new Error('Use a 0.25–30 second mono 16 kHz recording.');
  let energy = 0;
  for (let i = 44; i < audio.length; i += 2)
    energy += (audio.readInt16LE(i) / 32768) ** 2;
  if (Math.sqrt(energy / ((audio.length - 44) / 2)) < 0.003)
    throw new Error(
      'No clear speech detected. Move closer to your microphone and retry.',
    );
}
export function createSpeechEngine() {
  let child = null,
    busy = false;
  let runtime;
  try {
    runtime = JSON.parse(
      fs
        .readFileSync(path.join(root, 'runtime.json'), 'utf8')
        .replace(/^\uFEFF/, ''),
    );
    for (const file of [runtime.executable, runtime.model]) {
      const relative = path.relative(root, path.resolve(file));
      if (
        relative.startsWith('..') ||
        path.isAbsolute(relative) ||
        !fs.statSync(file).isFile()
      )
        throw new Error();
    }
    if (
      path.basename(runtime.executable) !== 'whisper-cli.exe' ||
      path.basename(runtime.model) !== 'ggml-base.en-q5_1.bin'
    )
      throw new Error();
  } catch {
    runtime = null;
  }
  return {
    status: () => ({
      installed: !!runtime,
      busy,
      engine: 'whisper.cpp v1.9.2',
      model: 'base.en Q5_1',
      device: 'CPU',
      threads: 4,
    }),
    close() {
      if (child?.connected) child.disconnect();
    },
    async transcribe(audio, signal) {
      if (!runtime)
        throw new Error(
          'Local speech is not installed. Run scripts/setup-speech.ps1 on your laptop, then restart the companion. Text still works.',
        );
      if (busy)
        throw new Error(
          'Another tab is transcribing. Wait a moment and retry.',
        );
      validateAudio(audio);
      signal.throwIfAborted();
      busy = true;
      const started = performance.now();
      try {
        const text = await new Promise((resolve, reject) => {
          const env = { ...globalThis.process.env };
          delete env.GROVE_LM_API_KEY;
          delete env.GROVE_AUTH_SECRET;
          delete env.CLOUDFLARE_API_TOKEN;
          const process = fork(
            fileURLToPath(new URL('./speech-worker.mjs', import.meta.url)),
            [runtime.executable, runtime.model],
            {
              windowsHide: true,
              silent: true,
              execArgv: [],
              env,
            },
          );
          child = process;
          let result = '',
            settled = false,
            failure;
          let exited = false,
            outputEnded = false,
            exitCode;
          const finish = (error, closed = false) => {
            if (settled) return;
            if (error && !closed) {
              failure = error;
              process.stdin.destroy();
              if (process.connected) process.disconnect();
              return;
            }
            settled = true;
            clearTimeout(timer);
            signal.removeEventListener('abort', cancel);
            if (failure || error) reject(failure || error);
            else resolve(result.trim());
          };
          const cancel = () => finish(new Error('Transcription cancelled.'));
          const complete = () => {
            if (exited && (failure || outputEnded))
              finish(
                exitCode === 0
                  ? null
                  : new Error('Local speech stopped. Retry or use text.'),
                true,
              );
          };
          const timer = setTimeout(
            () =>
              finish(
                new Error('Transcription timed out. Try a shorter recording.'),
              ),
            45000,
          );
          signal.addEventListener('abort', cancel, { once: true });
          process.once('error', () =>
            finish(
              new Error(
                'The CPU speech runtime could not start. Reinstall local speech.',
              ),
            ),
          );
          process.stdout.on('data', (data) => {
            result += data.toString('utf8');
            if (result.length > 4000)
              finish(
                new Error(
                  'Transcription was too long. Try a shorter recording.',
                ),
              );
          });
          // On Windows an early fork disconnect can emit exit + pipe end but
          // omit close. Wait for actual exit, and drain successful output too.
          process.once('exit', (code) => {
            exited = true;
            exitCode = code;
            complete();
          });
          process.stdout.once('end', () => {
            outputEnded = true;
            complete();
          });
          process.stdin.on('error', () => {});
          process.stderr.resume();
          process.once('close', (code) =>
            finish(
              code === 0
                ? null
                : new Error('Local speech stopped. Retry or use text.'),
              true,
            ),
          );
          process.stdin.end(audio);
        });
        if (!text || /^\[.*\]$/.test(text))
          throw new Error(
            'No clear speech detected. Retry or type your request.',
          );
        return { text, milliseconds: Math.round(performance.now() - started) };
      } finally {
        child = null;
        busy = false;
      }
    },
  };
}

export function voiceRoutes(engine, windows = createWindowsSpeech()) {
  const leases = new Map();
  const handle = async (req, res, token, json, session) => {
    if (!req.url?.startsWith('/voice/')) return false;
    if (req.url === '/voice/status' && req.method === 'GET') {
      json(200, { ...engine.status(), windowsVoice: windows.supported });
      return true;
    }
    const abort = new AbortController();
    const cancelled = () => {
      if (!res.writableEnded) abort.abort();
    };
    res.once('close', cancelled);
    try {
      if (req.method !== 'POST' && req.method !== 'DELETE') {
        json(405, { error: 'Unsupported voice request.' });
        return true;
      }
      const audio = req.url === '/voice/transcribe';
      const speaking = req.url === '/voice/speak';
      if (audio && req.method !== 'POST') {
        json(405, { error: 'Use POST for transcription.' });
        return true;
      }
      if (!audio && !speaking && req.url !== '/voice/lease') {
        json(404, { error: 'Not found.' });
        return true;
      }
      if (
        !String(req.headers['content-type']).startsWith(
          audio ? 'audio/wav' : 'application/json',
        )
      ) {
        json(415, { error: 'Unsupported recording format.' });
        return true;
      }
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > (audio ? 960044 : speaking ? 12000 : 200)) {
          json(413, { error: 'Recording or request is too large.' });
          return true;
        }
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      if (speaking) {
        const { text, volume, id, consent } = JSON.parse(body.toString('utf8'));
        const lease = leases.get('speech');
        if (
          req.method !== 'POST' ||
          consent !== true ||
          typeof text !== 'string' ||
          !text.trim() ||
          text.length > 1600 ||
          !Number.isFinite(volume) ||
          volume <= 0 ||
          volume > 1 ||
          !lease ||
          lease.token !== token ||
          lease.id !== id ||
          lease.until < Date.now()
        ) {
          json(400, {
            error:
              'Windows voice needs explicit opt-in and an active speech session.',
          });
          return true;
        }
        if (session.abort) {
          json(409, {
            error: 'Finish or cancel the current local request first.',
          });
          return true;
        }
        if (!windows.supported) {
          json(503, {
            error: 'Windows voice is unavailable. Use Browser voice or text.',
          });
          return true;
        }
        session.abort = abort;
        lease.abort = abort;
        try {
          res.writeHead(200, {
            'Content-Type': 'application/x-ndjson',
            'Cache-Control': 'no-store',
          });
          res.flushHeaders();
          await windows.speak(text, volume, abort.signal, (event) => {
            if (!res.destroyed) res.write(JSON.stringify({ event }) + '\n');
          });
          res.end();
        } catch {
          if (!res.destroyed) res.end('{"event":"failed"}\n');
        } finally {
          body.fill(0);
          if (session.abort === abort) session.abort = null;
          if (leases.get('speech') === lease) leases.delete('speech');
        }
      } else if (audio) {
        if (session.abort) {
          json(409, {
            error: 'Finish or cancel the current local request first.',
          });
          return true;
        }
        const lease = leases.get('microphone');
        if (!lease || lease.token !== token || lease.until < Date.now()) {
          json(409, {
            error: 'Start recording again. The microphone session expired.',
          });
          return true;
        }
        session.abort = abort;
        try {
          json(200, await engine.transcribe(body, abort.signal));
        } finally {
          body.fill(0);
          if (session.abort === abort) session.abort = null;
          if (leases.get('microphone') === lease) leases.delete('microphone');
        }
      } else {
        const { kind, id, renew } = JSON.parse(body.toString('utf8'));
        if (
          !['microphone', 'speech'].includes(kind) ||
          typeof id !== 'string' ||
          !/^[\w-]{36}$/.test(id)
        ) {
          json(400, { error: 'Invalid voice session.' });
          return true;
        }
        const previous = leases.get(kind);
        const other = leases.get(
          kind === 'microphone' ? 'speech' : 'microphone',
        );
        if (req.method === 'DELETE') {
          if (previous?.token === token && previous.id === id) {
            leases.delete(kind);
            previous.abort?.abort();
          }
          json(200, { released: true });
        } else if (
          renew &&
          (!previous || previous.token !== token || previous.id !== id)
        ) {
          json(409, { error: 'The voice session ended. Retry explicitly.' });
        } else if (
          other &&
          other.until > Date.now() &&
          (kind === 'speech' || other.token !== token)
        ) {
          json(409, {
            error:
              'Another Grove tab is recording or speaking. Stop it there first.',
          });
        } else if (
          previous &&
          previous.until > Date.now() &&
          (previous.token !== token || previous.id !== id)
        ) {
          json(409, {
            error: `Another Grove tab is using ${kind === 'speech' ? 'spoken replies' : 'the microphone'}. Stop it there first.`,
          });
        } else {
          if (kind === 'microphone' && other?.token === token) {
            other.abort?.abort();
            leases.delete('speech');
          }
          if (previous?.token === token && previous.id === id)
            previous.until = Date.now() + 20000;
          else
            leases.set(kind, {
              token,
              id,
              until: Date.now() + 20000,
            });
          json(200, { acquired: true });
        }
      }
    } catch (error) {
      if (!res.destroyed)
        json(422, {
          error:
            error instanceof Error && !(error instanceof SyntaxError)
              ? error.message
              : 'Invalid voice request.',
        });
    } finally {
      res.removeListener('close', cancelled);
    }
    return true;
  };
  handle.revoke = (token) => {
    for (const [kind, lease] of leases)
      if (lease.token === token) {
        lease.abort?.abort();
        leases.delete(kind);
      }
  };
  handle.close = () => windows.close();
  handle.active = (token) =>
    [...leases.values()].some(
      (lease) => lease.token === token && lease.until > Date.now(),
    );
  return handle;
}
