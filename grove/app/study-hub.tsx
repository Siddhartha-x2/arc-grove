'use client';
import { memo, useState, type ReactNode } from 'react';
import {
  BookOpen,
  Plus,
  Pencil,
  Trash2,
  ArrowUpRight,
  Check,
  Upload,
  Copy,
  Download,
  Target,
  Heart,
  Timer,
  GraduationCap,
  ListChecks,
  UserRound,
} from 'lucide-react';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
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
import { Progress } from '@/components/ui/progress';
import {
  type PlannerState,
  dateIST,
  shiftDate,
  formatDate,
  minutesLabel,
  COLORS,
} from '@/lib/planner';
import {
  type Subject,
  type Topic,
  type StudyGoal,
  type AcademicEvent,
  SEMESTERS,
  STUDY_TYPES,
  MARK_TYPES,
} from '@/lib/academy';
import {
  subjectProgress,
  semesterProgress,
  attendanceStats,
  goalStatus,
  streak,
  periodStart,
  recommendations,
  progressText,
  parseSyllabus,
} from '@/lib/study';
import { validState } from '@/lib/validation';
import Calendar from './calendar';
import type { Task } from '@/lib/planner';

type Save = (
  update: (s: PlannerState) => PlannerState,
  message?: string,
) => Promise<boolean>;
type Props = {
  state: PlannerState;
  save: Save;
  ready: boolean;
  busy: boolean;
  today: string;
  onPlan: (date: string) => void;
  embedded?: boolean;
  reportOnly?: boolean;
  calendarOnly?: boolean;
  initialSection?: string;
  onNavigate: (section: string) => void;
  date: string;
  onDate: (date: string) => void;
  onTask: (task: Task) => void;
  onNewTask: (date: string) => void;
  onToggleTask: (id: string) => void;
};
type EditorKind =
  | 'subject'
  | 'session'
  | 'goal'
  | 'mark'
  | 'event'
  | 'wellbeing'
  | 'profile';
type Editor = { kind: EditorKind; id: string; values: Record<string, string> };
type Field = {
  key: string;
  label: string;
  type?: 'number' | 'date' | 'time' | 'textarea';
  required?: boolean;
  min?: number;
  max?: number;
  step?: string;
  options?: { value: string; label: string }[];
  wide?: boolean;
};
const options = (values: string[]) =>
  values.map((value) => ({ value, label: value }));
