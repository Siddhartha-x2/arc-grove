import { localRequest } from './local-ai';
import { localToken } from './local-connection';

export const voiceHeaders = (token: string) => ({
  Authorization: `Bearer ${token}`,
  'Content-Type': 'application/json',
});
export async function voiceLease(
  kind: 'microphone' | 'speech',
  id: string,
  release = false,
  token = localToken(),
  renew = false,
) {
  if (!token)
    throw new Error('Connect the local companion first. Text still works.');
  return localRequest('/voice/lease', {
    keepalive: release,
    method: release ? 'DELETE' : 'POST',
    headers: voiceHeaders(token),
    body: JSON.stringify({ kind, id, renew }),
  });
}
export function wavFrom(samples: Float32Array[], rate: number) {
  const source = new Float32Array(
    samples.reduce((sum, part) => sum + part.length, 0),
  );
  let offset = 0;
  for (const part of samples) {
    source.set(part, offset);
    offset += part.length;
  }
  const length = Math.min(480000, Math.floor((source.length * 16000) / rate));
  const bytes = new ArrayBuffer(44 + length * 2),
    view = new DataView(bytes);
  const ascii = (at: number, value: string) =>
    Array.from(value).forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  ascii(0, 'RIFF');
  view.setUint32(4, bytes.byteLength - 8, true);
  ascii(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 16000, true);
  view.setUint32(28, 32000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++) {
    // Average input samples while downsampling, not browser-specific codecs.
    const from = Math.floor((i * rate) / 16000),
      to = Math.min(
        source.length,
        Math.max(from + 1, Math.floor(((i + 1) * rate) / 16000)),
      );
    let value = 0;
    for (let j = from; j < to; j++) value += source[j];
    value = Math.max(-1, Math.min(1, value / (to - from)));
    view.setInt16(44 + i * 2, value * (value < 0 ? 32768 : 32767), true);
  }
  source.fill(0);
  samples.forEach((part) => part.fill(0));
  return bytes;
}

