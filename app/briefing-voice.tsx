'use client';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import { Volume2 } from 'lucide-react';
import { playSpeech, type SpeechPhase } from '@/lib/voice-audio';
import { localToken } from '@/lib/local-connection';
import { readStartup, windowsLaptop } from '@/lib/startup';

type Preferences = {
  enabled: boolean;
  automatic: boolean;
  volume?: number;
  output?: 'browser' | 'windows';
};
const defaults: Preferences = {
  enabled: false,
  automatic: false,
  output: 'browser',
};
function usePreferences(scope: string) {
  const key = `grove.voice.v1.${scope}`;
  const [preferences, setPreferences] = useState(defaults);
  const [loadedScope, setLoadedScope] = useState('');
  useEffect(() => {
    const read = () => {
      let next = defaults;
      try {
        const p = JSON.parse(
          localStorage.getItem(key) || 'null',
        ) as Preferences | null;
        if (
          p &&
          typeof p.enabled === 'boolean' &&
          typeof p.automatic === 'boolean'
        )
          next = {
            enabled: p.enabled,
            automatic: p.automatic,
            volume: Number.isFinite(p.volume)
              ? Math.max(0, Math.min(1, p.volume!))
              : 0.8,
            output: p.output === 'windows' ? 'windows' : 'browser',
          };
      } catch {
        /* Storage unavailable: opt out safely. */
      }
      setPreferences(next);
      setLoadedScope(scope);
    };
    queueMicrotask(read);
    window.addEventListener('grove-voice-preferences', read);
    window.addEventListener('storage', read);
    return () => {
      window.removeEventListener('grove-voice-preferences', read);
      window.removeEventListener('storage', read);
    };
  }, [key, scope]);
  const update = (next: Preferences) => {
    setPreferences(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {}
    window.dispatchEvent(new Event('grove-voice-preferences'));
  };
  return [preferences, update, loadedScope === scope] as const;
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
      <label>
        Briefing output{' '}
        <select
          aria-label="Briefing output"
          value={preferences.output ?? 'browser'}
          onChange={(e) =>
            update({
              ...preferences,
              output: e.target.value === 'windows' ? 'windows' : 'browser',
            })
          }
        >
          <option value="browser">Browser voice</option>
          <option value="windows">
            Windows voice through my local companion (opt in)
          </option>
        </select>
      </label>
      <small>
        Windows voice sends this briefing only to your paired localhost
        companion and uses an installed Windows voice. It can play without
        browser activation. It never uses your microphone.
      </small>
      <label>
        Briefing volume{' '}
        <input
          type="range"
          aria-label="Briefing volume"
          min="0"
          max="1"
          step="0.1"
          value={preferences.volume ?? 0.8}
          onChange={(e) =>
            update({ ...preferences, volume: Number(e.target.value) })
          }
        />
      </label>
      <small>
        These two switches apply to this Grove account in this browser profile
        only. Set them separately in Brave and Opera. Browser voice may need
        Replay after sign-in. Mute stops speech immediately.
      </small>
    </fieldset>
  );
}
type Diagnostic = { event: string; time: string };
export default function BriefingVoice({
  scope,
  today,
  text,
}: {
  scope: string;
  today: string;
  text: string;
}) {
  const [preferences, update, loaded] = usePreferences(scope);
  const [supported, setSupported] = useState(false);
  const [phase, setPhase] = useState<SpeechPhase>('idle');
  const [error, setError] = useState('');
  const [blocked, setBlocked] = useState(false);
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const current = useRef<(() => void) | null>(null);
  const latest = useRef(text);
  const lastEvent = useRef('');
  const completionKey = `grove.voice.completed.v2.${scope}`;
  const holdKey = `grove.voice.stopped.v2.${scope}`;
  const record = useCallback((event: string) => {
    if (lastEvent.current === event) return;
    lastEvent.current = event;
    setDiagnostics((previous) => [
      ...previous.slice(-9),
      { event, time: new Date().toLocaleTimeString() },
    ]);
  }, []);
  useEffect(() => {
    latest.current = text;
  }, [text]);
  const stop = () => {
    current.current?.();
    current.current = null;
  };
  useEffect(() => {
    queueMicrotask(() => setSupported(windowsLaptop()));
    return stop;
  }, []);
  function speak(
    done: () => void = () => {},
    output: 'browser' | 'windows' = preferences.output ?? 'browser',
  ) {
    stop();
    setError('');
    setBlocked(false);
    current.current = playSpeech(
      latest.current,
      preferences.volume ?? 0.8,
      (next, message) => {
        setPhase(next);
        if (message) setError(message);
        if (next === 'ended') {
          // Only an observed start followed by successful end counts as spoken.
          try {
            localStorage.setItem(completionKey, today);
          } catch {}
          record('completed');
        } else if (next === 'error') {
          record(message?.includes('blocked') ? 'blocked' : 'failed');
          // Chromium browsers refuse speech before a user gesture. Offer the
          // Windows voice path, which plays through the paired local companion.
          setBlocked(output === 'browser' && !!message?.includes('blocked'));
        }
        else if (next === 'idle') record('stopped');
        if (next === 'ended' || next === 'error' || next === 'idle') done();
      },
      { output, onEvent: record },
    );
    const cancel = current.current;
    current.current = () => {
      cancel?.();
      done();
    };
  }
  const startAutomatic = useEffectEvent(
    async (handoffId: string, cancelled: () => boolean) => {
      if (!navigator.locks) {
        record('failed: safe duplicate prevention unavailable');
        return;
      }
      await navigator.locks.request(
        `grove-briefing-${scope}`,
        { ifAvailable: true },
        async (lock) => {
          if (cancelled()) return;
          if (!lock) {
            record('suppressed: another Grove tab is briefing');
            return;
          }
          const attemptKey = `grove.voice.startup.v2.${scope}.${handoffId}`;
          try {
            if (localStorage.getItem(completionKey) === today) {
              record('suppressed: already completed today');
              return;
            }
            if (localStorage.getItem(holdKey) === today) {
              record('suppressed: stopped today; Replay is available');
              return;
            }
            if (sessionStorage.getItem(attemptKey)) {
              record('attempted this launch: Replay is available');
              return;
            }
            // Prevent refresh loops for this launch; this is NOT the daily completion guard.
            sessionStorage.setItem(attemptKey, 'attempted');
          } catch {
            record('failed: storage unavailable; automatic speech is off');
            return;
          }
          await new Promise<void>((resolve) => speak(resolve));
        },
      );
    },
  );
  useEffect(() => {
    let cancelled = false,
      launched = false;
    const check = () => {
      if (cancelled || launched || !supported || !loaded) return;
      if (!preferences.enabled) {
        record('disabled: laptop voice is off');
        return;
      }
      if (!preferences.automatic) {
        record('disabled: automatic briefing is off');
        return;
      }
      const handoff = readStartup();
      if (!handoff) {
        record('waiting: open Grove using the Windows launcher');
        return;
      }
      if (document.visibilityState !== 'visible') {
        record('waiting: Grove is in the background');
        return;
      }
      if (!latest.current.trim()) {
        record('waiting: briefing is loading');
        return;
      }
      if ((preferences.volume ?? 0.8) === 0) {
        record('disabled: volume is zero');
        return;
      }
      if ((preferences.output === 'windows' || handoff.code) && !localToken()) {
        record('waiting: local companion pairing');
        return;
      }
      launched = true;
      void startAutomatic(handoff.id, () => cancelled);
    };
    queueMicrotask(check);
    const timer = setInterval(check, 500);
    document.addEventListener('visibilitychange', check);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [
    supported,
    loaded,
    preferences.enabled,
    preferences.automatic,
    preferences.output,
    preferences.volume,
    scope,
    today,
    record,
  ]);
  useEffect(() => {
    if (!preferences.enabled)
      queueMicrotask(() => {
        stop();
        setPhase('idle');
      });
  }, [preferences.enabled]);
  if (!supported) return null;
  const active = phase === 'speaking' || phase === 'starting';
  function hold() {
    try {
      localStorage.setItem(holdKey, today);
    } catch {}
    stop();
    setPhase('idle');
    record('stopped: automatic speech paused today');
  }
  return (
    <div className="startup-voice">
      <button
        className="text-button ux-voice"
        onClick={() => {
          if (active) hold();
          else {
            try {
              localStorage.setItem(holdKey, today);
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
            hold();
            setError('');
            update({ ...preferences, enabled: false });
          }}
        >
          Mute
        </button>
      )}
      <output className="sr-only" aria-live="polite">
        {phase === 'speaking'
          ? 'Speaking briefing'
          : phase === 'ended'
            ? 'Briefing finished'
            : ''}
      </output>
      {error && <output className="startup-voice-error">{error}</output>}
      {blocked && localToken() && (
        <button
          className="text-button"
          onClick={() => {
            update({ ...preferences, enabled: true, output: 'windows' });
            speak(undefined, 'windows');
          }}
        >
          Use Windows voice and play
        </button>
      )}
      <details className="startup-voice-diagnostics">
        <summary>
          Voice status: {diagnostics.at(-1)?.event ?? 'checking settings'}
        </summary>
        <p>
          {preferences.output === 'windows' ? 'Windows' : 'Browser'} output ·
          Laptop voice {preferences.enabled ? 'on' : 'off'} · Automatic{' '}
          {preferences.automatic ? 'on' : 'off'} · Volume{' '}
          {Math.round((preferences.volume ?? 0.8) * 100)}%
        </p>
        <p>
          Profile-specific preferences · {document.visibilityState} · Browser
          activation{' '}
          {navigator.userActivation?.hasBeenActive
            ? 'observed'
            : 'not observed'}{' '}
          · Local companion {localToken() ? 'paired' : 'not paired'}
        </p>
        <ol>
          {diagnostics.map((item, i) => (
            <li key={i}>
              {item.time} — {item.event}
            </li>
          ))}
        </ol>
        <small>
          Only completed playback satisfies the daily guard. A blocked attempt
          does not. No task text or audio is stored in these diagnostics.
        </small>
      </details>
    </div>
  );
}
