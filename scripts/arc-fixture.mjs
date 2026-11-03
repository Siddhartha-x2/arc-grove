// Explicit synthetic demonstration only. Never imported by the application.
import {
  initialState,
  dateIST,
  shiftDate,
} from '../work/workflow-tests/planner.mjs';
import { defaultPreferences } from '../work/workflow-tests/weekly-planner.mjs';
export function arcFixture(now = Date.now(), allDay = false) {
  const today = dateIST(now),
    state = initialState(true),
    at = new Date(now).toISOString();
  state.tasks = [
    {
      id: 'arc-java',
      title: 'Synthetic Java assignment',
      subject: 'Java',
      due: today,
      priority: 'high',
      done: false,
    },
    {
      id: 'arc-python',
      title: 'Synthetic Python practice',
      subject: 'AI/ML',
      due: shiftDate(today, 1),
      priority: 'medium',
      done: false,
    },
    {
      id: 'arc-project',
      title: 'Synthetic portfolio research',
      subject: 'Projects',
      due: shiftDate(today, 3),
      priority: 'low',
      done: false,
    },
  ];
  state.notes = 'PRIVATE_ARC_NOTE_EXCLUDED';
  state.academy.profile.name = 'PRIVATE_ARC_PROFILE_EXCLUDED';
  state.academy.events = [
    {
      id: 'arc-deadline',
      title: 'Synthetic Java submission deadline',
      date: today,
      endDate: today,
      kind: 'deadline',
      subjectId: '',
      time: '17:00',
      duration: 0,
      location: '',
      notes: 'PRIVATE_ARC_EVENT_NOTE_EXCLUDED',
    },
  ];
  state.academy.goals = [
    {
      id: 'arc-goal',
      title: 'Synthetic unfinished portfolio milestone',
      start: today,
      due: shiftDate(today, 7),
      horizon: 'weekly',
      target: 3,
      current: 0,
      unit: 'steps',
      subjectId: '',
      topicId: '',
    },
  ];
  state.sessions = [];
  state.timer = null;
  state.focusMinutes = 45;
  state.days[today] = [
    {
      id: 'arc-routine',
      title: 'Synthetic morning routine',
      s: 9,
      e: 9.5,
      color: 4,
    },
  ];
  state.dailyPilot = {
    examMode: false,
    history: [],
    checkins: [],
    preferences: {
      ...defaultPreferences(),
      goals: [],
      examPriority: 'off',
      sessionMinutes: 45,
      dailyLimitMinutes: 120,
      availability: Array.from({ length: 7 }, (_, weekday) => ({
        weekday,
        start: allDay ? 0 : 540,
        end: allDay ? 1440 : 1080,
      })),
    },
  };
  const memory = {
    version: 1,
    records: [
      {
        id: 'memory-java',
        kind: 'goal',
        text: 'Prepare for the upcoming Java assessment.',
        status: 'confirmed',
        source: {
          kind: 'synthetic',
          reference: 'explicitly approved example',
          importedAt: at,
        },
        updatedAt: at,
      },
      {
        id: 'memory-project',
        kind: 'project',
        text: 'Finish the unfinished portfolio milestone.',
        status: 'confirmed',
        source: {
          kind: 'synthetic',
          reference: 'explicitly approved example',
          importedAt: at,
        },
        updatedAt: at,
      },
      {
        id: 'memory-focus',
        kind: 'preference',
        text: 'Prefer one manageable focus session before optional coding practice.',
        status: 'confirmed',
        source: {
          kind: 'synthetic',
          reference: 'explicitly approved example',
          importedAt: at,
        },
        updatedAt: at,
      },
    ],
  };
  return { state, memory, today };
}
