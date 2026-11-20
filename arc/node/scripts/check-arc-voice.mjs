// ARC voice: real local whisper.cpp transcription of a synthetic recording,
// real Windows speech synthesised silently into memory (no speakers), and the
// push-to-talk session logic. The microphone is never opened: the recorder is a
// stand-in returning the fixture, and the capture helper is only compiled.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createArcService } from '../service.mjs';
import { createWindowsSpeech } from '../../../grove/scripts/windows-speech.mjs';
import { createVoiceSession, arcApi } from '../voice/session.mjs';
import { checkAudioHelper, listenFirstFreeHotkey, wavFromPcm } from '../voice/windows-audio.mjs';
import { freePort } from './test-loopback.mjs';
import { fixtureModel } from './arc-fixture-model.mjs';

const report = [];
// Capture helper compiles (no microphone access in this mode).
assert.equal(await checkAudioHelper(), true);
report.push('Windows capture/shortcut helper compiles without opening the microphone');
// The shortcut registers and releases cleanly (no audio involved).
{
  const h = await listenFirstFreeHotkey(() => {});
  assert(h, 'at least one ARC shortcut is free on this PC');
  h.close();
  report.push(`global shortcut ${h.name} registers and releases (first free of the fallback list)`);
}
// WAV framing for captured PCM matches what the speech engine accepts.
{
  const wav = wavFromPcm(Buffer.alloc(32000));
  assert.equal(wav.length, 32044);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(24), 16000);
}

const fixture = '../../grove/work/speech-fixtures/0.wav';
assert(fs.existsSync(fixture), 'synthetic speech fixture missing');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'arc-voice-'));
const port = await freePort();
const service = await createArcService({ dataDir, port, model: fixtureModel(), tts: createWindowsSpeech({ silentTest: true }) });
await service.listen();
const control = JSON.parse(fs.readFileSync(path.join(dataDir, 'control.json'), 'utf8'));
const api = arcApi(control);
try {
  // Endpoint boundaries.
  assert.equal((await fetch(`http://127.0.0.1:${port}/v1/voice/transcribe`, { method: 'POST', body: fs.readFileSync(fixture) })).status, 403, 'needs the control token');
  assert.match((await api.transcribe(Buffer.from('not audio'))).error, /mono 16 kHz/);
  const big = await fetch(`http://127.0.0.1:${port}/v1/voice/transcribe`, { method: 'POST', headers: { Authorization: `Bearer ${control.token}` }, body: Buffer.alloc(1_000_000) });
  assert.equal(big.status, 413);
  assert.match((await api.transcribe(wavFromPcm(Buffer.alloc(32000)))).error, /No clear speech/, 'silence is rejected, not guessed');
  report.push('transcribe needs the control token; rejects non-WAV, silence and over 30 s');

  // Real local transcription.
  const t0 = performance.now();
  const heard = await api.transcribe(fs.readFileSync(fixture));
  const sttMs = Math.round(performance.now() - t0);
  assert.match(heard.text, /what should i work on today/i);
  report.push(`whisper.cpp transcribed the synthetic recording locally in ${sttMs} ms: “${heard.text}”`);

  // Full push-to-talk turn with silent real speech output.
  const lines = [],
    states = [];
  let started = 0;
  const session = createVoiceSession({
    api,
    io: { show: (l) => lines.push(l), status: (s) => states.push(s) },
    recorder: {
      start: ({ onStarted }) => {
        started++;
        onStarted();
        let stop;
        const result = new Promise((r) => (stop = () => r(fs.readFileSync(fixture))));
        return { stop, result, cancel: () => {} };
      },
    },
  });
  session.press();
  assert.equal(session.state, 'recording');
  await session.press();
  await session.idle();
  assert.equal(started, 1);
  assert(lines.some((l) => /^You: what should i work on today/i.test(l)), lines.join('\n'));
  assert(lines.some((l) => l === 'ARC: Fixture ARC reply.'));
  assert.deepEqual(states.slice(0, 4), ['recording', 'transcribing', 'thinking', 'speaking']);
  assert.equal(session.state, 'idle');
  report.push('push-to-talk turn: record → local transcript → ARC reply → spoken (silent synthesis) → idle');

  // Interrupting speech.
  const long = 'This is a long synthetic reply that keeps ARC talking for a while. '.repeat(20);
  const speaking = api.speak(long);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal((await api.stop()).stopped, true);
  assert.equal((await speaking).state, 'stopped');
  report.push('a press during speech stops it (stop endpoint aborts synthesis)');

  // Voice never confirms changes; keys do. Mute closes the mic path.
  const calls = [];
  const fakeApi = {
    transcribe: async () => ({ text: 'remember that I prefer evening reviews' }),
    message: async () => ({ reply: 'Remember (preference)…', proposal: { id: 'p1', summary: 'Remember (preference): “I prefer evening reviews”.' }, conversationId: 'c1' }),
    speak: async () => ({ state: 'completed' }),
    stop: async () => ({ stopped: true }),
    confirm: async (id) => (calls.push(['confirm', id]), { reply: 'Saved.' }),
    reject: async (id) => (calls.push(['reject', id]), { reply: 'Rejected.' }),
  };
  const out = [];
  let opened = 0,
    cancelled = 0;
  const s2 = createVoiceSession({
    api: fakeApi,
    io: { show: (l) => out.push(l), status: () => {} },
    recorder: { start: () => (opened++, { stop() {}, result: Promise.resolve(Buffer.alloc(0)), cancel: () => cancelled++ }) },
  });
  s2.press();
  await s2.press();
  await s2.idle();
  assert.equal(s2.state, 'awaiting-confirm');
  assert(out.some((l) => /Press y to confirm or n to reject/.test(l)));
  assert.equal(calls.length, 0, 'nothing confirmed by voice');
  await s2.key('y');
  assert.deepEqual(calls, [['confirm', 'p1']]);
  await s2.key('y');
  assert.equal(calls.length, 1, 'a second key press does nothing');
  await s2.key('m');
  s2.press();
  assert.equal(opened, 1, 'muted: microphone not opened');
  assert(out.includes('Microphone is off. Press m to turn it on.'));
  await s2.key('m');
  s2.press();
  assert.equal(opened, 2);
  await s2.key('m');
  assert.equal(cancelled, 1, 'muting mid-recording cancels capture');
  report.push('proposals confirmed or rejected only by key; mute keeps the microphone closed and cancels a recording');

  // Nothing audio-related persisted in the ARC profile.
  const files = fs.readdirSync(dataDir, { recursive: true }).map(String);
  assert(!files.some((f) => /\.(wav|pcm|raw)$/i.test(f)), files.join(','));
  report.push('no audio files written to the ARC profile');
  console.log(report.map((r) => '  - ' + r).join('\n'));
  console.log('PASS: ARC voice — local transcription, silent synthesis, push-to-talk session, interruption, key-only confirmation, mute and helper compile. Physical microphone and speaker playback not tested.');
} finally {
  await service.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
