export type Topic = {
  id: string;
  title: string;
  weight: number;
  status: 'new' | 'learning' | 'done';
};
export type Subject = {
  id: string;
  name: string;
  code: string;
  semester: string;
  credits: number;
  color: number;
  topics: Topic[];
};
export type StudyGoal = {
  id: string;
  title: string;
  start: string;
  due: string;
  horizon: 'daily' | 'weekly' | 'monthly' | 'long-term';
  target: number;
  current: number;
  unit: string;
  subjectId: string;
  topicId: string;
  completedAt?: string;
};
export type Attendance = {
  id: string;
  date: string;
  subjectId: string;
  present: boolean;
};
export type Mark = {
  id: string;
  date: string;
  subjectId: string;
  title: string;
  type: string;
  obtained: number;
  maximum: number;
};
export type AcademicEvent = {
  id: string;
  title: string;
  date: string;
  endDate: string;
  kind: 'exam' | 'class' | 'deadline' | 'holiday' | 'event';
  subjectId: string;
  time: string;
  duration: number;
  location: string;
  notes: string;
};
export type Wellbeing = {
  id: string;
  date: string;
  sleep: number | null;
  exercise: number | null;
  exerciseType: string;
  water: number | null;
  steps: number | null;
  weight: number | null;
  mood: number | null;
  notes: string;
};
export type Academy = {
  subjects: Subject[];
  goals: StudyGoal[];
  attendance: Attendance[];
  marks: Mark[];
  events: AcademicEvent[];
  wellbeing: Wellbeing[];
  profile: {
    name: string;
    roll: string;
    department: string;
    semester: string;
    year: string;
    attendanceTarget: number;
  };
};
export const createAcademy = (): Academy => ({
  subjects: [],
  goals: [],
  attendance: [],
  marks: [],
  events: [],
  wellbeing: [],
  profile: {
    name: '',
    roll: '',
    department: '',
    semester: 'III',
    year: '',
    attendanceTarget: 75,
  },
});
export const SEMESTERS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
export const STUDY_TYPES = [
  'Theory',
  'Practical',
  'Revision',
  'Problem solving',
];
export const MARK_TYPES = [
  'Internal 1',
  'Internal 2',
  'Assignment 1',
  'Assignment 2',
  'Mid 1',
  'Mid 2',
  'Practical',
  'Quiz',
  'Semester End Exam',
];
