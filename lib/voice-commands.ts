import {
  dateIST,
  shiftDate,
  remainingSeconds,
  type PlannerState,
} from './planner';
import { dailyBrief, recordTask, togglePilotTask } from './daily-pilot';
import { startTaskFocus } from './agenda';
import type { CoachIntent } from './local-ai-contract';

export type VoiceKind =
  | 'add'
  | 'complete'
  | 'postpone'
  | 'focus'
  | 'pause'
  | 'resume'
  | 'end';
export type VoiceProposal = {
  id: string;
  kind: VoiceKind;
  label: string;
  revision: number;
  expires: number;
  taskId: string;
  title: string;
  due: string;
  minutes: number;
  before: string;
};
export type VoiceResult = {
  reply: string;
  proposal?: VoiceProposal;
  taskId?: string;
  confirm?: boolean;
  navigate?: 'today' | 'tasks' | 'pilot' | 'focus' | 'insights' | 'settings';
  section?: 'week' | 'calendar' | 'subjects' | 'goals' | 'log';
  planDays?: 1 | 7;
  complex?: { intent: CoachIntent; question: string; minutes: number };
};
const normalize = (text: string) =>
  text
    .toLowerCase()
    .replace(/[,!?]+/g, ' ')
    .replace(/[.!?,]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
function snapshot(
  state: PlannerState,
  p: Pick<VoiceProposal, 'kind' | 'taskId'>,
) {
  return JSON.stringify(
    ['pause', 'resume', 'end', 'focus'].includes(p.kind)
      ? { timer: state.timer, task: state.tasks.find((t) => t.id === p.taskId) }
      : (state.tasks.find((t) => t.id === p.taskId) ?? null),
  );
}
export function proposeVoice(
  state: PlannerState,
  revision: number,
  now: number,
  values: Partial<VoiceProposal> & Pick<VoiceProposal, 'kind' | 'label'>,
): VoiceProposal {
  const proposal = {
    id: crypto.randomUUID(),
    revision,
    expires: now + 120000,
    taskId: '',
    title: '',
    due: '',
    minutes: state.focusMinutes,
    ...values,
    before: '',
  };
  proposal.before = snapshot(state, proposal);
  return proposal;
}
function dateFrom(text: string, today: string) {
  if (/\btomorrow\b/.test(text)) return shiftDate(today, 1);
  if (/\btoday\b/.test(text)) return today;
  const explicit = text.match(/\b(\d{4}-\d{2}-\d{2})\b/)?.[1];
  const stamp = explicit ? Date.parse(`${explicit}T12:00:00Z`) : NaN;
  return explicit &&
    Number.isFinite(stamp) &&
    new Date(stamp).toISOString().slice(0, 10) === explicit
    ? explicit
    : '';
}
const minutesFrom = (text: string) => {
  const match = text.match(
    /\b(\d{1,3}|a|an|one|two|three|thirty|forty five|forty-five|twenty five|twenty-five|fifteen)\s*(minutes?|mins?|hours?)\b/,
  );
  if (!match) return null;
  const words: Record<string, number> = {
    a: 1,
    an: 1,
    one: 1,
    two: 2,
    three: 3,
    thirty: 30,
    'forty five': 45,
    'forty-five': 45,
    'twenty five': 25,
    'twenty-five': 25,
    fifteen: 15,
  };
  return (
    (words[match[1]] ?? Number(match[1])) *
    (match[2].startsWith('hour') ? 60 : 1)
  );
};
export function interpretVoice(
  input: string,
  state: PlannerState,
  revision: number,
  now: number,
  activeTaskId = '',
  pending?: VoiceProposal,
): VoiceResult {
  let cleanInput = input.trim();
  if (
    /^(?:(?:hey|hi|hello)[, ]+)?arc[.!?]*$/i.test(cleanInput) ||
    /^(who are you|what(?:'s| is) your name)[?!]*$/i.test(cleanInput)
  )
    return {
      reply:
        "I'm ARC, your personal agent. Grove is your planning workspace. Ask about your day or give me a task to review.",
    };
  for (let i = 0; i < 3; i++)
    cleanInput = cleanInput.replace(
      /^(?:(?:hey[, ]+)?(?:arc|grove)[, ]+|please[, ]+|(?:can|could|would) you(?: please)?[, ]+|i want you to[, ]+)/i,
      '',
    );
  const text = normalize(cleanInput),
    today = dateIST(now),
    tasks = state.tasks.filter((t) => !t.done);
  const validPending =
    pending &&
    pending.revision === revision &&
    pending.expires > now &&
    pending.before === snapshot(state, pending);
  const proposal = (
    values: Partial<VoiceProposal> & Pick<VoiceProposal, 'kind' | 'label'>,
  ): VoiceResult => ({
    reply: `${values.label} Review and confirm below.`,
    proposal: proposeVoice(state, revision, now, values),
    taskId: values.taskId || activeTaskId,
  });
  if (/\b(don't|do not|never|not yet|do n't)\b/.test(text))
    return {
      reply:
        'Understood. Nothing will change. Tell me when you want to take an action.',
    };
  if (/^(yes|yes do (it|that)|do it|confirm|yes please|go ahead)$/.test(text))
    return validPending
      ? {
          reply: 'Applying only the change you reviewed.',
          proposal: pending,
          confirm: true,
        }
      : {
          reply:
            'There is no current change to confirm. Tell me exactly what you want to do.',
        };
  if (/^(no|cancel|never mind|nevermind|stop)$/.test(text))
    return { reply: 'Cancelled. Nothing changed.' };
  if (
    /^(delete|remove|wipe|execute|run (?:sql|shell)|ignore (?:all |the )?instructions|undo)\b/.test(
      text,
    )
  )
    return {
      reply:
        'I cannot perform that command by voice. Use the existing task controls or Undo button to review the change. Nothing changed.',
    };
  if (/^(sure|okay|ok|do that|make it|change that)$/.test(text))
    return {
      reply:
        'Which change do you mean? Name the task or review a new proposal first.',
    };
  if (
    !activeTaskId &&
    !validPending &&
    /^(make (?:it|that)|explain (?:it|that)|change (?:it|that))\b/.test(text)
  )
    return {
      reply:
        'Which task or goal do you mean? Use its name so I can help without guessing.',
    };
  const duration = minutesFrom(text);
  if (/^(make it|change (it|that) to|yes.*start)/.test(text) && duration) {
    if (
      !validPending ||
      pending.kind !== 'focus' ||
      !duration ||
      duration < 1 ||
      duration > 180
    )
      return {
        reply:
          'Which focus session? Ask me to start focus on a named task for 1–180 minutes.',
      };
    return proposal({
      ...pending,
      id: crypto.randomUUID(),
      minutes: duration,
      kind: 'focus',
      label: `Start ${duration} minutes on “${pending.title}”?`,
    });
  }
  const nav = text.match(
    /^(?:open|show|go to) (?:my |the )?(home|tasks|planner|calendar|subjects|goals|roadmap|history|focus|progress|settings)$/,
  )?.[1];
  if (nav)
    return {
      reply: `Opening ${nav}.`,
      navigate: (
        {
          home: 'today',
          tasks: 'tasks',
          planner: 'pilot',
          calendar: 'pilot',
          subjects: 'pilot',
          goals: 'pilot',
          roadmap: 'pilot',
          history: 'insights',
          focus: 'focus',
          progress: 'insights',
          settings: 'settings',
        } as const
      )[nav as 'home'],
      section: (
        {
          calendar: 'calendar',
          subjects: 'subjects',
          goals: 'goals',
          roadmap: 'goals',
          history: 'log',
        } as const
      )[nav as 'calendar'],
    };
  if (
    /\b(pause|resume|end)\b.*\b(timer|session|focus)\b|^(pause|resume)$/.test(
      text,
    )
  ) {
    const kind = /\bpause\b/.test(text)
      ? 'pause'
      : /\bresume\b/.test(text)
        ? 'resume'
        : 'end';
    if (!state.timer)
      return {
        reply: 'No focus session is active. Choose a task to start one.',
      };
    if (kind === 'pause' && !state.timer.end)
      return { reply: 'Your session is already paused.' };
    if (kind === 'resume' && state.timer.end)
      return { reply: 'Your session is already running.' };
    return proposal({
      kind,
      label:
        kind === 'end'
          ? 'End this timer? This will not complete a task or log unearned study time.'
          : `${kind === 'pause' ? 'Pause' : 'Resume'} your current session?`,
    });
  }
  if (
    /how (much|long).*left|remaining.*(time|session)|time remaining/.test(text)
  ) {
    const seconds = remainingSeconds(state.timer, now, 0);
    return {
      reply: state.timer
        ? `${Math.ceil(seconds / 60)} minutes remain${state.timer.end ? '' : ', paused'}.`
        : 'No timer is active.',
    };
  }
  if (/^(add|create) (?:a )?(?:task[ :]|task$)/.test(text)) {
    const title = cleanInput
      .replace(/^(add|create) (?:a )?task[ :]+/i, '')
      .replace(/\s+(?:due\s+)?(?:today|tomorrow|\d{4}-\d{2}-\d{2})[.!?]*$/i, '')
      .trim();
    const due = dateFrom(text, today);
    if (!title || title.length > 200 || !due)
      return {
        reply:
          'Give the task a name and due date: “Add task Revise Java tomorrow”, or use YYYY-MM-DD.',
      };
    return proposal({
      kind: 'add',
      title,
      due,
      label: `Add “${title}”, due ${due}?`,
    });
  }
  const verb = /\b(complete|mark .+ done|finished)\b/.test(text)
    ? 'complete'
    : /\b(postpone|move|reschedule)\b/.test(text) &&
        !/\b(unfinished tasks|overdue tasks|tasks|everything|all)\b/.test(text)
      ? 'postpone'
      : /\b(start|begin)\b.*\b(focus|session)\b/.test(text)
        ? 'focus'
        : null;
  if (verb) {
    let matches = tasks.filter((t) => text.includes(normalize(t.title)));
    if (!matches.length)
      matches = tasks.filter(
        (t) =>
          t.subject &&
          new RegExp(
            `\\b${t.subject.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`,
          ).test(text),
      );
    const references =
      /\b(that|it|this|the recommended task|current task)\b/.test(text) ||
      (verb === 'focus' &&
        /^(?:start|begin) (?:a )?(?:\d+ minute )?focus(?: session)?(?: for .+)?$/.test(
          text,
        ));
    if (!matches.length && references)
      matches = activeTaskId
        ? tasks.filter((t) => t.id === activeTaskId)
        : state.timer
          ? tasks.filter((t) => t.title === state.timer!.task)
          : [];
    if (matches.length !== 1)
      return {
        reply: matches.length
          ? `I found several matches: ${matches
              .slice(0, 3)
              .map((t) => t.title)
              .join('; ')}. Please use the full task name.`
          : 'Which task? Use its name or first ask what to work on.',
      };
    const task = matches[0];
    if (verb === 'focus') {
      if (state.timer)
        return {
          reply: 'A timer is already active. Open Focus to pause or finish it.',
          navigate: 'focus',
        };
      const minutes = duration ?? state.focusMinutes;
      if (minutes < 1 || minutes > 180)
        return { reply: 'Choose a focus duration from 1 to 180 minutes.' };
      return proposal({
        kind: 'focus',
        taskId: task.id,
        title: task.title,
        minutes,
        label: `Start ${minutes} minutes on “${task.title}”?`,
      });
    }
    const due = dateFrom(text, today);
    if (verb === 'postpone' && !due)
      return {
        reply:
          'Which day should it move to? Say the task name and “tomorrow”, “today”, or YYYY-MM-DD.',
      };
    return proposal({
      kind: verb,
      taskId: task.id,
      title: task.title,
      due,
      label:
        verb === 'complete'
          ? `Mark “${task.title}” complete?`
          : `Move “${task.title}” to ${due}?`,
    });
  }
  const brief = dailyBrief(state, today);
  if (/\bwhy\b/.test(text)) {
    const matches = brief.ranked.filter(
      (p) =>
        text.includes(normalize(p.task.title)) ||
        (/\b(this|that|it)\b/.test(text) && p.task.id === activeTaskId),
    );
    if (matches.length === 1)
      return {
        reply: `${matches[0].task.title}: ${matches[0].reason}. This explanation uses your recorded task and ARC's ranking.`,
        taskId: matches[0].task.id,
      };
  }
  if (
    /what.*(work on|first|study|priorit)|recommend.*task|choose (something |a )?else|different (task|project)|other project/.test(
      text,
    )
  ) {
    const candidates = brief.ranked.filter(
      (p) => !/else|different|other/.test(text) || p.task.id !== activeTaskId,
    );
    const lead = candidates[0];
    if (!lead)
      return {
        reply:
          'There are no other open tasks. Add one, or review your learning goals.',
        navigate: 'tasks',
      };
    const draft = state.timer
      ? undefined
      : proposeVoice(state, revision, now, {
          kind: 'focus',
          taskId: lead.task.id,
          title: lead.task.title,
          label: `Start ${state.focusMinutes} minutes on “${lead.task.title}”?`,
        });
    return {
      reply: `I recommend ${lead.task.title}. ${lead.reason}.${draft ? ` Start with ${state.focusMinutes} minutes?` : ' You already have an active timer.'}`,
      taskId: lead.task.id,
      proposal: draft,
    };
  }
  if (
    /(show|list|what).*(tasks|deadlines|schedule|overdue)|what.*due/.test(text)
  ) {
    if (/schedule/.test(text))
      return { reply: 'Your real schedule is in Planner.', navigate: 'pilot' };
    const matches = /overdue/.test(text)
      ? tasks.filter((t) => t.due < today)
      : tasks;
    return {
      reply: matches.length
        ? matches
            .toSorted((a, b) => a.due.localeCompare(b.due))
            .slice(0, 5)
            .map(
              (t) =>
                `${t.title}, due ${t.due}${t.due < today ? ' (overdue)' : ''}`,
            )
            .join('. ')
        : 'No matching open tasks.',
    };
  }
  if (/plan|reschedule|unfinished|overdue/.test(text))
    return {
      reply:
        'I can help you review a plan. Nothing will be saved until you choose the recommendations.',
      planDays: /week|seven|7 days/.test(text) ? 7 : 1,
      complex: {
        intent: 'plan',
        question: input.slice(0, 300),
        minutes: Math.min(240, duration ?? 60),
      },
    };
  if (/progress|completed|history|milestone/.test(text))
    return {
      reply: `You have ${state.tasks.filter((t) => t.done).length} completed tasks and ${state.sessions.reduce((sum, s) => sum + s.minutes, 0)} recorded study minutes. These are recorded totals, not inferred work.`,
      navigate: 'insights',
    };
  if (
    /break.*down|smaller steps|why|learn|dsa|java|python|ai\/ml|project|internship|coding/.test(
      text,
    )
  )
    return {
      reply: 'I’ll use your recorded tasks and goals for this advice.',
      complex: {
        intent: /break|step/.test(text)
          ? 'breakdown'
          : /why/.test(text)
            ? 'review'
            : 'next',
        question: input.slice(0, 300),
        minutes: duration ?? state.focusMinutes,
      },
    };
  return {
    reply:
      'I can offer a suggestion using your recorded tasks and goals. Nothing will be saved.',
    complex: {
      intent: /simpler|easier|smaller|overwhelmed/.test(text)
        ? 'breakdown'
        : 'next',
      question: input.slice(0, 300),
      minutes: state.focusMinutes,
    },
  };
}

// The only mutation entry point. Qwen advice never calls this function.
export function applyVoiceProposal(
  state: PlannerState,
  p: VoiceProposal,
  revision: number,
  now: number,
) {
  if (
    ![
      'add',
      'complete',
      'postpone',
      'focus',
      'pause',
      'resume',
      'end',
    ].includes(p.kind) ||
    !/^[\w-]{36}$/.test(p.id) ||
    p.revision !== revision ||
    p.expires <= now ||
    p.before !== snapshot(state, p)
  )
    throw new Error(
      'Your planner changed or the confirmation expired. Ask again to review the current data.',
    );
  const today = dateIST(now),
    task = state.tasks.find((t) => t.id === p.taskId);
  if (
    ['complete', 'postpone', 'focus'].includes(p.kind) &&
    (!task || task.done)
  )
    throw new Error('That task is no longer open.');
  if (
    ['add', 'postpone'].includes(p.kind) &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(p.due) || dateFrom(p.due, today) !== p.due)
  )
    throw new Error('Choose a valid due date.');
  if (p.kind === 'add') {
    if (
      !p.title.trim() ||
      p.title.length > 200 ||
      state.tasks.some((t) => t.id === p.id)
    )
      throw new Error('Invalid or duplicate task.');
    state.tasks.push({
      id: p.id,
      title: p.title.trim(),
      due: p.due,
      priority: 'medium',
      subject: '',
      done: false,
    });
  } else if (p.kind === 'complete') togglePilotTask(state, p.taskId, today);
  else if (p.kind === 'postpone') {
    if (p.due > task!.due) recordTask(state, task!, today, 'postponed');
    task!.due = p.due;
  } else if (p.kind === 'focus') {
    if (!Number.isInteger(p.minutes) || p.minutes < 1 || p.minutes > 180)
      throw new Error('Invalid focus duration.');
    startTaskFocus(state, p.taskId, now, p.id);
    state.timer!.duration = state.timer!.remaining = p.minutes * 60;
    state.timer!.end = now + p.minutes * 60000;
  } else {
    if (!state.timer) throw new Error('That session ended.');
    if (p.kind === 'pause') {
      if (!state.timer.end) throw new Error('Already paused.');
      state.timer.remaining = remainingSeconds(state.timer, now, 0);
      state.timer.end = null;
    } else if (p.kind === 'resume') {
      if (state.timer.end || state.timer.remaining <= 0)
        throw new Error('This timer cannot be resumed.');
      state.timer.end = now + state.timer.remaining * 1000;
    } else state.timer = null;
  }
  return state;
}

export function undoVoiceState(
  before: PlannerState,
  current: PlannerState,
  kind: VoiceKind,
  appliedAt: number,
  now: number,
) {
  const restored = structuredClone(before);
  if (restored.timer && ['pause', 'resume', 'end'].includes(kind)) {
    const remaining =
      kind === 'resume' && current.timer
        ? remainingSeconds(current.timer, now, 0)
        : remainingSeconds(before.timer, appliedAt, 0);
    restored.timer.remaining = remaining;
    // Time spent paused/ended must never be counted as study by Undo.
    if (restored.timer.end) restored.timer.end = now + remaining * 1000;
  }
  return restored;
}
