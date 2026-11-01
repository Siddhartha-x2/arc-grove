'use client';
import { useEffect, useMemo, useState } from 'react';
import {
  Compass,
  Play,
  Check,
  ArrowRight,
  Volume2,
  Plus,
  CalendarDays,
  ChevronRight,
  BatteryMedium,
} from 'lucide-react';
import { dailyBrief, pilotState, examPriorityActive } from '@/lib/daily-pilot';
import { generateWeek } from '@/lib/weekly-planner';
import {
  type PlannerState,
  type Task,
  formatDate,
  minutesLabel,
  hourIST,
} from '@/lib/planner';

type Props = {
  state: PlannerState;
  today: string;
  disabled: boolean;
  name: string;
  now: number;
  save: (
    update: (s: PlannerState) => PlannerState,
    message?: string,
  ) => Promise<boolean>;
  onFocus: (task: Task) => void;
  onToggle: (id: string) => void;
  onPostpone: (task: Task) => void;
  onTask: (task: Task) => void;
  onPlan: () => void;
  onHub: (section: string, date?: string) => void;
  onTasks: (when?: 'today' | 'overdue') => void;
  onContinue: () => void;
  onQuickAdd: (title: string) => Promise<boolean>;
  selectedTaskId: string;
  onChooseTask: (id: string) => void;
};
function TaskChooser({
  ranked,
  selectedTaskId,
  disabled,
  onChooseTask,
}: Pick<Props, 'selectedTaskId' | 'disabled' | 'onChooseTask'> & {
  ranked: ReturnType<typeof dailyBrief>['ranked'];
}) {
  const selected = ranked.some(({ task }) => task.id === selectedTaskId)
    ? selectedTaskId
    : '';
  return (
    <label className="ux-task-chooser">
      <span>Choose task</span>
      <select
        aria-label="Choose a different task"
        disabled={disabled}
        value={selected}
        onChange={(e) => onChooseTask(e.target.value)}
      >
        <option value="">Recommended task</option>
        {ranked.map(({ task }) => (
          <option key={task.id} value={task.id}>
            {task.title}
          </option>
        ))}
      </select>
    </label>
  );
}
// DailyPilot is the Home briefing, not a second dashboard or task store.
export default function DailyPilot({
  state,
  today,
  disabled,
  save,
  onFocus,
  onToggle,
  onPostpone,
  onTask,
  onPlan,
  onTasks,
  onContinue,
  onQuickAdd,
  selectedTaskId,
  onChooseTask,
  name,
  now,
}: Omit<Props, 'onHub'>) {
  const brief = useMemo(() => dailyBrief(state, today), [state, today]);
  const chosen = brief.ranked.find(({ task }) => task.id === selectedTaskId);
  const lead = chosen || brief.priorities[0];
  const priorities = lead
    ? [
        lead,
        ...brief.priorities.filter(({ task }) => task.id !== lead.task.id),
      ].slice(0, brief.energy === 'low' ? 2 : 3)
    : [];
  const pilot = pilotState(state);
  const minute = Math.floor(now / 60000);
  const dayPlan = useMemo(
    () => generateWeek(state, minute * 60000, 1),
    [state, minute],
  );
  const hour = hourIST(now);
  const greeting =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const activeExam = examPriorityActive(state, today);
  const checkin = pilot.checkins.find((c) => c.date === today);
  const [energy, setEnergy] = useState<'low' | 'steady' | 'high'>(
    checkin?.energy ?? 'steady',
  );
  const [note, setNote] = useState(checkin?.note ?? '');
  const [title, setTitle] = useState('');
  const [voice, setVoice] = useState(false),
    [speaking, setSpeaking] = useState(false),
    [voiceError, setVoiceError] = useState('');
  useEffect(() => {
    queueMicrotask(() =>
      setVoice(
        /Win/i.test(navigator.platform) &&
          !/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) &&
          window.matchMedia('(hover: hover) and (pointer: fine)').matches &&
          'speechSynthesis' in window,
      ),
    );
    return () => {
      if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    };
  }, []);
  const speak = () => {
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    setVoiceError('');
    const speech = new SpeechSynthesisUtterance(
      `${greeting}, ${name}. Your Grove briefing. ${pilot.preferences ? `${dayPlan.availableToday} minutes available for focus today.` : 'Set your availability to estimate focus time.'} ${brief.dueToday} ${brief.dueToday === 1 ? 'task' : 'tasks'} due today. ${brief.overdue} overdue. ${brief.priorities.map((p, i) => `${i + 1}. ${p.task.title}. ${p.reason}.`).join(' ')} ${dayPlan.blocks[0] ? `First recommended action: ${dayPlan.blocks[0].block.title}. Review Plan my day before saving a time.` : 'Review your availability to find a suitable session.'}`,
    );
    speech.rate = 0.95;
    speech.onend = () => setSpeaking(false);
    speech.onerror = () => {
      setSpeaking(false);
      setVoiceError('Voice is unavailable. Your briefing is shown below.');
    };
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(speech);
    setSpeaking(true);
  };
  return (
    <section
      className={`ux-briefing ${priorities.length === 1 ? 'ux-single-priority' : ''}`}
      aria-label="DailyPilot briefing"
    >
      <div className="ux-briefing-header">
        <span className="eyebrow">
          <Compass size={13} /> DAILYPILOT
        </span>
        {voice && (
          <button className="text-button ux-voice" onClick={speak}>
            <Volume2 size={14} />
            {speaking ? 'Stop briefing' : 'Listen'}
          </button>
        )}
      </div>
      {voiceError && <output className="field-hint">{voiceError}</output>}
      <div className="ux-brief-summary">
        <button onClick={() => onTasks('today')}>
          <strong>{brief.dueToday}</strong> due today
        </button>
        <button
          className={brief.overdue ? 'has-overdue' : ''}
          onClick={() => onTasks('overdue')}
        >
          <strong>{brief.overdue}</strong> overdue
        </button>
        <button onClick={onPlan}>
          <strong>
            {pilot.preferences ? minutesLabel(dayPlan.availableToday) : '—'}
          </strong>{' '}
          focus available
        </button>
      </div>
      {state.timer && (
        <button className="ux-continue-focus" onClick={onContinue}>
          <Play size={15} />
          <span>
            A session is waiting for you<strong>Continue focus</strong>
          </span>
          <ArrowRight size={16} />
        </button>
      )}
      <div className="ux-section-title">
        <h2>
          <span className="ux-large-screen">What’s next</span>
          <span className="ux-small-screen">
            {priorities.length ? 'Also in your day' : 'What’s next'}
          </span>
        </h2>
        <button className="text-button" onClick={() => onTasks()}>
          All tasks <ArrowRight size={13} />
        </button>
      </div>
      <p className="ux-context">
        {brief.energy === 'low'
          ? 'A lighter shortlist for a low-energy day.'
          : activeExam
            ? 'Exam preparation comes first. One thing at a time.'
            : 'Your priorities, shaped by deadlines and progress.'}
      </p>
      {brief.ranked.length > 1 && (
        <TaskChooser
          ranked={brief.ranked}
          selectedTaskId={selectedTaskId}
          disabled={disabled}
          onChooseTask={onChooseTask}
        />
      )}
      {priorities.length ? (
        <ol className="ux-priorities">
          {priorities.map(({ task, reason }, index) => (
            <li
              key={task.id}
              className={index === 0 ? 'ux-lead-priority' : undefined}
            >
              <span className="ux-priority-number">0{index + 1}</span>
              <div className="ux-priority-body">
                {index === 0 && (
                  <span className="ux-lead-label">
                    {chosen ? 'YOUR PICK' : 'RECOMMENDED FOR YOU'}
                  </span>
                )}
                <button
                  className="ux-task-title"
                  disabled={disabled}
                  onClick={() => onTask(task)}
                >
                  {task.title}
                </button>
                <small>
                  {task.subject || 'Personal'} ·{' '}
                  {task.due === today
                    ? 'Due today'
                    : formatDate(task.due, { day: 'numeric', month: 'short' })}
                </small>
                <p>
                  {index === 0 && chosen ? 'Your choice. ' : ''}
                  {reason}
                </p>
                <div className="ux-task-actions">
                  <button
                    className={index === 0 ? 'primary' : 'text-button'}
                    disabled={disabled}
                    onClick={() => (state.timer ? onContinue() : onFocus(task))}
                  >
                    <Play size={13} />
                    {state.timer
                      ? 'Continue focus'
                      : index === 0
                        ? 'Start focus'
                        : 'Focus'}
                  </button>
                  <button
                    className="text-button"
                    disabled={disabled}
                    onClick={() => onToggle(task.id)}
                  >
                    <Check size={14} /> Complete
                  </button>
                  <button
                    className="text-button"
                    disabled={disabled}
                    onClick={() => onPostpone(task)}
                    title="Move to the next day"
                  >
                    Postpone
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <div className="ux-calm-empty">
          <Check size={22} />
          <h3>
            {state.tasks.length
              ? 'A little breathing room.'
              : 'Start with one small thing.'}
          </h3>
          <p>
            {state.tasks.length
              ? 'No open tasks. Add something when you’re ready.'
              : 'Add a task below. We’ll help you choose what comes first.'}
          </p>
        </div>
      )}
      <form
        className="ux-quick-add"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await onQuickAdd(title)) setTitle('');
        }}
      >
        <Plus size={16} />
        <input
          aria-label="Quick task for today"
          placeholder="Add a task for today…"
          maxLength={200}
          value={title}
          disabled={disabled}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button
          className="icon-button"
          aria-label="Add quick task"
          title="Add task for today"
          disabled={disabled || !title.trim()}
        >
          <ArrowRight size={17} />
        </button>
      </form>
      <details className="ux-checkin">
        <summary>
          <span>
            <BatteryMedium size={15} /> Daily check-in{' '}
            <small>
              {checkin ? checkin.energy + ' energy' : 'How are you feeling?'}
            </small>
          </span>
          <ChevronRight size={15} />
        </summary>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await save((s) => {
              const p = pilotState(s);
              return {
                ...s,
                dailyPilot: {
                  ...p,
                  checkins: [
                    ...p.checkins.filter((c) => c.date !== today),
                    { date: today, energy, note },
                  ].slice(-730),
                },
              };
            }, 'Check-in saved. Your priorities have adjusted.');
          }}
        >
          <label>
            Today’s energy
            <select
              aria-label="Today’s energy"
              value={energy}
              onChange={(e) => setEnergy(e.target.value as typeof energy)}
              disabled={disabled}
            >
              <option value="low">Low · keep it light</option>
              <option value="steady">Steady · a balanced day</option>
              <option value="high">High · ready to focus</option>
            </select>
          </label>
          <label>
            A note for yourself
            <textarea
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
              disabled={disabled}
              placeholder="What would make today worthwhile?"
            />
          </label>
          <button className="secondary" disabled={disabled}>
            Save check-in
          </button>
        </form>
      </details>
    </section>
  );
}

