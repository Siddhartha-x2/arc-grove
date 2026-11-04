'use client';
import { useEffect, useRef, useState } from 'react';
import { arcProof, arcRequest } from '@/lib/arc-client';
import {
  validArcAction,
  type ArcAction,
  type ArcBriefing,
  type ArcMemory,
  type ArcReceipt,
} from '@/lib/arc-contract';
import { playSpeech, type SpeechPhase } from '@/lib/voice-audio';
import { windowsLaptop } from '@/lib/startup';
import ArcMemoryEditor, { type ArcMemorySave } from './arc-memory';
export type ArcCommit = (
  action: ArcAction,
) => Promise<false | { undo: () => Promise<boolean> }>;
type Status = {
  state: string;
  calendar: {
    enabled: boolean;
    connected: boolean;
    saved?: boolean;
    status: string;
  };
  auditWarning?: string;
};
const time = (minute: number) =>
  `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
const labels: Record<string, string> = {
  'grove.read_snapshot': 'Read your Grove records',
  'calendar.read_events': 'Check calendar commitments',
  'memory.read_confirmed': 'Read approved memory',
  'time.find_slots': 'Find available focus time',
  'qwen.select_next': 'Reason with Qwen',
  'grove.propose_reschedule': 'Draft a deadline change',
  'grove.propose_create': 'Draft your requested task',
};
export default function ArcAgent({
  scope,
  revision,
  now,
  disabled,
  paired,
  mobile,
  receipts,
  onConnect,
  onCommit,
  onFocus,
  onPlan,
  onGrove,
  onTalk,
  savedMemory,
  onMemorySave,
}: {
  scope: string;
  revision: number;
  now: number;
  disabled: boolean;
  paired: boolean;
  mobile: boolean;
  receipts: ArcReceipt[];
  onConnect: () => void;
  onCommit: ArcCommit;
  onFocus: (id: string, minutes: number) => void;
  onPlan: () => void;
  onGrove: () => void;
  onTalk: () => void;
  savedMemory: ArcMemory;
  onMemorySave: ArcMemorySave;
}) {
  const [brief, setBrief] = useState<ArcBriefing | null>(null),
    [action, setAction] = useState<ArcAction | null>(null),
    [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false),
    [stage, setStage] = useState<
      'idle' | 'reading' | 'saving' | 'editing' | 'undoing'
    >('idle'),
    [error, setError] = useState(''),
    [notice, setNotice] = useState(''),
    [memoryText, setMemoryText] = useState(''),
    [memoryApproved, setMemoryApproved] = useState(false),
    [example, setExample] = useState(false),
    [calendarMode, setCalendarMode] = useState<'none' | 'synthetic' | 'google'>(
      'none',
    );
  const [edit, setEdit] = useState(false),
    [due, setDue] = useState(''),
    [title, setTitle] = useState(''),
    [newDue, setNewDue] = useState(''),
    [undo, setUndo] = useState<{ run: () => Promise<boolean> } | null>(null),
    [saved, setSaved] = useState(false),
    [speech, setSpeech] = useState<SpeechPhase>('idle');
  const [includeSaved, setIncludeSaved] = useState(false),
    [priority, setPriority] = useState('high');
  const controller = useRef<AbortController | null>(null),
    stopSpeech = useRef<(() => void) | null>(null),
    generation = useRef(0),
    conversation = useRef(''),
    working = useRef(false);
  useEffect(
    () => () => {
      generation.current++;
      controller.current?.abort();
      stopSpeech.current?.();
    },
    [],
  );
  useEffect(() => {
    if (!paired) return;
    let active = true;
    void arcProof()
      .then((proof) => arcRequest<Status>('/arc/status', { proof }))
      .then((s) => {
        if (active) setStatus(s);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [paired, brief?.runId]);
  function memory(): ArcMemory {
    const at = new Date().toISOString();
    return {
      version: 1,
      records: memoryText
        .split('\n')
        .map((t) => t.trim())
        .filter(Boolean)
        .map((line, i) => {
          const parts = line.split(':');
          const key = parts.shift()?.trim().toLowerCase();
          const kind =
            key &&
            ['goal', 'project', 'preference', 'decision', 'progress'].includes(
              key,
            )
              ? (key as ArcMemory['records'][number]['kind'])
              : 'preference';
          return {
            id: 'selected-' + i,
            kind,
            text:
              key &&
              [
                'goal',
                'project',
                'preference',
                'decision',
                'progress',
              ].includes(key)
                ? parts.join(':').trim()
                : line,
            status: 'confirmed',
            source: {
              kind: example ? 'synthetic' : 'user',
              reference: example
                ? 'approved synthetic Phase 1 profile'
                : 'explicitly selected user summary',
              importedAt: at,
            },
            updatedAt: at,
          };
        }),
    };
  }
  async function prepare(lighter = false, draft = false) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setStage('reading');
    setError('');
    setNotice('');
    setSaved(false);
    setUndo(null);
    setAction(null);
    setEdit(false);
    const id = ++generation.current,
      abort = new AbortController();
    controller.current = abort;
    try {
      const proof = await arcProof(abort.signal, !draft && includeSaved);
      const response = await arcRequest<ArcBriefing>(
        draft ? '/arc/draft' : '/arc/run',
        draft
          ? { requestId: crypto.randomUUID(), proof, title, due: newDue }
          : {
              requestId: crypto.randomUUID(),
              proof,
              memory: memory(),
              approvedMemory: memoryApproved,
              calendarMode,
              followup: lighter ? 'lighter' : 'normal',
              conversationId: conversation.current,
            },
        AbortSignal.any([abort.signal, AbortSignal.timeout(95000)]),
      );
      if (id !== generation.current) return;
      if (response.action !== null && !validArcAction(response.action))
        throw new Error('ARC returned an invalid proposal. Nothing was saved.');
      if (!draft) {
        setBrief(response);
        conversation.current = response.conversationId;
      }
      setAction(response.action);
      setDue(response.action?.after.due ?? '');
      setNotice(
        draft
          ? 'Task drafted. Review it before saving.'
          : 'Briefing prepared from your verified Grove snapshot. No task changes were saved.',
      );
    } catch (e) {
      if (id === generation.current)
        setError(
          abort.signal.aborted
            ? 'Cancelled. Nothing was saved.'
            : e instanceof Error
              ? e.message
              : 'ARC is unavailable. Your Grove records are unchanged.',
        );
    } finally {
      if (id === generation.current) {
        setBusy(false);
        setStage('idle');
        working.current = false;
        controller.current = null;
      }
    }
  }
  async function review(
    decision: 'reject' | 'edit' | 'committed' | 'save-failed' | 'preflight',
    selected = action,
  ) {
    if (!selected) throw new Error('No action is selected.');
    return arcRequest<{ action?: ArcAction; state?: string }>('/arc/review', {
      runId: selected.runId,
      decision,
      ...(decision === 'edit' ? { due } : {}),
      ...(decision === 'committed' ||
      decision === 'edit' ||
      decision === 'preflight'
        ? { proof: await arcProof() }
        : {}),
    });
  }
  async function confirm() {
    if (!action || working.current) return;
    working.current = true;
    setBusy(true);
    setStage('saving');
    setError('');
    try {
      if (action.kind === 'reserve' || action.kind === 'priority')
        await review('preflight', action);
      const result = await onCommit(action);
      if (!result) {
        try {
          await review('save-failed', action);
        } catch {
          /* Failure is still visible locally; do not invent an audit acknowledgment. */
        }
        setError(
          'Grove did not confirm a save. Check for a revision conflict or connection error, then prepare a fresh review.',
        );
        return;
      }
      setSaved(true);
      setUndo({ run: result.undo });
      setNotice('Saved in Grove with a persistent ARC action receipt.');
      try {
        await review('committed', action);
      } catch {
        setNotice(
          'Saved in Grove. ARC acknowledgment is pending; do not confirm again. Use Verify saved action.',
        );
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'The change could not be saved.',
      );
    } finally {
      setBusy(false);
      setStage('idle');
      working.current = false;
    }
  }
  async function propose(kind: 'priority' | 'reserve') {
    if (!brief || working.current) return;
    working.current = true;
    setBusy(true);
    setStage('reading');
    setError('');
    setSaved(false);
    setUndo(null);
    setAction(null);
    setEdit(false);
    const abort = new AbortController();
    controller.current = abort;
    try {
      const response = await arcRequest<{ action: ArcAction }>(
        '/arc/propose',
        {
          requestId: crypto.randomUUID(),
          proof: await arcProof(abort.signal),
          kind,
          taskId: brief.priority.taskId,
          priority,
          calendarMode: brief.calendarSource,
        },
        AbortSignal.any([abort.signal, AbortSignal.timeout(20000)]),
      );
      if (!validArcAction(response.action))
        throw new Error('Invalid proposal. Nothing was saved.');
      if (abort.signal.aborted) return;
      setAction(response.action);
      setNotice('Review this proposed change. Nothing has been saved.');
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Proposal could not be prepared.',
      );
    } finally {
      working.current = false;
      controller.current = null;
      setBusy(false);
      setStage('idle');
    }
  }
  function listen() {
    if (speech === 'starting' || speech === 'speaking') {
      stopSpeech.current?.();
      setSpeech('idle');
      return;
    }
    if (!brief) return;
    let volume = 0.8,
      output: 'browser' | 'windows' = 'browser';
    try {
      const p = JSON.parse(
        localStorage.getItem(`grove.voice.v1.${scope}`) || 'null',
      );
      if (p?.enabled) {
        volume = p.volume ?? 0.8;
        output = p.output === 'windows' ? 'windows' : 'browser';
      }
    } catch {}
    stopSpeech.current = playSpeech(
      brief.text,
      volume,
      (phase, message) => {
        setSpeech(phase);
        if (message) setError(message);
      },
      { output },
    );
  }
  return (
    <section className="arc-agent" aria-label="ARC agent briefing">
      <p className="eyebrow">YOUR PERSONAL AGENT · GROVE IS YOUR WORKSPACE</p>
      <h3>
        {Number(
          new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Kolkata',
            hour: '2-digit',
            hour12: false,
          }).format(new Date(now)),
        ) < 12
          ? 'Good morning.'
          : Number(
                new Intl.DateTimeFormat('en-GB', {
                  timeZone: 'Asia/Kolkata',
                  hour: '2-digit',
                  hour12: false,
                }).format(new Date(now)),
              ) < 17
            ? 'Good afternoon.'
            : 'Good evening.'}{' '}
        Here’s what needs your attention today.
      </h3>
      <p className="voice-privacy">
        ARC checks your saved tasks, commitments and approved context, then
        prepares one next step. Every task change stays yours to review.
      </p>
      {(!paired || mobile) && (
        <p>
          {mobile
            ? 'Use your Windows laptop for local reasoning. Your Grove workspace remains available here.'
            : 'Connect your existing laptop companion to prepare ARC.'}{' '}
          <button className="text-button" onClick={onConnect}>
            Advice & connection
          </button>
        </p>
      )}
      <ArcMemoryEditor
        memory={savedMemory}
        disabled={disabled || busy}
        onSave={async (record, id) => {
          const ok = await onMemorySave(record, id);
          if (ok) {
            generation.current++;
            controller.current?.abort();
            setBrief(null);
            setAction(null);
            setSaved(false);
            setUndo(null);
            conversation.current = '';
            stopSpeech.current?.();
          }
          return ok;
        }}
      />
      <label className="voice-privacy">
        <input
          type="checkbox"
          aria-label="Use relevant saved ARC memory"
          checked={includeSaved}
          onChange={(e) => setIncludeSaved(e.target.checked)}
        />{' '}
        Include relevant shared, confirmed saved memory in this briefing
      </label>
      <details className="arc-context">
        <summary>Context and permissions</summary>
        <p>
          Grove tasks, academic events, goals and study history are read through
          your signed-in account. Private notes and account secrets are
          excluded.
        </p>
        <label>
          Calendar source{' '}
          <select
            aria-label="ARC calendar source"
            value={calendarMode}
            onChange={(e) =>
              setCalendarMode(e.target.value as typeof calendarMode)
            }
          >
            <option value="none">No external calendar</option>
            <option value="synthetic">
              Two synthetic calendar events (demo)
            </option>
            <option
              value="google"
              disabled={!status?.calendar.connected && !status?.calendar.saved}
            >
              Connected Google Calendar · read-only
            </option>
          </select>
        </label>
        {calendarMode === 'synthetic' && (
          <p className="arc-source">
            Synthetic examples only. These are not your Google Calendar events.
          </p>
        )}
        <p>
          Google Calendar:{' '}
          {status?.calendar.status ??
            'Real OAuth is disabled until separately approved.'}
        </p>
        <button
          className="text-button"
          disabled={!status?.calendar.enabled || busy}
          onClick={async () => {
            setError('');
            try {
              const result = await arcRequest<{ authorizationUrl?: string }>(
                '/arc/calendar/connect',
                { proof: await arcProof() },
              );
              setNotice(
                'Authorization prepared. Open the Google consent page only if you separately approved this connection.',
              );
              if (result.authorizationUrl)
                window.open(
                  result.authorizationUrl,
                  '_blank',
                  'noopener,noreferrer',
                );
            } catch (e) {
              setError(
                e instanceof Error
                  ? e.message
                  : 'Calendar authorization is unavailable.',
              );
            }
          }}
        >
          Connect Google Calendar (separate approval)
        </button>
        {(status?.calendar.connected || status?.calendar.saved) && (
          <button
            className="text-button"
            onClick={async () => {
              try {
                const r = await arcRequest<{ message: string }>(
                  '/arc/calendar/disconnect',
                  { proof: await arcProof() },
                );
                setNotice(r.message);
                setStatus(null);
                setCalendarMode('none');
              } catch (e) {
                setError(
                  e instanceof Error
                    ? e.message
                    : 'Calendar revocation could not be confirmed.',
                );
              }
            }}
          >
            Revoke Calendar connection
          </button>
        )}
        <label>
          Selected memory · one fact per line
          <textarea
            aria-label="ARC selected memory"
            rows={4}
            maxLength={2000}
            value={memoryText}
            onChange={(e) => {
              setMemoryText(e.target.value);
              setExample(false);
              setMemoryApproved(false);
            }}
            placeholder="goal: Your confirmed learning goal"
          />
        </label>
        <button
          className="text-button"
          onClick={() => {
            setMemoryText(
              'goal: Prepare for the upcoming Java assessment.\nproject: Finish the unfinished portfolio milestone.\npreference: Prefer one focused session before optional coding practice.',
            );
            setExample(true);
            setMemoryApproved(false);
          }}
        >
          Load synthetic memory example
        </button>
        {example && (
          <p className="arc-source">
            Synthetic example profile. It is not saved personal memory.
          </p>
        )}
        <label>
          <input
            type="checkbox"
            checked={memoryApproved}
            onChange={(e) => setMemoryApproved(e.target.checked)}
          />{' '}
          I approve sharing only these selected facts with local ARC for this
          run.
        </label>
        <p>
          These extra selected summaries are temporary. Use Saved ARC memory to
          retain a goal. Entire ChatGPT conversations are never ingested
          automatically.
        </p>
      </details>
      <div className="voice-actions">
        <button
          className="primary"
          disabled={
            busy ||
            disabled ||
            !paired ||
            mobile ||
            (!!memoryText.trim() && !memoryApproved)
          }
          onClick={() => void prepare()}
        >
          Prepare my briefing
        </button>
        {busy && stage === 'reading' && (
          <button
            className="text-button"
            onClick={() => {
              controller.current?.abort();
              generation.current++;
              working.current = false;
              setBusy(false);
              setStage('idle');
              setNotice('Cancelled. No task changes were saved.');
            }}
          >
            Cancel ARC run
          </button>
        )}
        <button className="text-button" onClick={onTalk}>
          Talk to ARC
        </button>
        <button className="text-button" onClick={onGrove}>
          Open Grove workspace
        </button>
      </div>
      {busy && (
        <output>
          {stage === 'reading'
            ? 'ARC is gathering verified context and reasoning locally…'
            : stage === 'saving'
              ? 'Saving your approved change to Grove…'
              : stage === 'undoing'
                ? 'Undoing the confirmed change…'
                : 'Updating your ARC review…'}
        </output>
      )}
      {brief && (
        <div className="arc-brief-result">
          <p className="arc-source">
            Verified Grove read · {new Date(brief.capturedAt).toLocaleString()}{' '}
            · {brief.model}
          </p>
          <p className="voice-reply">{brief.text}</p>
          <strong>{brief.priority.title}</strong>
          <p>
            {brief.priority.reason}
            {brief.slot
              ? ` Focus ${time(brief.slot.start)}–${time(brief.slot.end)} IST.`
              : ' No available focus slot was assumed.'}
          </p>
          <div className="voice-actions">
            <button
              className="primary"
              disabled={
                disabled || busy || !brief.slot || !brief.priority.taskId
              }
              onClick={() => {
                if (brief.slot)
                  onFocus(
                    brief.priority.taskId,
                    brief.slot.end - brief.slot.start,
                  );
              }}
            >
              Start Focus now
            </button>
            <button className="text-button" onClick={onPlan}>
              Review Plan
            </button>
            <button
              className="text-button"
              disabled={
                busy ||
                !paired ||
                !brief.slot ||
                mobile ||
                !brief.priority.taskId
              }
              onClick={() => void propose('reserve')}
            >
              Review focus reservation
            </button>
            <label>
              Task priority
              <select
                aria-label="ARC proposed priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              >
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </label>
            <button
              className="text-button"
              disabled={busy || !paired || mobile || !brief.priority.taskId}
              onClick={() => void propose('priority')}
            >
              Review priority change
            </button>
            <button
              className="text-button"
              disabled={busy || !paired}
              onClick={() => void prepare(true)}
            >
              Adjust for low energy
            </button>
            {!mobile && windowsLaptop() && (
              <>
                <button className="text-button" onClick={listen}>
                  {speech === 'starting' || speech === 'speaking'
                    ? 'Stop spoken briefing'
                    : 'Listen / Replay'}
                </button>
                <button
                  className="text-button"
                  onClick={() => {
                    stopSpeech.current?.();
                    setSpeech('idle');
                    try {
                      const p = JSON.parse(
                        localStorage.getItem(`grove.voice.v1.${scope}`) ||
                          'null',
                      ) ?? { automatic: false };
                      localStorage.setItem(
                        `grove.voice.v1.${scope}`,
                        JSON.stringify({ ...p, enabled: false }),
                      );
                      window.dispatchEvent(
                        new Event('grove-voice-preferences'),
                      );
                    } catch {}
                    setNotice('Briefing muted on this browser profile.');
                  }}
                >
                  Mute briefing
                </button>
              </>
            )}
          </div>
          <details>
            <summary>Sources and agent activity</summary>
            <p>
              {brief.memoryCount} approved memory facts. Calendar:{' '}
              {brief.calendarSource}. {brief.calendar.length} events.
            </p>
            <ul>
              {brief.memoryUsed?.map((r) => (
                <li key={r.id}>
                  Saved/selected {r.kind}: {r.text} · {r.source.kind} ·{' '}
                  {r.updatedAt}
                </li>
              ))}
              {brief.conflicts?.map((c, i) => (
                <li key={'conflict-' + i}>
                  Conflict: {c.title} overlaps {c.event}. Grove was not changed.
                </li>
              ))}
              {brief.calendar.map((e) => (
                <li key={e.id}>
                  {e.source === 'synthetic' ? 'Example: ' : ''}
                  {e.title} · {e.start}–{e.end}
                </li>
              ))}
            </ul>
            <ol>
              {brief.trace
                .filter((t) => t.state !== 'started')
                .map((t, i) => (
                  <li key={i}>
                    {labels[t.tool] ?? t.tool}: {t.state} · {t.milliseconds} ms
                  </li>
                ))}
            </ol>
          </details>
        </div>
      )}
      {action && (
        <section className="voice-confirm" aria-label="ARC action review">
          <span className="eyebrow">
            {saved ? 'SAVED IN GROVE' : 'OPTIONAL CHANGE · REVIEW FIRST'}
          </span>
          <p>
            <strong>Original:</strong>{' '}
            {action.before
              ? `${action.before.title} · due ${action.before.due} · priority ${action.before.priority}`
              : 'No task exists yet.'}
          </p>
          <p>
            <strong>Proposed:</strong> {action.after.title} · due{' '}
            {action.after.due}
            {' · priority '}
            {action.after.priority}
            {action.reservation && (
              <>
                {' '}
                · reserve {action.reservation.date}{' '}
                {time(action.reservation.start)}–{time(action.reservation.end)}{' '}
                IST in Grove
              </>
            )}
          </p>
          <p>{action.reason}</p>
          {!saved && (
            <>
              <div className="voice-actions">
                <button
                  className="primary"
                  disabled={
                    busy ||
                    edit ||
                    disabled ||
                    action.revision !== revision ||
                    now > action.expiresAt
                  }
                  onClick={() => void confirm()}
                >
                  Confirm ARC change
                </button>
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={() => setEdit(!edit)}
                  hidden={
                    action.kind === 'priority' || action.kind === 'reserve'
                  }
                >
                  Edit proposal
                </button>
                <button
                  className="text-button"
                  disabled={busy}
                  onClick={async () => {
                    if (working.current) return;
                    working.current = true;
                    setBusy(true);
                    const selected = action;
                    setAction(null);
                    try {
                      await review('reject', selected);
                      setNotice('Rejected. Grove data was not changed.');
                    } catch (e) {
                      setError(
                        e instanceof Error
                          ? e.message
                          : 'Rejection could not be recorded.',
                      );
                      setNotice(
                        'Rejected locally. The companion could not confirm its rejection log. Grove was not changed.',
                      );
                    } finally {
                      working.current = false;
                      setBusy(false);
                    }
                  }}
                >
                  Reject proposal
                </button>
              </div>
              {action.revision !== revision && (
                <p>Your Grove revision changed. Prepare a fresh review.</p>
              )}
              {edit && (
                <label>
                  Revised due date
                  <input
                    type="date"
                    aria-label="ARC revised due date"
                    value={due}
                    onChange={(e) => setDue(e.target.value)}
                  />
                  <button
                    className="text-button"
                    onClick={async () => {
                      if (working.current) return;
                      working.current = true;
                      setBusy(true);
                      setStage('editing');
                      try {
                        const r = await review('edit');
                        if (!validArcAction(r.action))
                          throw new Error('Invalid edited action.');
                        setAction(r.action);
                        setEdit(false);
                      } catch (e) {
                        setError(
                          e instanceof Error ? e.message : 'Edit failed.',
                        );
                      } finally {
                        working.current = false;
                        setBusy(false);
                        setStage('idle');
                      }
                    }}
                  >
                    Review edited proposal
                  </button>
                </label>
              )}
            </>
          )}
          {saved && (
            <button
              className="text-button"
              onClick={async () => {
                try {
                  await review('committed');
                  setNotice(
                    'Saved action verified against your Grove receipt.',
                  );
                } catch (e) {
                  setError(
                    e instanceof Error
                      ? e.message
                      : 'Save verification is pending.',
                  );
                }
              }}
            >
              Verify saved action
            </button>
          )}
          {undo && (
            <button
              className="text-button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setStage('undoing');
                try {
                  const ok = await undo.run();
                  setNotice(
                    ok
                      ? 'ARC change undone. The audit receipt is retained.'
                      : 'Your planner changed; Undo is no longer safe.',
                  );
                  setUndo(null);
                  if (ok) {
                    setAction(null);
                    setSaved(false);
                  }
                } finally {
                  setBusy(false);
                  setStage('idle');
                }
              }}
            >
              Undo ARC change
            </button>
          )}
        </section>
      )}
      <details>
        <summary>Draft a task with ARC</summary>
        <label>
          Task title
          <input
            aria-label="ARC draft task title"
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <label>
          Due date
          <input
            aria-label="ARC draft task due"
            type="date"
            value={newDue}
            onChange={(e) => setNewDue(e.target.value)}
          />
        </label>
        <button
          className="text-button"
          disabled={busy || !paired || !title.trim() || !newDue}
          onClick={() => void prepare(false, true)}
        >
          Prepare task draft
        </button>
      </details>
      {notice && <output aria-live="polite">{notice}</output>}
      {error && (
        <p role="alert" className="coach-error">
          {error}
        </p>
      )}
      <details>
        <summary>Saved ARC activity · {receipts.length} receipts</summary>
        <p>
          Committed actions and Undo receipts are retained in Grove. Failed and
          rejected runs are recorded by the local companion without task text. A
          restart requires a fresh context read; it never replays a write.
        </p>
        <ul>
          {receipts
            .slice(-10)
            .toReversed()
            .map((r) => (
              <li key={r.id}>
                {r.after.title} · {r.kind} · {r.status} ·{' '}
                {new Date(r.at).toLocaleString()}
              </li>
            ))}
        </ul>
      </details>
    </section>
  );
}
