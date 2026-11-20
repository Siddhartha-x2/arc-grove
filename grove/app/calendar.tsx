'use client';
import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  Clock3,
  CheckCheck,
} from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Checkbox } from '@/components/ui/checkbox';
import {
  calendarDates,
  moveCalendar,
  dayAgenda,
  type CalendarView,
} from '@/lib/agenda';
import {
  formatDate,
  minutesLabel,
  timeLabel,
  COLORS,
  type PlannerState,
  type Task,
  type Session,
} from '@/lib/planner';
import type { AcademicEvent, StudyGoal } from '@/lib/academy';

type Props = {
  state: PlannerState;
  today: string;
  disabled: boolean;
  date: string;
  onDate: (date: string) => void;
  onPlan: (date: string) => void;
  onTask: (task: Task) => void;
  onNewTask: (date: string) => void;
  onToggleTask: (id: string) => void;
  onEvent: (event: AcademicEvent) => void;
  onNewEvent: (date: string) => void;
  onRemoveEvent: (event: AcademicEvent) => void;
  onGoal: (goal: StudyGoal) => void;
  onNewGoal: (date: string) => void;
  onSession: (session: Session) => void;
};
export default function Calendar({
  state,
  today,
  disabled,
  date,
  onDate,
  onPlan,
  onTask,
  onNewTask,
  onToggleTask,
  onEvent,
  onNewEvent,
  onRemoveEvent,
  onGoal,
  onNewGoal,
  onSession,
}: Props) {
  const [view, setView] = useState<CalendarView>('week');
  const days = useMemo(
    () => calendarDates(date, view).map((d) => dayAgenda(state, d)),
    [date, view, state],
  );
  const selected = useMemo(() => dayAgenda(state, date), [date, state]);
  const caption =
    view === 'month'
      ? formatDate(date, { month: 'long', year: 'numeric' })
      : `${formatDate(days[0].date, { day: 'numeric', month: 'short' })} – ${formatDate(days[6].date, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  return (
    <section className="unified-calendar" aria-label="Study calendar">
      <div className="hub-toolbar">
        <div>
          <h2>A place for every plan.</h2>
          <p>Clock plans, tasks, exams and goals · all times in IST.</p>
        </div>
        <div className="hub-controls">
          <Tabs value={view} onValueChange={(v) => setView(v as CalendarView)}>
            <TabsList aria-label="Calendar view">
              <TabsTrigger value="week">Week</TabsTrigger>
              <TabsTrigger value="month">Month</TabsTrigger>
            </TabsList>
          </Tabs>
          <button
            className="primary"
            disabled={disabled}
            onClick={() => onNewEvent(date)}
          >
            <Plus size={16} />
            Add event
          </button>
        </div>
      </div>
      <div className="calendar-toolbar">
        <div className="hub-controls">
          <button
            className="icon-button"
            aria-label={`Previous ${view}`}
            onClick={() => onDate(moveCalendar(date, view, -1))}
          >
            <ChevronLeft size={18} />
          </button>
          <h3>{caption}</h3>
          <button
            className="icon-button"
            aria-label={`Next ${view}`}
            onClick={() => onDate(moveCalendar(date, view, 1))}
          >
            <ChevronRight size={18} />
          </button>
        </div>
        <button className="secondary" onClick={() => onDate(today)}>
          Today
        </button>
      </div>
      <p className="calendar-scroll-hint">Swipe sideways to see every day.</p>
      <div className={`calendar-layout calendar-${view}`}>
        <div className="calendar-board">
          <div className="calendar-weekdays" aria-hidden="true">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
              <span key={d}>{d}</span>
            ))}
          </div>
          <div className="calendar-cells">
            {days.map((day) => {
              const entries = [
                ...day.events.map((e) => ({
                  key: `e:${e.id}`,
                  label: e.title,
                  kind: e.kind === 'exam' ? 'exam' : 'event',
                })),
                ...day.tasks
                  .filter((t) => !t.done)
                  .map((t) => ({
                    key: `t:${t.id}`,
                    label: t.title,
                    kind: 'task',
                  })),
                ...day.goals
                  .filter((g) => g.current < g.target)
                  .map((g) => ({
                    key: `g:${g.id}`,
                    label: g.title,
                    kind: 'goal',
                  })),
              ];
              return (
                <button
                  key={day.date}
                  className={`calendar-cell ${day.date === date ? 'selected' : ''} ${day.date === today ? 'is-today' : ''} ${view === 'month' && day.date.slice(0, 7) !== date.slice(0, 7) ? 'other-month' : ''}`}
                  aria-pressed={day.date === date}
                  aria-label={`${formatDate(day.date)}, ${day.openTasks} open tasks, ${day.openGoals} goals, ${day.events.length} events, ${day.plannedMinutes} study minutes planned`}
                  onClick={() => onDate(day.date)}
                >
                  <span className="calendar-day-number">
                    <small>{formatDate(day.date, { weekday: 'short' })}</small>
                    <strong>{Number(day.date.slice(-2))}</strong>
                    {day.date === today && <i />}
                  </span>
                  <span className="calendar-day-content">
                    {entries.slice(0, view === 'week' ? 4 : 2).map((e) => (
                      <span key={e.key} className={`calendar-entry ${e.kind}`}>
                        {e.label}
                      </span>
                    ))}
                    {entries.length > (view === 'week' ? 4 : 2) && (
                      <span className="calendar-more">
                        +{entries.length - (view === 'week' ? 4 : 2)} more
                      </span>
                    )}
                  </span>
                  {view === 'week' && (
                    <span className="calendar-study-time">
                      <Clock3 size={12} />
                      {minutesLabel(day.plannedMinutes)} planned
                      {day.studiedMinutes > 0 && (
                        <small>
                          {minutesLabel(day.studiedMinutes)} studied
                        </small>
                      )}
                    </span>
                  )}
                  {view === 'month' && day.studiedMinutes > 0 && (
                    <span className="calendar-more">
                      {minutesLabel(day.studiedMinutes)} studied
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <div className="calendar-legend">
            <span className="task">Tasks</span>
            <span className="goal">Goals</span>
            <span className="exam">Exams</span>
            <span className="event">Events</span>
          </div>
        </div>
        <aside className="calendar-agenda" aria-label="Selected day agenda">
          <div className="calendar-agenda-title">
            <div>
              <p>{date === today ? 'TODAY' : 'DAY PLAN'}</p>
              <h3>
                {formatDate(date, {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'short',
                })}
              </h3>
            </div>
            <button
              className="icon-button"
              title="Open this day’s clock"
              aria-label="Open selected day clock plan"
              onClick={() => onPlan(date)}
            >
              <ArrowUpRight size={19} />
            </button>
          </div>
          <div className="calendar-summary">
            <span>
              <strong>{minutesLabel(selected.plannedMinutes)}</strong>planned
              study
            </span>
            <span>
              <strong>{minutesLabel(selected.studiedMinutes)}</strong>completed
            </span>
          </div>
          <div className="calendar-agenda-section">
            <div className="calendar-section-heading">
              <h4>
                Tasks <span>{selected.openTasks}</span>
              </h4>
              <button
                className="text-button"
                disabled={disabled}
                onClick={() => onNewTask(date)}
              >
                <Plus size={14} />
                Task
              </button>
            </div>
            {selected.tasks.map((t) => (
              <div
                className={`calendar-task ${t.done ? 'done' : ''}`}
                key={t.id}
              >
                <Checkbox
                  aria-label={`Mark ${t.title} ${t.done ? 'incomplete' : 'complete'}`}
                  checked={t.done}
                  disabled={disabled}
                  onCheckedChange={() => onToggleTask(t.id)}
                />
                <button disabled={disabled} onClick={() => onTask(t)}>
                  <strong>{t.title}</strong>
                  <small>{t.subject || t.priority + ' priority'}</small>
                </button>
              </div>
            ))}
            {!selected.tasks.length && (
              <p className="calendar-empty">No tasks due on this day.</p>
            )}
          </div>
          <div className="calendar-agenda-section">
            <div className="calendar-section-heading">
              <h4>Events & exams</h4>
            </div>
            {selected.events.map((e) => (
              <div className="calendar-event-row" key={e.id}>
                <button
                  className="calendar-agenda-item"
                  disabled={disabled}
                  onClick={() => onEvent(e)}
                >
                  <span
                    className={`calendar-item-type ${e.kind === 'exam' ? 'exam' : 'event'}`}
                  >
                    {e.kind}
                  </span>
                  <strong>{e.title}</strong>
                  <small>
                    {e.time || 'All day'}
                    {e.location && ` · ${e.location}`}
                  </small>
                </button>
                <button
                  className="icon-button"
                  aria-label={`Delete ${e.title}`}
                  disabled={disabled}
                  onClick={() => onRemoveEvent(e)}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
            {!selected.events.length && (
              <p className="calendar-empty">No events scheduled.</p>
            )}
          </div>
          <div className="calendar-agenda-section">
            <div className="calendar-section-heading">
              <h4>Goals due</h4>
              <button
                className="text-button"
                disabled={disabled}
                onClick={() => onNewGoal(date)}
              >
                <Plus size={14} />
                Goal
              </button>
            </div>
            {selected.goals.map((g) => (
              <button
                className="calendar-agenda-item"
                key={g.id}
                disabled={disabled}
                onClick={() => onGoal(g)}
              >
                <strong>
                  {g.current >= g.target && <CheckCheck size={14} />}
                  {g.title}
                </strong>
                <small>
                  {g.current} / {g.target} {g.unit}
                </small>
              </button>
            ))}
            {!selected.goals.length && (
              <p className="calendar-empty">No goals due.</p>
            )}
          </div>
          <div className="calendar-agenda-section">
            <div className="calendar-section-heading">
              <h4>Clock schedule</h4>
              <button className="text-button" onClick={() => onPlan(date)}>
                Edit <ArrowUpRight size={14} />
              </button>
            </div>
            {selected.blocks
              .filter((b) => [2, 9, 5].includes(b.color))
              .map((b) => (
                <button
                  className="calendar-block"
                  key={b.id}
                  onClick={() => onPlan(date)}
                  style={{ borderLeftColor: COLORS[b.color].line }}
                >
                  <small>
                    {timeLabel(b.s)} – {timeLabel(b.e)}
                  </small>
                  <strong>{b.title}</strong>
                </button>
              ))}
            {!selected.blocks.some((b) => [2, 9, 5].includes(b.color)) && (
              <p className="calendar-empty">
                Open the clock to plan some study time.
              </p>
            )}
          </div>
          {selected.sessions.length > 0 && (
            <div className="calendar-agenda-section">
              <div className="calendar-section-heading">
                <h4>Recorded sessions</h4>
              </div>
              {selected.sessions.map((s) => (
                <button
                  className="calendar-agenda-item"
                  key={s.id}
                  onClick={() => onSession(s)}
                  disabled={disabled}
                >
                  <strong>{s.task || 'Focus session'}</strong>
                  <small>{minutesLabel(s.minutes)} studied</small>
                </button>
              ))}
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
