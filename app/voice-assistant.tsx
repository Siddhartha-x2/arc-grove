'use client';
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Mic, Square, Send, Volume2, LoaderCircle, X } from 'lucide-react';
import type { PlannerState } from '@/lib/planner';
import {
  interpretVoice,
  proposeVoice,
  type VoiceProposal,
  type VoiceResult,
} from '@/lib/voice-commands';
import { askCoach, coachContext, localRequest } from '@/lib/local-ai';
import { localToken } from '@/lib/local-connection';
import { windowsLaptop } from '@/lib/startup';
import {
  playSpeech,
  voiceLease,
  wavFrom,
  type SpeechPhase,
} from '@/lib/voice-audio';

export type VoiceCommit = (
  proposal: VoiceProposal,
) => Promise<false | { undo: () => Promise<boolean> }>;
export default function VoiceAssistant({
  state,
  revision,
  now,
  disabled,
  mobile,
  onCommit,
  onNavigate,
  onPlan,
}: {
  state: PlannerState;
  revision: number;
  now: number;
  disabled: boolean;
  mobile: boolean;
  onCommit: VoiceCommit;
  onNavigate: (
    view: NonNullable<VoiceResult['navigate']>,
    section?: VoiceResult['section'],
  ) => void;
  onPlan: (days: 1 | 7) => void;
}) {
  const [input, setInput] = useState(''),
    [reply, setReply] = useState(
      "Hi, I'm ARC. Ask about your day, or tell me what you want to do. Changes are always reviewed first.",
    ),
    [pending, setPending] = useState<VoiceProposal>(),
    [activeTask, setActiveTask] = useState({ id: '', until: 0 }),
    [phase, setPhase] = useState<
      | 'idle'
      | 'permission'
      | 'listening'
      | 'transcribing'
      | 'thinking'
      | 'saving'
    >('idle'),
    [speechPhase, setSpeechPhase] = useState<SpeechPhase>('idle'),
    [error, setError] = useState(''),
    [spoken, setSpoken] = useState(false),
    [volume, setVolume] = useState(0.8),
    [planDays, setPlanDays] = useState<1 | 7>(),
    [undo, setUndo] = useState<{ run: () => Promise<boolean> }>(),
    [capable, setCapable] = useState(false),
    [seconds, setSeconds] = useState(0);
  const abort = useRef<AbortController | null>(null),
    generation = useRef(0),
    working = useRef(false),
    stream = useRef<MediaStream | null>(null),
    audio = useRef<AudioContext | null>(null),
    worklet = useRef<AudioWorkletNode | null>(null),
    samples = useRef<Float32Array[]>([]),
    microphoneId = useRef(''),
    microphoneToken = useRef(''),
    countdown = useRef<ReturnType<typeof setInterval> | null>(null),
    leaseHeartbeat = useRef<ReturnType<typeof setInterval> | null>(null),
    speechStop = useRef<(() => void) | null>(null);
  const busy = phase !== 'idle',
    current = useRef({ state, revision });
  useLayoutEffect(() => {
    current.current = { state, revision };
  }, [state, revision]);
  const discardAudio = () => {
    if (countdown.current) clearInterval(countdown.current);
    countdown.current = null;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    if (worklet.current) {
      worklet.current.port.onmessage = null;
      worklet.current.port.close();
      worklet.current.disconnect();
    }
    worklet.current = null;
    if (audio.current) void audio.current.close().catch(() => {});
    audio.current = null;
  };
  const release = (
    id = microphoneId.current,
    token = microphoneToken.current,
  ) => {
    if (id) void voiceLease('microphone', id, true, token).catch(() => {});
    if (microphoneId.current !== id) return;
    if (leaseHeartbeat.current) clearInterval(leaseHeartbeat.current);
    leaseHeartbeat.current = null;
    microphoneId.current = '';
    microphoneToken.current = '';
  };
  const cancel = () => {
    generation.current++;
    abort.current?.abort();
    discardAudio();
    release();
    samples.current.forEach((part) => part.fill(0));
    samples.current = [];
    working.current = false;
    setPhase('idle');
    setError('');
  };
  const dispose = useEffectEvent(() => {
    generation.current++;
    abort.current?.abort();
    discardAudio();
    release();
    speechStop.current?.();
  });
  const leaveMicrophone = useEffectEvent(() => {
    if (microphoneId.current) {
      cancel();
      setReply(
        'Microphone activity stopped when you left this tab. Your planner is unchanged.',
      );
    }
  });
  useEffect(() => {
    queueMicrotask(() =>
      setCapable(
        !mobile &&
          windowsLaptop() &&
          !!navigator.mediaDevices?.getUserMedia &&
          typeof AudioWorkletNode !== 'undefined',
      ),
    );
    const leaving = () => dispose();
    const hidden = () => {
      if (document.hidden) leaveMicrophone();
    };
    window.addEventListener('pagehide', leaving);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('pagehide', leaving);
      document.removeEventListener('visibilitychange', hidden);
      dispose();
    };
  }, [mobile]);
  const speak = (text: string) => {
    setError('');
    speechStop.current?.();
    speechStop.current = playSpeech(text, volume, (next, message) => {
      setSpeechPhase(next);
      if (message) setError(message);
    });
  };
  const answer = (text: string) => {
    setReply(text);
    if (spoken) speak(text);
  };
  const confirm = async (proposal: VoiceProposal) => {
    if (working.current || disabled) return;
    working.current = true;
    setPhase('saving');
    setError('');
    try {
      const result = await onCommit(proposal);
      if (!result)
        throw new Error(
          'Not saved. Your planner may have changed. Review the latest data and ask again.',
        );
      setUndo({ run: result.undo });
      if (proposal.kind === 'add')
        setActiveTask({ id: proposal.id, until: Date.now() + 120000 });
      if (proposal.kind === 'complete') setActiveTask({ id: '', until: 0 });
      setPending(undefined);
      answer(
        'Done. Only your confirmed change was saved. Undo is available below.',
      );
    } catch (error) {
      setPending(undefined);
      setError(error instanceof Error ? error.message : 'Nothing was changed.');
    } finally {
      working.current = false;
      setPhase('idle');
    }
  };
  const send = async (value = input) => {
    if (working.current || disabled || !value.trim()) return;
    if (value.length > 300) {
      setError(
        'Please shorten your request or transcript to 300 characters before sending.',
      );
      return;
    }
    speechStop.current?.();
    setSpeechPhase('idle');
    setError('');
    setInput('');
    setPlanDays(undefined);
    let result: VoiceResult;
    try {
      result = interpretVoice(
        value,
        current.current.state,
        current.current.revision,
        Date.now(),
        activeTask.until > Date.now() ? activeTask.id : '',
        pending,
      );
    } catch {
      setError(
        'Please check the date or wording and try again. Nothing changed.',
      );
      return;
    }
    if (result.confirm && result.proposal) {
      await confirm(result.proposal);
      return;
    }
    setPending(result.proposal);
    if (result.taskId)
      setActiveTask({ id: result.taskId, until: Date.now() + 120000 });
    else if (!result.proposal && !result.complex)
      setActiveTask({ id: '', until: 0 });
    if (result.navigate) {
      onNavigate(result.navigate, result.section);
      return;
    }
    setPlanDays(result.planDays);
    answer(result.reply);
    if (!result.complex) return;
    const token = localToken();
    if (!token) {
      answer(
        `${result.reply} ARC’s local model is disconnected. The usual ARC priorities and reviewed planner still work.`,
      );
      return;
    }
    working.current = true;
    setPhase('thinking');
    const controller = new AbortController(),
      id = ++generation.current;
    abort.current = controller;
    const requestRevision = current.current.revision;
    try {
      const context = coachContext(current.current.state, Date.now());
      if (
        activeTask.until > Date.now() &&
        /\b(it|that|this)\b|simpler|easier/i.test(value)
      ) {
        context.tasks = context.tasks.filter(
          (task) => task.id === activeTask.id,
        );
        context.priorities = context.priorities.filter(
          (priority) => priority.taskId === activeTask.id,
        );
      }
      const advice = await askCoach(
        token,
        {
          ...result.complex,
          context,
        },
        controller.signal,
        () => {},
      );
      if (id !== generation.current) return;
      if (current.current.revision !== requestRevision)
        throw new Error(
          'Your planner changed while I was thinking. Ask again for current advice.',
        );
      const action = advice.actions.find(
        (action) =>
          action.taskId &&
          current.current.state.tasks.some(
            (t) => t.id === action.taskId && !t.done,
          ),
      );
      let text = `Suggestion only — nothing saved. ${advice.summary}`;
      for (const draft of advice.actions.filter((action) => !action.taskId))
        text += ` Suggested, not saved: ${draft.title}. ${draft.steps.join(' ')}`;
      if (action?.taskId) {
        const task = current.current.state.tasks.find(
          (t) => t.id === action.taskId,
        )!;
        setActiveTask({ id: task.id, until: Date.now() + 120000 });
        text += ` ${task.title}: ${action.reason}. ${action.steps.join(' ')}`;
        if (result.complex.intent !== 'plan' && !current.current.state.timer) {
          const minutes = Math.min(180, Math.max(1, action.minutes));
          setPending(
            proposeVoice(
              current.current.state,
              current.current.revision,
              Date.now(),
              {
                kind: 'focus',
                taskId: task.id,
                title: task.title,
                minutes,
                label: `Start ${minutes} minutes on “${task.title}”?`,
              },
            ),
          );
        }
      }
      answer(text);
    } catch (error) {
      if (id === generation.current) {
        setPending(undefined);
        setError(
          `ARC’s local model is unavailable or returned unusable advice. ${error instanceof Error ? error.message : 'Try again.'} Nothing changed. You can still ask for your highest-priority task or review a plan.`,
        );
      }
    } finally {
      if (id === generation.current) {
        working.current = false;
        setPhase('idle');
      }
    }
  };
  const finishRecording = async () => {
    if (!audio.current || !microphoneId.current) return;
    const rate = audio.current.sampleRate,
      leaseId = microphoneId.current,
      token = microphoneToken.current;
    discardAudio();
    setPhase('transcribing');
    const controller = new AbortController(),
      id = generation.current;
    abort.current = controller;
    let wav: ArrayBuffer | undefined;
    try {
      wav = wavFrom(samples.current, rate);
      samples.current = [];
      const response = await localRequest('/voice/transcribe', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${microphoneToken.current}`,
          'Content-Type': 'audio/wav',
        },
        body: wav,
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(50000),
        ]),
      });
      const data = (await response.json()) as { text?: unknown };
      if (id !== generation.current) return;
      if (typeof data.text !== 'string' || data.text.length > 2000)
        throw new Error('Invalid transcription.');
      setInput(data.text);
      setReply(
        'Check or edit your transcript, then Send. Nothing has been submitted or changed.',
      );
    } catch (error) {
      if (id === generation.current)
        setError(
          error instanceof Error
            ? error.message
            : 'Transcription failed. Retry or type your request.',
        );
    } finally {
      if (wav) new Uint8Array(wav).fill(0);
      release(leaseId, token);
      if (id === generation.current) {
        working.current = false;
        setPhase('idle');
      }
    }
  };
  const record = async () => {
    if (working.current || !capable || disabled) return;
    speechStop.current?.();
    window.dispatchEvent(new Event('grove-stop-speech'));
    working.current = true;
    setPhase('permission');
    setError('');
    setSeconds(0);
    const id = ++generation.current,
      leaseId = crypto.randomUUID(),
      token = localToken();
    microphoneId.current = leaseId;
    microphoneToken.current = token;
    try {
      await voiceLease('microphone', leaseId, false, token);
      if (id !== generation.current) {
        release(leaseId, token);
        return;
      }
      leaseHeartbeat.current = setInterval(() => {
        void voiceLease('microphone', leaseId, false, token, true).catch(() => {
          if (id === generation.current) {
            cancel();
            setError(
              'The local microphone connection ended. Retry or use text.',
            );
          }
        });
      }, 8000);
      const availability = (await (
        await localRequest('/voice/status', {
          method: 'GET',
          headers: { Authorization: `Bearer ${token}` },
        })
      ).json()) as { installed?: boolean };
      if (!availability.installed)
        throw new Error(
          'Local speech is not installed yet. Use text, or run scripts/setup-speech.ps1 and restart the companion.',
        );
      if (id !== generation.current) return;
      const recording = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
        video: false,
      });
      if (id !== generation.current) {
        recording.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = recording;
      await voiceLease('microphone', leaseId, false, token);
      if (id !== generation.current) return;
      const context = new AudioContext();
      audio.current = context;
      await context.audioWorklet.addModule('/voice-capture.js');
      if (id !== generation.current) return;
      const processor = new AudioWorkletNode(context, 'grove-microphone');
      worklet.current = processor;
      samples.current = [];
      let length = 0;
      processor.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (id !== generation.current || length >= context.sampleRate * 30)
          return;
        const part = event.data.slice(
          0,
          Math.max(0, context.sampleRate * 30 - length),
        );
        length += part.length;
        samples.current.push(part);
      };
      const muted = context.createGain();
      muted.gain.value = 0;
      context
        .createMediaStreamSource(recording)
        .connect(processor)
        .connect(muted)
        .connect(context.destination);
      await context.resume();
      setPhase('listening');
      const started = performance.now();
      countdown.current = setInterval(() => {
        const elapsed = Math.floor((performance.now() - started) / 1000);
        setSeconds(elapsed);
        if (elapsed >= 30) void finishRecording();
      }, 250);
      recording.getTracks().forEach((track) => {
        track.onended = () => {
          if (audio.current) {
            cancel();
            setError('Your microphone disconnected. Retry or use text.');
          }
        };
      });
    } catch (error) {
      if (id === generation.current) {
        cancel();
        setError(
          error instanceof DOMException && error.name === 'NotAllowedError'
            ? 'Microphone permission was denied. Allow it only if you want to record, or use text.'
            : error instanceof Error
              ? error.message
              : 'Microphone unavailable. Use text or retry.',
        );
      }
    }
  };
  return (
    <section className="voice-assistant" aria-label="ARC voice assistant">
      <div className="voice-heading">
        <div>
          <p className="eyebrow">ARC · YOUR PERSONAL AGENT</p>
          <h3>Talk to ARC.</h3>
        </div>
        <Mic size={22} aria-hidden="true" />
      </div>
      <p className="voice-privacy">
        {mobile
          ? 'Text works here. Local microphone transcription is available on your Windows laptop.'
          : 'Press to record, then review your words. Audio stays on your laptop and is not saved.'}
      </p>
      <output className="voice-reply" aria-live="polite">
        {reply}
      </output>
      {pending && (
        <div className="voice-confirm">
          <span className="eyebrow">REVIEW CHANGE</span>
          <strong>{pending.label}</strong>
          <small>
            No other tasks, schedule blocks or preferences will change.
          </small>
          <div className="voice-actions">
            <button
              className="primary"
              disabled={
                busy ||
                disabled ||
                pending.revision !== revision ||
                pending.expires <= now
              }
              onClick={() => void confirm(pending)}
            >
              Confirm change
            </button>
            <button
              className="text-button"
              disabled={busy}
              onClick={() => {
                setPending(undefined);
                answer('Cancelled. Nothing changed.');
              }}
            >
              Cancel change
            </button>
          </div>
          {pending.revision !== revision && (
            <small>Your planner changed. Ask again before confirming.</small>
          )}
        </div>
      )}
      {planDays && (
        <button
          className="secondary"
          disabled={busy}
          onClick={() => onPlan(planDays)}
        >
          Review {planDays === 7 ? 'weekly' : 'daily'} plan
        </button>
      )}
      {undo && (
        <button
          className="text-button"
          disabled={busy || disabled}
          onClick={async () => {
            if (working.current) return;
            working.current = true;
            setPhase('saving');
            try {
              const ok = await undo.run();
              answer(
                ok
                  ? 'Change undone.'
                  : 'Your planner changed. Undo is no longer safe; review it in Tasks or Focus.',
              );
              setUndo(undefined);
            } finally {
              working.current = false;
              setPhase('idle');
            }
          }}
        >
          Undo last change
        </button>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
        className="voice-input"
      >
        <label htmlFor="grove-voice-input">
          Your request / editable transcript
        </label>
        <textarea
          id="grove-voice-input"
          value={input}
          maxLength={300}
          rows={2}
          placeholder="Hey Arc, what should I work on first?"
          disabled={busy || disabled}
          onChange={(event) => setInput(event.target.value)}
        />
        <div className="voice-actions">
          {!mobile && (
            <button
              type="button"
              className={`secondary voice-record ${phase === 'listening' ? 'is-listening' : ''}`}
              disabled={disabled || !capable || (busy && phase !== 'listening')}
              onClick={() =>
                void (phase === 'listening' ? finishRecording() : record())
              }
            >
              {phase === 'listening' ? <Square size={15} /> : <Mic size={15} />}
              {phase === 'listening'
                ? `Stop recording · ${seconds}s`
                : 'Record'}
            </button>
          )}
          <button
            type="submit"
            className="primary"
            disabled={busy || disabled || !input.trim() || input.length > 300}
          >
            <Send size={14} /> Send
          </button>
          {busy && phase !== 'saving' && (
            <button type="button" className="text-button" onClick={cancel}>
              <X size={14} /> Cancel
            </button>
          )}
        </div>
      </form>
      {input.length > 300 && (
        <small>
          Please shorten your transcript to 300 characters before sending.
        </small>
      )}
      {busy && (
        <output className="voice-phase" aria-live="polite">
          {phase !== 'listening' && (
            <LoaderCircle size={14} className="spinning" />
          )}
          {
            {
              permission: 'Waiting for microphone permission…',
              listening: 'Listening · maximum 30 seconds',
              transcribing: 'Transcribing locally on CPU…',
              thinking: 'Thinking with your local Qwen…',
              saving: 'Saving your confirmed change…',
              idle: '',
            }[phase]
          }
        </output>
      )}
      {error && (
        <p className="voice-error" role="alert">
          {error}
        </p>
      )}
      <div className="voice-playback">
        <label>
          <input
            type="checkbox"
            checked={spoken}
            onChange={(event) => {
              setSpoken(event.target.checked);
              if (!event.target.checked) {
                speechStop.current?.();
                setSpeechPhase('idle');
              }
            }}
          />{' '}
          Speak replies
        </label>
        {(spoken || speechPhase === 'speaking') && (
          <>
            <button className="text-button" onClick={() => speak(reply)}>
              <Volume2 size={14} /> Replay
            </button>
            <button
              className="text-button"
              onClick={() => {
                speechStop.current?.();
                setSpeechPhase('idle');
              }}
            >
              Stop / mute
            </button>
            <button
              className="text-button"
              onClick={() => {
                speechStop.current?.();
                setSpoken(false);
                setSpeechPhase('idle');
              }}
            >
              Mute replies
            </button>
            <label className="voice-volume">
              Volume
              <input
                type="range"
                aria-label="Reply volume"
                min="0"
                max="1"
                step="0.1"
                value={volume}
                onChange={(event) => setVolume(Number(event.target.value))}
              />
            </label>
          </>
        )}
        <output>
          {speechPhase === 'starting'
            ? 'Starting audio…'
            : speechPhase === 'speaking'
              ? 'Speaking'
              : speechPhase === 'ended'
                ? 'Playback finished'
                : ''}
        </output>
      </div>
      <div className="voice-examples">
        <button
          className="text-button"
          disabled={busy}
          onClick={() => void send('What should I work on first?')}
        >
          My next step
        </button>
        <button
          className="text-button"
          disabled={busy}
          onClick={() => void send('Plan my week')}
        >
          Plan my week
        </button>
      </div>
    </section>
  );
}