const uid = () => crypto.randomUUID();
function Picker({
  value,
  onChange,
  items,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  items: { value: string; label: string }[];
  label: string;
}) {
  return (
    <Select
      value={value}
      items={items}
      onValueChange={(v) => v !== null && onChange(v)}
    >
      <SelectTrigger aria-label={label} className="hub-input">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((o) => (
          <SelectItem value={o.value} key={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
function Empty({
  children,
  action,
}: {
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="hub-empty">
      <BookOpen size={25} />
      <p>{children}</p>
      {action}
    </div>
  );
}
function Panel({
  title,
  children,
  action,
  className = '',
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`hub-panel ${className}`}>
      <div className="hub-panel-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
}) {
  return (
    <div className="hub-stat">
      <span>{label}</span>
      <strong>{value}</strong>
      {hint && <small>{hint}</small>}
    </div>
  );
}
function Meter({
  label,
  value,
  detail,
}: {
  label: string;
  value: number;
  detail?: string;
}) {
  return (
    <div className="hub-meter">
      <div>
        <span>{label}</span>
        <strong>{detail ?? `${value}%`}</strong>
      </div>
      <Progress value={Math.max(0, Math.min(100, value))} aria-label={label} />
    </div>
  );
}
function Actions({
  label,
  edit,
  remove,
  disabled,
}: {
  label: string;
  edit?: () => void;
  remove: () => void;
  disabled: boolean;
}) {
  return (
    <div className="hub-row-actions">
      {edit && (
        <button
          className="icon-button"
          disabled={disabled}
          onClick={edit}
          aria-label={`Edit ${label}`}
        >
          <Pencil size={15} />
        </button>
      )}
      <button
        className="icon-button"
        disabled={disabled}
        onClick={remove}
        aria-label={`Delete ${label}`}
      >
        <Trash2 size={15} />
      </button>
    </div>
  );
}
const SECTIONS = [
  ['subjects', 'Subjects', BookOpen],
  ['log', 'Study log', Timer],
  ['goals', 'Goals', Target],
  ['attendance', 'Attendance', ListChecks],
  ['exams', 'Exams & marks', GraduationCap],
  ['wellbeing', 'Wellbeing', Heart],
  ['profile', 'Profile', UserRound],
] as const;

function StudyHub({
  state,
  save,
  ready,
  busy,
  today: givenToday,
  onPlan,
  embedded = false,
  reportOnly = false,
  calendarOnly = false,
  initialSection = 'subjects',
  onNavigate,
  date,
  onDate,
  onTask,
  onNewTask,
  onToggleTask,
}: Props) {
  const today = givenToday || dateIST(),
    a = state.academy,
    disabled = !ready || busy;
  const [section, setSection] = useState(initialSection),
    [semester, setSemester] = useState('all'),
    [period, setPeriod] = useState('week'),
    [goalFilter, setGoalFilter] = useState('all');
  const [editor, setEditor] = useState<Editor | null>(null),
    [error, setError] = useState('');
  const [topicEditor, setTopicEditor] = useState<Subject | null>(null),
    [topicDirty, setTopicDirty] = useState(false);
  const [confirm, setConfirm] = useState<{
    title: string;
    description: string;
    action: () => void;
  } | null>(null);
  const [attendanceDate, setAttendanceDate] = useState(today);
  const [share, setShare] = useState(false),
    [copyStatus, setCopyStatus] = useState('');
  const [importOpen, setImportOpen] = useState(false),
    [importText, setImportText] = useState(''),
    [importStatus, setImportStatus] = useState(''),
    [extracting, setExtracting] = useState(false),
    [importRows, setImportRows] = useState<ReturnType<typeof parseSyllabus>>(
      [],
    );
  const [search, setSearch] = useState('');
  const subjectName = (id?: string) =>
    a.subjects.find((s) => s.id === id)?.name || 'Open study';
  const topicName = (subjectId?: string, topicId?: string) =>
    a.subjects
      .find((s) => s.id === subjectId)
      ?.topics.find((t) => t.id === topicId)?.title || '';
  const linkedLabel = (r: { subjectId?: string; topicId?: string }) =>
    [r.subjectId && subjectName(r.subjectId), topicName(r.subjectId, r.topicId)]
      .filter(Boolean)
      .join(' · ');
  const shownSubjects = a.subjects.filter(
    (s) => semester === 'all' || s.semester === semester,
  );
  const start = periodStart(today, period),
    subjectIds = new Set(shownSubjects.map((s) => s.id));
  const sessions = state.sessions.filter(
    (s) =>
      s.date >= start &&
      s.date <= today &&
      (semester === 'all' || subjectIds.has(s.subjectId || '')),
  );
  const total = sessions.reduce((n, s) => n + s.minutes, 0);
  const dailyMinutes = new Map<string, number>();
  for (const s of sessions)
    dailyMinutes.set(s.date, (dailyMinutes.get(s.date) || 0) + s.minutes);
  const chartMax = Math.max(state.goal, ...dailyMinutes.values());
  const goals = a.goals.filter(
    (g) =>
      g.due >= start &&
      g.due <= today &&
      (semester === 'all' || subjectIds.has(g.subjectId)),
  );
  const att = attendanceStats(
    a.attendance.filter(
      (r) =>
        r.date >= start &&
        r.date <= today &&
        (semester === 'all' || subjectIds.has(r.subjectId)),
    ),
    a.profile.attendanceTarget,
  );
  const recs = recommendations(state, today);
  const commit = async (mutate: (s: PlannerState) => void, message: string) => {
    const next = structuredClone(state);
    mutate(next);
    if (!validState(next)) {
      setError(
        'Check the dates, amounts, and linked subjects. Some details are outside the supported limits.',
      );
      return false;
    }
    setError('');
    return save((s) => {
      mutate(s);
      return s;
    }, message);
  };
  const remove = (
    kind:
      | 'subjects'
      | 'goals'
      | 'marks'
      | 'events'
      | 'wellbeing'
      | 'attendance'
      | 'sessions',
    id: string,
    title: string,
  ) =>
    setConfirm({
      title: `Remove ${title}?`,
      description:
        kind === 'subjects'
          ? 'This removes its topics. Study sessions, goals, and events stay as unlinked records. Attendance and marks for this subject are also removed.'
          : 'This entry will be removed from your saved study records.',
      action: () => {
        void commit((s) => {
          if (kind === 'sessions')
            s.sessions = s.sessions.filter((r) => r.id !== id);
          else if (kind === 'subjects') {
            s.academy.subjects = s.academy.subjects.filter((r) => r.id !== id);
            s.academy.attendance = s.academy.attendance.filter(
              (r) => r.subjectId !== id,
            );
            s.academy.marks = s.academy.marks.filter((r) => r.subjectId !== id);
            for (const r of [
              ...s.sessions,
              ...s.academy.goals,
              ...s.academy.events,
              ...(s.timer ? [s.timer] : []),
            ])
              if (r.subjectId === id) {
                r.subjectId = '';
                if ('topicId' in r) r.topicId = '';
              }
          } else
            s.academy[kind] = s.academy[kind].filter(
              (r) => r.id !== id,
            ) as never;
        }, 'Entry removed.');
      },
    });
  const openEditor = (kind: EditorKind, record?: object, date = today) => {
    const defaults: Record<EditorKind, Record<string, string>> = {
      subject: {
        name: '',
        code: '',
        semester: a.profile.semester,
        credits: '3',
        color: '2',
      },
      session: {
        task: '',
        subjectId: '',
        topicId: '',
        date,
        minutes: '25',
        studyType: 'Theory',
        difficulty: 'Medium',
        notes: '',
        source: 'manual',
      },
      goal: {
        title: '',
        start: date,
        due: date,
        horizon: 'daily',
        target: '1',
        current: '0',
        unit: 'steps',
        subjectId: '',
        topicId: '',
      },
      mark: {
        title: '',
        date,
        subjectId: a.subjects[0]?.id || '',
        type: 'Internal 1',
        obtained: '',
        maximum: '30',
      },
      event: {
        title: '',
        date,
        endDate: date,
        kind: section === 'exams' ? 'exam' : 'event',
        subjectId: '',
        time: '',
        duration: '0',
        location: '',
        notes: '',
      },
      wellbeing: {
        date,
        sleep: '',
        exercise: '',
        exerciseType: '',
        water: '',
        steps: '',
        weight: '',
        mood: '',
        notes: '',
      },
      profile: Object.fromEntries(
        Object.entries(a.profile).map(([k, v]) => [k, String(v)]),
      ),
    };
    const values = {
      ...defaults[kind],
      ...Object.fromEntries(
        Object.entries(record || {})
          .filter(([, v]) => !Array.isArray(v))
          .map(([k, v]) => [k, v == null ? '' : String(v)]),
      ),
    };
    setError('');
    setEditor({ kind, id: values.id || uid(), values });
  };
  const subjectOptions = [
    { value: '', label: 'No subject linked' },
    ...a.subjects.map((s) => ({
      value: s.id,
      label: `${s.name} · ${s.semester}`,
    })),
  ];
  const topicOptions = [
    { value: '', label: 'No specific topic' },
    ...(
      a.subjects.find((s) => s.id === editor?.values.subjectId)?.topics || []
    ).map((t) => ({ value: t.id, label: t.title })),
  ];
  const subjectField: Field = {
    key: 'subjectId',
    label: 'Subject',
    options: subjectOptions,
  };
  const topicField: Field = {
    key: 'topicId',
    label: 'Topic',
    options: topicOptions,
  };
  const dateField: Field = {
    key: 'date',
    label: 'Date',
    type: 'date',
    required: true,
  };
  const notesField: Field = {
    key: 'notes',
    label: 'Notes',
    type: 'textarea',
    max: 2000,
    wide: true,
  };
  const fields: Record<EditorKind, Field[]> = {
    subject: [
      {
        key: 'name',
        label: 'Subject name',
        required: true,
        max: 100,
        wide: true,
      },
      { key: 'code', label: 'Course code', max: 40 },
      { key: 'semester', label: 'Semester', options: options(SEMESTERS) },
      {
        key: 'credits',
        label: 'Credits',
        type: 'number',
        min: 0,
        max: 30,
        step: '.5',
        required: true,
      },
      {
        key: 'color',
        label: 'Colour',
        options: COLORS.map((c, i) => ({ value: String(i), label: c.name })),
      },
    ],
    session: [
      subjectField,
      topicField,
      { key: 'task', label: 'What did you work on?', max: 200, wide: true },
      dateField,
      {
        key: 'minutes',
        label: 'Minutes',
        type: 'number',
        min: 1,
        max: 720,
        required: true,
      },
      { key: 'studyType', label: 'Study type', options: options(STUDY_TYPES) },
      {
        key: 'difficulty',
        label: 'Difficulty',
        options: options(['Easy', 'Medium', 'Hard']),
      },
      notesField,
    ],
    goal: [
      { key: 'title', label: 'Goal', required: true, max: 200, wide: true },
      {
        key: 'horizon',
        label: 'Timeframe',
        options: [
          { value: 'daily', label: 'Today' },
          { value: 'weekly', label: 'This week' },
          { value: 'monthly', label: 'This month' },
          { value: 'long-term', label: 'Long-term' },
        ],
      },
      { key: 'unit', label: 'Measure in', max: 50 },
      { key: 'start', label: 'Start date', type: 'date', required: true },
      { key: 'due', label: 'Due date', type: 'date', required: true },
      {
        key: 'target',
        label: 'Target',
        type: 'number',
        min: 1,
        max: 1e6,
        required: true,
      },
      {
        key: 'current',
        label: 'Completed so far',
        type: 'number',
        min: 0,
        max: +(editor?.values.target || 1),
        required: true,
      },
      subjectField,
      topicField,
    ],
    mark: [
      subjectField,
      { key: 'type', label: 'Assessment type', options: options(MARK_TYPES) },
      {
        key: 'title',
        label: 'Assessment name',
        max: 150,
        required: true,
        wide: true,
      },
      dateField,
      {
        key: 'maximum',
        label: 'Maximum marks',
        type: 'number',
        min: 1,
        max: 10000,
        step: '.01',
        required: true,
      },
      {
        key: 'obtained',
        label: 'Marks obtained',
        type: 'number',
        min: 0,
        max: +(editor?.values.maximum || 10000),
        step: '.01',
        required: true,
      },
    ],
    event: [
      { key: 'title', label: 'Title', required: true, max: 150, wide: true },
      {
        key: 'kind',
        label: 'Event type',
        options: options(['exam', 'class', 'deadline', 'holiday', 'event']),
      },
      subjectField,
      dateField,
      { key: 'endDate', label: 'End date', type: 'date', required: true },
      { key: 'time', label: 'Start time · IST', type: 'time' },
      {
        key: 'duration',
        label: 'Duration (minutes, optional)',
        type: 'number',
        min: 0,
        max: 1440,
      },
      { key: 'location', label: 'Room or location', max: 100, wide: true },
      notesField,
    ],
    wellbeing: [
      dateField,
      {
        key: 'mood',
        label: 'Mood',
        options: [
          { value: '', label: 'Not recorded' },
          ...['Rough', 'Low', 'Okay', 'Good', 'Great'].map((label, i) => ({
            value: String(i + 1),
            label,
          })),
        ],
      },
      {
        key: 'sleep',
        label: 'Sleep (hours)',
        type: 'number',
        min: 0,
        max: 24,
        step: '.25',
      },
      {
        key: 'exercise',
        label: 'Exercise (minutes)',
        type: 'number',
        min: 0,
        max: 1440,
      },
      { key: 'exerciseType', label: 'Exercise type', max: 80 },
      {
        key: 'water',
        label: 'Water (glasses)',
        type: 'number',
        min: 0,
        max: 100,
        step: '.5',
      },
      { key: 'steps', label: 'Steps', type: 'number', min: 0, max: 200000 },
      {
        key: 'weight',
        label: 'Weight (kg)',
        type: 'number',
        min: 1,
        max: 500,
        step: '.1',
      },
      notesField,
    ],
    profile: [
      { key: 'name', label: 'Your name', max: 100, wide: true },
      { key: 'roll', label: 'Roll number', max: 60 },
      { key: 'department', label: 'Department', max: 100 },
      { key: 'semester', label: 'Semester', options: options(SEMESTERS) },
      { key: 'year', label: 'Academic year', max: 40 },
      {
        key: 'attendanceTarget',
        label: 'Attendance target (%)',
        type: 'number',
        min: 1,
        max: 99,
        required: true,
      },
    ],
  };
  const submitEditor = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editor) return;
    const { kind, id, values: v } = editor,
      n = (key: string) => Number(v[key] || 0),
      nullable = (key: string) => (v[key] === '' ? null : n(key));
    if (kind === 'mark' && !v.subjectId) {
      setError('Choose a subject for these marks.');
      return;
    }
    if (
      (kind === 'goal' && v.due < v.start) ||
      (kind === 'event' && v.endDate < v.date)
    ) {
      setError('The end date must be on or after the start date.');
      return;
    }
    if (['session', 'wellbeing', 'mark'].includes(kind) && v.date > today) {
      setError('Use today or a past date for completed activity.');
      return;
    }
    const ok = await commit((s) => {
      const upsert = <T extends { id: string }>(list: T[], r: T) =>
        list.some((x) => x.id === r.id)
          ? list.map((x) => (x.id === r.id ? r : x))
          : [...list, r];
      if (kind === 'subject')
        s.academy.subjects = upsert(s.academy.subjects, {
          id,
          name: v.name.trim(),
          code: v.code.trim(),
          semester: v.semester,
          credits: n('credits'),
          color: n('color'),
          topics: s.academy.subjects.find((r) => r.id === id)?.topics || [],
        });
      if (kind === 'session')
        s.sessions = upsert(s.sessions, {
          id,
          task: v.task.trim(),
          subjectId: v.subjectId,
          topicId: v.topicId,
          date: v.date,
          minutes: n('minutes'),
          studyType: v.studyType,
          difficulty: v.difficulty,
          notes: v.notes,
          source: v.source === 'timer' ? 'timer' : 'manual',
        });
      if (kind === 'goal')
        s.academy.goals = upsert(s.academy.goals, {
          id,
          title: v.title.trim(),
          start: v.start,
          due: v.due,
          horizon: v.horizon as StudyGoal['horizon'],
          target: n('target'),
          current: n('current'),
          unit: v.unit.trim(),
          subjectId: v.subjectId,
          topicId: v.topicId,
          ...(n('current') >= n('target')
            ? { completedAt: v.completedAt || today }
            : {}),
        });
      if (kind === 'mark')
        s.academy.marks = upsert(s.academy.marks, {
          id,
          title: v.title.trim(),
          date: v.date,
          subjectId: v.subjectId,
          type: v.type,
          obtained: n('obtained'),
          maximum: n('maximum'),
        });
      if (kind === 'event')
        s.academy.events = upsert(s.academy.events, {
          id,
          title: v.title.trim(),
          date: v.date,
          endDate: v.endDate,
          kind: v.kind as AcademicEvent['kind'],
          subjectId: v.subjectId,
          time: v.time,
          duration: n('duration'),
          location: v.location,
          notes: v.notes,
        });
      if (kind === 'wellbeing') {
        const existing = s.academy.wellbeing.find(
          (w) => w.date === v.date && w.id !== id,
        );
        s.academy.wellbeing = upsert(
          s.academy.wellbeing.filter((w) => w.id !== id),
          {
            id: existing?.id || id,
            date: v.date,
            sleep: nullable('sleep'),
            exercise: nullable('exercise'),
            exerciseType: v.exerciseType,
            water: nullable('water'),
            steps: nullable('steps'),
            weight: nullable('weight'),
            mood: nullable('mood'),
            notes: v.notes,
          },
        );
      }
      if (kind === 'profile')
        s.academy.profile = {
          name: v.name.trim(),
          roll: v.roll.trim(),
          department: v.department.trim(),
          semester: v.semester,
          year: v.year.trim(),
          attendanceTarget: n('attendanceTarget'),
        };
    }, 'Study records saved.');
    if (ok) setEditor(null);
  };
  const add = (kind: EditorKind, label: string) => (
    <button
      className="primary"
      disabled={disabled || (kind === 'mark' && !a.subjects.length)}
      onClick={() => openEditor(kind)}
    >
      <Plus size={16} />
      {label}
    </button>
  );
  const jump = (value: string) => {
    if (embedded || reportOnly || calendarOnly || value === 'calendar')
      onNavigate(value);
    else setSection(value);
    setSearch('');
  };
  const shareButton = (
    <button
      className="secondary"
      onClick={() => {
        setCopyStatus('');
        setShare(true);
      }}
    >
      <Copy size={15} />
      Progress summary
    </button>
  );
  const semesterPicker = (
    <Picker
      value={semester}
      onChange={setSemester}
      label="Filter semester"
      items={[
        { value: 'all', label: 'All semesters' },
        ...SEMESTERS.map((s) => ({ value: s, label: `Semester ${s}` })),
      ]}
    />
  );
  const report = (
    <>
      <div className="hub-toolbar">
        <div>
          <h2>Your progress, in perspective</h2>
          <p>Study time and records for the selected period.</p>
        </div>
        <div className="hub-controls">
          <Picker
            value={period}
            onChange={setPeriod}
            label="Report period"
            items={[
              { value: 'week', label: 'Last 7 days' },
              { value: 'month', label: 'Last 30 days' },
              { value: 'all', label: 'All time' },
            ]}
          />
          {semesterPicker}
          {shareButton}
        </div>
      </div>
      <div className="hub-stats hub-report-stats">
        <Stat
          label="Study time"
          value={minutesLabel(total)}
          hint={`${sessions.length} recorded ${sessions.length === 1 ? 'session' : 'sessions'}`}
        />
        <Stat
          label="Study streak"
          value={`${streak(state.sessions, today)} ${streak(state.sessions, today) === 1 ? 'day' : 'days'}`}
          hint="Across all subjects"
        />
        <Stat
          label="Attendance"
          value={att.percent === null ? '—' : `${att.percent.toFixed(1)}%`}
          hint={`${att.present} of ${att.held} recorded classes`}
        />
        <Stat
          label="Goals completed"
          value={
            goals.length
              ? `${goals.filter((g) => g.current >= g.target).length} / ${goals.length}`
              : '—'
          }
          hint="Goals due during this period"
        />
        <Stat
          label="Tasks completed"
          value={
            state.tasks.filter(
              (t) =>
                t.done &&
                t.completedAt &&
                t.completedAt >= start &&
                t.completedAt <= today &&
                (semester === 'all' ||
                  shownSubjects.some((s) => s.name === t.subject)),
            ).length
          }
          hint="During the selected period"
        />
        <Stat
          label="Study days"
          value={new Set(sessions.map((s) => s.date)).size}
          hint="Days with recorded study"
        />
      </div>
      <div className="hub-columns">
        <Panel title="Time by subject">
          {sessions.length ? (
            [
              ...shownSubjects.map((s) => ({ id: s.id, name: s.name })),
              ...(semester === 'all' ? [{ id: '', name: 'Open study' }] : []),
            ].map((s) => {
              const m = sessions
                .filter((r) => (r.subjectId || '') === s.id)
                .reduce((n, r) => n + r.minutes, 0);
              return m ? (
                <Meter
                  key={s.id}
                  label={s.name}
                  value={(m / total) * 100}
                  detail={minutesLabel(m)}
                />
              ) : null;
            })
          ) : (
            <Empty>
              Log a session or finish a focus timer to start your report.
            </Empty>
          )}
        </Panel>
        <Panel title="Syllabus progress">
          <p className="hub-note">
            Current progress · topic weights and subject credits. In-progress
            topics count halfway.
          </p>
          {[...new Set(shownSubjects.map((s) => s.semester))]
            .sort((x, y) => SEMESTERS.indexOf(x) - SEMESTERS.indexOf(y))
            .map((sem) => (
              <Meter
                key={sem}
                label={`Semester ${sem}`}
                value={semesterProgress(
                  shownSubjects.filter((s) => s.semester === sem),
                )}
              />
            ))}
          {!shownSubjects.length && (
            <Empty>Add subjects to track your syllabus.</Empty>
          )}
        </Panel>
      </div>
      <Panel title="Daily study time">
        <div className="hub-chart" aria-label="Daily study minutes">
          {Array.from({ length: period === 'week' ? 7 : 30 }, (_, i) =>
            shiftDate(today, i - (period === 'week' ? 6 : 29)),
          ).map((date) => {
            const m = dailyMinutes.get(date) || 0,
              max = chartMax;
            return (
              <div key={date} title={`${date}: ${minutesLabel(m)}`}>
                <span>{m ? minutesLabel(m) : ''}</span>
                <div className="hub-chart-track">
                  <i style={{ height: `${(m / max) * 100}%` }} />
                </div>
                <small>
                  {formatDate(
                    date,
                    period === 'week'
                      ? { weekday: 'short' }
                      : { day: 'numeric' },
                  )}
                </small>
                <span className="sr-only">
                  {date}: {m} minutes
                </span>
              </div>
            );
          })}
        </div>
        {period === 'all' && (
          <p className="hub-note">
            Daily chart shows the latest 30 days; totals above include all time.
          </p>
        )}
      </Panel>
    </>
  );
  const recent = [
    ...state.sessions.map((s) => ({
      id: `s${s.id}`,
      date: s.date,
      title: s.task || linkedLabel(s) || 'Focus session',
      detail: `${minutesLabel(s.minutes)} · study`,
    })),
    ...a.marks.map((m) => ({
      id: `m${m.id}`,
      date: m.date,
      title: m.title,
      detail: `${m.obtained}/${m.maximum} · ${subjectName(m.subjectId)}`,
    })),
    ...a.goals
      .filter((g) => g.completedAt)
      .map((g) => ({
        id: `g${g.id}`,
        date: g.completedAt!,
        title: g.title,
        detail: 'Goal completed',
      })),
  ]
    .sort((x, y) => y.date.localeCompare(x.date))
    .slice(0, 7);

  return (
    <div className="study-hub">
      {!reportOnly && !calendarOnly && (
        <Tabs
          value={section}
          onValueChange={(v) => jump(String(v))}
          className="hub-tabs-root"
        >
          <TabsList
            className={embedded ? 'hub-nav ux-embedded-nav' : 'hub-nav'}
            aria-label="Study hub sections"
          >
            {SECTIONS.map(([id, label, Icon]) => (
              <TabsTrigger key={id} value={id}>
                <Icon size={15} />
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value="subjects" className="hub-content">
            <div className="hub-toolbar">
              <div>
                <h2>Your syllabus, one topic at a time</h2>
                <p>
                  Group subjects by semester and give each topic its own weight.
                </p>
              </div>
              <div className="hub-controls">
                {semesterPicker}
                <button
                  className="secondary"
                  disabled={disabled}
                  onClick={() => {
                    setImportOpen(true);
                    setImportStatus('');
                  }}
                >
                  <Upload size={15} />
                  Import syllabus
                </button>
                {add('subject', 'Add subject')}
              </div>
            </div>
            {shownSubjects.length ? (
              [...new Set(shownSubjects.map((s) => s.semester))]
                .sort((x, y) => SEMESTERS.indexOf(x) - SEMESTERS.indexOf(y))
                .map((sem) => (
                  <section key={sem} className="hub-semester">
                    <h3>
                      Semester {sem}
                      <span>
                        {shownSubjects.filter((s) => s.semester === sem).length}{' '}
                        subjects
                      </span>
                    </h3>
                    <div className="hub-subject-grid">
                      {shownSubjects
                        .filter((s) => s.semester === sem)
                        .map((s) => (
                          <article
                            className="hub-subject-card"
                            key={s.id}
                            style={
                              {
                                '--subject-color': COLORS[s.color].text,
                              } as React.CSSProperties
                            }
                          >
                            <button
                              className="hub-subject-open"
                              onClick={() => {
                                setTopicEditor(structuredClone(s));
                                setTopicDirty(false);
                                setError('');
                              }}
                            >
                              <span className="hub-subject-icon">
                                <BookOpen size={20} />
                              </span>
                              <h4>{s.name}</h4>
                              <p>
                                {s.code || 'No course code'} · {s.credits}{' '}
                                credits
                              </p>
                              <Meter
                                label={`${s.topics.filter((t) => t.status === 'done').length} of ${s.topics.length} topics`}
                                value={subjectProgress(s)}
                              />
                              <span className="text-button">
                                Open topics <ArrowUpRight size={15} />
                              </span>
                            </button>
                            <Actions
                              label={s.name}
                              disabled={disabled}
                              edit={() => openEditor('subject', s)}
                              remove={() => remove('subjects', s.id, s.name)}
                            />
                          </article>
                        ))}
                    </div>
                  </section>
                ))
            ) : (
              <Empty action={add('subject', 'Add your first subject')}>
                Your syllabus belongs here. Add subjects yourself or import a
                PDF.
              </Empty>
            )}
          </TabsContent>
          <TabsContent value="log" className="hub-content">
            <div className="hub-toolbar">
              <div>
                <h2>Every session counts</h2>
                <p>
                  Timer sessions arrive automatically. Add offline study or
                  enrich any entry.
                </p>
              </div>
              {add('session', 'Log study')}
            </div>
            <label className="hub-search">
              <span className="sr-only">Search study sessions</span>
              <input
                className="hub-input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search subject, topic, or notes…"
              />
            </label>
            <Panel title="Study history">
              {state.sessions.length ? (
                <div className="hub-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Study session</th>
                        <th>Time</th>
                        <th>Type / difficulty</th>
                        <th>
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...state.sessions]
                        .filter((s) =>
                          `${s.task} ${linkedLabel(s)} ${s.notes || ''}`
                            .toLowerCase()
                            .includes(search.toLowerCase()),
                        )
                        .sort((x, y) => y.date.localeCompare(x.date))
                        .map((s) => (
                          <tr key={s.id}>
                            <td>
                              {formatDate(s.date, {
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                              })}
                            </td>
                            <td>
                              <strong>
                                {s.task ||
                                  topicName(s.subjectId, s.topicId) ||
                                  subjectName(s.subjectId)}
                              </strong>
                              <small>
                                {linkedLabel(s) || 'No subject linked'} ·{' '}
                                {s.source === 'manual'
                                  ? 'Manual log'
                                  : 'Focus timer'}
                              </small>
                              {s.notes && (
                                <p className="hub-row-note">{s.notes}</p>
                              )}
                            </td>
                            <td>{minutesLabel(s.minutes)}</td>
                            <td>
                              {s.studyType || 'Focus'}
                              <small>{s.difficulty || 'Not rated'}</small>
                            </td>
                            <td>
                              <Actions
                                label={s.task || 'session'}
                                disabled={disabled}
                                edit={() => openEditor('session', s)}
                                remove={() =>
                                  remove('sessions', s.id, 'this study session')
                                }
                              />
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty>
                  Finish a focus session or log the studying you did offline.
                </Empty>
              )}
            </Panel>
          </TabsContent>
          <TabsContent value="goals" className="hub-content">
            <div className="hub-toolbar">
              <div>
                <h2>Turn intentions into small wins</h2>
                <p>
                  Set a count, link a chapter, and follow your pace toward the
                  deadline.
                </p>
              </div>
              {add('goal', 'New goal')}
            </div>
            <div className="hub-controls">
              <Picker
                value={goalFilter}
                onChange={setGoalFilter}
                label="Goal timeframe"
                items={[
                  { value: 'all', label: 'All goals' },
                  { value: 'daily', label: 'Daily' },
                  { value: 'weekly', label: 'Weekly' },
                  { value: 'monthly', label: 'Monthly' },
                  { value: 'long-term', label: 'Long-term' },
                ]}
              />
            </div>
            <div className="hub-goal-grid">
              {a.goals
                .filter((g) => goalFilter === 'all' || g.horizon === goalFilter)
                .sort(
                  (x, y) =>
                    Number(x.current >= x.target) -
                      Number(y.current >= y.target) ||
                    x.due.localeCompare(y.due),
                )
                .map((g) => (
                  <article className="hub-panel hub-goal" key={g.id}>
                    <div className="hub-goal-head">
                      <span
                        className={`hub-badge ${['At risk', 'Behind', 'Overdue'].includes(goalStatus(g, today)) ? 'warning' : ''}`}
                      >
                        {goalStatus(g, today)}
                      </span>
                      <Actions
                        label={g.title}
                        disabled={disabled}
                        edit={() => openEditor('goal', g)}
                        remove={() => remove('goals', g.id, g.title)}
                      />
                    </div>
                    <h3>{g.title}</h3>
                    <p>{linkedLabel(g) || 'Personal study goal'}</p>
                    <Meter
                      label={`${g.current} / ${g.target} ${g.unit}`}
                      value={(g.current / g.target) * 100}
                    />
                    <div className="hub-goal-foot">
                      <span>
                        Due{' '}
                        {formatDate(g.due, { day: 'numeric', month: 'short' })}
                      </span>
                      <button
                        className="secondary"
                        disabled={disabled || g.current >= g.target}
                        onClick={() => {
                          void commit((s) => {
                            const goal = s.academy.goals.find(
                              (r) => r.id === g.id,
                            )!;
                            goal.current = Math.min(
                              goal.target,
                              goal.current + 1,
                            );
                            if (goal.current === goal.target)
                              goal.completedAt = today;
                          }, 'Goal progress saved.');
                        }}
                      >
                        <Plus size={14} />1
                      </button>
                      <button
                        className="text-button"
                        disabled={disabled || g.current >= g.target}
                        onClick={() => {
                          void commit((s) => {
                            const goal = s.academy.goals.find(
                              (r) => r.id === g.id,
                            )!;
                            goal.current = goal.target;
                            goal.completedAt = today;
                          }, 'Goal completed.');
                        }}
                      >
                        <Check size={15} />
                        Done
                      </button>
                    </div>
                  </article>
                ))}
            </div>
            {!a.goals.some(
              (g) => goalFilter === 'all' || g.horizon === goalFilter,
            ) && (
              <Empty>
                Choose something measurable: chapters revised, problems solved,
                or practice sessions.
              </Empty>
            )}
            <p className="hub-note">
              Pace compares your recorded progress with the time between the
              start and due dates.
            </p>
          </TabsContent>
          <TabsContent value="attendance" className="hub-content">
            <div className="hub-toolbar">
              <div>
                <h2>Keep your classes in view</h2>
                <p>One record per subject per day. Tap again to correct it.</p>
              </div>
              <label className="hub-inline-label">
                Class date
                <input
                  className="hub-input"
                  type="date"
                  max={today}
                  value={attendanceDate}
                  onChange={(e) =>
                    e.target.value && setAttendanceDate(e.target.value)
                  }
                />
              </label>
            </div>
            <Panel
              title={`Attendance · ${a.profile.attendanceTarget}% target`}
              action={
                <button
                  className="text-button"
                  onClick={() => openEditor('profile')}
                >
                  Edit target <Pencil size={14} />
                </button>
              }
            >
              {a.subjects.length ? (
                <div className="hub-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Subject</th>
                        <th>Recorded</th>
                        <th>Attendance</th>
                        <th>To reach / stay at target</th>
                        <th>Mark class</th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.subjects.map((s) => {
                        const sId = s.id;
                        const stats = attendanceStats(
                            a.attendance.filter((r) => r.subjectId === s.id),
                            a.profile.attendanceTarget,
                          ),
                          mark = a.attendance.find(
                            (r) =>
                              r.subjectId === s.id && r.date === attendanceDate,
                          );
                        return (
                          <tr key={s.id}>
                            <td>
                              <strong>{s.name}</strong>
                              <small>Semester {s.semester}</small>
                            </td>
                            <td>
                              {stats.present} / {stats.held}
                            </td>
                            <td>
                              <span
                                className={`hub-badge ${stats.needed ? 'warning' : ''}`}
                              >
                                {stats.percent === null
                                  ? 'No records'
                                  : `${stats.percent.toFixed(1)}%`}
                              </span>
                            </td>
                            <td>
                              {!stats.held
                                ? 'Mark your first class'
                                : stats.needed
                                  ? `Attend the next ${stats.needed} classes`
                                  : `${stats.canMiss} more absences before falling below target`}
                            </td>
                            <td>
                              <div className="hub-attendance-buttons">
                                {[true, false].map((present) => (
                                  <button
                                    key={String(present)}
                                    className={`secondary ${mark?.present === present ? 'selected' : ''}`}
                                    aria-pressed={mark?.present === present}
                                    disabled={
                                      disabled || attendanceDate > today
                                    }
                                    onClick={() => {
                                      void commit((s) => {
                                        const r = s.academy.attendance.find(
                                          (r) =>
                                            r.subjectId === sId &&
                                            r.date === attendanceDate,
                                        );
                                        if (r) r.present = present;
                                        else
                                          s.academy.attendance.push({
                                            id: uid(),
                                            subjectId: sId,
                                            date: attendanceDate,
                                            present,
                                          });
                                      }, 'Attendance saved.');
                                    }}
                                  >
                                    {present ? 'Present' : 'Absent'}
                                  </button>
                                ))}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty>Add subjects first, then mark each day’s classes.</Empty>
              )}
            </Panel>
            <Panel title="Recent class records">
              {a.attendance.length ? (
                [...a.attendance]
                  .sort((x, y) => y.date.localeCompare(x.date))
                  .slice(0, 60)
                  .map((r) => (
                    <div className="hub-record-row" key={r.id}>
                      <div>
                        <strong>{subjectName(r.subjectId)}</strong>
                        <small>
                          {formatDate(r.date)} ·{' '}
                          {r.present ? 'Present' : 'Absent'}
                        </small>
                      </div>
                      <Actions
                        label="attendance record"
                        disabled={disabled}
                        remove={() =>
                          remove('attendance', r.id, 'this class record')
                        }
                      />
                    </div>
                  ))
              ) : (
                <Empty>Your class history will appear here.</Empty>
              )}
            </Panel>
          </TabsContent>
          <TabsContent value="exams" className="hub-content">
            <div className="hub-toolbar">
              <div>
                <h2>Prepare, then see how it went</h2>
                <p>Your exam timetable and marks, together.</p>
              </div>
              <div className="hub-controls">
                {add('event', 'Schedule exam')}
                {add('mark', 'Record marks')}
              </div>
            </div>
            <Panel title="Exam timetable">
              {a.events.some((e) => e.kind === 'exam') ? (
                <div className="hub-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Date / time</th>
                        <th>Exam</th>
                        <th>Location</th>
                        <th>
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {a.events
                        .filter((e) => e.kind === 'exam')
                        .sort((x, y) => x.date.localeCompare(y.date))
                        .map((e) => (
                          <tr key={e.id}>
                            <td>
                              {formatDate(e.date, {
                                day: 'numeric',
                                month: 'short',
                                year: 'numeric',
                              })}
                              <small>
                                {e.time ? `${e.time} IST` : 'Time not set'}
                                {e.duration > 0 &&
                                  ` · ${minutesLabel(e.duration)}`}
                              </small>
                            </td>
                            <td>
                              <strong>{e.title}</strong>
                              <small>
                                {e.subjectId
                                  ? subjectName(e.subjectId)
                                  : 'No subject linked'}{' '}
                                ·{' '}
                                {e.date < today
                                  ? 'Past'
                                  : e.date === today
                                    ? 'Today'
                                    : 'Upcoming'}
                              </small>
                              {e.notes && (
                                <p className="hub-row-note">{e.notes}</p>
                              )}
                            </td>
                            <td>{e.location || '—'}</td>
                            <td>
                              <Actions
                                label={e.title}
                                disabled={disabled}
                                edit={() => openEditor('event', e)}
                                remove={() => remove('events', e.id, e.title)}
                              />
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty>Add upcoming exams with a date, time, and room.</Empty>
              )}
            </Panel>
            <Panel title="Performance by subject">
              <p className="hub-note">
                Recorded average: average percentage within each assessment
                type, then an equal average across recorded types. This is not
                an official final grade.
              </p>
              {a.subjects
                .filter((s) => a.marks.some((m) => m.subjectId === s.id))
                .map((s) => {
                  const marks = a.marks.filter((m) => m.subjectId === s.id),
                    types = [...new Set(marks.map((m) => m.type))];
                  const average =
                    types.reduce((n, type) => {
                      const rows = marks.filter((m) => m.type === type);
                      return (
                        n +
                        rows.reduce(
                          (n, m) => n + (m.obtained / m.maximum) * 100,
                          0,
                        ) /
                          rows.length
                      );
                    }, 0) / types.length;
                  return (
                    <div key={s.id}>
                      <Meter
                        label={s.name}
                        value={average}
                        detail={`${average.toFixed(1)}%`}
                      />
                      <div className="hub-mark-types">
                        {types.map((type) => {
                          const rows = marks.filter((m) => m.type === type);
                          return (
                            <span key={type}>
                              {type}:{' '}
                              {(
                                rows.reduce(
                                  (n, m) => n + (m.obtained / m.maximum) * 100,
                                  0,
                                ) / rows.length
                              ).toFixed(1)}
                              %
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              {!a.marks.length && (
                <Empty>
                  Record an assessment to see your subject averages.
                </Empty>
              )}
            </Panel>
            <Panel title="Recorded marks">
              {[...a.marks]
                .sort((x, y) => y.date.localeCompare(x.date))
                .map((m) => (
                  <div className="hub-record-row" key={m.id}>
                    <div>
                      <strong>{m.title}</strong>
                      <small>
                        {subjectName(m.subjectId)} · {m.type} · {m.date}
                      </small>
                    </div>
                    <strong>
                      {m.obtained}/{m.maximum}
                    </strong>
                    <Actions
                      label={m.title}
                      disabled={disabled}
                      edit={() => openEditor('mark', m)}
                      remove={() => remove('marks', m.id, m.title)}
                    />
                  </div>
                ))}
              {!a.marks.length && <Empty>No marks recorded yet.</Empty>}
            </Panel>
          </TabsContent>
          <TabsContent value="wellbeing" className="hub-content">
            <div className="hub-toolbar">
              <div>
                <h2>You are part of the plan, too</h2>
                <p>A simple record of rest, movement, and how the day felt.</p>
              </div>
              <button
                className="primary"
                disabled={disabled}
                onClick={() =>
                  openEditor(
                    'wellbeing',
                    a.wellbeing.find((w) => w.date === today),
                  )
                }
              >
                <Plus size={15} />
                Daily check-in
              </button>
            </div>
            <div className="hub-stats">
              {(['sleep', 'exercise', 'water', 'steps'] as const).map((key) => {
                const logs = a.wellbeing.filter(
                  (w) =>
                    w.date >= shiftDate(today, -6) &&
                    w.date <= today &&
                    w[key] !== null,
                );
                return (
                  <Stat
                    key={key}
                    label={
                      {
                        sleep: 'Average sleep',
                        exercise: 'Average exercise',
                        water: 'Average water',
                        steps: 'Average steps',
                      }[key]
                    }
                    value={
                      logs.length
                        ? `${(logs.reduce((n, w) => n + (w[key] || 0), 0) / logs.length).toFixed(key === 'sleep' || key === 'water' ? 1 : 0)} ${key === 'sleep' ? 'h' : key === 'exercise' ? 'min' : key === 'water' ? 'glasses' : ''}`
                        : '—'
                    }
                    hint={`${logs.length} recorded days · last 7 days`}
                  />
                );
              })}
            </div>
            <Panel title="Your daily record">
              {a.wellbeing.length ? (
                <div className="hub-table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Rest / mood</th>
                        <th>Movement</th>
                        <th>Water / weight</th>
                        <th>
                          <span className="sr-only">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...a.wellbeing]
                        .sort((x, y) => y.date.localeCompare(x.date))
                        .map((w) => (
                          <tr key={w.id}>
                            <td>{w.date}</td>
                            <td>
                              {w.sleep === null
                                ? 'Sleep not logged'
                                : `${w.sleep}h sleep`}
                              <small>
                                {w.mood
                                  ? ['Rough', 'Low', 'Okay', 'Good', 'Great'][
                                      w.mood - 1
                                    ]
                                  : 'Mood not logged'}
                              </small>
                            </td>
                            <td>
                              {w.exercise === null
                                ? '—'
                                : `${w.exercise} min ${w.exerciseType}`}
                              <small>
                                {w.steps === null
                                  ? 'Steps not logged'
                                  : `${w.steps.toLocaleString()} steps`}
                              </small>
                              {w.notes && (
                                <p className="hub-row-note">{w.notes}</p>
                              )}
                            </td>
                            <td>
                              {w.water === null ? '—' : `${w.water} glasses`}
                              <small>
                                {w.weight === null
                                  ? 'Weight not logged'
                                  : `${w.weight} kg`}
                              </small>
                            </td>
                            <td>
                              <Actions
                                label="daily check-in"
                                disabled={disabled}
                                edit={() => openEditor('wellbeing', w)}
                                remove={() =>
                                  remove('wellbeing', w.id, 'this check-in')
                                }
                              />
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <Empty>
                  Fill in only what you want to track. Blank fields stay
                  unrecorded.
                </Empty>
              )}
            </Panel>
          </TabsContent>
          <TabsContent value="profile" className="hub-content">
            <Panel
              title="Your study profile"
              action={
                <button
                  className="primary"
                  disabled={disabled}
                  onClick={() => openEditor('profile')}
                >
                  <Pencil size={15} />
                  Edit profile
                </button>
              }
            >
              <div className="hub-profile">
                <div className="hub-profile-avatar">
                  <UserRound size={32} />
                </div>
                <div>
                  <h2>{a.profile.name || 'My study space'}</h2>
                  <p>
                    {a.profile.department || 'Add your department'} · Semester{' '}
                    {a.profile.semester}
                  </p>
                </div>
              </div>
              <dl className="hub-profile-details">
                <div>
                  <dt>Roll number</dt>
                  <dd>{a.profile.roll || 'Not set'}</dd>
                </div>
                <div>
                  <dt>Academic year</dt>
                  <dd>{a.profile.year || 'Not set'}</dd>
                </div>
                <div>
                  <dt>Attendance target</dt>
                  <dd>{a.profile.attendanceTarget}%</dd>
                </div>
              </dl>
            </Panel>
          </TabsContent>
        </Tabs>
      )}
      {calendarOnly && (
        <Calendar
          state={state}
          today={today}
          disabled={disabled}
          date={date}
          onDate={onDate}
          onPlan={onPlan}
          onTask={onTask}
          onNewTask={onNewTask}
          onToggleTask={onToggleTask}
          onEvent={(event) => openEditor('event', event)}
          onNewEvent={(date) => openEditor('event', undefined, date)}
          onRemoveEvent={(event) => remove('events', event.id, event.title)}
          onGoal={(goal) => openEditor('goal', goal)}
          onNewGoal={(date) => openEditor('goal', undefined, date)}
          onSession={(session) => openEditor('session', session)}
        />
      )}
      {reportOnly && (
        <>
          {report}
          <div className="hub-columns insight-actions">
            <Panel title="What needs attention">
              {recs.map((r, i) => (
                <button
                  className="hub-recommendation"
                  key={i}
                  onClick={() => jump(r.section)}
                >
                  <span
                    className={`hub-badge ${r.priority === 'High' ? 'warning' : ''}`}
                  >
                    {r.priority}
                  </span>
                  <strong>{r.title}</strong>
                  <p>{r.reason}</p>
                  <ArrowUpRight size={16} />
                </button>
              ))}
              {!recs.length && (
                <Empty>Nothing needs attention right now.</Empty>
              )}
            </Panel>
            <Panel title="Recent activity">
              {recent.map((r) => (
                <div key={r.id} className="hub-activity">
                  <Check size={15} />
                  <div>
                    <strong>{r.title}</strong>
                    <small>{r.detail}</small>
                  </div>
                  <time>
                    {formatDate(r.date, { day: 'numeric', month: 'short' })}
                  </time>
                </div>
              ))}
              {!recent.length && (
                <Empty>
                  Your study sessions, marks, and completed goals will appear
                  here.
                </Empty>
              )}
            </Panel>
          </div>
        </>
      )}
      {error && !editor && !topicEditor && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <Dialog
        open={!!editor}
        onOpenChange={(open) => !open && !busy && setEditor(null)}
      >
        <DialogContent className="editor-dialog hub-dialog">
          <DialogHeader>
            <DialogTitle>
              {editor
                ? {
                    subject: 'Subject details',
                    session: 'Study session',
                    goal: 'A goal worth working toward',
                    mark: 'Record your marks',
                    event: 'A date for your calendar',
                    wellbeing: 'Your daily check-in',
                    profile: 'Your study profile',
                  }[editor.kind]
                : ''}
            </DialogTitle>
            <DialogDescription>
              {editor?.kind === 'wellbeing'
                ? 'Fill in what feels useful. Saving the same date updates its check-in.'
                : 'Keep the details useful. You can come back and edit them.'}
            </DialogDescription>
          </DialogHeader>
          {editor && (
            <form onSubmit={submitEditor}>
              <fieldset disabled={disabled} className="hub-form-grid">
                {fields[editor.kind].map((f) => (
                  <label key={f.key} className={f.wide ? 'wide' : ''}>
                    {f.label}
                    {f.options ? (
                      <Picker
                        value={editor.values[f.key] || ''}
                        label={f.label}
                        items={f.options}
                        onChange={(value) =>
                          setEditor(
                            (e) =>
                              e && {
                                ...e,
                                values: {
                                  ...e.values,
                                  [f.key]: value,
                                  ...(f.key === 'subjectId'
                                    ? { topicId: '' }
                                    : {}),
                                  ...(f.key === 'horizon'
                                    ? {
                                        due: shiftDate(
                                          e.values.start || today,
                                          value === 'weekly'
                                            ? 6
                                            : value === 'monthly'
                                              ? 29
                                              : value === 'long-term'
                                                ? 89
                                                : 0,
                                        ),
                                      }
                                    : {}),
                                },
                              },
                          )
                        }
                      />
                    ) : f.type === 'textarea' ? (
                      <textarea
                        className="hub-input"
                        value={editor.values[f.key] || ''}
                        maxLength={f.max}
                        onChange={(e) =>
                          setEditor(
                            (old) =>
                              old && {
                                ...old,
                                values: {
                                  ...old.values,
                                  [f.key]: e.target.value,
                                },
                              },
                          )
                        }
                      />
                    ) : (
                      <input
                        className="hub-input"
                        type={f.type || 'text'}
                        required={f.required}
                        min={f.min}
                        max={f.max}
                        maxLength={!f.type ? f.max : undefined}
                        step={f.step || (f.type === 'number' ? '1' : undefined)}
                        value={editor.values[f.key] || ''}
                        onChange={(e) => {
                          const value = e.target.value;
                          setEditor(
                            (old) =>
                              old && {
                                ...old,
                                values: {
                                  ...old.values,
                                  [f.key]: value,
                                  ...(f.key === 'date' &&
                                  old.kind === 'event' &&
                                  old.values.date === old.values.endDate
                                    ? { endDate: value }
                                    : {}),
                                },
                              },
                          );
                        }}
                      />
                    )}
                  </label>
                ))}
              </fieldset>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <div className="form-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setEditor(null)}
                  disabled={busy}
                >
                  Cancel
                </button>
                <button className="primary" type="submit" disabled={disabled}>
                  {busy ? 'Saving…' : 'Save details'}
                </button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={!!topicEditor}
        onOpenChange={(open) => {
          if (!open && !busy) {
            if (topicDirty)
              setConfirm({
                title: 'Discard topic changes?',
                description:
                  'Changes in this topic editor have not been saved.',
                action: () => {
                  setTopicEditor(null);
                  setTopicDirty(false);
                },
              });
            else setTopicEditor(null);
          }
        }}
      >
        <DialogContent
          className="editor-dialog hub-dialog hub-topic-dialog"
          inert={busy}
        >
          <DialogHeader>
            <DialogTitle>{topicEditor?.name}</DialogTitle>
            <DialogDescription>
              Weights are relative: a weight of 2 counts twice as much as 1.
              In-progress topics earn half their weight.
            </DialogDescription>
          </DialogHeader>
          {topicEditor && (
            <>
              <div className="hub-topic-list">
                {topicEditor.topics.map((t, i) => (
                  <div className="hub-topic-row" key={t.id}>
                    <span>{String(i + 1).padStart(2, '0')}</span>
                    <label className="hub-topic-title">
                      <span className="sr-only">Topic {i + 1} name</span>
                      <input
                        className="hub-input"
                        maxLength={200}
                        value={t.title}
                        onChange={(e) => {
                          setTopicDirty(true);
                          setTopicEditor(
                            (s) =>
                              s && {
                                ...s,
                                topics: s.topics.map((r) =>
                                  r.id === t.id
                                    ? { ...r, title: e.target.value }
                                    : r,
                                ),
                              },
                          );
                        }}
                      />
                    </label>
                    <Picker
                      label={`Status for topic ${i + 1}`}
                      value={t.status}
                      items={[
                        { value: 'new', label: 'Not started' },
                        { value: 'learning', label: 'In progress' },
                        { value: 'done', label: 'Completed' },
                      ]}
                      onChange={(v) => {
                        setTopicDirty(true);
                        setTopicEditor(
                          (s) =>
                            s && {
                              ...s,
                              topics: s.topics.map((r) =>
                                r.id === t.id
                                  ? { ...r, status: v as Topic['status'] }
                                  : r,
                              ),
                            },
                        );
                      }}
                    />
                    <label className="hub-topic-weight">
                      Weight
                      <input
                        className="hub-input"
                        type="number"
                        min="0.01"
                        max="1000"
                        step=".01"
                        value={t.weight}
                        onChange={(e) => {
                          setTopicDirty(true);
                          setTopicEditor(
                            (s) =>
                              s && {
                                ...s,
                                topics: s.topics.map((r) =>
                                  r.id === t.id
                                    ? { ...r, weight: +e.target.value }
                                    : r,
                                ),
                              },
                          );
                        }}
                      />
                    </label>
                    <button
                      className="icon-button"
                      aria-label={`Remove topic ${i + 1}`}
                      onClick={() => {
                        setTopicDirty(true);
                        setTopicEditor(
                          (s) =>
                            s && {
                              ...s,
                              topics: s.topics.filter((r) => r.id !== t.id),
                            },
                        );
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
              <button
                className="text-button"
                disabled={topicEditor.topics.length >= 150}
                onClick={() => {
                  setTopicDirty(true);
                  setTopicEditor(
                    (s) =>
                      s && {
                        ...s,
                        topics: [
                          ...s.topics,
                          { id: uid(), title: '', status: 'new', weight: 1 },
                        ],
                      },
                  );
                }}
              >
                <Plus size={15} />
                Add topic
              </button>
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <div className="form-actions">
                <span className="hub-note">
                  {subjectProgress(topicEditor)}% weighted progress
                </span>
                <button
                  className="primary"
                  disabled={disabled || !topicDirty}
                  onClick={async () => {
                    if (
                      topicEditor.topics.some(
                        (t) =>
                          !t.title.trim() || t.weight <= 0 || t.weight > 1000,
                      )
                    ) {
                      setError(
                        'Each topic needs a name and a weight greater than zero.',
                      );
                      return;
                    }
                    const ok = await commit((s) => {
                      const saved = s.academy.subjects.find(
                        (r) => r.id === topicEditor.id,
                      );
                      if (saved)
                        saved.topics = topicEditor.topics.map((t) => ({
                          ...t,
                          title: t.title.trim(),
                        }));
                      for (const r of [
                        ...s.sessions,
                        ...s.academy.goals,
                        ...(s.timer ? [s.timer] : []),
                      ])
                        if (
                          r.subjectId === topicEditor.id &&
                          r.topicId &&
                          !topicEditor.topics.some((t) => t.id === r.topicId)
                        )
                          r.topicId = '';
                    }, 'Topics saved.');
                    if (ok) {
                      setTopicDirty(false);
                      setTopicEditor(null);
                    }
                  }}
                >
                  Save topics
                </button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
      <Dialog
        open={importOpen}
        onOpenChange={(open) => !extracting && setImportOpen(open)}
      >
        <DialogContent className="editor-dialog hub-dialog hub-import-dialog">
          <DialogHeader>
            <DialogTitle>Bring your syllabus into Grove</DialogTitle>
            <DialogDescription>
              Read a text-based PDF or paste a syllabus. Review the subjects and
              topics before adding them. Scanned PDFs need text pasted
              separately.
            </DialogDescription>
          </DialogHeader>
          <label className="hub-file-label">
            <Upload size={18} />
            <span>{extracting ? 'Reading PDF…' : 'Choose a syllabus PDF'}</span>
            <input
              type="file"
              accept="application/pdf,.pdf"
              disabled={extracting || disabled}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                if (file.size > 15 * 1024 * 1024) {
                  setImportStatus('Choose a PDF smaller than 15 MB.');
                  return;
                }
                setExtracting(true);
                setImportStatus('Reading text on this device…');
                let task: { destroy: () => Promise<void> } | undefined;
                try {
                  const pdfjs = await import('pdfjs-dist');
                  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
                  const loading = pdfjs.getDocument({
                    data: new Uint8Array(await file.arrayBuffer()),
                  });
                  task = loading;
                  const pdf = await loading.promise;
                  if (pdf.numPages > 150)
                    throw new Error('Use a PDF with 150 pages or fewer.');
                  let text = '';
                  for (let i = 1; i <= pdf.numPages; i++) {
                    const page = await pdf.getPage(i),
                      content = await page.getTextContent();
                    text +=
                      content.items
                        .map((item) =>
                          'str' in item
                            ? item.str + (item.hasEOL ? '\n' : ' ')
                            : '',
                        )
                        .join('') + '\n';
                    if (text.length > 200000)
                      throw new Error(
                        'This PDF has too much text. Paste the relevant syllabus section instead.',
                      );
                  }
                  setImportText(text);
                  setImportRows([]);
                  setImportStatus(
                    text.trim()
                      ? 'Text extracted. Review it, then find subjects.'
                      : 'No text found. Paste the syllabus text below.',
                  );
                } catch (e) {
                  setImportStatus(
                    e instanceof Error
                      ? e.message
                      : 'Could not read this PDF. Paste the text instead.',
                  );
                } finally {
                  try {
                    await task?.destroy();
                  } finally {
                    setExtracting(false);
                  }
                }
              }}
            />
          </label>
          <textarea
            className="hub-input hub-syllabus-text"
            aria-label="Syllabus text"
            maxLength={200000}
            value={importText}
            onChange={(e) => {
              setImportText(e.target.value);
              setImportRows([]);
            }}
            placeholder={
              'Subject: Data Structures\nUnit I: Trees\nUnit II: Graphs\n\nSubject: Mathematics\nUnit I: Probability'
            }
          />
          <button
            className="secondary"
            disabled={extracting || !importText.trim()}
            onClick={() => {
              const rows = parseSyllabus(importText);
              setImportRows(rows);
              setImportStatus(
                rows.length
                  ? `${rows.length} subjects found. Edit names and topics below before importing.`
                  : 'No subject headings found. Try “Subject: Name” followed by Unit I, Unit II, or bullet-point topics.',
              );
            }}
          >
            Find subjects <ArrowUpRight size={15} />
          </button>
          <output className="hub-note">{importStatus}</output>
          <div className="hub-import-review">
            {importRows.map((r, i) => (
              <section key={i}>
                <div className="hub-controls">
                  <input
                    className="hub-input"
                    aria-label={`Subject ${i + 1} name`}
                    maxLength={100}
                    value={r.name}
                    onChange={(e) =>
                      setImportRows((rows) =>
                        rows.map((x, j) =>
                          j === i ? { ...x, name: e.target.value } : x,
                        ),
                      )
                    }
                  />
                  <Picker
                    label={`Subject ${i + 1} semester`}
                    value={r.semester}
                    items={options(SEMESTERS)}
                    onChange={(value) =>
                      setImportRows((rows) =>
                        rows.map((x, j) =>
                          j === i ? { ...x, semester: value } : x,
                        ),
                      )
                    }
                  />
                  <button
                    className="icon-button"
                    aria-label={`Remove imported subject ${i + 1}`}
                    onClick={() =>
                      setImportRows((rows) => rows.filter((_, j) => j !== i))
                    }
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
                <textarea
                  className="hub-input"
                  aria-label={`Topics for subject ${i + 1}, one per line`}
                  value={r.topics.join('\n')}
                  onChange={(e) =>
                    setImportRows((rows) =>
                      rows.map((x, j) =>
                        j === i
                          ? { ...x, topics: e.target.value.split('\n') }
                          : x,
                      ),
                    )
                  }
                />
              </section>
            ))}
          </div>
          {importRows.length > 0 && (
            <button
              className="primary"
              disabled={disabled || extracting}
              onClick={async () => {
                const rows = importRows.map((r) => ({
                  ...r,
                  name: r.name.trim(),
                  topics: r.topics.map((t) => t.trim()).filter(Boolean),
                }));
                if (
                  rows.some(
                    (r) =>
                      !r.name ||
                      r.topics.length > 150 ||
                      r.topics.some((t) => t.length > 200),
                  ) ||
                  a.subjects.length + rows.length > 100
                ) {
                  setImportStatus(
                    'Use a subject name, up to 150 topics per subject, and at most 100 subjects in total.',
                  );
                  return;
                }
                const keys = new Set(
                  a.subjects.map(
                    (s) => `${s.semester}/${s.name.toLowerCase()}`,
                  ),
                );
                if (
                  rows.some((r) => {
                    const key = `${r.semester}/${r.name.toLowerCase()}`;
                    if (keys.has(key)) return true;
                    keys.add(key);
                    return false;
                  })
                ) {
                  setImportStatus(
                    'A subject with the same name and semester already exists. Rename it or remove the duplicate from this review.',
                  );
                  return;
                }
                const imported = rows.map((r, i) => ({
                  id: uid(),
                  name: r.name,
                  semester: r.semester,
                  code: '',
                  credits: 1,
                  color: [2, 4, 3, 8, 1][i % 5],
                  topics: r.topics.map((title) => ({
                    id: uid(),
                    title,
                    weight: 1,
                    status: 'new' as const,
                  })),
                }));
                const ok = await commit((s) => {
                  s.academy.subjects.push(...imported);
                }, `${imported.length} subjects imported.`);
                if (ok) {
                  setImportOpen(false);
                  setImportRows([]);
                  setImportText('');
                } else
                  setImportStatus(
                    'The import could not be saved. Check the subject details and your connection, then try again.',
                  );
              }}
            >
              Add {importRows.length} reviewed subjects
            </button>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={share} onOpenChange={setShare}>
        <DialogContent className="editor-dialog hub-dialog">
          <DialogHeader>
            <DialogTitle>Your progress, ready to share</DialogTitle>
            <DialogDescription>
              Copy or download this summary and share it wherever you choose.
            </DialogDescription>
          </DialogHeader>
          <textarea
            className="hub-input hub-share-text"
            readOnly
            aria-label="Progress summary"
            value={progressText(state, today)}
          />
          <div className="hub-controls">
            <button
              className="primary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(
                    progressText(state, today),
                  );
                  setCopyStatus('Copied.');
                } catch {
                  setCopyStatus(
                    'Select the text above to copy it, or download it below.',
                  );
                }
              }}
            >
              <Copy size={15} />
              Copy summary
            </button>
            <button
              className="secondary"
              onClick={() => {
                const url = URL.createObjectURL(
                  new Blob([progressText(state, today)], {
                    type: 'text/plain;charset=utf-8',
                  }),
                );
                const link = document.createElement('a');
                link.href = url;
                link.download = `grove-progress-${today}.txt`;
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              <Download size={15} />
              Download
            </button>
          </div>
          <output className="hub-note">{copyStatus}</output>
        </DialogContent>
      </Dialog>
      <AlertDialog
        open={!!confirm}
        onOpenChange={(open) => !open && setConfirm(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.title}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.description}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                confirm?.action();
                setConfirm(null);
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

export default memo(StudyHub);