export type SpeechPhase = 'starting' | 'speaking' | 'ended' | 'error' | 'idle';
// Shared by the existing briefing and the assistant. No speech-text persistence.
export function playSpeech(
  text: string,
  volume: number,
  onPhase: (phase: SpeechPhase, error?: string) => void,
  options: {
    output?: 'browser' | 'windows';
    onEvent?: (event: string) => void;
  } = {},
) {
  let cancelled = false,
    utterance: SpeechSynthesisUtterance | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined,
    heartbeat: ReturnType<typeof setInterval> | undefined;
  const id = crypto.randomUUID(),
    token = localToken();
  let leased = false;
  const abort = new AbortController();
  let cancelVoiceWait: (() => void) | undefined;
  const event = (value: string) => options.onEvent?.(value);
  const channel =
    typeof BroadcastChannel !== 'undefined'
      ? new BroadcastChannel('grove-speech')
      : null;
  const stop = () => {
    if (cancelled) return;
    cancelled = true;
    abort.abort();
    cancelVoiceWait?.();
    if (timer) clearTimeout(timer);
    if (heartbeat) clearInterval(heartbeat);
    if (utterance) {
      utterance.onstart = utterance.onend = utterance.onerror = null;
      window.speechSynthesis.cancel();
    }
    window.removeEventListener('grove-stop-speech', interrupted);
    window.removeEventListener('pagehide', interrupted);
    channel?.close();
    if (leased) void voiceLease('speech', id, true, token).catch(() => {});
  };
  const interrupted = () => {
    stop();
    onPhase('idle');
  };
  const fail = (message: string) => {
    if (cancelled) return;
    stop();
    onPhase('error', message);
  };
  window.dispatchEvent(new Event('grove-stop-speech'));
  window.addEventListener('grove-stop-speech', interrupted);
  window.addEventListener('pagehide', interrupted);
  if (channel) channel.onmessage = interrupted;
  onPhase('starting');
  event('attempted');
  void (async () => {
    try {
      if (options.output !== 'windows' && !('speechSynthesis' in window))
        throw new Error('Speech is unavailable. Read the reply instead.');
      if (token) {
        await voiceLease('speech', id, false, token);
        leased = true;
      }
      if (cancelled) {
        if (leased) await voiceLease('speech', id, true, token);
        return;
      }
      channel?.postMessage('stop');
      if (leased)
        heartbeat = setInterval(() => {
          void voiceLease('speech', id, false, token, true).catch(() => {
            if (!cancelled) fail('Speech connection ended. Select Replay.');
          });
        }, 8000);
      if (options.output === 'windows') {
        if (!token)
          throw new Error('Connect the companion to use Windows voice.');
        const response = await localRequest('/voice/speak', {
          method: 'POST',
          headers: voiceHeaders(token),
          body: JSON.stringify({
            id,
            text: text.slice(0, 1600),
            volume,
            consent: true,
          }),
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(125000)]),
        });
        if (!response.body)
          throw new Error('Windows voice returned no status.');
        const reader = response.body.getReader();
        let buffer = '',
          started = false,
          ended = false;
        try {
          while (!cancelled) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += new TextDecoder().decode(value);
            let split;
            while ((split = buffer.indexOf('\n')) >= 0) {
              const line = buffer.slice(0, split);
              buffer = buffer.slice(split + 1);
              if (!line) continue;
              const message = JSON.parse(line) as { event: string };
              if (message.event === 'started') {
                started = true;
                event('started');
                onPhase('speaking');
              } else if (message.event === 'completed' && started) {
                ended = true;
                event('completed');
              } else
                throw new Error(
                  'Windows speech failed. Check speakers, then Replay.',
                );
            }
          }
        } finally {
          reader.releaseLock();
        }
        if (cancelled) return;
        if (!ended)
          throw new Error(
            'Windows speech ended without confirmation. Replay is available.',
          );
        stop();
        onPhase('ended');
        return;
      }
      utterance = new SpeechSynthesisUtterance(text.slice(0, 1600));
      // Avoid sending TTS text to an online voice provider.
      let voices = window.speechSynthesis.getVoices();
      if (!voices.length) {
        event('waiting-for-voices');
        await new Promise<void>((resolve) => {
          const ready = () => {
            clearTimeout(wait);
            window.speechSynthesis.removeEventListener('voiceschanged', ready);
            cancelVoiceWait = undefined;
            resolve();
          };
          const wait = setTimeout(ready, 5000);
          cancelVoiceWait = ready;
          window.speechSynthesis.addEventListener('voiceschanged', ready, {
            once: true,
          });
        });
        voices = window.speechSynthesis.getVoices();
      }
      if (cancelled) return;
      const voice =
        voices.find((v) => v.localService && /^en[-_]IN/i.test(v.lang)) ||
        voices.find((v) => v.localService && /^en/i.test(v.lang));
      if (!voice)
        throw new Error(
          'No local English voice is ready. Check Windows speech settings, then Replay.',
        );
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.volume = Math.max(0, Math.min(1, volume));
      utterance.rate = 0.95;
      let started = false;
      utterance.onstart = () => {
        if (cancelled) return;
        started = true;
        clearTimeout(timer);
        event('started');
        onPhase('speaking');
        timer = setTimeout(
          () => fail('Speech timed out. Select Replay.'),
          120000,
        );
      };
      utterance.onend = () => {
        if (cancelled) return;
        event(started ? 'completed' : 'failed-before-start');
        stop();
        onPhase(
          started ? 'ended' : 'error',
          started ? undefined : 'Playback did not start. Select Replay.',
        );
      };
      utterance.onerror = (error) => {
        event(
          error.error === 'not-allowed'
            ? 'blocked'
            : `speech-error:${error.error}`,
        );
        fail(
          error.error === 'not-allowed'
            ? 'Your browser blocked automatic speech. Select Replay, or opt into Windows voice in Settings.'
            : `Speech failed (${error.error || 'unknown'}). Select Replay or check speakers.`,
        );
      };
      timer = setTimeout(
        () =>
          fail(
            'Playback did not start. Select Replay when your browser is ready.',
          ),
        8000,
      );
      window.speechSynthesis.speak(utterance);
    } catch (error) {
      if (!cancelled)
        fail(error instanceof Error ? error.message : 'Voice is unavailable.');
    }
  })();
  return stop;
}
