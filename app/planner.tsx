'use client';
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
} from 'react';
import Link from 'next/link';
import {
  Sprout,
  Sun,
  CheckCheck,
  CalendarDays,
  ChartNoAxesColumnIncreasing,
  Plus,
  Bell,
  BellRing,
  ArrowUpRight,
  Play,
  Pause,
  RotateCcw,
  Timer as TimerIcon,
  Leaf,
  CloudCheck,
  LoaderCircle,
  ChevronLeft,
  ChevronRight,
  Pencil,
  Trash2,
  X,
  Maximize2,
  Minimize2,
  Search,
  Flag,
  BookOpen,
  Check,
  NotebookPen,
  Target,
} from 'lucide-react';
import {
  SidebarProvider,
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { Progress } from '@/components/ui/progress';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogAction,
  AlertDialogCancel,
} from '@/components/ui/alert-dialog';
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from '@/components/ui/select';
import ScheduleClock from './clock';
import StudyHub from './study-hub';
import DailyPilot from './daily-pilot';
import { togglePilotTask } from '@/lib/daily-pilot';
import {
  startTaskFocus,
  taskOrder,
  filterTasks,
  moveTaskToNextDay,
} from '@/lib/agenda';
import AccountMenu from './account-menu';
import { applyTheme } from '@/lib/theme';
import {
  initialState,
  remainingSeconds,
  completeSession,
  dateIST,
  formatDate,
  timeLabel,
  clockTimeLabel,
  hourIST,
  shiftDate,
  minutesLabel,
  blocksFor,
  blockError,
  COLORS,
  DEFAULTS,
  type Block,
  type Task,
  type PlannerState,
  type Routine,
  type Timer,
} from '@/lib/planner';

