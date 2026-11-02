'use client';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { readStartup, windowsLaptop } from '@/lib/startup';
type Preferences = { enabled: boolean; automatic: boolean };
const defaults: Preferences = { enabled: false, automatic: false };
function usePreferences(scope: string) {
  const key = `grove.voice.v1.${scope}`;
  const [preferences, setPreferences] = useState(defaults);
  useEffect(() => {
    const read = () => {
      try {
        const p = JSON.parse(
          localStorage.getItem(key) || 'null',
        ) as Preferences | null;
        setPreferences(
          p &&
            typeof p.enabled === 'boolean' &&
            typeof p.automatic === 'boolean'
            ? p
            : defaults,
        );
      } catch {
        setPreferences(defaults);
      }
    };
    queueMicrotask(read);
    window.addEventListener('grove-voice-preferences', read);
    return () => window.removeEventListener('grove-voice-preferences', read);
  }, [key]);
  const update = (next: Preferences) => {
    setPreferences(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
    window.dispatchEvent(new Event('grove-voice-preferences'));
  };
  return [preferences, update] as const;
}
export function BriefingPreferences({ scope }: { scope: string }) {
  const [preferences, update] = usePreferences(scope);
  return (
    <fieldset className="startup-voice-preferences">
      <legend>Voice on this device</legend>
      <label>
        <input
          type="checkbox"
          checked={preferences.enabled}
          onChange={(e) =>
            update({ ...preferences, enabled: e.target.checked })
          }
        />{' '}
        Allow voice briefing on this laptop
      </label>
      <label>
        <input
          type="checkbox"
          checked={preferences.automatic}
          disabled={!preferences.enabled}
          onChange={(e) =>
            update({ ...preferences, automatic: e.target.checked })
          }
        />{' '}
        Try reading once per day when the Windows launcher opens Grove
      </label>
      <small>
        Windows only. The browser may require Replay first. Nothing speaks on
        mobile. Mute stops speech immediately.
      </small>
    </fieldset>
  );
}
export default function BriefingVoice({
  scope,
  today,
  text,
}: {
  scope: string;
  today: string;
  text: string;
}) {
  const [preferences, update] = usePreferences(scope);
  const [supported, setSupported] = useState(false),
    [phase, setPhase] = useState<
      'idle' | 'starting' | 'speaking' | 'ended' | 'error'
    >('idle'),
    [error, setError] = useState('');
  const current = useRef<SpeechSynthesisUtterance | null>(null),
    timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attempt = useRef(false),
    latest = useRef(text);
  useEffect(() => {
    latest.current = text;
  }, [text]);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    const speech = current.current;
    if (speech) {
      speech.onstart = null;
      speech.onend = null;
      speech.onerror = null;
    }
    current.current = null;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  };
  useEffect(() => {
    queueMicrotask(() =>
      setSupported(
        windowsLaptop() &&
          'speechSynthesis' in window &&
          'SpeechSynthesisUtterance' in window,
      ),
    );
    return stop;
  }, []);
  function speak() {
    stop();
    setError('');
    setPhase('starting');
    let started = false;
    const failed = (message: string) => {
      stop();
      setPhase('error');
      setError(message);
    };
    try {
      const speech = new SpeechSynthesisUtterance(latest.current);
      speech.rate = 0.95;
      current.current = speech;
      speech.onstart = () => {
        started = true;
        if (timer.current) clearTimeout(timer.current);
        setPhase('speaking');
      };
      speech.onend = () => {
        if (!started) {
          failed('Audio did not start. Select Replay to try again.');
          return;
        }
        stop();
        setPhase('ended');
      };
      speech.onerror = () =>
        failed(
          'Voice did not play. Your browser or system may block audio. Select Replay, or read your briefing.',
        );
      timer.current = setTimeout(
        () =>
          failed(
            'Voice did not start. Select Replay when your laptop is ready.',
          ),
        8000,
      );
      window.speechSynthesis.speak(speech);
    } catch {
      failed('Voice is unavailable. Your briefing is still on Home.');
    }
  }
  const speakAtStartup = useEffectEvent(speak);
  useEffect(() => {
    if (
      !supported ||
      !preferences.enabled ||
      !preferences.automatic ||
      attempt.current ||
      !readStartup()
    )
      return;
    attempt.current = true;
    const key = `grove.voice.attempt.${scope}`;
    try {
      if (localStorage.getItem(key) === today) return;
      // Mark the attempt first, including blocked playback, so refresh never repeats it.
      localStorage.setItem(key, today);
    } catch {
      return;
    } // No reliable deduplication means no automatic audio.
    queueMicrotask(() => speakAtStartup());
    // One startup attempt; Replay always requires an explicit click.
  }, [supported, preferences.enabled, preferences.automatic, scope, today]);
  useEffect(() => {
    if (!preferences.enabled)
      queueMicrotask(() => {
        stop();
        setPhase('idle');
      });
  }, [preferences.enabled]);
  if (!supported) return null;
  const active = phase === 'speaking' || phase === 'starting';
  return (
    <div className="startup-voice">
      <button
        className="text-button ux-voice"
        onClick={() => {
          if (active) {
            stop();
            setPhase('idle');
          } else {
            attempt.current = true;
            try {
              localStorage.setItem(`grove.voice.attempt.${scope}`, today);
            } catch {}
            if (!preferences.enabled) update({ ...preferences, enabled: true });
            speak();
          }
        }}
      >
        <Volume2 size={14} />
        {active ? 'Stop briefing' : phase === 'idle' ? 'Listen' : 'Replay'}
      </button>
      {preferences.enabled && (
        <button
          className="text-button"
          onClick={() => {
            stop();
            setPhase('idle');
            setError('');
            update({ ...preferences, enabled: false });
          }}
        >
          Mute
        </button>
      )}
      <output className="sr-only">
        {phase === 'speaking'
          ? 'Speaking briefing'
          : phase === 'ended'
            ? 'Briefing finished'
            : ''}
      </output>
      {error && <output className="startup-voice-error">{error}</output>}
    </div>
  );
}
