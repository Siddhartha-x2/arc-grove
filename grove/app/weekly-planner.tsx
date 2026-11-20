'use client';
import { useState } from 'react';
import {
  type PlannerState,
  clockTimeLabel,
  formatDate,
  minutesLabel,
} from '@/lib/planner';
import { pilotState } from '@/lib/daily-pilot';
import {
  acceptWeek,
  generateWeek,
  preferencesFor,
  type LearningGoal,
  type PlanningPreferences,
  type WeekProposal,
} from '@/lib/weekly-planner';
import { validPlanningPreferences } from '@/lib/validation';

const DAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];
const time = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const parse = (text: string) =>
  /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(text)
    ? Number(text.slice(0, 2)) * 60 + Number(text.slice(3))
    : NaN;
const presets = (): LearningGoal[] => [
  ...['Java', 'COA', 'DSGT', 'DBMS'].map((subject) => ({
    id: crypto.randomUUID(),
    title: `Revise ${subject}`,
    subject,
    category: 'college' as const,
    weeklySessions: 2,
  })),
  {
    id: crypto.randomUUID(),
    title: 'DSA and competitive programming',
    subject: 'Coding',
    category: 'dsa',
    weeklySessions: 3,
  },
  {
    id: crypto.randomUUID(),
    title: 'Python and AI/ML learning',
    subject: 'Python',
    category: 'ai',
    weeklySessions: 3,
  },
  {
    id: crypto.randomUUID(),
    title: 'Software project practice',
    subject: 'Projects',
    category: 'projects',
    weeklySessions: 2,
  },
  {
    id: crypto.randomUUID(),
    title: 'Internship preparation',
    subject: 'Career',
    category: 'projects',
    weeklySessions: 1,
  },
];
type Props = {
  state: PlannerState;
  disabled: boolean;
  initialDays?: 1 | 7;
  initialSetup?: boolean;
  save: (
    update: (s: PlannerState) => PlannerState,
    message?: string,
  ) => Promise<boolean>;
  onHub: (section: string) => void;
};
export default function WeeklyPlanner({
  state,
  disabled,
  save,
  onHub,
  initialDays,
  initialSetup,
}: Props) {
  const [settings, setSettings] = useState<PlanningPreferences>(() =>
    structuredClone(preferencesFor(state)),
  );
  const [setup, setSetup] = useState(
    initialSetup || !pilotState(state).preferences,
  );
  const [preview, setPreview] = useState<WeekProposal | null>(() =>
      initialDays && pilotState(state).preferences
        ? generateWeek(state, Date.now(), initialDays)
        : null,
    ),
    [selected, setSelected] = useState<string[]>(
      () => preview?.blocks.map((b) => b.id) || [],
    ),
    [move, setMove] = useState(false),
    [error, setError] = useState('');
  const preference = <K extends keyof PlanningPreferences>(
    key: K,
    value: PlanningPreferences[K],
  ) => setSettings((s) => ({ ...s, [key]: value }));
  const goal = (id: string, update: Partial<LearningGoal>) =>
    preference(
      'goals',
      settings.goals.map((g) => (g.id === id ? { ...g, ...update } : g)),
    );
  const generate = (days: 1 | 7) => {
    setError('');
    if (!pilotState(state).preferences) {
      setSetup(true);
      setError('Review and save your availability first.');
      return;
    }
    const result = generateWeek(state, Date.now(), days);
    setPreview(result);
    setSelected(result.blocks.map((b) => b.id));
    setMove(false);
  };
  const store = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    if (!validPlanningPreferences(settings)) {
      setError(
        'Check your time windows, unique goal names and session limits.',
      );
      return;
    }
    const okay = await save((s) => {
      const p = pilotState(s);
      // Adding a college goal creates its subject only after the setup is approved.
      for (const g of settings.goals.filter(
        (g) => g.category === 'college' && g.subject.trim(),
      )) {
        if (
          !s.academy.subjects.some(
            (subject) =>
              subject.name.trim().toLowerCase() ===
              g.subject.trim().toLowerCase(),
          )
        )
          s.academy.subjects.push({
            id: crypto.randomUUID(),
            name: g.subject.trim(),
            code: '',
            semester: s.academy.profile.semester,
            credits: 0,
            color: 2,
            topics: [],
          });
      }
      return {
        ...s,
        dailyPilot: {
          ...p,
          examMode: false,
          examOverride: undefined,
          preferences: structuredClone(settings),
        },
      };
    }, 'Planning preferences saved. Generate a preview when you are ready.');
    if (okay) {
      setSetup(false);
      setPreview(null);
    }
  };
  return (
    <section
      className="pilot-week pilot-card"
      aria-label="Adaptive weekly planner"
    >
      <div className="pilot-heading">
        <div>
          <p className="pilot-eyebrow">YOUR NEXT SEVEN DAYS · IST</p>
          <h2>A plan with room to change.</h2>
        </div>
        <button
          className="text-button"
          disabled={disabled}
          onClick={() => {
            setSettings(structuredClone(preferencesFor(state)));
            setSetup((s) => !s);
          }}
        >
          Planning setup
        </button>
      </div>
      <p className="pilot-muted">
        Recommendations fit around your saved clock and academic events. Nothing
        changes until you review and save.
      </p>
      <div className="pilot-actions">
        <button
          className="primary"
          disabled={disabled}
          onClick={() => generate(1)}
        >
          Plan my day
        </button>
        <button
          className="text-button"
          disabled={disabled}
          onClick={() => generate(7)}
        >
          Plan next 7 days
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {setup && (
        <form className="pilot-setup" onSubmit={store}>
          <h3>1. When can you study?</h3>
          <p className="pilot-muted">
            Suggested starting windows below. Edit or disable them to match your
            week. All times are IST.
          </p>
          <div className="pilot-availability">
            {DAYS.map((day, weekday) => {
              const slot = settings.availability.find(
                (a) => a.weekday === weekday,
              );
              const update = (field: 'start' | 'end', value: number) =>
                preference(
                  'availability',
                  settings.availability.map((a) =>
                    a.weekday === weekday ? { ...a, [field]: value } : a,
                  ),
                );
              return (
                <div key={day}>
                  <label>
                    <input
                      type="checkbox"
                      checked={!!slot}
                      onChange={(e) =>
                        preference(
                          'availability',
                          e.target.checked
                            ? [
                                ...settings.availability,
                                { weekday, start: 1080, end: 1200 },
                              ]
                            : settings.availability.filter(
                                (a) => a.weekday !== weekday,
                              ),
                        )
                      }
                    />
                    {day}
                  </label>
                  {slot && (
                    <>
                      <input
                        aria-label={`${day} start`}
                        type="time"
                        required
                        value={
                          Number.isFinite(slot.start) ? time(slot.start) : ''
                        }
                        onChange={(e) => update('start', parse(e.target.value))}
                      />
                      <span>to</span>
                      <input
                        aria-label={`${day} end`}
                        type="text"
                        placeholder="20:00"
                        required
                        defaultValue={
                          Number.isFinite(slot.end) ? time(slot.end) : ''
                        }
                        onBlur={(e) => update('end', parse(e.target.value))}
                      />
                    </>
                  )}
                </div>
              );
            })}
          </div>
          <div className="pilot-setting-grid">
            <label className="pilot-field">
              Focus session
              <select
                value={settings.sessionMinutes}
                onChange={(e) =>
                  preference('sessionMinutes', Number(e.target.value))
                }
              >
                {[15, 25, 45, 60, 90, 120].map((n) => (
                  <option key={n} value={n}>
                    {n} minutes
                  </option>
                ))}
              </select>
            </label>
            <label className="pilot-field">
              Break between sessions
              <select
                value={settings.breakMinutes}
                onChange={(e) =>
                  preference('breakMinutes', Number(e.target.value))
                }
              >
                {[0, 5, 10, 15, 20, 30].map((n) => (
                  <option key={n} value={n}>
                    {n} minutes
                  </option>
                ))}
              </select>
            </label>
            <label className="pilot-field">
              Daily study limit (minutes)
              <input
                type="number"
                min={15}
                max={480}
                required
                value={settings.dailyLimitMinutes}
                onChange={(e) =>
                  preference('dailyLimitMinutes', Number(e.target.value))
                }
              />
            </label>
          </div>
          <h3>2. Your season of learning</h3>
          <div className="pilot-setting-grid">
            <label className="pilot-field">
              Exam priority
              <select
                value={settings.examPriority}
                onChange={(e) =>
                  preference(
                    'examPriority',
                    e.target.value as PlanningPreferences['examPriority'],
                  )
                }
              >
                <option value="november">
                  Recorded November exams (default)
                </option>
                <option value="always">
                  Always prioritize exam preparation
                </option>
                <option value="off">Balanced learning</option>
              </select>
            </label>
            <label className="pilot-field">
              Post-exam learning begins
              <input
                type="date"
                value={settings.postExamDate}
                onChange={(e) => preference('postExamDate', e.target.value)}
              />
            </label>
          </div>
          <p className="pilot-muted">
            After your post-exam date, the same weekly goals use balanced
            priority. You can edit their frequencies below. Urgent deadlines
            stay ahead of elective learning.
          </p>
          <h3>3. What would you like to work on?</h3>
          <p className="pilot-muted">
            These are weekly planning goals, not a second task list. Accepted
            recommendations become ordinary Grove tasks. College subjects are
            added to Planner → Subjects when you save setup.
          </p>
          {!settings.goals.length && (
            <button
              className="text-button"
              type="button"
              onClick={() => preference('goals', presets())}
            >
              Use college, DSA, Python/AI and career starting goals
            </button>
          )}
          <div className="pilot-learning-goals">
            {settings.goals.map((g) => (
              <fieldset key={g.id}>
                <legend>Learning goal</legend>
                <label className="pilot-field">
                  Goal
                  <input
                    required
                    maxLength={100}
                    value={g.title}
                    onChange={(e) => goal(g.id, { title: e.target.value })}
                  />
                </label>
                <label className="pilot-field">
                  Subject or area
                  <input
                    maxLength={60}
                    value={g.subject}
                    onChange={(e) => goal(g.id, { subject: e.target.value })}
                  />
                </label>
                <label className="pilot-field">
                  Track
                  <select
                    value={g.category}
                    onChange={(e) =>
                      goal(g.id, {
                        category: e.target.value as LearningGoal['category'],
                      })
                    }
                  >
                    <option value="college">College</option>
                    <option value="dsa">DSA / competitive programming</option>
                    <option value="ai">Python / AI–ML</option>
                    <option value="projects">Projects / internships</option>
                  </select>
                </label>
                <label className="pilot-field">
                  Sessions per week
                  <input
                    type="number"
                    min={1}
                    max={7}
                    required
                    value={g.weeklySessions}
                    onChange={(e) =>
                      goal(g.id, { weeklySessions: Number(e.target.value) })
                    }
                  />
                </label>
                <button
                  className="text-button"
                  type="button"
                  aria-label={`Remove ${g.title || 'goal'}`}
                  onClick={() =>
                    preference(
                      'goals',
                      settings.goals.filter((x) => x.id !== g.id),
                    )
                  }
                >
                  Remove
                </button>
              </fieldset>
            ))}
          </div>
          <div className="pilot-actions">
            <button
              className="text-button"
              type="button"
              onClick={() =>
                preference('goals', [
                  ...settings.goals,
                  {
                    id: crypto.randomUUID(),
                    title: '',
                    subject: '',
                    category: 'college',
                    weeklySessions: 2,
                  },
                ])
              }
              disabled={settings.goals.length >= 30}
            >
              Add learning goal
            </button>
            <button
              className="text-button"
              type="button"
              onClick={() => onHub('calendar')}
            >
              Edit academic deadlines in Calendar
            </button>
            <button className="primary" disabled={disabled}>
              Save planning setup
            </button>
          </div>
        </form>
      )}
      {preview && (
        <div className="pilot-plan-preview">
          <h3>Review your recommendations</h3>
          <p className="pilot-muted">
            One focus session per existing task. A session does not mean the
            task is completed. Overdue work keeps its original deadline unless
            you explicitly choose to move it.
          </p>
          {preview.days.map((date) => (
            <details
              key={date}
              className="pilot-preview-day"
              open={date === preview.days[0]}
            >
              <summary>
                {formatDate(date, {
                  weekday: 'short',
                  day: 'numeric',
                  month: 'short',
                })}
                <small>
                  {preview.blocks.filter((b) => b.date === date).length}{' '}
                  sessions ·{' '}
                  {minutesLabel(
                    preview.blocks
                      .filter((b) => b.date === date)
                      .reduce((n, b) => n + (b.block.e - b.block.s) * 60, 0),
                  )}
                </small>
              </summary>
              {preview.blocks
                .filter((b) => b.date === date)
                .map((row) => (
                  <label className="pilot-proposed-block" key={row.id}>
                    <input
                      type="checkbox"
                      aria-label={`Select ${row.block.title} on ${date}`}
                      checked={selected.includes(row.id)}
                      onChange={(e) =>
                        setSelected((ids) =>
                          e.target.checked
                            ? [...ids, row.id]
                            : ids.filter((id) => id !== row.id),
                        )
                      }
                    />
                    <span>
                      <strong>{row.block.title}</strong>
                      <small>
                        {clockTimeLabel(row.block.s)}–
                        {clockTimeLabel(row.block.e)} ·{' '}
                        {minutesLabel((row.block.e - row.block.s) * 60)}
                        {row.createTask ? ' · creates a task' : ''}
                      </small>
                      <small>{row.reason}</small>
                      {row.late && (
                        <small className="pilot-late">
                          Scheduled after the deadline
                        </small>
                      )}
                    </span>
                  </label>
                ))}
              {!preview.blocks.some((b) => b.date === date) && (
                <p className="pilot-muted">
                  No additional sessions recommended. Existing plans, goal
                  targets, or available capacity may already cover this day.
                </p>
              )}
            </details>
          ))}
          {!!preview.unscheduled.length && (
            <details>
              <summary>
                {preview.unscheduled.length} recommendations could not fit
              </summary>
              {preview.unscheduled.map((b, i) => (
                <p className="pilot-muted" key={i}>
                  {b.title}: {b.reason}
                </p>
              ))}
            </details>
          )}
          {!!preview.blocks.length && (
            <>
              <label className="pilot-move">
                <input
                  type="checkbox"
                  checked={move}
                  onChange={(e) => setMove(e.target.checked)}
                />
                Also move overdue task due dates to their selected session dates
              </label>
              <div className="pilot-actions">
                <button
                  className="primary"
                  disabled={disabled || !selected.length}
                  onClick={async () => {
                    setError('');
                    let problem = '';
                    const okay = await save((s) => {
                      try {
                        return acceptWeek(
                          s,
                          preview,
                          selected,
                          move,
                          Date.now(),
                        );
                      } catch (e) {
                        problem =
                          e instanceof Error
                            ? e.message
                            : 'Could not save recommendations.';
                        throw e;
                      }
                    }, 'Selected sessions saved to your Grove clock.');
                    if (okay) setPreview(null);
                    else if (problem) setError(problem);
                  }}
                >
                  Save selected sessions ({selected.length})
                </button>
                <button
                  className="text-button"
                  onClick={() => setPreview(null)}
                  disabled={disabled}
                >
                  Discard preview
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