type View = 'today' | 'tasks' | 'calendar' | 'insights' | 'hub' | 'pilot';
// Preview only: these blocks are never part of PlannerState until "Use this plan".
const EXAMPLE_DAY: Block[] = [
  { id: 'example-sleep', title: 'Sleep', s: 0, e: 7, color: 0 },
  { id: 'example-morning', title: 'Morning Routine', s: 7, e: 8, color: 6 },
  { id: 'example-focus', title: 'Focus Session', s: 9, e: 11, color: 2 },
  { id: 'example-break', title: 'Break', s: 13, e: 14, color: 4 },
  { id: 'example-free', title: 'Free Time', s: 17, e: 18, color: 3 },
  { id: 'example-evening', title: 'Evening Study', s: 19, e: 21, color: 9 },
];
const NAV = [
  { id: 'pilot', label: 'DailyPilot', icon: Sprout },
  { id: 'today', label: 'Today', icon: Sun },
  { id: 'tasks', label: 'My tasks', icon: CheckCheck },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
  { id: 'hub', label: 'Study hub', icon: BookOpen },
  { id: 'insights', label: 'Insights', icon: ChartNoAxesColumnIncreasing },
] as const;
function Pick({
  value,
  onChange,
  options,
  label,
  disabled = false,
}: {
  value: string;
  onChange: (v: string) => void;
  options: { value: string; label: string }[];
  label: string;
  disabled?: boolean;
}) {
  return (
    <Select
      value={value}
      onValueChange={(v) => v !== null && onChange(v)}
      items={options}
      disabled={disabled}
    >
      <SelectTrigger aria-label={label} className="picker">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
function Navigation({
  view,
  setView,
}: {
  view: View;
  setView: (v: View) => void;
}) {
  const { setOpenMobile } = useSidebar();
  return (
    <nav className="main-nav">
      {NAV.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          className={view === id ? 'active' : ''}
          onClick={() => {
            setView(id);
            setOpenMobile(false);
          }}
          aria-current={view === id ? 'page' : undefined}
        >
          <Icon size={18} />
          <span className="nav-text">{label}</span>
          {view === id && <span className="nav-dot" />}
        </button>
      ))}
    </nav>
  );
}
export default function Planner({
  account,
}: {
  account: { name: string; email: string };
}) {
  const [state, setState] = useState<PlannerState>(() => initialState(true));
  const [exampleDate, setExampleDate] = useState<string | null>(null);
  const displayName = state.academy.profile.name.trim() || account.name;
  const firstName = displayName.split(/\s+/)[0];
  const stateRef = useRef(state);
  const revision = useRef(0);
  const lock = useRef(false);
  const loading = useRef(false);
  const [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  useLayoutEffect(() => {
    if (ready) applyTheme(state.theme || 'grove');
  }, [ready, state.theme]);
  const [now, setNow] = useState(0),
    [date, setDate] = useState(''),
    [view, setView] = useState<View>('today'),
    [fullDay, setFullDay] = useState(false),
    [zen, setZen] = useState(false);
  const [taskEditor, setTaskEditor] = useState<Task | null>(null),
    [blockEditor, setBlockEditor] = useState<Block | null>(null),
    [scope, setScope] = useState('day'),
    [formError, setFormError] = useState('');
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    action: () => void;
  } | null>(null);
  const [filter, setFilter] = useState('open'),
    [query, setQuery] = useState(''),
    [subject, setSubject] = useState('all'),
    [taskWhen, setTaskWhen] = useState('all'),
    [hubSection, setHubSection] = useState('subjects');
  const [timerMode, setTimerMode] = useState<Timer['mode']>('focus'),
    [focusTask, setFocusTask] = useState(''),
    [focusSubject, setFocusSubject] = useState(''),
    [focusTopic, setFocusTopic] = useState('');
  const [alerts, setAlerts] = useState(false),
    [notes, setNotes] = useState(''),
    [settings, setSettings] = useState(false),
    [goalDraft, setGoalDraft] = useState(120),
    [focusDraft, setFocusDraft] = useState(25),
    [focusSubjectDraft, setFocusSubjectDraft] = useState(''),
    [focusTopicDraft, setFocusTopicDraft] = useState('');
  const alerted = useRef(new Set<string>()),
    completeLock = useRef(false);
  const tell = useCallback((text: string) => setMessage(text), []);
  const load = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    setError('');
    setReady(false);
    try {
      const response = await fetch('/api/planner', { cache: 'no-store' });
      const data = (await response.json()) as {
        state: PlannerState;
        revision: number;
        showExample?: boolean;
        error: string;
      };
      if (!response.ok) throw new Error(data.error);
      stateRef.current = data.state;
      setState(data.state);
      setExampleDate(data.showExample ? dateIST() : null);
      if (data.showExample) setFullDay(true);
      revision.current = data.revision;
      setNotes(data.state.notes);
      setTimerMode(data.state.timer?.mode || 'focus');
      setFocusTask(data.state.timer?.task || '');
      setFocusSubject(data.state.timer?.subjectId || '');
      setFocusTopic(data.state.timer?.topicId || '');
      setReady(true);
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : 'Your planner could not load. Please try again.',
      );
    } finally {
      loading.current = false;
    }
  }, []);
  useEffect(() => {
    queueMicrotask(() => {
      if (new URLSearchParams(window.location.search).get('pilot') === '1')
        setView('pilot');
      setNow(Date.now());
      setDate(dateIST());
      void load();
      try {
        setAlerts(
          localStorage.getItem('grove-alerts') === 'on' &&
            'Notification' in window &&
            Notification.permission === 'granted',
        );
      } catch {}
    });
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [load]);
  useEffect(() => {
    if (!message) return;
    const id = setTimeout(() => setMessage(''), 6000);
    return () => clearTimeout(id);
  }, [message]);
  const save = useCallback(
    async (update: (s: PlannerState) => PlannerState, success?: string) => {
      if (lock.current || !ready) return false;
      lock.current = true;
      setBusy(true);
      setError('');
      const before = stateRef.current;
      try {
        const next = update(structuredClone(before));
        stateRef.current = next;
        setState(next);
        const response = await fetch('/api/planner', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ state: next, revision: revision.current }),
        });
        const data = (await response.json()) as {
          state: PlannerState;
          revision: number;
          error: string;
        };
        if (!response.ok) throw new Error(data.error);
        revision.current = data.revision;
        if (
          Object.values(next.days).some((blocks) => blocks.length > 0) ||
          Object.values(next.routines).some((blocks) => blocks.length > 0)
        )
          setExampleDate(null);
        if (success) tell(success);
        return true;
      } catch (e) {
        stateRef.current = before;
        setState(before);
        setError(
          e instanceof Error ? e.message : 'Could not save. Please try again.',
        );
        tell(
          e instanceof Error ? e.message : 'Could not save. Please try again.',
        );
        return false;
      } finally {
        lock.current = false;
        setBusy(false);
      }
    },
    [ready, tell],
  );
  const today = now ? dateIST(now) : '',
    selected = date || today,
    realBlocks = blocksFor(state, selected),
    showExample = ready && exampleDate === selected && realBlocks.length === 0,
    blocks = showExample ? EXAMPLE_DAY : realBlocks,
    h = hourIST(now),
    live = selected === today;
  const current = realBlocks.find((b) => h >= b.s && h < b.e),
    todayBlocks = blocksFor(state, today);
  const totalMinutes = state.sessions
      .filter((s) => s.date === today)
      .reduce((a, s) => a + s.minutes, 0),
    todaySessions = state.sessions.filter((s) => s.date === today).length;
  const timer = state.timer,
    mode = timer?.mode || timerMode,
    duration =
      mode === 'focus' ? state.focusMinutes * 60 : mode === 'short' ? 300 : 900;
  const remaining = remainingSeconds(timer, now, duration),
    isRunning = !!timer?.end;
  useEffect(() => {
    if (
      !ready ||
      !now ||
      !timer?.end ||
      timer.end > now ||
      completeLock.current ||
      lock.current
    )
      return;
    completeLock.current = true;
    void save(
      (s) => completeSession(s, timer),
      timer.mode === 'focus'
        ? 'Focus session complete. Take a well-earned break.'
        : 'Break complete. Ready when you are.',
    ).then((ok) => {
      if (ok) {
        setTimerMode(timer.mode === 'focus' ? 'short' : 'focus');
        if (
          alerts &&
          'Notification' in window &&
          Notification.permission === 'granted'
        ) {
          try {
            new Notification('Grove', {
              body:
                timer.mode === 'focus'
                  ? 'Your focus session is complete. Time for a break.'
                  : 'Your break is complete.',
              tag: timer.id,
            });
          } catch {}
        }
        completeLock.current = false;
      }
    });
  }, [now, ready, timer, save, alerts]);
  useEffect(() => {
    if (!ready || !now || !alerts) return;
    for (const block of todayBlocks) {
      const left = (block.s - h) * 60,
        key = `${today}-${block.id}-${block.s}`;
      if (left > 0 && left <= 5 && !alerted.current.has(key)) {
        alerted.current.add(key);
        tell(`${block.title} starts in ${Math.ceil(left)} minutes.`);
        try {
          new Notification('Grove · Up next', {
            body: `${block.title} at ${timeLabel(block.s)}`,
            tag: key,
          });
        } catch {}
      }
    }
  }, [now, ready, alerts, todayBlocks, h, today, tell]);
  useEffect(() => {
    document.title = isRunning
      ? `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')} · Grove`
      : 'Grove — Your study space';
  }, [isRunning, remaining]);
  const newTaskForDate = useCallback((day: string) => {
    setFormError('');
    setTaskEditor({
      id: crypto.randomUUID(),
      title: '',
      subject: '',
      due: day,
      priority: 'medium',
      done: false,
    });
  }, []);
  const newTask = () => newTaskForDate(selected);
  const openTask = useCallback((task: Task) => {
    setFormError('');
    setTaskEditor({ ...task });
  }, []);
  const editBlock = (b: Block) => {
    setFormError('');
    setScope('day');
    setBlockEditor({ ...b });
  };
  const newBlock = () => {
    // Starting an original block dismisses the preview before opening its editor.
    setExampleDate(null);
    const sorted = [...realBlocks].sort((a, b) => a.s - b.s);
    let start = 0;
    for (const b of sorted) {
      if (b.s - start >= 0.5) break;
      start = Math.max(start, b.e);
    }
    if (start >= 24) {
      tell('Your day is full. Edit an existing block to make room.');
      return;
    }
    editBlock({
      id: crypto.randomUUID(),
      s: start,
      e: Math.min(start + 0.5, 24),
      title: '',
      color: 2,
    });
  };
  const storeBlock = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!blockEditor) return;
    const target = scope === 'day' ? realBlocks : state.routines[state.routine],
      validation = blockError(blockEditor, target);
    if (validation) {
      setFormError(validation);
      return;
    }
    const okay = await save((s) => {
      const list =
        scope === 'day' ? blocksFor(s, selected) : s.routines[s.routine];
      const next = [
        ...list.filter((b) => b.id !== blockEditor.id),
        { ...blockEditor, title: blockEditor.title.trim() },
      ].sort((a, b) => a.s - b.s);
      if (scope === 'day') s.days[selected] = next;
      else s.routines[s.routine] = next;
      return s;
    }, 'Time block saved.');
    if (okay) {
      setExampleDate(null);
      setBlockEditor(null);
    }
  };
  const adoptExample = async () => {
    const okay = await save((s) => {
      if (blocksFor(s, selected).length)
        throw new Error('This day already has a plan. Reload to see it.');
      s.days[selected] = EXAMPLE_DAY.map((block) => ({
        ...block,
        id: crypto.randomUUID(),
      }));
      return s;
    }, 'Your plan is ready. Select a block to edit it.');
    if (okay) setExampleDate(null);
  };
  const removeBlock = () => {
    if (!blockEditor) return;
    const id = blockEditor.id;
    void save((s) => {
      if (scope === 'day')
        s.days[selected] = blocksFor(s, selected).filter((b) => b.id !== id);
      else
        s.routines[s.routine] = s.routines[s.routine].filter(
          (b) => b.id !== id,
        );
      return s;
    }, 'Block removed.').then((ok) => {
      if (ok) setBlockEditor(null);
    });
  };
  const storeTask = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!taskEditor) return;
    if (!taskEditor.title.trim() || !taskEditor.due) {
      setFormError('Add a task name and a due date.');
      return;
    }
    const okay = await save((s) => {
      const task = {
        ...taskEditor,
        title: taskEditor.title.trim(),
        subject: taskEditor.subject.trim(),
      };
      s.tasks = s.tasks.some((t) => t.id === task.id)
        ? s.tasks.map((t) => (t.id === task.id ? task : t))
        : [...s.tasks, task];
      return s;
    }, 'Task saved.');
    if (okay) setTaskEditor(null);
  };
  const toggleTask = useCallback(
    (id: string) => void save((s) => togglePilotTask(s, id, dateIST())),
    [save],
  );
  const toggleTimer = () => {
    completeLock.current = false;
    void save((s) => {
      if (s.timer) {
        s.timer = s.timer.end
          ? {
              ...s.timer,
              remaining: Math.max(
                0,
                Math.ceil((s.timer.end - Date.now()) / 1000),
              ),
              end: null,
            }
          : { ...s.timer, end: Date.now() + s.timer.remaining * 1000 };
      } else {
        s.timer = {
          id: crypto.randomUUID(),
          mode: timerMode,
          duration,
          remaining: duration,
          end: Date.now() + duration * 1000,
          task: focusTask,
          subjectId: s.academy.subjects.some((x) => x.id === focusSubject)
            ? focusSubject
            : '',
          topicId: s.academy.subjects
            .find((x) => x.id === focusSubject)
            ?.topics.some((x) => x.id === focusTopic)
            ? focusTopic
            : '',
        };
      }
      return s;
    });
  };
  const resetTimer = () => {
    completeLock.current = false;
    void save(
      (s) => ({ ...s, timer: null }),
      'Timer reset. Completed sessions are kept.',
    );
  };
  const chooseTimerMode = (next: Timer['mode']) => {
    const action = () => {
      void save((s) => ({ ...s, timer: null })).then((ok) => {
        if (ok) setTimerMode(next);
      });
    };
    if ((timer && timer.remaining < timer.duration) || isRunning)
      setConfirmAction({
        title: 'Switch timer?',
        description:
          'This unfinished session will be reset. Completed sessions are kept.',
        action,
      });
    else action();
  };
  const enableAlerts = async () => {
    if (alerts) {
      setAlerts(false);
      try {
        localStorage.setItem('grove-alerts', 'off');
      } catch {}
      tell('Reminders turned off on this device.');
      return;
    }
    if (!('Notification' in window)) {
      tell('This browser does not support notifications.');
      return;
    }
    try {
      const result = await Notification.requestPermission();
      if (result === 'granted') {
        setAlerts(true);
        try {
          localStorage.setItem('grove-alerts', 'on');
        } catch {}
        tell('Reminders are on while Grove is open.');
      } else
        tell('Allow notifications in your browser settings to use reminders.');
    } catch {
      tell('Notifications are unavailable in this browser.');
    }
  };
  const openSettings = () => {
    setFocusDraft(state.focusMinutes);
    setGoalDraft(state.goal);
    setFocusSubjectDraft(focusSubject);
    setFocusTopicDraft(focusTopic);
    setSettings(true);
  };
  const dayTasks = state.tasks
      .filter((t) => t.due <= selected && !t.done)
      .sort(taskOrder),
    subjects = [
      ...new Set(
        [
          ...state.tasks.map((t) => t.subject),
          ...state.academy.subjects.map((s) => s.name),
        ].filter(Boolean),
      ),
    ].sort();
  const visibleTasks = filterTasks(state.tasks, today, {
    status: filter,
    when: taskWhen,
    subject,
    query,
  });
  const openPlan = useCallback((day: string) => {
    setDate(day);
    setView('today');
    setFullDay(true);
  }, []);
  const navigateHub = useCallback((section: string) => {
    if (section === 'calendar') setView('calendar');
    else {
      setHubSection(section);
      setView('hub');
    }
  }, []);
  const beginTaskFocus = async (task: Task) => {
    if (stateRef.current.timer || task.done || !ready || busy) return;
    completeLock.current = false;
    const ok = await save(
      (s) => startTaskFocus(s, task.id, Date.now(), crypto.randomUUID()),
      'Focus started. You’ve got this.',
    );
    if (ok) {
      setTimerMode('focus');
      setFocusTask(task.title);
      setFocusSubject(
        (stateRef.current.timer as Timer | null)?.subjectId || '',
      );
      setFocusTopic('');
      setDate(dateIST());
      setView('today');
      setZen(true);
    }
  };
  const postponeTask = (task: Task) =>
    void save(
      (s) => moveTaskToNextDay(s, task.id, today),
      'Task moved to the next day.',
    );
  const studyMinutes = realBlocks
    .filter((b) => b.color === 2 || b.color === 9)
    .reduce((a, b) => a + (b.e - b.s) * 60, 0);
  const taskList = (list: Task[], emptyText = 'No tasks here yet.') =>
    list.length ? (
      <div className="task-list">
        {list.map((t) => (
          <div className={`task-row ${t.done ? 'completed' : ''}`} key={t.id}>
            <Checkbox
              aria-label={`Mark ${t.title} ${t.done ? 'incomplete' : 'complete'}`}
              checked={t.done}
              disabled={!ready || busy}
              onCheckedChange={() => toggleTask(t.id)}
            />
            <button
              className="task-main"
              onClick={() => {
                setFormError('');
                setTaskEditor({ ...t });
              }}
            >
              <strong>{t.title}</strong>
              <span>
                {t.subject && <em>{t.subject}</em>}
                <span className={t.due < today && !t.done ? 'overdue' : ''}>
                  {t.due === today
                    ? 'Today'
                    : formatDate(t.due, { day: 'numeric', month: 'short' })}
                  {t.due < today && !t.done ? ' · Overdue' : ''}
                </span>
              </span>
            </button>
            <span
              className={`priority ${t.priority}`}
              title={`${t.priority} priority`}
            >
              <Flag size={12} />
              <span>{t.priority}</span>
            </span>
            <button
              className="icon-button task-focus"
              aria-label={`Focus on ${t.title}`}
              disabled={!!timer || busy || !ready || t.done}
              onClick={() => void beginTaskFocus(t)}
            >
              <Play size={14} />
            </button>
            {!t.done && (
              <button
                className="icon-button task-postpone"
                disabled={busy || !ready}
                aria-label={`Move ${t.title} to ${shiftDate(t.due < today ? today : t.due, 1)}`}
                title="Move to the next day"
                onClick={() => postponeTask(t)}
              >
                <CalendarDays size={14} />
              </button>
            )}
          </div>
        ))}
      </div>
    ) : (
      <div className="empty-inline">
        <CheckCheck size={25} />
        <div>
          <strong>{emptyText}</strong>
          <p>
            {view === 'tasks' &&
            (query || subject !== 'all' || taskWhen !== 'all')
              ? 'Try another date, subject, or search.'
              : filter === 'done' && view === 'tasks'
                ? 'Finished tasks will appear here.'
                : 'Add a task and give it a place in your day.'}
          </p>
        </div>
      </div>
    );
  const focusPanel = (
    <section className={`panel focus-panel ${zen ? 'focus-zen' : ''}`}>
      <div className="panel-heading">
        <h2>
          <TimerIcon size={18} />A moment to focus
        </h2>
        <button
          className="icon-button"
          aria-label={zen ? 'Exit focus view' : 'Open focus view'}
          onClick={() => setZen(!zen)}
        >
          {zen ? <Minimize2 size={17} /> : <Maximize2 size={16} />}
        </button>
      </div>
      <Tabs
        value={mode}
        onValueChange={(v) => chooseTimerMode(v as Timer['mode'])}
      >
        <TabsList className="focus-tabs">
          <TabsTrigger value="focus" disabled={busy || !ready}>
            Focus
          </TabsTrigger>
          <TabsTrigger value="short" disabled={busy || !ready}>
            Short break
          </TabsTrigger>
          <TabsTrigger value="long" disabled={busy || !ready}>
            Long break
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <div
        className="timer-display"
        role="timer"
        aria-label={`${Math.floor(remaining / 60)} minutes ${remaining % 60} seconds`}
      >
        {String(Math.floor(remaining / 60)).padStart(2, '0')}
        <span>:</span>
        {String(remaining % 60).padStart(2, '0')}
      </div>
      <p className="timer-caption">
        {mode === 'focus'
          ? timer?.task ||
            focusTask ||
            state.academy.subjects.find(
              (s) => s.id === (timer?.subjectId || focusSubject),
            )?.name ||
            'One thing at a time. You’ve got this.'
          : 'Stand up. Stretch a little. Rest your eyes.'}
      </p>
      <div className="timer-buttons">
        <button
          className="primary focus-start"
          disabled={!ready || busy}
          onClick={toggleTimer}
        >
          {isRunning ? (
            <Pause size={16} />
          ) : (
            <Play size={16} fill="currentColor" />
          )}
          {isRunning
            ? 'Pause'
            : timer
              ? 'Resume'
              : mode === 'focus'
                ? 'Start focus'
                : 'Start break'}
        </button>
        <button
          className="icon-button"
          aria-label="Reset timer"
          disabled={!timer || busy}
          onClick={resetTimer}
        >
          <RotateCcw size={16} />
        </button>
      </div>
      {mode === 'focus' && (
        <Pick
          label="Task to focus on"
          value={timer?.task || focusTask}
          onChange={setFocusTask}
          disabled={!!timer || busy}
          options={[
            { value: '', label: 'Open focus · no task selected' },
            ...state.tasks
              .filter((t) => !t.done)
              .map((t) => ({ value: t.title, label: t.title })),
          ].filter((v, i, a) => a.findIndex((x) => x.value === v.value) === i)}
        />
      )}
      <div className="focus-foot">
        <span>
          {todaySessions} session{todaySessions !== 1 ? 's' : ''} today
        </span>
        <button onClick={openSettings}>
          {state.focusMinutes} min ·{' '}
          {focusSubject ? 'Subject linked' : 'Set subject'} <Pencil size={11} />
        </button>
      </div>
      {zen && (
        <button className="text-button exit-zen" onClick={() => setZen(false)}>
          Back to my day <ArrowUpRight size={16} />
        </button>
      )}
    </section>
  );
  return (
    <SidebarProvider
      className="grove-shell"
      style={{ '--sidebar-width': '112px' } as React.CSSProperties}
    >
      <a className="skip-link" href="#main-content">
        Skip to planner
      </a>
      <Sidebar className="grove-sidebar">
        <SidebarHeader>
          <Link className="brand" href="/">
            <span className="brand-icon">
              <Sprout size={23} />
            </span>
            <span className="brand-word">
              grove<span className="brand-period">.</span>
            </span>
          </Link>
          <p className="brand-caption">A little structure. More space.</p>
        </SidebarHeader>
        <SidebarContent>
          <div className="nav-label">YOUR SPACE</div>
          <Navigation
            view={view}
            setView={(next) => {
              setView(next);
              if (next === 'today') setDate(dateIST());
            }}
          />
          <div className="side-note">
            <Leaf size={20} />
            <p>
              Progress has a pace.
              <br />
              Find yours.
            </p>
            <span>Make room for breaks, too.</span>
          </div>
        </SidebarContent>
        <SidebarFooter>
          <div className="profile">
            <div className="avatar">
              <BookOpen size={16} />
            </div>
            <div>
              <strong>My study space</strong>
              <span>Just for you</span>
            </div>
            <CloudCheck size={16} />
          </div>
        </SidebarFooter>
      </Sidebar>
      <main
        className={`workspace ${view === 'today' ? 'today-workspace' : view === 'hub' || view === 'insights' || view === 'calendar' ? 'hub-workspace' : ''}`}
        id="main-content"
      >
        <header className="topbar">
          <div className="breadcrumb">
            <SidebarTrigger />
            {view === 'today' ||
            view === 'hub' ||
            view === 'insights' ||
            view === 'calendar' ? (
              view === 'today' ? (
                <div className="personal-greeting">
                  <h1
                    className="workspace-title"
                    title={`Hello, ${displayName}`}
                  >
                    Hello, <em>{firstName}</em>
                    <span>.</span>
                  </h1>
                </div>
              ) : (
                <h1 className="workspace-title">
                  {view === 'hub'
                    ? 'Study hub'
                    : view === 'calendar'
                      ? 'Calendar'
                      : 'Insights'}
                  <span>.</span>
                </h1>
              )
            ) : (
              <>
                <span>My space</span>
                <span>/</span>
                <strong>{NAV.find((n) => n.id === view)?.label}</strong>
              </>
            )}
          </div>
          <div className="topbar-right">
            <span className="save-status">
              {busy ? (
                <>
                  <LoaderCircle size={13} className="spinning" />
                  Saving…
                </>
              ) : error ? (
                <>Not saved</>
              ) : ready ? (
                <>
                  <CloudCheck size={14} />
                  Saved
                </>
              ) : (
                <>Connecting…</>
              )}
            </span>
            {view === 'today' && (
              <button
                className="primary topbar-add"
                onClick={newTask}
                disabled={!ready || busy}
              >
                <Plus size={16} />
                Add task
              </button>
            )}
            <button
              className={`icon-button ${alerts ? 'alerts-on' : ''}`}
              aria-label={
                alerts
                  ? 'Turn off reminders'
                  : 'Enable reminders while Grove is open'
              }
              title={
                alerts ? 'Reminders on while Grove is open' : 'Enable reminders'
              }
              onClick={enableAlerts}
            >
              {alerts ? <BellRing size={18} /> : <Bell size={18} />}
            </button>
            <AccountMenu
              name={displayName}
              email={account.email}
              disabled={!ready || busy}
              theme={state.theme || 'grove'}
              onThemeChange={(theme) => save((s) => ({ ...s, theme }))}
            />
          </div>
        </header>
        <div className="page-content">
          {view === 'tasks' && (
            <div className="page-heading">
              <div>
                <p className="eyebrow">
                  {selected ? formatDate(selected) : 'YOUR DAY, AT YOUR PACE'}
                </p>
                <h1>
                  Your tasks
                  <span>.</span>
                </h1>
                <p>
                  Pick a task, start a focus session, or move it to a better
                  day.
                </p>
              </div>
              <button
                className="primary"
                onClick={newTask}
                disabled={!ready || busy}
              >
                <Plus size={18} />
                Add task
              </button>
            </div>
          )}
          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
              <button
                onClick={() => {
                  completeLock.current = false;
                  void load();
                }}
                disabled={busy}
              >
                Reload planner
              </button>
            </div>
          )}
          {view === 'today' && (
            <>
              <div className="date-toolbar">
                <div className="date-control">
                  <button
                    className="icon-button"
                    aria-label="Previous day"
                    onClick={() => setDate(shiftDate(selected, -1))}
                  >
                    <ChevronLeft size={17} />
                  </button>
                  <label className="date-label">
                    <CalendarDays size={15} />
                    <input
                      type="date"
                      value={selected}
                      aria-label="Planning date"
                      onChange={(e) =>
                        e.target.value && setDate(e.target.value)
                      }
                    />
                  </label>
                  <button
                    className="icon-button"
                    aria-label="Next day"
                    onClick={() => setDate(shiftDate(selected, 1))}
                  >
                    <ChevronRight size={17} />
                  </button>
                  {!live && (
                    <button
                      className="text-button"
                      onClick={() => setDate(today)}
                    >
                      Today
                    </button>
                  )}
                </div>
                <span>
                  {showExample ? (
                    'Preview only · nothing scheduled yet'
                  ) : (
                    <>
                      {minutesLabel(studyMinutes)} of planned study{' '}
                      <span className="separator-dot">·</span>{' '}
                      {state.days[selected]
                        ? 'Custom day plan'
                        : 'Daily routine'}
                    </>
                  )}
                </span>
              </div>
              <div className="study-desktop">
                <section className="panel clock-panel">
                  <div className="clock-controls">
                    <div className="panel-heading">
                      <div>
                        <h2>Your 24 hours</h2>
                      </div>
                      <span className="pill live">
                        <span />
                        {live ? 'Live clock' : 'Day preview'}
                      </span>
                    </div>
                    {!showExample && (
                      <Tabs
                        className="routine-control"
                        value={state.routine}
                        onValueChange={(v) =>
                          void save((s) => ({ ...s, routine: v as Routine }))
                        }
                      >
                        <TabsList className="routine-tabs">
                          <TabsTrigger
                            value="recovery"
                            disabled={!ready || busy}
                          >
                            <Leaf size={15} />
                            Rest & recharge
                          </TabsTrigger>
                          <TabsTrigger value="exam" disabled={!ready || busy}>
                            <Sprout size={15} />
                            Exam prep
                          </TabsTrigger>
                        </TabsList>
                      </Tabs>
                    )}
                  </div>
                  {showExample && (
                    <div className="example-day-notice">
                      <div>
                        <strong>Example day — make it yours</strong>
                        <span>
                          Not saved. Use it, or add your own first block.
                        </span>
                      </div>
                      <div className="example-day-actions">
                        <button
                          className="primary"
                          disabled={busy}
                          onClick={() => void adoptExample()}
                        >
                          Use this plan
                        </button>
                        <button
                          className="text-button"
                          disabled={busy}
                          onClick={() => setExampleDate(null)}
                        >
                          Start empty
                        </button>
                      </div>
                    </div>
                  )}
                  {!showExample && state.days[selected] && (
                    <p className="custom-plan-note">
                      <button
                        onClick={() =>
                          setConfirmAction({
                            title: 'Use the daily routine?',
                            description:
                              'This date’s custom blocks will be replaced by the selected routine.',
                            action: () => {
                              void save((s) => {
                                delete s.days[selected];
                                return s;
                              }, 'Daily routine restored for this date.');
                            },
                          })
                        }
                      >
                        Switch to daily routine
                      </button>
                    </p>
                  )}
                  <div className="clock-status">
                    <div className="sr-only">
                      {now
                        ? new Date(now).toLocaleTimeString('en-US', {
                            timeZone: 'Asia/Kolkata',
                            hour: 'numeric',
                            minute: '2-digit',
                          })
                        : '--:--'}{' '}
                      IST
                    </div>
                    {!showExample && (
                      <output className="clock-activity">
                        <span aria-hidden="true" />
                        <strong>
                          {live ? current?.title || 'Free time' : 'Day preview'}
                        </strong>
                        <small>
                          {live
                            ? current
                              ? `until ${clockTimeLabel(current.e)}`
                              : 'Room to breathe'
                            : formatDate(selected, {
                                month: 'short',
                                day: 'numeric',
                              })}
                        </small>
                      </output>
                    )}
                  </div>
                  <div className="clock-stage">
                    <ScheduleClock
                      blocks={blocks}
                      live={live}
                      example={showExample}
                      theme={state.theme || 'grove'}
                      onSelect={(b) =>
                        ready && !busy && !showExample && editBlock(b)
                      }
                    />
                  </div>
                  <div className="clock-legend">
                    {COLORS.map(
                      (color, index) =>
                        blocks.some((block) => block.color === index) && (
                          <span key={color.name}>
                            <i style={{ background: color.text }} />
                            {color.name}
                          </span>
                        ),
                    )}
                  </div>
                  <p className="clock-guide">
                    24 hours, clockwise <span aria-hidden="true">·</span> Tap a
                    block for details
                  </p>
                </section>
                <div className="study-companion">
                  {!zen && focusPanel}
                  <Tabs defaultValue="plan" className="companion-planner">
                    <TabsList
                      className="companion-tabs"
                      aria-label="Daily planner"
                    >
                      <TabsTrigger value="plan">
                        <CalendarDays size={15} />
                        Day plan
                      </TabsTrigger>
                      <TabsTrigger value="tasks">
                        <CheckCheck size={15} />
                        Tasks
                        <span className="count">
                          {dayTasks.filter((t) => !t.done).length}
                        </span>
                      </TabsTrigger>
                      <TabsTrigger value="notes">
                        <NotebookPen size={15} />
                        Notes
                        {notes !== state.notes && (
                          <span
                            className="unsaved-dot"
                            aria-label="Unsaved changes"
                          />
                        )}
                      </TabsTrigger>
                    </TabsList>
                    <TabsContent
                      value="plan"
                      className="companion-content day-panel"
                    >
                      <div className="panel-heading">
                        <h2>
                          {showExample
                            ? 'Example blocks'
                            : fullDay
                              ? 'The whole day'
                              : 'Current & upcoming'}
                        </h2>
                        <button
                          className="text-button"
                          onClick={newBlock}
                          disabled={!ready || busy}
                        >
                          <Plus size={16} />
                          Add block
                        </button>
                      </div>
                      <div
                        className={`timeline ${fullDay || showExample ? 'expanded' : ''} ${showExample ? 'example-timeline' : ''}`}
                      >
                        {(fullDay || showExample
                          ? blocks
                          : [
                              ...blocks.filter((b) => b.e > (live ? h : 8)),
                              ...blocks.filter((b) => b.e <= (live ? h : 8)),
                            ].slice(0, 4)
                        ).map((b) => (
                          <button
                            className={`timeline-row ${live && current?.id === b.id ? 'is-current' : ''}`}
                            key={b.id}
                            onClick={() => editBlock(b)}
                            disabled={!ready || busy || showExample}
                          >
                            <span className="timeline-time">
                              {clockTimeLabel(b.s)}
                            </span>
                            <span
                              className="timeline-dot"
                              style={{ background: COLORS[b.color].text }}
                            />
                            <span className="timeline-copy">
                              <strong>
                                {b.title}
                                {live && current?.id === b.id && (
                                  <span className="now-tag">NOW</span>
                                )}
                              </strong>
                              <small>
                                {clockTimeLabel(b.s)} — {clockTimeLabel(b.e)}{' '}
                                <span>· {minutesLabel((b.e - b.s) * 60)}</span>
                              </small>
                            </span>
                            {!showExample && <Pencil size={14} />}
                          </button>
                        ))}
                        {!blocks.length && (
                          <p className="empty-text">
                            A blank canvas. Add your first time block.
                          </p>
                        )}
                      </div>
                      {!showExample && blocks.length > 0 && (
                        <button
                          className="text-button plan-link"
                          onClick={() => setFullDay(!fullDay)}
                        >
                          {fullDay ? 'Show upcoming' : 'View full day'}{' '}
                          <ArrowUpRight size={16} />
                        </button>
                      )}
                    </TabsContent>
                    <TabsContent
                      value="tasks"
                      className="companion-content tasks-panel"
                    >
                      <div className="panel-heading">
                        <h2>
                          Your priorities{' '}
                          <span className="count">{dayTasks.length}</span>
                        </h2>
                      </div>
                      {taskList(dayTasks, 'A fresh start for your day.')}
                      <button
                        className="text-button plan-link"
                        onClick={() => setView('tasks')}
                      >
                        All tasks <ArrowUpRight size={15} />
                      </button>
                    </TabsContent>
                    <TabsContent
                      value="notes"
                      className="companion-content notes-panel"
                    >
                      <div className="panel-heading">
                        <h2>A little space to think</h2>
                        <button
                          className="text-button"
                          disabled={!ready || busy || notes === state.notes}
                          onClick={() =>
                            void save((s) => ({ ...s, notes }), 'Note saved.')
                          }
                        >
                          <Check size={15} />
                          Save note
                        </button>
                      </div>
                      <textarea
                        aria-label="Study notes"
                        maxLength={10000}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="A question to revisit, something you learned, or a reminder to yourself…"
                      />
                      <span className="note-status">
                        {notes !== state.notes
                          ? 'Unsaved note'
                          : 'Saved notes stay here across your days.'}
                      </span>
                    </TabsContent>
                  </Tabs>
                </div>
                <section
                  className="daily-progress"
                  aria-label="Today's progress"
                >
                  <Target size={17} />
                  <div className="daily-progress-goal">
                    <span>
                      Today’s focus{' '}
                      <strong>
                        {minutesLabel(totalMinutes)}{' '}
                        <span>/ {minutesLabel(state.goal)}</span>
                      </strong>
                    </span>
                    <Progress
                      value={Math.min((totalMinutes / state.goal) * 100, 100)}
                      aria-label="Daily focus goal"
                    />
                  </div>
                  <span className="daily-progress-tasks">
                    <CheckCheck size={15} />
                    {
                      state.tasks.filter(
                        (t) => t.done && t.completedAt === today,
                      ).length
                    }{' '}
                    tasks done
                  </span>
                  <button
                    className="icon-button"
                    aria-label="Edit daily goal"
                    onClick={openSettings}
                  >
                    <Pencil size={14} />
                  </button>
                </section>
              </div>
            </>
          )}
          {view === 'tasks' && (
            <section className="panel all-tasks">
              <div className="task-toolbar">
                <Tabs
                  value={filter}
                  onValueChange={(v) => setFilter(String(v))}
                >
                  <TabsList className="task-tabs">
                    <TabsTrigger value="open">
                      To do{' '}
                      <span>{state.tasks.filter((t) => !t.done).length}</span>
                    </TabsTrigger>
                    <TabsTrigger value="done">Completed</TabsTrigger>
                    <TabsTrigger value="all">All tasks</TabsTrigger>
                  </TabsList>
                </Tabs>
                <div className="task-search">
                  <Search size={16} />
                  <input
                    aria-label="Search tasks"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Find a task…"
                  />
                </div>
                <Pick
                  value={subject}
                  onChange={setSubject}
                  label="Filter by subject"
                  options={[
                    { value: 'all', label: 'All subjects' },
                    ...subjects.map((s) => ({ value: s, label: s })),
                  ]}
                />
              </div>
              <div className="task-date-filters">
                <Tabs
                  value={taskWhen}
                  onValueChange={(v) => setTaskWhen(String(v))}
                >
                  <TabsList aria-label="Filter tasks by due date">
                    <TabsTrigger value="all">Any date</TabsTrigger>
                    <TabsTrigger value="overdue">
                      Overdue{' '}
                      <span>
                        {
                          state.tasks.filter((t) => !t.done && t.due < today)
                            .length
                        }
                      </span>
                    </TabsTrigger>
                    <TabsTrigger value="today">Today</TabsTrigger>
                    <TabsTrigger value="week">Next 7 days</TabsTrigger>
                  </TabsList>
                </Tabs>
                <span>
                  {visibleTasks.length}{' '}
                  {visibleTasks.length === 1 ? 'task' : 'tasks'}
                </span>
                {(query || subject !== 'all' || taskWhen !== 'all') && (
                  <button
                    className="text-button"
                    onClick={() => {
                      setQuery('');
                      setSubject('all');
                      setTaskWhen('all');
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </div>
              {taskList(
                visibleTasks,
                query || subject !== 'all' || taskWhen !== 'all'
                  ? 'No matching tasks.'
                  : filter === 'done'
                    ? 'Your wins will live here.'
                    : 'Nothing on your list yet.',
              )}
            </section>
          )}
          {view === 'pilot' && ready && (
            <DailyPilot
              key={today}
              name={displayName}
              now={now}
              state={state}
              today={today}
              disabled={busy}
              save={save}
              onFocus={beginTaskFocus}
              onToggle={toggleTask}
              onTasks={() => setView('tasks')}
              onPostpone={postponeTask}
              onTask={openTask}
              onPlan={openPlan}
              onHub={(section) =>
                section === 'reports'
                  ? setView('insights')
                  : navigateHub(section)
              }
            />
          )}
          {view === 'pilot' && !ready && (
            <output>Loading your DailyPilot briefing…</output>
          )}
          {(view === 'hub' || view === 'insights' || view === 'calendar') && (
            <StudyHub
              key={`${view}:${hubSection}`}
              state={state}
              save={save}
              ready={ready}
              busy={busy}
              today={today}
              onPlan={openPlan}
              reportOnly={view === 'insights'}
              calendarOnly={view === 'calendar'}
              initialSection={hubSection}
              onNavigate={navigateHub}
              date={selected}
              onDate={setDate}
              onTask={openTask}
              onNewTask={newTaskForDate}
              onToggleTask={toggleTask}
            />
          )}
          <footer className="page-footer">
            <Sprout size={14} />A good day includes a little breathing room.
            <span>GROVE · STUDY AT YOUR PACE</span>
          </footer>
        </div>
      </main>
      {message && (
        <output className="toast-message">
          <Check size={17} />
          <span>{message}</span>
          <button
            className="icon-button"
            aria-label="Dismiss message"
            onClick={() => setMessage('')}
          >
            <X size={16} />
          </button>
        </output>
      )}
      <Dialog open={zen} onOpenChange={setZen}>
        <DialogContent className="zen-dialog" showCloseButton={false}>
          <DialogTitle className="sr-only">Focus session</DialogTitle>
          <DialogDescription className="sr-only">
            Focus on one task. Close this view to return to your planner.
          </DialogDescription>
          {focusPanel}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!taskEditor}
        onOpenChange={(open) => !open && setTaskEditor(null)}
      >
        <DialogContent className="editor-dialog">
          <DialogHeader>
            <DialogTitle>
              {state.tasks.some((t) => t.id === taskEditor?.id)
                ? 'Edit task'
                : 'One thing to get done'}
            </DialogTitle>
            <DialogDescription>
              Give it a name, a subject, and a little time.
            </DialogDescription>
          </DialogHeader>
          {taskEditor && (
            <form onSubmit={storeTask}>
              <label>
                Task
                <input
                  required
                  maxLength={200}
                  value={taskEditor.title}
                  onChange={(e) =>
                    setTaskEditor({ ...taskEditor, title: e.target.value })
                  }
                  placeholder="e.g. Practice binary tree traversals"
                />
              </label>
              <label>
                Subject
                <input
                  maxLength={60}
                  value={taskEditor.subject}
                  onChange={(e) =>
                    setTaskEditor({ ...taskEditor, subject: e.target.value })
                  }
                  placeholder="e.g. Data structures"
                  list="subjects"
                />
                <datalist id="subjects">
                  {subjects.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </datalist>
              </label>
              <div className="form-grid">
                <label>
                  Due date
                  <input
                    type="date"
                    required
                    value={taskEditor.due}
                    onChange={(e) =>
                      setTaskEditor({ ...taskEditor, due: e.target.value })
                    }
                  />
                </label>
                <div className="form-field">
                  <span>Priority</span>
                  <Pick
                    value={taskEditor.priority}
                    onChange={(v) =>
                      setTaskEditor({
                        ...taskEditor,
                        priority: v as Task['priority'],
                      })
                    }
                    label="Task priority"
                    options={['high', 'medium', 'low'].map((v) => ({
                      value: v,
                      label: v[0].toUpperCase() + v.slice(1),
                    }))}
                  />
                </div>
              </div>
              {formError && (
                <p className="form-error" role="alert">
                  {formError}
                </p>
              )}
              <div className="form-actions">
                {state.tasks.some((t) => t.id === taskEditor.id) && (
                  <button
                    type="button"
                    className="delete-button"
                    disabled={busy}
                    onClick={() =>
                      setConfirmAction({
                        title: 'Delete this task?',
                        description: taskEditor.title,
                        action: () => {
                          void save(
                            (s) => ({
                              ...s,
                              tasks: s.tasks.filter(
                                (t) => t.id !== taskEditor.id,
                              ),
                            }),
                            'Task deleted.',
                          ).then((ok) => {
                            if (ok) setTaskEditor(null);
                          });
                        },
                      })
                    }
                  >
                    <Trash2 size={16} />
                    Delete
                  </button>
                )}
                <button
                  className="primary"
                  type="submit"
                  disabled={busy || !ready}
                >
                  {busy ? 'Saving…' : 'Save task'}
                </button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!blockEditor}
        onOpenChange={(open) => !open && setBlockEditor(null)}
      >
        <DialogContent className="editor-dialog">
          <DialogHeader>
            <DialogTitle>Make room in your day</DialogTitle>
            <DialogDescription>
              Time blocks shape your 24-hour clock. All times are IST.
            </DialogDescription>
          </DialogHeader>
          {blockEditor && (
            <form onSubmit={storeBlock}>
              <label>
                Block name
                <input
                  required
                  maxLength={100}
                  value={blockEditor.title}
                  onChange={(e) =>
                    setBlockEditor({ ...blockEditor, title: e.target.value })
                  }
                  placeholder="e.g. Trees in C"
                />
              </label>
              <div className="form-grid">
                <label>
                  Start
                  <input
                    aria-label="Block start time"
                    type="time"
                    required
                    value={timeLabel(blockEditor.s)}
                    onChange={(e) => {
                      const [h, m] = e.target.value.split(':').map(Number);
                      setBlockEditor({ ...blockEditor, s: h + m / 60 });
                    }}
                  />
                </label>
                <label>
                  End
                  <input
                    aria-label="Block end time"
                    type="text"
                    inputMode="numeric"
                    pattern="([01][0-9]|2[0-3]):[0-5][0-9]|24:00"
                    required
                    defaultValue={timeLabel(blockEditor.e)}
                    key={blockEditor.id}
                    placeholder="HH:MM or 24:00"
                    onChange={(e) => {
                      const [h, m] = e.target.value.split(':').map(Number);
                      setBlockEditor({ ...blockEditor, e: h + m / 60 });
                    }}
                  />
                </label>
              </div>
              <p className="field-hint">Use 24:00 for the end of the day.</p>
              <div className="form-field">
                <span>Category</span>
                <Pick
                  value={String(blockEditor.color)}
                  onChange={(v) =>
                    setBlockEditor({ ...blockEditor, color: +v })
                  }
                  label="Block category"
                  options={COLORS.map((c, i) => ({
                    value: String(i),
                    label: c.name,
                  }))}
                />
              </div>
              <div className="form-field">
                <span>Apply changes to</span>
                <Pick
                  value={scope}
                  onChange={setScope}
                  label="Where to apply time block changes"
                  options={[
                    {
                      value: 'day',
                      label: selected
                        ? formatDate(selected, {
                            day: 'numeric',
                            month: 'long',
                          })
                        : 'This day',
                    },
                    {
                      value: 'routine',
                      label: `${state.routine === 'recovery' ? 'Recovery' : 'Exam prep'} routine`,
                    },
                  ]}
                />
              </div>
              <p className="field-hint">
                Routine changes apply to days without a custom plan.
              </p>
              {formError && (
                <p className="form-error" role="alert">
                  {formError}
                </p>
              )}
              <div className="form-actions">
                {(scope === 'day'
                  ? blocks
                  : state.routines[state.routine]
                ).some((b) => b.id === blockEditor.id) && (
                  <button
                    type="button"
                    className="delete-button"
                    disabled={busy}
                    onClick={removeBlock}
                  >
                    <Trash2 size={16} />
                    Remove block
                  </button>
                )}
                <button
                  type="submit"
                  className="primary"
                  disabled={busy || !ready}
                >
                  {busy ? 'Saving…' : 'Save block'}
                </button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={settings} onOpenChange={setSettings}>
        <DialogContent className="editor-dialog">
          <DialogHeader>
            <DialogTitle>Find your focus rhythm</DialogTitle>
            <DialogDescription>
              Start small. You can change these any time.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save(
                (s) => ({ ...s, goal: goalDraft, focusMinutes: focusDraft }),
                'Focus settings saved.',
              ).then((ok) => {
                if (ok) {
                  setFocusSubject(focusSubjectDraft);
                  setFocusTopic(focusTopicDraft);
                  setSettings(false);
                }
              });
            }}
          >
            <label>
              Daily focus goal (minutes)
              <input
                type="number"
                min={15}
                max={720}
                step={1}
                required
                value={goalDraft}
                onChange={(e) => setGoalDraft(+e.target.value)}
              />
            </label>
            <label>
              Focus session (minutes)
              <input
                type="number"
                min={1}
                max={180}
                step={1}
                required
                value={focusDraft}
                onChange={(e) => setFocusDraft(+e.target.value)}
              />
            </label>
            <div className="focus-presets" aria-label="Focus presets">
              {[
                ['Pomodoro', 25],
                ['Deep work', 50],
                ['Revision', 15],
              ].map(([label, minutes]) => (
                <button
                  type="button"
                  className="secondary"
                  key={label}
                  onClick={() => setFocusDraft(Number(minutes))}
                >
                  {label} · {minutes}m
                </button>
              ))}
            </div>
            <div className="focus-link-field">
              Link focus to a subject
              <Pick
                label="Focus subject"
                disabled={!!timer}
                value={
                  state.academy.subjects.some((s) => s.id === focusSubjectDraft)
                    ? focusSubjectDraft
                    : ''
                }
                onChange={(v) => {
                  setFocusSubjectDraft(v);
                  setFocusTopicDraft('');
                }}
                options={[
                  { value: '', label: 'Open focus · no subject' },
                  ...state.academy.subjects.map((s) => ({
                    value: s.id,
                    label: s.name,
                  })),
                ]}
              />
            </div>
            {focusSubjectDraft && (
              <div className="focus-link-field">
                Topic
                <Pick
                  label="Focus topic"
                  disabled={!!timer}
                  value={
                    state.academy.subjects
                      .find((s) => s.id === focusSubjectDraft)
                      ?.topics.some((t) => t.id === focusTopicDraft)
                      ? focusTopicDraft
                      : ''
                  }
                  onChange={setFocusTopicDraft}
                  options={[
                    { value: '', label: 'No specific topic' },
                    ...(
                      state.academy.subjects.find(
                        (s) => s.id === focusSubjectDraft,
                      )?.topics || []
                    ).map((t) => ({ value: t.id, label: t.title })),
                  ]}
                />
              </div>
            )}
            <p className="field-hint">
              Completed focus sessions appear in Study hub → Study log. A
              running session keeps its subject.
            </p>
            <p className="field-hint">
              Short breaks are 5 minutes; long breaks are 15. A running session
              keeps its original duration.
            </p>
            <div className="form-actions">
              <button
                type="submit"
                className="primary"
                disabled={busy || !ready}
              >
                Save settings
              </button>
            </div>
          </form>
          <button
            className="text-button restore-routine"
            disabled={busy || !ready}
            onClick={() =>
              setConfirmAction({
                title: 'Restore the original routine?',
                description: `Your edited ${state.routine === 'recovery' ? 'recovery' : 'exam prep'} routine will be reset to the clock’s original schedule. Custom day plans stay as they are.`,
                action: () => {
                  void save((s) => {
                    s.routines[s.routine] = structuredClone(
                      DEFAULTS[s.routine],
                    );
                    return s;
                  }, 'Original routine restored.').then((okay) => {
                    if (okay) setExampleDate(null);
                  });
                },
              })
            }
          >
            <RotateCcw size={14} />
            Restore original{' '}
            {state.routine === 'recovery' ? 'recovery' : 'exam'} routine
          </button>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={!!confirmAction}
        onOpenChange={(open) => !open && setConfirmAction(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmAction?.title}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmAction?.description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const action = confirmAction?.action;
                setConfirmAction(null);
                action?.();
              }}
            >
              Confirm
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SidebarProvider>
  );
}