export function HomeDetails({
  state,
  today,
  disabled,
  onTask,
  onHub,
}: Pick<Props, 'state' | 'today' | 'disabled' | 'onTask' | 'onHub'>) {
  const brief = useMemo(() => dailyBrief(state, today), [state, today]);
  const activeExam = examPriorityActive(state, today);
  const suggestion = (item: (typeof brief.suggestions)[number]) => (
    <article className="ux-study-suggestion" key={item.key}>
      <div>
        <strong>{item.title}</strong>
        <p>{item.reason}</p>
      </div>
      <button
        className="icon-button"
        aria-label={`Review suggestion: ${item.title}`}
        title="Review and add task"
        disabled={disabled}
        onClick={() =>
          onTask({
            id: crypto.randomUUID(),
            title: item.title,
            subject: item.subject,
            due: item.due,
            priority: activeExam ? 'high' : 'medium',
            done: false,
          })
        }
      >
        <Plus size={17} />
      </button>
    </article>
  );
  return (
    <div className="ux-home-extras">
      {' '}
      <details className="ux-recommendations" open>
        <summary>
          <span>
            <Compass size={15} /> Study suggestions{' '}
            <small>{brief.suggestions.length || 'Personalize yours'}</small>
          </span>
          <ChevronRight size={15} />
        </summary>
        {brief.suggestions.length ? (
          brief.suggestions.map(suggestion)
        ) : (
          <div className="ux-no-suggestions">
            <p>
              Add subjects, topics, or learning goals to get recommendations
              based on your own progress.
            </p>
            <button className="text-button" onClick={() => onHub('subjects')}>
              Set up subjects <ArrowRight size={14} />
            </button>
          </div>
        )}
      </details>
      <section
        className="ux-next-deadline"
        aria-label="Upcoming academic events"
      >
        <div className="ux-section-title">
          <h3>On the horizon</h3>
          <button className="text-button" onClick={() => onHub('calendar')}>
            Calendar <ArrowRight size={13} />
          </button>
        </div>
        {brief.events.length ? (
          brief.events.slice(0, 3).map((event) => (
            <button
              key={event.id}
              className="ux-horizon-event"
              onClick={() =>
                onHub('calendar', event.date < today ? today : event.date)
              }
            >
              <CalendarDays size={15} />
              <span>
                <strong>{event.title}</strong>
                <small>
                  {event.kind}
                  {event.time ? ` · ${event.time} IST` : ''}
                </small>
              </span>
              <time>
                {event.date === today
                  ? 'Today'
                  : formatDate(event.date, { day: 'numeric', month: 'short' })}
              </time>
            </button>
          ))
        ) : (
          <p className="ux-context">
            No academic events in the next seven days.
          </p>
        )}
      </section>
    </div>
  );
}

