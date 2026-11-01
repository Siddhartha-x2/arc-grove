'use client';
import { useEffect, useMemo, useState } from 'react';
import { Compass, Play, Check, ArrowRight, Volume2, Plus } from 'lucide-react';
import { dailyBrief, pilotState, examPriorityActive } from '@/lib/daily-pilot';
import { generateWeek, preferencesFor } from '@/lib/weekly-planner';
import WeeklyPlanner from './weekly-planner';
import InstallGrove from './install-grove';
import {
  type PlannerState,
  type Task,
  formatDate,
  minutesLabel,
  hourIST,
} from '@/lib/planner';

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
  onHub,
  onTasks,
  name,
  now,
}: {
  state: PlannerState;
  today: string;
  disabled: boolean;
  save: (
    update: (s: PlannerState) => PlannerState,
    message?: string,
  ) => Promise<boolean>;
  onFocus: (task: Task) => void;
  onToggle: (id: string) => void;
  onPostpone: (task: Task) => void;
  onTask: (task: Task) => void;
  onPlan: (date: string) => void;
  onHub: (section: string) => void;
  onTasks: () => void;
  name: string;
  now: number;
}) {
  const brief = useMemo(() => dailyBrief(state, today), [state, today]),
    pilot = pilotState(state);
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
    <section className="pilot" aria-label="DailyPilot dashboard">
      <header className="pilot-hero">
        <div>
          <p className="pilot-eyebrow">
            <Compass size={14} /> GROVE / DAILYPILOT
          </p>
          <h1>
            {greeting}, {name.split(/\s+/)[0]}.
            <br />
            <em>A day that feels yours.</em>
          </h1>
          <p>
            {formatDate(today)} · Your next steps, drawn from your Grove
            progress.
          </p>
        </div>
        <div className="pilot-hero-actions">
          <button
            className="primary"
            disabled={disabled}
            onClick={() => onPlan(today)}
          >
            Open today’s clock <ArrowRight size={15} />
          </button>
          {voice && (
            <button className="text-button pilot-voice" onClick={speak}>
              <Volume2 size={15} />
              {speaking ? 'Stop briefing' : 'Listen to briefing'}
            </button>
          )}
          {voiceError && <output>{voiceError}</output>}
        </div>
      </header>
      <section className="pilot-morning" aria-label="Personal briefing">
        <p>
          <strong>
            {pilot.preferences
              ? minutesLabel(dayPlan.availableToday)
              : 'Set availability'}
          </strong>{' '}
          {pilot.preferences
            ? 'available for focus today'
            : 'to estimate focus time'}{' '}
          · {brief.dueToday} {brief.dueToday === 1 ? 'task' : 'tasks'} due ·{' '}
          {brief.overdue} overdue
        </p>
        <p className="pilot-muted">
          {!pilot.preferences
            ? 'Start with Planning setup to confirm your availability.'
            : dayPlan.blocks[0]
              ? `First recommended action: ${dayPlan.blocks[0].block.title}. Review Plan my day before saving a time.`
              : 'No extra focus session fits today. Review your deadlines or adjust availability.'}
        </p>
        {brief.events
          .filter(
            (e) =>
              e.date === today && (e.kind === 'deadline' || e.kind === 'exam'),
          )
          .map((e) => (
            <p className="pilot-muted" key={e.id}>
              Today: {e.title}
              {e.time ? ` · ${e.time} IST` : ''}
            </p>
          ))}
      </section>
      <div className="pilot-summary" aria-label="Daily summary">
        <span>
          <strong>{brief.dueToday}</strong> due today
        </span>
        <span>
          <strong>{brief.overdue}</strong> overdue
        </span>
        <span>
          <strong>{minutesLabel(brief.weekly.minutes)}</strong> focused this
          week
        </span>
        <label>
          <input
            type="checkbox"
            checked={activeExam}
            disabled={disabled}
            onChange={(e) => {
              const examMode = e.target.checked;
              void save((s) => ({
                ...s,
                dailyPilot: {
                  ...pilotState(s),
                  examMode,
                  examOverride: examMode,
                  preferences: pilotState(s).preferences
                    ? {
                        ...preferencesFor(s),
                        examPriority: examMode ? 'always' : 'off',
                        postExamDate: examMode
                          ? ''
                          : preferencesFor(s).postExamDate,
                      }
                    : undefined,
                },
              }));
            }}
          />{' '}
          Exam mode
        </label>
      </div>
      <WeeklyPlanner
        state={state}
        disabled={disabled}
        save={save}
        onHub={onHub}
      />
      <div className="pilot-grid">
        <section className="pilot-card pilot-priorities">
          <div className="pilot-heading">
            <div>
              <p className="pilot-eyebrow">START HERE</p>
              <h2>Your next best steps</h2>
            </div>
            <button
              className="text-button"
              disabled={disabled}
              onClick={() =>
                onTask({
                  id: crypto.randomUUID(),
                  title: '',
                  subject: '',
                  due: today,
                  priority: 'medium',
                  done: false,
                })
              }
            >
              <Plus size={14} /> Add task
            </button>
          </div>
          <p className="pilot-muted">
            {brief.energy === 'low'
              ? 'Keep it light: two priorities, one small step at a time.'
              : activeExam
                ? 'Exam preparation gets extra weight alongside your deadlines.'
                : 'Deadlines, priorities, and postponed work shape this shortlist.'}
          </p>
          {brief.priorities.length ? (
            brief.priorities.map(({ task, reason }, i) => (
              <article className="pilot-priority" key={task.id}>
                <span className="pilot-number">0{i + 1}</span>
                <div>
                  <button
                    className="pilot-task-title"
                    disabled={disabled}
                    onClick={() => onTask(task)}
                  >
                    {task.title}
                  </button>
                  <p>{reason}</p>
                  <small>
                    {task.subject || 'Personal'} · due {task.due}
                  </small>
                  <div className="pilot-actions">
                    <button
                      className="text-button"
                      disabled={disabled || !!state.timer}
                      onClick={() => onFocus(task)}
                    >
                      <Play size={13} /> Focus
                    </button>
                    <button
                      className="text-button"
                      disabled={disabled}
                      onClick={() => onToggle(task.id)}
                    >
                      <Check size={13} /> Done
                    </button>
                    <button
                      className="text-button"
                      disabled={disabled}
                      onClick={() => onPostpone(task)}
                    >
                      Postpone
                    </button>
                  </div>
                </div>
              </article>
            ))
          ) : (
            <div className="pilot-empty">
              A clear starting point.
              <p>Add a task, or bring a study suggestion into your day.</p>
            </div>
          )}
          {!!state.timer && (
            <p className="pilot-muted">
              A focus timer is already open. Continue it in Today.
            </p>
          )}
          {brief.ranked.length > brief.priorities.length && (
            <p className="pilot-muted">
              {brief.ranked.length - brief.priorities.length} more open tasks in
              My tasks.
            </p>
          )}
        </section>
        <section className="pilot-card">
          <p className="pilot-eyebrow">YOUR STUDY COMPASS</p>
          <h2>What to study next</h2>
          <p className="pilot-muted">
            Based on exams, unfinished topics, roadmap goals, and recent
            sessions.
          </p>
          {brief.suggestions.map((s) => (
            <article className="pilot-suggestion" key={s.key}>
              <strong>{s.title}</strong>
              <p>{s.reason}</p>
              <button
                className="text-button"
                disabled={disabled}
                onClick={() =>
                  onTask({
                    id: crypto.randomUUID(),
                    title: s.title,
                    subject: s.subject,
                    due: s.due,
                    priority: activeExam ? 'high' : 'medium',
                    done: false,
                  })
                }
              >
                Add to my tasks <ArrowRight size={13} />
              </button>
            </article>
          ))}
          {!brief.suggestions.length && (
            <div className="pilot-empty">
              Make your compass personal.
              <p>
                Add syllabus topics, exam dates, or coding / AI–ML goals in
                Study hub. Recommendations will follow your real progress.
              </p>
              <button className="text-button" onClick={() => onHub('subjects')}>
                Open Study hub <ArrowRight size={14} />
              </button>
            </div>
          )}
        </section>
        <section className="pilot-card">
          <p className="pilot-eyebrow">ON THE HORIZON</p>
          <h2>The next seven days</h2>
          {brief.events.length ? (
            brief.events.slice(0, 6).map((e) => (
              <button
                className="pilot-event"
                key={e.id}
                onClick={() => onPlan(e.date < today ? today : e.date)}
              >
                <span>
                  <strong>{e.title}</strong>
                  <small>
                    {e.kind} {e.time && `· ${e.time} IST`}
                  </small>
                </span>
                <time>{e.date}</time>
              </button>
            ))
          ) : (
            <p className="pilot-muted">
              No upcoming academic events. Add classes, exams, and deadlines in
              Calendar.
            </p>
          )}
          <button className="text-button" onClick={() => onHub('calendar')}>
            Open calendar <ArrowRight size={14} />
          </button>
        </section>
        <section className="pilot-card">
          <p className="pilot-eyebrow">PLAN WITH YOUR ENERGY</p>
          <h2>A quick check-in</h2>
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
            <label className="pilot-field">
              Today’s energy
              <select
                value={energy}
                onChange={(e) => setEnergy(e.target.value as typeof energy)}
                disabled={disabled}
              >
                <option value="low">Low · keep it gentle</option>
                <option value="steady">Steady · a balanced day</option>
                <option value="high">High · ready to focus</option>
              </select>
            </label>
            <label className="pilot-field">
              A note for yourself
              <textarea
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="What would make today feel worthwhile?"
                disabled={disabled}
              />
            </label>
            <button className="primary" disabled={disabled}>
              Save check-in
            </button>
          </form>
        </section>
      </div>
      <section className="pilot-review pilot-card">
        <div>
          <p className="pilot-eyebrow">A ROLLING SEVEN-DAY REVIEW</p>
          <h2>Small steps add up.</h2>
          <p className="pilot-muted">
            {brief.weekly.completed} completed · {brief.weekly.postponed}{' '}
            postponements · {brief.weekly.activeDays} days with focus sessions
          </p>
          <p className="pilot-muted">
            {brief.overdue
              ? `${brief.overdue} overdue tasks need a decision: finish, reschedule, or edit the scope.`
              : 'Your deadlines have breathing room. Keep your next step realistic.'}
          </p>
        </div>
        <button className="text-button" onClick={() => onHub('reports')}>
          View insights <ArrowRight size={14} />
        </button>
      </section>
      <div className="pilot-actions">
        <button className="text-button" onClick={onTasks}>
          View all tasks <ArrowRight size={14} />
        </button>
      </div>
      {!!pilot.history.length && (
        <details className="pilot-card" style={{ marginTop: 20 }}>
          <summary>Recent adjustments</summary>
          {pilot.history
            .slice(-10)
            .reverse()
            .map((h, i) => (
              <p className="pilot-muted" key={i}>
                {h.date} · {h.title} · {h.action}
                {h.action === 'postponed' ? ` from ${h.from} to ${h.to}` : ''}
              </p>
            ))}
        </details>
      )}
      <InstallGrove />
      <footer className="pilot-foot">
        Suggestions use your saved Grove data and transparent planning rules.
        Google Calendar, LeetCode, and external AI connections are planned, not
        connected.
      </footer>
    </section>
  );
}
