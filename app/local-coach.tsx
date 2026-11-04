'use client';
import {
  useEffect,
  useLayoutEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Sparkles, Play, Plug, LoaderCircle, ArrowRight } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { type PlannerState, type Task } from '@/lib/planner';
import { coachContext, localRequest, askCoach } from '@/lib/local-ai';
import { setLocalToken } from '@/lib/local-connection';
import VoiceAssistant, { type VoiceCommit } from './voice-assistant';
import ArcAgent, { type ArcCommit } from './arc-agent';
import type { ArcMemorySave } from './arc-memory';
import { emptyArcMemory } from '@/lib/arc-memory';
import type { VoiceResult } from '@/lib/voice-commands';
import { readStartup, consumeStartupCode, windowsLaptop } from '@/lib/startup';
import type {
  CoachAdvice,
  CoachAction,
  CoachIntent,
  LocalAIStatus,
} from '@/lib/local-ai-contract';

const statusMessage = {
  ready: 'Ready',
  server_offline: 'LM Studio is unavailable. Start its server on port 1235.',
  model_unloaded: 'Load Qwen3.5 9B in LM Studio, then check again.',
  model_unsupported: 'Load Qwen3.5 9B to use this Coach.',
  lm_auth_required:
    'LM Studio requires a token. Set it in the companion environment.',
  server_error:
    'LM Studio returned an unsupported response. Check its version and server.',
};
export default function LocalCoach({
  open,
  onOpenChange: setOpen,
  state,
  now,
  disabled,
  onChoose,
  onFocus,
  onEdit,
  onPlan,
  onConnectionStatus,
  mode,
  onModeChange,
  revision,
  onVoiceCommit,
  onVoiceNavigate,
  onVoicePlan,
  onArcCommit,
  onArcMemorySave,
  accountId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  state: PlannerState;
  now: number;
  disabled: boolean;
  onChoose: (id: string) => void;
  onFocus: (task: Task, minutes?: number) => void;
  onEdit: (task: Task) => void;
  onPlan: () => void;
  onConnectionStatus: (message: string) => void;
  mode: 'agent' | 'advice' | 'talk';
  onModeChange: (mode: 'agent' | 'advice' | 'talk') => void;
  onArcCommit: ArcCommit;
  onArcMemorySave: ArcMemorySave;
  accountId: string;
  revision: number;
  onVoiceCommit: VoiceCommit;
  onVoiceNavigate: (
    view: NonNullable<VoiceResult['navigate']>,
    section?: VoiceResult['section'],
  ) => void;
  onVoicePlan: (days: 1 | 7) => void;
}) {
  const [paired, setPaired] = useState(false),
    [mobile, setMobile] = useState(false),
    [code, setCode] = useState('');
  const [status, setStatus] = useState<LocalAIStatus | null>(null),
    [connecting, setConnecting] = useState(false),
    [working, setWorking] = useState(false),
    [error, setError] = useState(''),
    [progress, setProgress] = useState('');
  const [intent, setIntent] = useState<CoachIntent>('next'),
    [minutes, setMinutes] = useState(25),
    [question, setQuestion] = useState(''),
    [advice, setAdvice] = useState<CoachAdvice | null>(null),
    [notice, setNotice] = useState('');
  const token = useRef(''),
    startupShown = useRef(false),
    autoAbort = useRef<AbortController | null>(null),
    abort = useRef<AbortController | null>(null),
    requestId = useRef(0),
    stateRef = useRef(state);
  const showStartupBriefing = useEffectEvent(() => {
    onModeChange('agent');
    setOpen(true);
  });
  useEffect(() => {
    if (!startupShown.current && readStartup() && windowsLaptop()) {
      startupShown.current = true;
      queueMicrotask(showStartupBriefing);
    }
  }, []);
  useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);
  useEffect(() => {
    queueMicrotask(() =>
      setMobile(
        /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ||
          (navigator.maxTouchPoints > 1 && /Mac/i.test(navigator.platform)),
      ),
    );
    return () => {
      abort.current?.abort();
      autoAbort.current?.abort();
      token.current = '';
      setLocalToken('');
    };
  }, []);
  const cancel = () => {
    autoAbort.current?.abort();
    requestId.current++;
    abort.current?.abort();
    abort.current = null;
    setWorking(false);
    setConnecting(false);
    setProgress('');
  };
  const changeOpen = (value: boolean) => {
    if (!value) cancel();
    setOpen(value);
  };
  const connectionError = (e: unknown) =>
    e instanceof TypeError
      ? 'Cannot reach your laptop companion. Start it, then allow Grove’s loopback permission in your browser’s site settings. ARC still works.'
      : e instanceof Error
        ? Object.hasOwn(statusMessage, e.message)
          ? statusMessage[e.message as LocalAIStatus['state']]
          : e.message
        : 'Could not connect. ARC still works.';
  async function check(signal: AbortSignal, id: number) {
    const r = await localRequest('/status', {
      headers: { Authorization: `Bearer ${token.current}` },
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    });
    const result = (await r.json()) as LocalAIStatus;
    if (
      !Object.hasOwn(statusMessage, result.state) ||
      (result.state === 'ready' && !result.model?.id)
    )
      throw new Error('The companion returned an invalid status.');
    if (id === requestId.current) setStatus(result);
    return result;
  }
  async function connect(pairCode = code) {
    if (mobile || connecting) return;
    setConnecting(true);
    setError('');
    setNotice('');
    const controller = new AbortController();
    abort.current = controller;
    const id = ++requestId.current;
    try {
      if (!token.current) {
        const r = await localRequest('/pair', {
          method: 'POST',
          headers: { 'X-Grove-Pair-Code': pairCode },
          signal: AbortSignal.any([
            controller.signal,
            AbortSignal.timeout(8000),
          ]),
        });
        const pair = (await r.json()) as { token?: unknown };
        if (typeof pair.token !== 'string' || !/^[\w-]{43}$/.test(pair.token))
          throw new Error('Invalid pairing response.');
        if (id !== requestId.current) {
          void localRequest('/disconnect', {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${pair.token}` },
          }).catch(() => {});
          return;
        }
        token.current = pair.token;
        setLocalToken(pair.token);
        setPaired(true);
        consumeStartupCode();
        setCode('');
      }
      return await check(controller.signal, id);
    } catch (e) {
      if (id === requestId.current) {
        setError(connectionError(e));
        setStatus(null);
        if (e instanceof Error && /expired/.test(e.message)) {
          token.current = '';
          setLocalToken('');
          setPaired(false);
        }
      }
    } finally {
      if (id === requestId.current) setConnecting(false);
    }
  }
  useEffect(() => {
    const message = connecting
      ? 'Connecting your laptop…'
      : status?.state === 'ready'
        ? 'ARC was ready at its last check.'
        : paired
          ? 'ARC is waiting for LM Studio or Qwen. Your normal priorities are ready.'
          : error
            ? 'ARC unavailable. Your normal priorities are ready.'
            : '';
    queueMicrotask(() => onConnectionStatus(message));
  }, [connecting, status?.state, paired, error, onConnectionStatus]);
  const connectAtStartup = useEffectEvent(
    async (startupCode: string, signal: AbortSignal) => {
      if (signal.aborted) return;
      setCode(startupCode);
      const result = await connect(startupCode);
      const id = requestId.current;
      if (!result || result.state === 'ready' || !token.current) return;
      // Poll readiness only: never send task context or start inference at sign-in.
      for (
        let i = 0;
        i < 36 && !signal.aborted && id === requestId.current;
        i++
      ) {
        await new Promise<void>((resolve) => {
          const done = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', done);
            resolve();
          };
          const timer = setTimeout(done, 5000);
          signal.addEventListener('abort', done, { once: true });
        });
        if (signal.aborted || id !== requestId.current) break;
        try {
          if ((await check(signal, id)).state === 'ready') break;
        } catch {
          break;
        }
      }
    },
  );
  useEffect(() => {
    const handoff = readStartup();
    if (!handoff?.code || !windowsLaptop()) return;
    const controller = new AbortController();
    autoAbort.current = controller;
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(180_000),
    ]);
    queueMicrotask(() => {
      void connectAtStartup(handoff.code!, signal);
    });
    return () => controller.abort();
  }, []);
  async function disconnect() {
    cancel();
    const previous = token.current;
    token.current = '';
    setLocalToken('');
    setPaired(false);
    setStatus(null);
    setAdvice(null);
    setError('');
    setNotice('Disconnected. Your normal ARC recommendations are unchanged.');
    if (previous)
      await localRequest('/disconnect', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${previous}` },
      }).catch(() => {});
  }
  async function recommend(different = false) {
    if (!token.current || status?.state !== 'ready' || working || disabled)
      return;
    setWorking(true);
    setAdvice(null);
    setError('');
    setNotice('');
    setProgress('Checking your local model…');
    const controller = new AbortController();
    abort.current = controller;
    const id = ++requestId.current;
    const context = coachContext(stateRef.current, Date.now());
    try {
      const result = await askCoach(
        token.current,
        {
          intent,
          minutes,
          question:
            (different ? 'Suggest a different approach. ' : '') + question,
          context,
        },
        controller.signal,
        setProgress,
      );
      if (id === requestId.current) {
        setAdvice(result);
        setStatus((s) => (s ? { ...s, checkedAt: Date.now() } : s));
      }
    } catch (e) {
      if (id === requestId.current) {
        setError(connectionError(e));
        if (
          e instanceof Error &&
          /server_offline|model_unloaded|model_unsupported|lm_auth_required|server_error|expired|Failed to fetch/.test(
            e.message,
          )
        ) {
          setStatus(null);
          if (/expired/.test(e.message)) {
            token.current = '';
            setLocalToken('');
            setPaired(false);
          }
        }
      }
    } finally {
      if (id === requestId.current) {
        setWorking(false);
        setProgress('');
      }
    }
  }
  const minute = Math.floor(now / 60000);
  const context = useMemo(
    () => (open ? coachContext(state, minute * 60000) : null),
    [open, state, minute],
  );
  function act(action: CoachAction, kind: 'choose' | 'focus' | 'edit') {
    const task = stateRef.current.tasks.find(
      (t) => t.id === action.taskId && !t.done,
    );
    if (action.taskId && !task) {
      setError(
        'That task has changed or is complete. Ask for a fresh recommendation.',
      );
      return;
    }
    // Drafts always open the existing editor; existing tasks are re-read before action.
    if (kind === 'edit' || !task) {
      const duplicate =
        !task &&
        stateRef.current.tasks.find(
          (t) =>
            !t.done &&
            t.title.trim().toLowerCase() === action.title.trim().toLowerCase(),
        );
      onEdit(
        task ||
          duplicate || {
            id: crypto.randomUUID(),
            title: action.title,
            subject: '',
            due: context!.date,
            priority: 'medium',
            done: false,
          },
      );
    } else if (kind === 'focus') onFocus(task);
    else {
      onChoose(task.id);
      setNotice('Selected for Home. Your tasks and schedule have not changed.');
      changeOpen(false);
      return;
    }
    changeOpen(false);
  }
  return (
    <>
      <button
        className="text-button coach-trigger"
        aria-label="ARC"
        disabled={disabled}
        onClick={() => {
          onModeChange('agent');
          setOpen(true);
        }}
      >
        <Sparkles size={15} /> <span>ARC</span>
      </button>
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent className="editor-dialog coach-dialog">
          {context && (
            <>
              <DialogHeader className={mode === 'talk' ? 'sr-only' : undefined}>
                <p className="eyebrow">ARC · OPTIONAL LOCAL AI</p>
                <DialogTitle>
                  {mode === 'talk'
                    ? 'ARC conversation'
                    : mode === 'agent'
                      ? 'ARC briefing'
                      : 'A little clarity for your next step.'}
                </DialogTitle>
                <DialogDescription>
                  Advice from your laptop. Your tasks stay in your hands.
                </DialogDescription>
              </DialogHeader>
              <fieldset className="voice-tabs" aria-label="ARC mode">
                <button
                  className="text-button"
                  aria-pressed={mode === 'agent'}
                  onClick={() => onModeChange('agent')}
                >
                  Briefing
                </button>
                <button
                  className="text-button"
                  aria-pressed={mode === 'advice'}
                  onClick={() => onModeChange('advice')}
                >
                  Advice & connection
                </button>
                <button
                  className="text-button"
                  aria-pressed={mode === 'talk'}
                  onClick={() => onModeChange('talk')}
                >
                  Talk to ARC
                </button>
              </fieldset>
              {mode === 'agent' && (
                <ArcAgent
                  scope={accountId}
                  revision={revision}
                  now={now}
                  disabled={disabled}
                  paired={paired}
                  mobile={mobile}
                  onConnect={() => onModeChange('advice')}
                  onCommit={onArcCommit}
                  savedMemory={state.arc?.memory ?? emptyArcMemory()}
                  onMemorySave={onArcMemorySave}
                  receipts={state.arc?.actions ?? []}
                  onTalk={() => onModeChange('talk')}
                  onGrove={() => {
                    changeOpen(false);
                    onVoiceNavigate('today');
                  }}
                  onPlan={() => {
                    changeOpen(false);
                    onPlan();
                  }}
                  onFocus={(id, minutes) => {
                    const task = state.tasks.find((t) => t.id === id);
                    if (task) {
                      changeOpen(false);
                      onFocus(task, minutes);
                    }
                  }}
                />
              )}
              {mode === 'talk' && (
                <VoiceAssistant
                  state={state}
                  revision={revision}
                  now={now}
                  disabled={disabled}
                  mobile={mobile}
                  onCommit={onVoiceCommit}
                  onNavigate={(view, section) => {
                    changeOpen(false);
                    onVoiceNavigate(view, section);
                  }}
                  onPlan={(days) => {
                    changeOpen(false);
                    onVoicePlan(days);
                  }}
                />
              )}
              <div hidden={mode !== 'advice'}>
                <div className="coach-status" aria-live="polite">
                  <span
                    className={
                      status?.state === 'ready'
                        ? 'coach-dot connected'
                        : 'coach-dot'
                    }
                  />
                  <div>
                    <strong>
                      {status?.state === 'ready'
                        ? `${status.model!.name} · ${status.model!.quantization}`
                        : 'ARC’s local model is not connected'}
                    </strong>
                    <small>
                      {status
                        ? `${statusMessage[status.state]} · checked ${new Date(status.checkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                        : 'ARC’s usual recommendations are always available.'}
                    </small>
                  </div>
                  {paired && (
                    <button className="text-button" onClick={disconnect}>
                      Disconnect
                    </button>
                  )}
                </div>
                {mobile ? (
                  <div className="coach-fallback">
                    <h3>ARC on your laptop, when you need it.</h3>
                    <p>
                      Local AI connects to LM Studio on your Windows laptop. On
                      your phone, use ARC and your reviewed weekly plan as
                      usual.
                    </p>
                    <button
                      className="secondary"
                      onClick={() => {
                        changeOpen(false);
                        onPlan();
                      }}
                    >
                      Plan with ARC <ArrowRight size={14} />
                    </button>
                  </div>
                ) : (
                  <>
                    {status?.state !== 'ready' && (
                      <section className="coach-connect">
                        <details>
                          <summary>Set up the laptop connection</summary>
                          <ol>
                            <li>
                              Load Qwen3.5 9B in LM Studio. Start its server on
                              port 1235 with network serving off.
                            </li>
                            <li>
                              From the Grove project terminal, run{' '}
                              <code>npm run ai:companion</code> using Node 24.
                            </li>
                            <li>
                              Enter the one-time code shown there. Allow
                              loopback access only when you choose Connect.
                            </li>
                          </ol>
                          <p>
                            No LM Studio CORS change or public tunnel is needed.
                          </p>
                        </details>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void connect();
                          }}
                        >
                          {!paired && (
                            <label>
                              Pairing code
                              <input
                                aria-label="ARC pairing code"
                                inputMode="numeric"
                                autoComplete="off"
                                maxLength={8}
                                value={code}
                                onChange={(e) =>
                                  setCode(e.target.value.replace(/\D/g, ''))
                                }
                                placeholder="8-digit code"
                              />
                            </label>
                          )}
                          <button
                            className="secondary"
                            disabled={
                              connecting || (!paired && code.length !== 8)
                            }
                          >
                            <Plug size={15} />
                            {connecting
                              ? 'Connecting…'
                              : paired
                                ? 'Check connection'
                                : 'Connect ARC'}
                          </button>
                        </form>
                      </section>
                    )}
                    {status?.state === 'ready' && (
                      <>
                        <form
                          className="coach-request"
                          onSubmit={(e) => {
                            e.preventDefault();
                            void recommend();
                          }}
                        >
                          <div className="coach-fields">
                            <label>
                              Help me
                              <select
                                aria-label="ARC request"
                                value={intent}
                                onChange={(e) => {
                                  setIntent(e.target.value as CoachIntent);
                                  setAdvice(null);
                                }}
                                disabled={working}
                              >
                                <option value="next">
                                  Choose what to do next
                                </option>
                                <option value="plan">
                                  Plan my available time
                                </option>
                                <option value="breakdown">
                                  Break down a goal
                                </option>
                                <option value="review">Review my week</option>
                              </select>
                            </label>
                            <label>
                              Time budget
                              <input
                                aria-label="ARC time budget"
                                type="number"
                                min={5}
                                max={240}
                                step={5}
                                value={minutes}
                                disabled={working}
                                onChange={(e) =>
                                  setMinutes(Number(e.target.value))
                                }
                              />
                              <small>minutes</small>
                            </label>
                          </div>
                          <label>
                            Anything to consider?{' '}
                            <span className="coach-optional">Optional</span>
                            <input
                              aria-label="ARC question"
                              maxLength={260}
                              placeholder="Keep it light, or choose a goal to work on…"
                              value={question}
                              disabled={working}
                              onChange={(e) => setQuestion(e.target.value)}
                            />
                          </label>
                          <details className="coach-context">
                            <summary>Review what stays on your laptop</summary>
                            <p>
                              Only on Ask: up to 12 open tasks, 6 goals,
                              upcoming events, this week’s logged study and
                              recent task actions, availability and planning
                              preferences. Account details and private notes are
                              excluded.
                            </p>
                            <p>
                              Today: {context!.energy} energy ·{' '}
                              {context!.availableMinutes} estimated free minutes
                              from your planning settings.{' '}
                              {state.dailyPilot?.preferences
                                ? ''
                                : 'Default availability is in use; set your own in Planner.'}
                            </p>
                            <ul>
                              {context!.tasks.map((t) => (
                                <li key={t.id}>
                                  {t.title} · due {t.due}
                                </li>
                              ))}
                            </ul>
                            <p>
                              This week: {context!.week.loggedMinutes} recorded
                              minutes · {context!.week.completedTasks} completed
                              tasks · {context!.week.postponements}{' '}
                              postponements.
                            </p>
                          </details>
                          <div className="coach-request-actions">
                            <button
                              className="primary"
                              disabled={
                                working ||
                                disabled ||
                                !Number.isInteger(minutes) ||
                                minutes < 5 ||
                                minutes > 240
                              }
                            >
                              <Sparkles size={15} /> Ask ARC
                            </button>
                            {working && (
                              <button
                                type="button"
                                className="text-button"
                                onClick={() => {
                                  cancel();
                                  setNotice('Cancelled. Nothing was changed.');
                                }}
                              >
                                Cancel request
                              </button>
                            )}
                          </div>
                        </form>
                        {working && (
                          <output className="coach-loading">
                            <LoaderCircle size={15} className="spinning" />
                            {progress}
                          </output>
                        )}
                      </>
                    )}
                    {advice && (
                      <section
                        className="coach-answer"
                        aria-label="ARC recommendation"
                      >
                        <p>{advice.summary}</p>
                        {advice.actions.map((a, i) => (
                          <article key={i}>
                            <div className="coach-action-heading">
                              <h3>{a.title}</h3>
                              <span>{a.minutes} min</span>
                            </div>
                            <p>{a.reason}</p>
                            {a.steps.length > 0 && (
                              <ol>
                                {a.steps.map((s, j) => (
                                  <li key={j}>{s}</li>
                                ))}
                              </ol>
                            )}
                            <div className="coach-actions">
                              {a.taskId ? (
                                <>
                                  <button
                                    className="primary"
                                    disabled={disabled}
                                    onClick={() => act(a, 'focus')}
                                  >
                                    <Play size={14} /> Start Focus
                                  </button>
                                  <button
                                    className="secondary"
                                    disabled={disabled}
                                    onClick={() => act(a, 'choose')}
                                  >
                                    Use on Home
                                  </button>
                                </>
                              ) : (
                                <button
                                  className="secondary"
                                  disabled={disabled}
                                  onClick={() => act(a, 'edit')}
                                >
                                  Review draft task
                                </button>
                              )}
                              <button
                                className="text-button"
                                disabled={disabled}
                                onClick={() => act(a, 'edit')}
                              >
                                Modify
                              </button>
                            </div>
                          </article>
                        ))}
                        <div className="coach-actions">
                          <button
                            className="text-button"
                            disabled={working}
                            onClick={() => recommend(true)}
                          >
                            Different approach
                          </button>
                          <button
                            className="text-button"
                            onClick={() => {
                              setAdvice(null);
                              setNotice(
                                'Recommendation dismissed. Nothing was changed.',
                              );
                            }}
                          >
                            Reject
                          </button>
                        </div>
                        <small>
                          AI advice can miss details. Draft tasks need your
                          review and Save. Focus uses your existing timer
                          preferences; suggested durations do not change them.
                        </small>
                      </section>
                    )}
                  </>
                )}
                {error && (
                  <p role="alert" className="coach-error">
                    {error} Your normal ARC recommendations are unchanged.
                  </p>
                )}
                {notice && <output className="coach-notice">{notice}</output>}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
