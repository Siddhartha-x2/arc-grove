// Node 24; built-ins only. Never import this file into the Cloudflare Worker.
import http from 'node:http';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createSpeechEngine, voiceRoutes } from './local-speech.mjs';
import { createArcRoutes } from './arc-agent.mjs';
import { createArcCalendar, createCalendarStore } from './arc-calendar.mjs';
import {
  validCoachRequest,
  validateCoachAdvice,
  CoachValidationError,
  coachResponseSchema,
  coachSystemPrompt,
} from '../lib/local-ai-contract.ts';

const PRODUCTION_ORIGIN = 'https://grove.studyhaven.workers.dev';
const PORT = 43177;
const expiresIn = 30 * 60_000;
const same = (a, b) =>
  typeof a === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  timingSafeEqual(Buffer.from(a), Buffer.from(b));
class PublicError extends Error {}

// Enforce simple-request cardinality and time limits during generation as well
// as validating afterward. Do not rely on the model following prose limits.
export function coachSchemaFor(request) {
  const schema = structuredClone(coachResponseSchema);
  const actions = schema.properties.actions;
  const count =
    request.intent === 'next' || request.intent === 'review'
      ? 1
      : Math.max(
          1,
          Math.min(
            3,
            Math.floor(
              request.minutes / Math.min(120, request.context.focusMinutes),
            ),
          ),
        );
  actions.maxItems = count;
  actions.items.properties.minutes.maximum = Math.min(
    120,
    Math.floor(request.minutes / count),
  );
  const ids = request.context.tasks.map((t) => t.id);
  actions.items.properties.taskId = {
    type: ['string', 'null'],
    enum: request.intent === 'next' && ids.length ? ids : [...ids, null],
  };
  return schema;
}

