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
  House,
  Leaf,
  Settings2,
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
  Check,
  Target,
  Clock3,
  Sparkles,
  Mic,
} from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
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
import DailyPilot, {
  HomeDetails,
  WeeklyReview,
  MobileNextAction,
} from './daily-pilot';
import WeeklyPlanner from './weekly-planner';
import InstallGrove from './install-grove';
import LocalCoach from './local-coach';
import { applyArcAction, undoArcAction } from '@/lib/arc-state';
import type { ArcAction } from '@/lib/arc-contract';
import { emptyArcMemory, reviseArcMemory } from '@/lib/arc-memory';
import type { ArcMemorySave } from './arc-memory';
import {
  applyVoiceProposal,
  undoVoiceState,
  type VoiceProposal,
} from '@/lib/voice-commands';
import {
  togglePilotTask,
  pilotState,
  type PilotState,
} from '@/lib/daily-pilot';
import { startTaskFocus, filterTasks, moveTaskToNextDay } from '@/lib/agenda';
import AccountMenu from './account-menu';
import ConnectArc from './connect-arc';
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

type View = 'today' | 'tasks' | 'pilot' | 'focus' | 'insights' | 'settings';
const SECTIONS = {
  pilot: [
    ['week', 'Weekly plan'],
    ['calendar', 'Calendar'],
    ['subjects', 'Subjects'],
    ['goals', 'Goals'],
  ],
  insights: [
    ['reports', 'Overview'],
    ['log', 'Study history'],
    ['attendance', 'Attendance'],
    ['exams', 'Exams & marks'],
    ['wellbeing', 'Wellbeing'],
  ],
  settings: [
    ['preferences', 'Preferences'],
    ['profile', 'Profile'],
  ],
} as const;
type TaskUndo = {
  before: Task;
  after: Task;
  history: PilotState['history'][number] | undefined;
};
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
  { id: 'today', label: 'Home', icon: House },
  { id: 'tasks', label: 'Tasks', icon: CheckCheck },
  { id: 'pilot', label: 'Planner', icon: CalendarDays },
  { id: 'focus', label: 'Focus', icon: TimerIcon },
  { id: 'insights', label: 'Progress', icon: ChartNoAxesColumnIncreasing },
  { id: 'settings', label: 'Settings', icon: Settings2 },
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
  mobile = false,
}: {
  view: View;
  setView: (v: View) => void;
  mobile?: boolean;
}) {
  return (
    <nav
      className={mobile ? 'ux-mobile-nav' : 'main-nav'}
      aria-label={mobile ? 'Mobile navigation' : 'Main navigation'}
    >
      {NAV.map(({ id, label, icon: Icon }) => (
        <button
          key={id}
          className={view === id ? 'active' : ''}
          onClick={() => {
            setView(id);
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
  account: { id: string; name: string; email: string };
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
    [taskWhen, setTaskWhen] = useState('all');
  const [plannerSection, setPlannerSection] = useState('week'),
    [progressSection, setProgressSection] = useState('reports'),
    [settingsSection, setSettingsSection] = useState('preferences');
  const [planningRequest, setPlanningRequest] = useState<{
    days?: 1 | 7;
    setup?: boolean;
    id: number;
  } | null>(null);
  const [undo, setUndo] = useState<TaskUndo | null>(null);
  const [homeTaskId, setHomeTaskId] = useState('');
  const [coachOpen, setCoachOpen] = useState(false);
  const [voiceRevision, setVoiceRevision] = useState(0);
  const [coachMode, setCoachMode] = useState<'agent' | 'advice' | 'talk'>(
    'agent',
  );
  const [coachStatus, setCoachStatus] = useState('');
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
      setVoiceRevision(data.revision);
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
      // Legacy ?pilot=1 sign-in/PWA links now open the unified Home.
      const target = new URLSearchParams(window.location.search).get('view');
      if (NAV.some((item) => item.id === target)) setView(target as View);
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
    const id = setTimeout(() => setMessage(''), 10000);
    return () => clearTimeout(id);
  }, [message]);
  const save = useCallback(
    async (update: (s: PlannerState) => PlannerState, success?: string) => {
      if (lock.current || !ready) return false;
      lock.current = true;
      setUndo(null);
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
        setVoiceRevision(data.revision);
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
        const failure =
          e instanceof TypeError
            ? 'Could not reach Grove. This change was not saved. Reconnect and try again.'
            : e instanceof Error
              ? e.message
              : 'Could not save. Please try again.';
        setError(failure);
        tell(failure);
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
      ? `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')} · ARC × Grove`
      : 'ARC × Grove — Your agent and workspace';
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
  const newTask = () => newTaskForDate(today);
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
  const changeTask = useCallback(
    async (id: string, postpone = false) => {
      const before = stateRef.current.tasks.find((t) => t.id === id);
      if (!before) return;
      const snapshot = structuredClone(before);
      const okay = await save(
        (s) =>
          postpone
            ? moveTaskToNextDay(s, id, dateIST())
            : togglePilotTask(s, id, dateIST()),
        postpone
          ? 'Task moved to the next day.'
          : before.done
            ? 'Task reopened.'
            : 'Task completed.',
      );
      const after = stateRef.current.tasks.find((t) => t.id === id);
      if (okay && after)
        setUndo({
          before: snapshot,
          after: structuredClone(after),
          history: structuredClone(pilotState(stateRef.current).history.at(-1)),
        });
    },
    [save],
  );
  const toggleTask = useCallback(
    (id: string) => {
      void changeTask(id);
    },
    [changeTask],
  );
  const undoTask = async () => {
    if (!undo) return;
    const action = undo;
    await save((s) => {
      const index = s.tasks.findIndex((t) => t.id === action.after.id);
      if (
        index < 0 ||
        JSON.stringify(s.tasks[index]) !== JSON.stringify(action.after)
      )
        throw new Error(
          'This task changed. Open it to review the latest version.',
        );
      s.tasks[index] = structuredClone(action.before);
      const pilot = pilotState(s);
      const historyIndex = pilot.history.findLastIndex(
        (h) => JSON.stringify(h) === JSON.stringify(action.history),
      );
      if (historyIndex >= 0) pilot.history.splice(historyIndex, 1);
      return s;
    }, 'Change undone.');
  };
  const quickAdd = async (title: string) => {
    const clean = title.trim();
    if (!clean || clean.length > 200) return false;
    return save(
      (s) => ({
        ...s,
        tasks: [
          ...s.tasks,
          {
            id: crypto.randomUUID(),
            title: clean,
            subject: '',
            due: dateIST(),
            priority: 'medium',
            done: false,
          },
        ],
      }),
      'Task added for today.',
    );
  };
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
    const action = () => {
      completeLock.current = false;
      void save(
        (s) => ({ ...s, timer: null }),
        'Timer reset. Completed sessions are kept.',
      );
    };
    if (timer && remaining < timer.duration)
      setConfirmAction({
        title: 'Reset this session?',
        description:
          'This session’s elapsed time will not be logged. Completed sessions are kept.',
        action,
      });
    else action();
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
  const subjects = [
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
  const navigateHub = useCallback((section: string, day?: string) => {
    if (day) setDate(day);
    if (
      section === 'calendar' ||
      section === 'subjects' ||
      section === 'goals'
    ) {
      setPlannerSection(section);
      setView('pilot');
    } else if (section === 'profile') {
      setSettingsSection('profile');
      setView('settings');
    } else {
      setProgressSection(section === 'reports' ? 'reports' : section);
      setView('insights');
    }
  }, []);
  const navigate = (next: View) => {
    setView(next);
    if (next === 'today') setDate(dateIST());
    if (next === 'pilot') setPlanningRequest(null);
  };
  const planDay = () => {
    setPlannerSection('week');
    setView('pilot');
    setPlanningRequest({ days: 1, id: Date.now() });
  };
  const beginTaskFocus = async (task: Task, minutes = state.focusMinutes) => {
    if (stateRef.current.timer) {
      setView('focus');
      return;
    }
    if (
      task.done ||
      !ready ||
      busy ||
      !Number.isInteger(minutes) ||
      minutes < 1 ||
      minutes > 180
    )
      return;
    completeLock.current = false;
    const ok = await save((s) => {
      const at = Date.now();
      startTaskFocus(s, task.id, at, crypto.randomUUID());
      s.timer!.duration = s.timer!.remaining = minutes * 60;
      s.timer!.end = at + minutes * 60000;
      return s;
    }, 'Focus started. You’ve got this.');
    if (ok) {
      setTimerMode('focus');
      setFocusTask(task.title);
      setFocusSubject(
        (stateRef.current.timer as Timer | null)?.subjectId || '',
      );
      setFocusTopic('');
      setDate(dateIST());
      setView('focus');
      setZen(false);
    }
  };
  const commitVoice = async (proposal: VoiceProposal) => {
    const before = structuredClone(stateRef.current);
    const appliedAt = Date.now();
    if (proposal.kind === 'focus') completeLock.current = false;
    const okay = await save(
      (s) => applyVoiceProposal(s, proposal, revision.current, Date.now()),
      'Your confirmed change was saved.',
    );
    if (!okay) return false as const;
    const savedRevision = revision.current;
    if (proposal.kind === 'focus') {
      setTimerMode('focus');
      setFocusTask(proposal.title);
      setFocusSubject(stateRef.current.timer?.subjectId || '');
      setFocusTopic('');
      setDate(dateIST());
      setView('focus');
      setZen(false);
    }
    return {
      undo: async () => {
        if (revision.current !== savedRevision) return false;
        return save(
          (s) =>
            undoVoiceState(before, s, proposal.kind, appliedAt, Date.now()),
          'Voice change undone.',
        );
      },
    };
  };
  const commitArc = async (action: ArcAction) => {
    const okay = await save(
      (s) => applyArcAction(s, action, revision.current, Date.now()),
      'ARC change saved in Grove.',
    );
    if (!okay) return false as const;
    const savedRevision = revision.current;
    return {
      undo: async () =>
        revision.current !== savedRevision
          ? false
          : save(
              (s) => undoArcAction(s, action.id, revision.current),
              'ARC change undone; audit receipt retained.',
            ),
    };
  };
  const saveArcMemory: ArcMemorySave = (record, id) => save((s) => ({
    ...s, arc: {version:1,actions:s.arc?.actions ?? [],memory:reviseArcMemory(s.arc?.memory ?? emptyArcMemory(),record,id)},
  }), record ? 'ARC memory saved.' : 'ARC memory deleted.');
  const postponeTask = (task: Task) => {
    void changeTask(task.id, true);
  };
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
            {!t.done && (
              <button
                className="icon-button task-focus"
                aria-label={
                  timer
                    ? `Continue focus before ${t.title}`
                    : `Focus on ${t.title}`
                }
                disabled={busy || !ready}
                onClick={() => void beginTaskFocus(t)}
              >
                <Play size={14} />
                <span>{timer ? 'Continue' : 'Focus'}</span>
              </button>
            )}
            {!t.done && (
              <button
                className="icon-button task-postpone"
                disabled={busy || !ready}
                aria-label={`Move ${t.title} to ${shiftDate(t.due < today ? today : t.due, 1)}`}
                title="Move to the next day"
                onClick={() => postponeTask(t)}
              >
                <CalendarDays size={14} />
                <span>Postpone</span>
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
          Back to focus <ArrowUpRight size={16} />
        </button>
      )}
    </section>
  );
  const section =
    view === 'pilot'
      ? plannerSection
      : view === 'insights'
        ? progressSection
        : settingsSection;
  const subnav =
    view === 'pilot' || view === 'insights' || view === 'settings'
      ? SECTIONS[view]
      : [];
  const greeting =
    h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  return (
    <div className="grove-shell grove-redesign time-first">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <aside className="ux-sidebar">
        <Link className="brand" href="/" aria-label="Grove home">
          <span className="brand-icon">
            <Sprout size={24} />
          </span>
          <span className="brand-word">
            grove<span className="brand-period">.</span>
          </span>
        </Link>
        <p className="brand-caption">YOUR DAILY SYSTEM</p>
        <span className="nav-label">YOUR WORKSPACE</span>
        <Navigation view={view} setView={navigate} />
        <div className="ux-sidebar-bottom">
          <span className="ux-sidebar-leaf">
            <Sprout size={20} />
          </span>
          <p>
            Small steps.
            <br />
            <em>Meaningful progress.</em>
          </p>
          <span className="ux-account-status">
            <CloudCheck size={13} /> {displayName}
          </span>
        </div>
      </aside>
      <main
        className={`workspace ux-workspace ${view === 'today' ? 'home-workspace' : ''}`}
        id="main-content"
        tabIndex={-1}
      >
        <header className="topbar">
          <div className="ux-location">
            <span>GROVE /</span>
            <strong>{NAV.find((n) => n.id === view)?.label}</strong>
          </div>
          <div className="topbar-right">
            <LocalCoach
              accountId={account.id}
              onArcCommit={commitArc}
              onArcMemorySave={saveArcMemory}
              mode={coachMode}
              onModeChange={setCoachMode}
              revision={voiceRevision}
              onVoiceCommit={commitVoice}
              onVoiceNavigate={(view, section) => {
                navigate(view);
                if (view === 'pilot' && section && section !== 'log')
                  setPlannerSection(section);
                if (view === 'insights' && section === 'log')
                  setProgressSection('log');
              }}
              onVoicePlan={(days) => {
                setPlannerSection('week');
                setView('pilot');
                setPlanningRequest({ days, id: Date.now() });
              }}
              open={coachOpen}
              onOpenChange={setCoachOpen}
              onConnectionStatus={setCoachStatus}
              state={state}
              now={now}
              disabled={!ready || busy}
              onChoose={(id) => {
                setHomeTaskId(id);
                setView('today');
              }}
              onFocus={beginTaskFocus}
              onEdit={openTask}
              onPlan={planDay}
            />
            <output className="save-status">
              {busy ? (
                <>
                  <LoaderCircle size={13} className="spinning" /> Saving…
                </>
              ) : error ? (
                'Not saved'
              ) : ready ? (
                <>
                  <CloudCheck size={14} /> Saved
                </>
              ) : (
                'Connecting…'
              )}
            </output>
            {timer && (
              <button
                className="ux-live-timer"
                onClick={() => setView('focus')}
                aria-label="Continue focus session"
              >
                <TimerIcon size={14} />
                {String(Math.floor(remaining / 60)).padStart(2, '0')}:
                {String(remaining % 60).padStart(2, '0')}
              </button>
            )}
            <button
              className="primary topbar-add"
              onClick={newTask}
              disabled={!ready || busy}
            >
              <Plus size={16} />
              <span>Add task</span>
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
          <div className="ux-page-heading">
            <div>
              <p className="eyebrow">
                {view === 'today'
                  ? today
                    ? formatDate(today, {
                        weekday: 'long',
                        day: 'numeric',
                        month: 'long',
                      }) + ' · IST'
                    : 'YOUR DAY'
                  : view === 'pilot'
                    ? 'A LITTLE STRUCTURE, MORE SPACE'
                    : view === 'focus'
                      ? 'ONE THING AT A TIME'
                      : view === 'insights'
                        ? 'YOUR EFFORT, OVER TIME'
                        : view === 'settings'
                          ? 'MAKE GROVE YOURS'
                          : 'LESS TO REMEMBER, MORE ROOM TO THINK'}
              </p>
              <h1>
                {view === 'today' ? (
                  <>
                    Let <em>your day take shape.</em>
                  </>
                ) : view === 'tasks' ? (
                  <>
                    Your tasks<span>.</span>
                  </>
                ) : view === 'pilot' ? (
                  <>
                    A week that works for you<span>.</span>
                  </>
                ) : view === 'focus' ? (
                  <>
                    Make room to focus<span>.</span>
                  </>
                ) : view === 'insights' ? (
                  <>
                    See how far you’ve come<span>.</span>
                  </>
                ) : (
                  <>
                    Your space, your way<span>.</span>
                  </>
                )}
              </h1>
              <p>
                {view === 'today'
                  ? 'Make time for what matters. Your next step is always close.'
                  : view === 'tasks'
                    ? 'Capture it, give it a day, then take it one step at a time.'
                    : view === 'pilot'
                      ? 'Plan around your real life. Review every recommendation before saving.'
                      : view === 'focus'
                        ? 'Choose a task and settle in. Your timer stays with you across Grove.'
                        : view === 'insights'
                          ? 'Real study sessions, completed work, and the habits you’re building.'
                          : 'A few thoughtful preferences. Everything in its place.'}
              </p>
            </div>
            {view === 'today' && (
              <div className="tf-greeting">
                <strong>
                  {greeting}, {firstName}.
                </strong>
                <span>A little structure. A little more space.</span>{' '}
                <button
                  className="text-button voice-home-trigger"
                  disabled={!ready || busy}
                  onClick={() => {
                    setCoachMode('talk');
                    setCoachOpen(true);
                  }}
                >
                  <Mic size={16} /> Talk to ARC
                </button>
                <button
                  className="secondary ux-plan-day"
                  disabled={!ready || busy}
                  onClick={planDay}
                >
                  <CalendarDays size={16} /> Plan my day{' '}
                  <ArrowUpRight size={14} />
                </button>
              </div>
            )}
          </div>
          {subnav.length > 0 && (
            <nav
              className="ux-subnav"
              aria-label={`${NAV.find((n) => n.id === view)?.label} sections`}
            >
              {subnav.map(([id, label]) => (
                <button
                  key={id}
                  aria-current={section === id ? 'page' : undefined}
                  className={section === id ? 'active' : ''}
                  onClick={() => {
                    if (view === 'pilot') setPlannerSection(id);
                    else if (view === 'insights') setProgressSection(id);
                    else setSettingsSection(id);
                  }}
                >
                  {label}
                </button>
              ))}
            </nav>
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
              <div className="ux-home-grid">
                <div className="ux-clock-column">
                  <section className="panel clock-panel">
                    <div className="clock-controls">
                      <div className="panel-heading">
                        <div>
                          <h2>
                            <Clock3 size={16} /> Clock
                          </h2>
                          <small className="tf-clock-meta">
                            {live
                              ? 'LIVE · ASIA / KOLKATA'
                              : 'DAY PREVIEW · IST'}
                          </small>
                        </div>
                        <span className="pill live">
                          <span />
                          {live ? 'Live clock' : 'Day preview'}
                        </span>
                      </div>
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
                      Your time, at a glance <span aria-hidden="true">·</span>{' '}
                      Select a block to edit
                    </p>
                    <div className="tf-clock-footer">
                      {' '}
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
                              {live
                                ? current?.title || 'Free time'
                                : 'Day preview'}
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
                      <button
                        className="text-button"
                        onClick={newBlock}
                        disabled={!ready || busy}
                      >
                        <Plus size={14} /> Add time
                      </button>
                    </div>
                  </section>

                  <details className="ux-day-details" id="home-schedule">
                    <summary>
                      <span>
                        <CalendarDays size={15} /> Day schedule{' '}
                        <small>{blocks.length} blocks</small>
                      </span>
                      <ChevronRight size={15} />
                    </summary>
                    <div className="tf-routine-settings">
                      {' '}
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
                        <Plus size={15} /> Add block
                      </button>
                    </div>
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
                  </details>
                </div>
                <aside
                  className="ux-home-assistant"
                  aria-label="Your next steps"
                >
                  {ready && (
                    <MobileNextAction
                      state={state}
                      today={today}
                      disabled={busy}
                      onFocus={beginTaskFocus}
                      onContinue={() => setView('focus')}
                      onPlan={planDay}
                      onToggle={toggleTask}
                      onPostpone={postponeTask}
                      selectedTaskId={homeTaskId}
                      onChooseTask={setHomeTaskId}
                    />
                  )}

                  {ready ? (
                    <DailyPilot
                      accountId={account.id}
                      coachStatus={coachStatus}
                      onSchedule={() => {
                        setDate(today);
                        setFullDay(true);
                        const schedule = document.getElementById(
                          'home-schedule',
                        ) as HTMLDetailsElement | null;
                        if (schedule) {
                          schedule.open = true;
                          schedule
                            .querySelector('summary')
                            ?.focus({ preventScroll: true });
                          schedule.scrollIntoView({
                            behavior: window.matchMedia(
                              '(prefers-reduced-motion: reduce)',
                            ).matches
                              ? 'instant'
                              : 'smooth',
                            block: 'start',
                          });
                        }
                      }}
                      key={today}
                      state={state}
                      today={today}
                      now={now}
                      name={displayName}
                      disabled={busy}
                      save={save}
                      onFocus={beginTaskFocus}
                      onToggle={toggleTask}
                      onPostpone={postponeTask}
                      onTask={openTask}
                      onTasks={(when) => {
                        setTaskWhen(when || 'all');
                        setFilter('open');
                        setQuery('');
                        setSubject('all');
                        setView('tasks');
                      }}
                      onPlan={planDay}
                      onContinue={() => setView('focus')}
                      onQuickAdd={quickAdd}
                      selectedTaskId={homeTaskId}
                      onChooseTask={setHomeTaskId}
                    />
                  ) : (
                    <output className="ux-loading">
                      <LoaderCircle size={20} className="spinning" /> Bringing
                      your day together…
                    </output>
                  )}
                  <section
                    className="tf-coach-card"
                    aria-label="ARC introduction"
                  >
                    <span className="eyebrow">
                      <Sparkles size={14} /> A LITTLE PERSPECTIVE
                    </span>
                    <h2>
                      Less planning.
                      <br />
                      <em>More doing.</em>
                    </h2>
                    <p>
                      Think through your next step with ARC, your personal
                      agent. Keep your tasks, plans and progress together in
                      Grove.
                    </p>
                    <button
                      className="text-button"
                      disabled={!ready || busy}
                      onClick={() => setCoachOpen(true)}
                    >
                      Open ARC <ArrowUpRight size={14} />
                    </button>
                  </section>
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
                  <details className="ux-notes">
                    <summary>
                      <span>
                        Quick notes
                        {notes !== state.notes && (
                          <span
                            className="unsaved-dot"
                            aria-label="Unsaved note"
                          />
                        )}
                      </span>
                      <Plus size={14} />
                    </summary>
                    <textarea
                      aria-label="Study notes"
                      maxLength={10000}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="A thought to come back to…"
                    />
                    <button
                      className="text-button"
                      disabled={!ready || busy || notes === state.notes}
                      onClick={() =>
                        void save((s) => ({ ...s, notes }), 'Note saved.')
                      }
                    >
                      <Check size={14} /> Save note
                    </button>
                    <small>
                      {notes !== state.notes
                        ? 'Unsaved note'
                        : 'Saved across your days.'}
                    </small>
                  </details>
                </aside>
              </div>
              {ready && (
                <HomeDetails
                  state={state}
                  today={today}
                  disabled={busy}
                  onTask={openTask}
                  onHub={navigateHub}
                />
              )}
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
          {view === 'pilot' && plannerSection === 'week' && ready && (
            <WeeklyPlanner
              key={planningRequest?.id || 'weekly'}
              initialDays={planningRequest?.days}
              initialSetup={planningRequest?.setup}
              state={state}
              disabled={busy}
              save={save}
              onHub={navigateHub}
            />
          )}
          {view === 'pilot' && !ready && <output>Loading your planner…</output>}
          {view === 'focus' && (
            <div className="ux-focus-layout">
              {!zen && focusPanel}
              <aside className="ux-focus-help">
                <span className="eyebrow">A LITTLE AT A TIME</span>
                <h2>One session is a start.</h2>
                <p>
                  Choose a task, or start a session with no task attached.
                  Completed focus time is recorded in Progress.
                </p>
                <button
                  className="text-button"
                  onClick={() => setView('tasks')}
                >
                  Choose from my tasks <ArrowUpRight size={14} />
                </button>
                <button
                  className="text-button"
                  onClick={() => navigateHub('log')}
                >
                  View study history <ArrowUpRight size={14} />
                </button>
              </aside>
            </div>
          )}
          {view === 'settings' && settingsSection === 'preferences' && (
            <div className="ux-settings-grid">
              <section className="ux-setting">
                <div>
                  <span className="eyebrow">LOOK & FEEL</span>
                  <h2>Comfortably yours.</h2>
                  <p>Your theme, account, and sign-in settings.</p>
                </div>
                <AccountMenu
                  name={displayName}
                  email={account.email}
                  disabled={!ready || busy}
                  theme={state.theme || 'grove'}
                  onThemeChange={(theme) => save((s) => ({ ...s, theme }))}
                  triggerLabel="Account & appearance"
                />
              </section>
              <section className="ux-setting">
                <div>
                  <span className="eyebrow">YOUR STUDY RHYTHM</span>
                  <h2>Focus & reminders</h2>
                  <p>
                    {state.focusMinutes}-minute focus sessions ·{' '}
                    {minutesLabel(state.goal)} daily goal
                  </p>
                </div>
                <div className="ux-setting-actions">
                  <button
                    className="secondary"
                    onClick={openSettings}
                    disabled={!ready || busy}
                  >
                    <TimerIcon size={15} /> Focus preferences
                  </button>
                  <button className="text-button" onClick={enableAlerts}>
                    {alerts ? <BellRing size={15} /> : <Bell size={15} />}{' '}
                    {alerts ? 'Turn off reminders' : 'Enable reminders'}
                  </button>
                  <small>
                    Reminders work on this device while Grove is open.
                  </small>
                </div>
              </section>
              <section className="ux-setting">
                <div>
                  <span className="eyebrow">A WEEK THAT FITS</span>
                  <h2>Availability & learning priorities</h2>
                  <p>
                    Study windows, exam mode, session length, and the goals that
                    guide your recommendations.
                  </p>
                </div>
                <button
                  className="secondary"
                  onClick={() => {
                    setPlannerSection('week');
                    setPlanningRequest({ setup: true, id: Date.now() });
                    setView('pilot');
                  }}
                >
                  Open planning setup <ArrowUpRight size={14} />
                </button>
              </section>
              <InstallGrove accountId={account.id} />
              <ConnectArc disabled={!ready || busy} />
            </div>
          )}
          {view === 'insights' && progressSection === 'reports' && ready && (
            <WeeklyReview state={state} today={today} />
          )}
          {((view === 'pilot' && plannerSection !== 'week') ||
            view === 'insights' ||
            (view === 'settings' && settingsSection === 'profile')) && (
            <StudyHub
              key={`${view}:${section}`}
              state={state}
              save={save}
              ready={ready}
              busy={busy}
              today={today}
              onPlan={openPlan}
              reportOnly={view === 'insights' && progressSection === 'reports'}
              calendarOnly={view === 'pilot' && plannerSection === 'calendar'}
              embedded
              initialSection={section}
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
      <Navigation mobile view={view} setView={navigate} />
      {message && (
        <output className="toast-message">
          <Check size={17} />
          <span>{message}</span>
          {undo && (
            <button
              className="text-button ux-undo"
              disabled={busy}
              onClick={() => void undoTask()}
            >
              Undo
            </button>
          )}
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
                  aria-label="Subject"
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
              Time blocks give your day shape. All times are IST.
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
              Completed focus sessions appear in Progress → Study history. A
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
    </div>
  );
}