export function WeeklyReview({ state, today }: Pick<Props, 'state' | 'today'>) {
  const { weekly } = dailyBrief(state, today);
  const history = pilotState(state).history.slice(-12).toReversed();
  return (
    <section className="ux-weekly-review" aria-label="Weekly task review">
      <div>
        <span className="eyebrow">LAST SEVEN DAYS</span>
        <h2>Small steps add up.</h2>
        <p>
          <strong>{weekly.completed}</strong> tasks completed ·{' '}
          <strong>{weekly.postponed}</strong> postponements ·{' '}
          <strong>{weekly.activeDays}</strong>{' '}
          {weekly.activeDays === 1 ? 'day' : 'days'} with focus time
        </p>
      </div>
      <details>
        <summary>Recent task activity</summary>
        {history.length ? (
          history.map((item, index) => (
            <p key={index}>
              <strong>{item.title}</strong>
              <span>
                {item.action}
                {item.action === 'postponed' ? ` to ${item.to}` : ''} ·{' '}
                {formatDate(item.date, { day: 'numeric', month: 'short' })}
              </span>
            </p>
          ))
        ) : (
          <p>Completed and postponed tasks will appear here.</p>
        )}
      </details>
    </section>
  );
}

export function MobileNextAction({
  state,
  today,
  disabled,
  onFocus,
  onContinue,
  onPlan,
  onToggle,
  onPostpone,
  selectedTaskId,
  onChooseTask,
}: Pick<
  Props,
  | 'state'
  | 'today'
  | 'disabled'
  | 'onFocus'
  | 'onContinue'
  | 'onPlan'
  | 'onToggle'
  | 'onPostpone'
  | 'selectedTaskId'
  | 'onChooseTask'
>) {
  const brief = useMemo(() => dailyBrief(state, today), [state, today]);
  const chosen = brief.ranked.find(({ task }) => task.id === selectedTaskId);
  const next = chosen || brief.priorities[0];
  if (!next && !state.timer) return null;
  return (
    <section className="ux-mobile-next" aria-label="First recommended action">
      <div className="ux-mobile-next-copy">
        <span className="eyebrow">
          {state.timer
            ? 'PICK UP WHERE YOU LEFT OFF'
            : chosen
              ? 'YOUR PICK'
              : 'RECOMMENDED FOR YOU'}
        </span>
        <strong>
          {state.timer?.task || next?.task.title || 'Your focus session'}
        </strong>
        {next && (
          <p className="ux-next-reason">
            {chosen ? 'Your choice. ' : ''}
            {next.reason}
          </p>
        )}
      </div>
      {brief.ranked.length > 1 && (
        <TaskChooser
          ranked={brief.ranked}
          selectedTaskId={selectedTaskId}
          disabled={disabled}
          onChooseTask={onChooseTask}
        />
      )}
      <div className="ux-mobile-next-actions">
        <button
          className="primary"
          disabled={disabled}
          aria-label={
            state.timer
              ? 'Continue your current focus'
              : 'Focus on next priority'
          }
          onClick={() =>
            state.timer ? onContinue() : next && onFocus(next.task)
          }
        >
          <Play size={13} />
          {state.timer ? 'Continue focus' : 'Start focus'}
        </button>
        {next && (
          <>
            <button
              className="text-button"
              disabled={disabled}
              onClick={() => onToggle(next.task.id)}
            >
              <Check size={14} /> Complete
            </button>
            <button
              className="text-button"
              disabled={disabled}
              onClick={() => onPostpone(next.task)}
            >
              Postpone
            </button>
          </>
        )}
        <button
          className="text-button ux-next-plan"
          disabled={disabled}
          onClick={onPlan}
          aria-label="Plan my day"
        >
          <CalendarDays size={14} />
        </button>
      </div>
    </section>
  );
}