export function createCompanion({
  port = PORT,
  lmPort = 1235,
  apiKey = '',
  development = false,
  fetchImpl = fetch,
  log = console.log,
  timeoutMs = 90_000,
  startupControl,
  windowsSpeech,
  dataDir,
  calendarOptions = {},
} = {}) {
  const speech = createSpeechEngine();
  const voiceRoute = voiceRoutes(speech, windowsSpeech);
  if (
    startupControl &&
    (!/^[\w-]{43}$/.test(startupControl.key || '') ||
      typeof startupControl.handle !== 'function')
  )
    throw new Error('Invalid startup control capability.');
  if (
    ![port, lmPort].every((p) => Number.isInteger(p) && p > 1024 && p < 65536)
  )
    throw new Error('Use valid local ports.');
  if (
    typeof apiKey !== 'string' ||
    apiKey.length > 2048 ||
    /[\r\n]/.test(apiKey)
  )
    throw new Error('Invalid GROVE_LM_API_KEY configuration.');
  const origins = new Set([
    PRODUCTION_ORIGIN,
    ...(development ? ['http://localhost:3000', 'https://localhost:3000'] : []),
  ]);
  const sessions = new Map();
  let pairing = '',
    pairExpires = 0,
    attempts = 0,
    attemptReset = 0;
  const rotateCode = () => {
    pairing = String(randomInt(10_000_000, 100_000_000));
    pairExpires = Date.now() + 5 * 60_000;
    log(`ARC pairing code: ${pairing} (valid for 5 minutes; use once)`);
  };
  rotateCode();
  const headers = () => ({
    ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    'Content-Type': 'application/json',
  });
  const calendar = createArcCalendar({
    port, fetchImpl, enabled: process.env.GROVE_ARC_GOOGLE_OAUTH === '1',
    clientId: process.env.GROVE_ARC_GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GROVE_ARC_GOOGLE_CLIENT_SECRET || '',
    store: dataDir ? createCalendarStore(dataDir) : undefined,
    ...calendarOptions,
  });
  const arcRoute = createArcRoutes({ status, fetchImpl, modelHeaders: headers, lmPort, timeoutMs, calendar, dataDir });
  async function status(signal) {
    try {
      const response = await fetchImpl(
        `http://127.0.0.1:${lmPort}/api/v1/models`,
        {
          headers: headers(),
          signal: AbortSignal.any([
            signal ?? new AbortController().signal,
            AbortSignal.timeout(5000),
          ]),
          redirect: 'error',
        },
      );
      if (response.status === 401 || response.status === 403)
        return {
          state: 'lm_auth_required',
          model: null,
          checkedAt: Date.now(),
        };
      if (!response.ok)
        return { state: 'server_error', model: null, checkedAt: Date.now() };
      const data = await response.json();
      if (!Array.isArray(data?.models))
        return { state: 'server_error', model: null, checkedAt: Date.now() };
      const loaded = data.models.filter(
        (m) =>
          m &&
          m.type === 'llm' &&
          Array.isArray(m.loaded_instances) &&
          m.loaded_instances.length,
      );
      const model = loaded.find((m) =>
        /qwen3[\W_]*5[\W_]*9b/i.test(`${m.key} ${m.display_name}`),
      );
      const instance = model?.loaded_instances.find(
        (i) =>
          i &&
          typeof i.id === 'string' &&
          i.id.length > 0 &&
          i.id.length <= 200,
      );
      if (model && !instance)
        return { state: 'server_error', model: null, checkedAt: Date.now() };
      return {
        state: model
          ? 'ready'
          : loaded.length
            ? 'model_unsupported'
            : 'model_unloaded',
        model: model
          ? {
              id: instance.id,
              name: String(model.display_name || model.key).slice(0, 160),
              quantization: String(model.quantization?.name || '').slice(0, 40),
            }
          : null,
        checkedAt: Date.now(),
      };
    } catch (error) {
      return {
        state: error instanceof SyntaxError ? 'server_error' : 'server_offline',
        model: null,
        checkedAt: Date.now(),
      };
    }
  }
  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const json = (code, value) => {
      if (!res.destroyed && !res.writableEnded) {
        res.writeHead(code, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(value));
      }
    };
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Google's callback has no Grove Origin header. Its one-use state, PKCE,
    // loopback peer/Host and prior explicit authorization are checked separately.
    if (req.url?.startsWith('/arc/calendar/oauth/callback')) {
      await calendar.callback(req, res);
      return;
    }
    // Exact Host + Origin checks protect the loopback listener from rebinding and cross-site requests.
    if (
      ![`127.0.0.1:${port}`, `localhost:${port}`].includes(req.headers.host) ||
      !origins.has(origin)
    ) {
      json(403, { error: 'Origin or host not allowed.' });
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    // A launcher-only capability. Never included in browser pairing responses,
    // CORS allowed headers, logs, or model requests.
    if (req.url?.startsWith('/startup/') && startupControl) {
      const action = req.url.slice('/startup/'.length);
      if (
        req.method !== 'POST' ||
        !['status', 'open', 'stop'].includes(action) ||
        !same(req.headers['x-grove-startup-key'], startupControl.key) ||
        Number(req.headers['content-length'] || 0) > 0 ||
        req.headers['transfer-encoding']
      ) {
        json(403, { error: 'Startup control not authorized.' });
        return;
      }
      try {
        json(200, await startupControl.handle(action));
      } catch {
        json(503, { error: 'Startup action unavailable. Run Diagnose.' });
      }
      return;
    }
    if (req.method === 'OPTIONS') {
      const requestedHeaders = String(
        req.headers['access-control-request-headers'] || '',
      )
        .toLowerCase()
        .split(',')
        .map((h) => h.trim())
        .filter(Boolean);
      if (
        !['GET', 'POST', 'DELETE'].includes(
          req.headers['access-control-request-method'],
        ) ||
        requestedHeaders.some(
          (h) =>
            !['content-type', 'authorization', 'x-grove-pair-code'].includes(h),
        )
      ) {
        json(403, { error: 'Preflight not allowed.' });
        return;
      }
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET, POST, DELETE',
        'Access-Control-Allow-Headers':
          'Content-Type, Authorization, X-Grove-Pair-Code',
        'Access-Control-Max-Age': '300',
      });
      res.end();
      return;
    }
    if (req.url === '/pair' && req.method === 'POST') {
      if (
        Number(req.headers['content-length'] || 0) > 0 ||
        req.headers['transfer-encoding']
      ) {
        json(400, { error: 'Pairing takes no request body.' });
        return;
      }
      if (Date.now() >= attemptReset) {
        attempts = 0;
        attemptReset = Date.now() + 5 * 60_000;
      }
      if (++attempts > 5) {
        json(429, { error: 'Too many pairing attempts. Wait five minutes.' });
        return;
      }
      if (Date.now() > pairExpires) {
        rotateCode();
        json(401, {
          error:
            'Pairing code expired. Read the new code in the companion window.',
        });
        return;
      }
      if (!same(req.headers['x-grove-pair-code'], pairing)) {
        json(401, { error: 'That pairing code did not match.' });
        return;
      }
      const token = randomBytes(32).toString('base64url');
      for (const [key, session] of sessions)
        if (session.expires < Date.now()) {
          session.abort?.abort();
          voiceRoute.revoke(key);
          arcRoute.revoke(key);
          sessions.delete(key);
        }
      if (sessions.size >= 4) {
        // A reload intentionally loses its memory-only token. Reclaim an idle
        // pairing instead of making the user wait for that abandoned token.
        const idle = [...sessions]
          .filter(([token, s]) => !s.abort && !voiceRoute.active(token))
          .sort((a, b) => a[1].expires - b[1].expires)[0];
        if (idle) {
          voiceRoute.revoke(idle[0]);
          arcRoute.revoke(idle[0]);
          sessions.delete(idle[0]);
        } else {
          json(429, {
            error:
              'Four local requests are active. Finish or cancel one before pairing.',
          });
          return;
        }
      }
      sessions.set(token, {
        origin,
        expires: Date.now() + expiresIn,
        abort: null,
      });
      rotateCode();
      json(200, { token, expiresIn });
      return;
    }
    const token = String(req.headers.authorization || '').replace(
      /^Bearer /,
      '',
    );
    const session = sessions.get(token);
    if (
      !session ||
      session.origin !== origin ||
      session.expires <= Date.now()
    ) {
      session?.abort?.abort();
      voiceRoute.revoke(token);
      arcRoute.revoke(token);
      sessions.delete(token);
      json(401, {
        error: 'Connect ARC again. Your temporary session expired.',
      });
      return;
    }
    session.expires = Date.now() + expiresIn;
    if (await arcRoute(req, res, token, json, session)) return;
    if (await voiceRoute(req, res, token, json, session)) return;
    if (req.url === '/disconnect' && req.method === 'DELETE') {
      session.abort?.abort();
      voiceRoute.revoke(token);
      arcRoute.revoke(token);
      sessions.delete(token);
      json(200, { disconnected: true });
      return;
    }
    if (req.url === '/status' && req.method === 'GET') {
      json(200, await status());
      return;
    }
    if (req.url !== '/recommend' || req.method !== 'POST') {
      json(404, { error: 'Not found.' });
      return;
    }
    if (session.abort) {
      json(409, { error: 'Cancel the current request first.' });
      return;
    }
    if (!String(req.headers['content-type']).startsWith('application/json')) {
      json(415, { error: 'Use JSON.' });
      return;
    }
    if (Number(req.headers['content-length']) > 24_000) {
      req.resume();
      json(413, { error: 'Context is too large.' });
      return;
    }
    const abort = new AbortController();
    session.abort = abort;
    res.on('close', () => abort.abort());
    const signal = AbortSignal.any([
      abort.signal,
      AbortSignal.timeout(timeoutMs),
    ]);
    try {
      const chunks = [];
      let length = 0;
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 24_000) {
          json(413, { error: 'Context is too large.' });
          return;
        }
        chunks.push(chunk);
      }
      let request;
      try {
        request = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        json(400, { error: 'Invalid request JSON.' });
        return;
      }
      if (!validCoachRequest(request)) {
        json(400, {
          error: 'Invalid or excessive context. Nothing was sent to the model.',
        });
        return;
      }
      const current = await status(signal);
      if (current.state !== 'ready') {
        json(503, { error: current.state });
        return;
      }
      const upstream = await fetchImpl(
        `http://127.0.0.1:${lmPort}/v1/chat/completions`,
        {
          method: 'POST',
          headers: headers(),
          signal,
          redirect: 'error',
          body: JSON.stringify({
            model: current.model.id,
            messages: [
              { role: 'system', content: coachSystemPrompt },
              { role: 'user', content: JSON.stringify(request) },
            ],
            response_format: {
              type: 'json_schema',
              json_schema: {
                name: 'grove_coach',
                strict: true,
                schema: coachSchemaFor(request),
              },
            },
            reasoning_effort: 'none',
            store: false,
            temperature: 0.2,
            max_tokens: 1000,
            stream: true,
          }),
        },
      );
      if (!upstream.ok || !upstream.body) {
        json(502, {
          error:
            upstream.status === 401
              ? 'lm_auth_required'
              : 'The local model could not answer. Check LM Studio.',
        });
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      const send = (data) => {
        if (!res.destroyed) res.write(`data: ${JSON.stringify(data)}\n\n`);
      };
      send({ type: 'progress', message: 'Preparing a short recommendation…' });
      let pending = '',
        answer = '',
        bytes = 0,
        lastProgress = 0,
        finished = false;
      const decoder = new TextDecoder();
      for await (const chunk of upstream.body) {
        bytes += chunk.byteLength;
        if (bytes > 100_000)
          throw new PublicError('The model response was too long.');
        pending += decoder.decode(chunk, { stream: true });
        let end;
        while ((end = pending.indexOf('\n')) >= 0) {
          const line = pending.slice(0, end).trim();
          pending = pending.slice(end + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (data === '[DONE]') {
            finished = true;
            continue;
          }
          const item = JSON.parse(data);
          if (item.error || item.choices?.[0]?.delta?.tool_calls)
            throw new PublicError('The model could not finish its answer.');
          answer += item.choices?.[0]?.delta?.content ?? '';
          // Never expose chain of thought or partially valid actions.
          if (Date.now() - lastProgress > 1000) {
            send({
              type: 'progress',
              message: 'Reading your context and checking the plan…',
            });
            lastProgress = Date.now();
          }
          if (item.choices?.[0]?.finish_reason === 'length')
            throw new PublicError(
              'The model reached its response limit. Try a smaller request.',
            );
        }
      }
      if (!finished || !answer)
        throw new PublicError('The model response was interrupted. Try again.');
      send({
        type: 'result',
        advice: validateCoachAdvice(JSON.parse(answer), request),
        model: current.model.name,
      });
      res.end();
    } catch (error) {
      const message =
        error?.name === 'TimeoutError'
          ? 'The local model took too long. Try a smaller request.'
          : error instanceof SyntaxError
            ? 'The local model returned invalid JSON. Nothing was changed.'
            : error?.name === 'AbortError'
              ? 'Request cancelled.'
              : error instanceof PublicError ||
                  error instanceof CoachValidationError
                ? error.message
                : 'Could not reach the local model. Check LM Studio and try again.';
      if (res.headersSent) {
        if (!res.destroyed) {
          res.write(`data: ${JSON.stringify({ type: 'error', message })}\n\n`);
          res.end();
        }
      } else json(502, { error: message });
    } finally {
      if (session.abort === abort) session.abort = null;
    }
  });
  server.requestTimeout = 100_000;
  server.headersTimeout = 10_000;
  server.maxConnections = 16;
  server.on('close', () => {
    speech.close();
    voiceRoute.close();
    arcRoute.close();
    for (const s of sessions.values()) s.abort?.abort();
    sessions.clear();
  });
  return {
    server,
    status,
    startupPairing: () => {
      rotateCode();
      return { code: pairing, expiresAt: pairExpires };
    },
    listen: () =>
      new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          log(
            `ARC local companion is listening only on 127.0.0.1:${port}. Stop with Ctrl+C.`,
          );
          resolve();
        });
      }),
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const companion = createCompanion({
    lmPort: Number(process.env.GROVE_LM_PORT || 1235),
    apiKey: process.env.GROVE_LM_API_KEY || '',
    development: process.argv.includes('--development'),
  });
  await companion.listen();
  for (const event of ['SIGINT', 'SIGTERM'])
    process.once(event, () => {
      companion.server.closeAllConnections();
      companion.server.close();
    });
}
