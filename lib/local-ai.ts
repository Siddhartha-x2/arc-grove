import {
  type PlannerState,
  blocksFor,
  dateIST,
  shiftDate,
  hourIST,
} from './planner';
import { dailyBrief, pilotState, examPriorityActive } from './daily-pilot';
import { generateWeek, preferencesFor } from './weekly-planner';
import {
  type CoachContext,
  type CoachRequest,
  type CoachAdvice,
  validateCoachAdvice,
  validCoachRequest,
} from './local-ai-contract';

// Explicit projection, never a serialized PlannerState. No account fields or notes.
export function coachContext(state: PlannerState, now: number): CoachContext {
  const today = dateIST(now),
    start = shiftDate(today, -6),
    brief = dailyBrief(state, today),
    pilot = pilotState(state),
    prefs = preferencesFor(state);
  const subject = (id: string) =>
    state.academy.subjects.find((s) => s.id === id)?.name.slice(0, 100) || '';
  return {
    date: today,
    timezone: 'Asia/Kolkata',
    localTime: `${String(Math.floor(hourIST(now))).padStart(2, '0')}:${String(Math.floor(hourIST(now) * 60) % 60).padStart(2, '0')}`,
    energy: brief.energy,
    examPriority: examPriorityActive(state, today),
    availableMinutes: Math.floor(generateWeek(state, now, 1).availableToday),
    focusMinutes: state.focusMinutes,
    tasks: brief.ranked.slice(0, 12).map(({ task: t }) => ({
      id: t.id,
      title: t.title,
      subject: t.subject.slice(0, 100),
      due: t.due,
      priority: t.priority,
    })),
    priorities: brief.priorities.map((p) => ({
      taskId: p.task.id,
      reason: p.reason,
    })),
    goals: state.academy.goals
      .filter((g) => g.current < g.target)
      .toSorted((a, b) => a.due.localeCompare(b.due))
      .slice(0, 6)
      .map((g) => ({
        title: g.title.slice(0, 200),
        subject: subject(g.subjectId),
        current: g.current,
        target: g.target,
        unit: g.unit.slice(0, 50),
        due: g.due,
      })),
    events: brief.events.slice(0, 6).map((e) => ({
      title: e.title.slice(0, 200),
      subject: subject(e.subjectId),
      date: e.date,
      kind: e.kind,
      time: e.time,
      duration: e.duration,
    })),
    sessions: state.sessions
      .filter((s) => s.date >= start && s.date <= today)
      .toSorted((a, b) => b.date.localeCompare(a.date))
      .slice(0, 6)
      .map((s) => ({
        date: s.date,
        minutes: s.minutes,
        task: s.task.slice(0, 200),
      })),
    recentActions: pilot.history
      .filter((h) => h.date >= start && h.date <= today)
      .slice(-8)
      .reverse()
      .map((h) => ({
        date: h.date,
        title: h.title.slice(0, 200),
        action: h.action,
      })),
    week: {
      loggedMinutes: brief.weekly.minutes,
      completedTasks: brief.weekly.completed,
      postponements: brief.weekly.postponed,
    },
    preferences: {
      sessionMinutes: prefs.sessionMinutes,
      breakMinutes: prefs.breakMinutes,
      dailyLimitMinutes: prefs.dailyLimitMinutes,
    },
    learningGoals: prefs.goals.slice(0, 8).map((g) => ({
      title: g.title.slice(0, 200),
      subject: g.subject.slice(0, 100),
      category: g.category,
      weeklySessions: g.weeklySessions,
    })),
    availability: prefs.availability.map((a) => ({
      weekday: a.weekday,
      start: a.start,
      end: a.end,
    })),
    schedule: blocksFor(state, today)
      .slice(0, 10)
      .map((b) => ({
        date: today,
        start: b.s,
        end: b.e,
        title: b.title.slice(0, 200),
      })),
  };
}

const endpoint = 'http://127.0.0.1:43177';
type LoopbackInit = RequestInit & { targetAddressSpace: 'loopback' };
export async function localRequest(
  path:
    | '/pair'
    | '/status'
    | '/recommend'
    | '/disconnect'
    | '/voice/status'
    | '/voice/transcribe'
    | '/voice/speak'
    | '/voice/lease'
    | '/arc/challenge'
    | '/arc/status'
    | '/arc/run'
    | '/arc/draft'
    | '/arc/propose'
    | '/arc/review'
    | '/arc/cancel'
    | '/arc/calendar/connect'
    | '/arc/calendar/disconnect',
  init: RequestInit,
) {
  const r = await fetch(endpoint + path, {
    ...init,
    credentials: 'omit',
    mode: 'cors',
    redirect: 'error',
    targetAddressSpace: 'loopback',
    signal: init.signal ?? AbortSignal.timeout(8000),
  } as LoopbackInit);
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as { error?: unknown };
    throw new Error(
      typeof body.error === 'string'
        ? body.error
        : 'Could not connect to the local companion.',
    );
  }
  return r;
}
export async function askCoach(
  token: string,
  request: CoachRequest,
  signal: AbortSignal,
  onProgress: (text: string) => void,
): Promise<CoachAdvice> {
  if (!validCoachRequest(request))
    throw new Error('This context could not be validated. Nothing was sent.');
  const r = await localRequest('/recommend', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(request),
    signal: AbortSignal.any([signal, AbortSignal.timeout(95000)]),
  });
  if (!r.body) throw new Error('The local model returned an empty response.');
  const reader = r.body.getReader(),
    decoder = new TextDecoder();
  let pending = '',
    bytes = 0,
    advice: CoachAdvice | null = null;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 30000) throw new Error('The local response was too large.');
      pending += decoder.decode(value, { stream: true });
      let end;
      while ((end = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, end).trim();
        pending = pending.slice(end + 1);
        if (!line.startsWith('data:')) continue;
        const event = JSON.parse(line.slice(5));
        if (event.type === 'error')
          throw new Error(String(event.message).slice(0, 300));
        if (event.type === 'progress')
          onProgress(String(event.message).slice(0, 100));
        if (event.type === 'result')
          advice = validateCoachAdvice(event.advice, request);
      }
    }
    if (!advice)
      throw new Error('The response was interrupted. Nothing was changed.');
    return advice;
  } finally {
    await reader.cancel().catch(() => {});
  }
}
