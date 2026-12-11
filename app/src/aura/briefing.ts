import { getAll, getRecord, putRecord, deleteRecord } from '../lib/vault';
import { today } from '../lib/dates';
import { loadRoutineItems, routineWeekday } from '../reminders/routine';
import { loadPersonalGoals } from '../goals/personalGoals';
import { loadGoals } from '../goals/goals';
import { loadDays } from '../lib/store';
import { weeklySummary } from '../summary/weekly';

export interface BriefingData {
  date: string;
  events: { title: string; time: string; leaveBy?: string }[];
  weather?: { tempC: number; summary: string; rainFrom?: string };
  commuteMin?: number;
  dueToday: { title: string; time: string }[];
  messages: { from: string; about: string }[];
  routine?: string[];
  weeklySummary?: string;
}

export interface BriefingHistoryEntry {
  date: string;
  text: string;
}

export interface BriefingSettings {
  briefingTime: string;
  useLocationForWeather: boolean;
}

const BRIEFING_SETTINGS_ID = 'aura-briefing-settings';

/** DEMO: weather is sample data. Location weather remains opt-in and offline until implemented. */
export async function getWeather(useLocationForWeather = false): Promise<BriefingData['weather']> {
  if (useLocationForWeather) {
    // TODO: request location, then use ledgerFetch from ../lib/ledger: ledgerFetch(url, { method: 'GET', label: 'Open-Meteo · weather' }).
  }
  return { tempC: 24, summary: 'rain', rainFrom: '3 PM' };
}

export async function getBriefingData(savedSettings?: BriefingSettings): Promise<BriefingData> {
  const date = today();
  const weekday = routineWeekday(date);
  const settings = savedSettings ?? await loadBriefingSettings();
  const [routineItems, personalGoals, goals, weather] = await Promise.all([
    loadRoutineItems(),
    loadPersonalGoals(),
    loadGoals(),
    getWeather(settings.useLocationForWeather),
  ]);
  const routines = routineItems
    .filter((item) => item.activeFrom <= date && item.days.includes(weekday))
    .sort((a, b) => a.time.localeCompare(b.time))
    .map((item) => `${item.title} at ${formatTime(item.time)}`);
  const dueToday = [
    { title: 'Assignment', time: '5 PM' },
    ...personalGoals
      .filter((goal) => goal.targetDate === date && !goal.archivedAt && !goal.completedAt)
      .map((goal) => ({ title: goal.title, time: '9 AM' })),
    ...goals
      .filter((goal) => goal.endsOn === date)
      .map((goal) => ({ title: goal.title, time: '5 PM' })),
  ];

  let mondaySummary: string | undefined;
  if (new Date(`${date}T12:00:00`).getDay() === 1) {
    const summary = weeklySummary(await loadDays());
    if (summary.hasEnoughData && summary.avgSleepHours !== null) {
      mondaySummary = summary.sentences[0];
    }
  }

  return {
    date,
    events: [
      { title: 'Mathematics', time: '9:00' },
      { title: 'DBMS', time: '10:00', leaveBy: '9:35' },
      { title: 'Physics', time: '11:00' },
    ],
    weather,
    commuteMin: 25,
    dueToday,
    messages: [{ from: 'Rahul', about: 'the project' }],
    ...(routines.length ? { routine: routines } : {}),
    ...(mondaySummary ? { weeklySummary: mondaySummary } : {}),
  };
}

export function buildBriefingText(data: BriefingData): string {
  const hasDayItems = data.events.length || data.dueToday.length || data.routine?.length || data.messages.length;
  if (!hasDayItems && !data.weather && data.commuteMin === undefined && !data.weeklySummary) {
    return 'Morning. Your day is clear.';
  }

  const lines = ['Morning.'];
  if (data.events.length) {
    lines.push(`${numberWord(data.events.length)} ${data.events.length === 1 ? 'event' : 'classes'} from ${data.events[0].time}.`);
    const leaving = data.events.find((event) => event.leaveBy);
    if (leaving) lines.push(`Leave by ${leaving.leaveBy} for ${leaving.title}.`);
  }
  if (data.dueToday.length) {
    const due = data.dueToday[0];
    lines.push(`${due.title} due by ${due.time}, don't forget.`);
  }
  if (data.weather?.rainFrom) lines.push(`Rain after ${data.weather.rainFrom}, take a jacket.`);
  else if (data.weather) lines.push(`${data.weather.tempC} degrees and ${data.weather.summary}.`);
  if (data.commuteMin !== undefined) lines.push(`Commute is ${data.commuteMin} minutes.`);
  if (data.messages.length) {
    const message = data.messages[0];
    lines.push(`${message.from} pinged about ${message.about}; reply before class.`);
  }
  if (data.routine?.length) lines.push(`Today's routine: ${data.routine.join(', ')}.`);
  if (data.weeklySummary) lines.push(data.weeklySummary);
  return lines.join(' ').trim().split(/\s+/).slice(0, 60).join(' ');
}

export function buildBriefingHeadline(data: BriefingData): string {
  if (data.events.length >= 3) return `Big day, ${data.events.length} classes`;
  if (!data.events.length && !data.dueToday.length && !data.routine?.length && !data.messages.length) return 'Clear day';
  return 'Light day';
}

export async function loadBriefingSettings(): Promise<BriefingSettings> {
  const saved = await getRecord<BriefingSettings>('settings', BRIEFING_SETTINGS_ID);
  if (saved) return saved;
  const defaults: BriefingSettings = {
    briefingTime: '07:00',
    useLocationForWeather: false,
  };
  await putRecord('settings', BRIEFING_SETTINGS_ID, defaults);
  return defaults;
}

export async function saveBriefingSettings(settings: BriefingSettings): Promise<void> {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(settings.briefingTime)) {
    throw new Error('Choose a valid briefing time.');
  }
  await putRecord('settings', BRIEFING_SETTINGS_ID, settings);
}

export async function hasPlayedBriefing(date = today()): Promise<boolean> {
  return !!(await getRecord<BriefingHistoryEntry>('aura-briefing', date));
}

export async function loadBriefingHistory(): Promise<BriefingHistoryEntry[]> {
  const entries = await getAll<BriefingHistoryEntry>('aura-briefing');
  return entries.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 7);
}

export async function saveBriefingHistory(entry: BriefingHistoryEntry): Promise<void> {
  await putRecord('aura-briefing', entry.date, entry);
  const entries = await getAll<BriefingHistoryEntry>('aura-briefing');
  const older = entries.sort((a, b) => b.date.localeCompare(a.date)).slice(7);
  await Promise.all(older.map((item) => deleteRecord('aura-briefing', item.date)));
}

function formatTime(value: string): string {
  const [hour, minute] = value.split(':').map(Number);
  const suffix = hour >= 12 ? 'PM' : 'AM';
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, '0')}` : ''} ${suffix}`;
}

function numberWord(value: number): string {
  return value === 3 ? 'Three' : String(value);
}
