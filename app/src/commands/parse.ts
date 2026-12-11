import { addDays } from '../lib/dates';

/**
 * Typed or spoken commands -> structured intents. AURA never acts on its own:
 * every command becomes a confirm card, and nothing happens until the person
 * taps Confirm (or says "yes").
 */
export type Command =
  | { type: 'alarm'; hour: number; minute: number; label: string; summary: string }
  | { type: 'event'; title: string; date: string; hour: number; minute: number; summary: string }
  /** A one-time phone notification. */
  | { type: 'reminder'; title: string; date: string; hour: number; minute: number; summary: string }
  /** A notification every day at the same time. */
  | { type: 'daily'; title: string; hour: number; minute: number; summary: string }
  /** Turn on the water-break reminders (with "Drank water" / "Not now" buttons). */
  | { type: 'water'; everyHours: number; start: string; end: string; summary: string }
  | { type: 'water-off'; summary: string }
  | { type: 'unknown'; summary: string };

function parseTime(text: string): { hour: number; minute: number } | null {
  const m = text.match(
    /\b(?:at|for)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b|\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i,
  );
  if (!m) return null;
  let hour = Number(m[1] ?? m[4]);
  const minute = Number(m[2] ?? m[5] ?? 0);
  const ap = (m[3] ?? m[6])?.toLowerCase();
  if (ap && (hour < 1 || hour > 12)) return null;
  if (ap === 'pm' && hour < 12) hour += 12;
  if (ap === 'am' && hour === 12) hour = 0;
  if (hour > 23 || minute > 59) return null;
  // A time without am/pm is interpreted literally in 24-hour time.
  return { hour, minute };
}

const two = (n: number) => String(n).padStart(2, '0');

/** "5:30 pm" style label for confirm cards and spoken replies. */
export function timeLabel(hour: number, minute: number): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}${minute ? `:${two(minute)}` : ''} ${hour < 12 ? 'am' : 'pm'}`;
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, ten: 10, fifteen: 15, twenty: 20, thirty: 30, half: 0.5,
};

/** "in 20 minutes", "after 2 hours", "in half an hour" -> minutes from now. */
function parseIn(text: string): number | null {
  const m = text.match(/\b(?:in|after)\s+(\d{1,3}|a|an|one|two|three|four|five|six|ten|fifteen|twenty|thirty|half)\s*(?:an?\s+)?(min(?:ute)?s?|hours?|hrs?)\b/);
  if (!m) return null;
  const n = /^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1]];
  const minutes = /^h/.test(m[2]) ? n * 60 : n;
  return minutes >= 1 && minutes <= 24 * 60 ? Math.round(minutes) : null;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** today / tomorrow / day after tomorrow / (on|next) monday -> ISO date. */
function parseDate(text: string, todayIso: string): string {
  if (/\bday after tomorrow\b/.test(text)) return addDays(todayIso, 2);
  if (/\btomorrow\b/.test(text)) return addDays(todayIso, 1);
  const wd = WEEKDAYS.findIndex((d) => new RegExp(`\\b${d}\\b`).test(text));
  if (wd !== -1) {
    const today = new Date(`${todayIso}T00:00:00Z`).getUTCDay();
    let ahead = (wd - today + 7) % 7;
    if (ahead === 0 || /\bnext\b/.test(text)) ahead = ahead === 0 ? 7 : ahead;
    return addDays(todayIso, ahead);
  }
  return todayIso;
}

/** What to be reminded about: "remind me to call mom at 6 pm" -> "call mom". */
function reminderTitle(text: string, fallback: string): string {
  const m = text.match(/\b(?:remind(?:\s+me)?|reminder|notify me|alert me)\b.*?\b(?:to|about|that)\s+(.+)/i);
  const raw = m ? m[1] : '';
  const title = raw
    .replace(/\b(?:in|after)\s+(?:\d{1,3}|a|an|one|two|three|four|five|six|ten|fifteen|twenty|thirty|half)\s*(?:an?\s+)?(?:min(?:ute)?s?|hours?|hrs?)\b/gi, ' ')
    .replace(/\b(?:every\s*day|daily|each day|today|tomorrow|day after tomorrow|(?:on|next)\s+\w+day|at|by|on)\b/gi, ' ')
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/gi, ' ')
    .replace(/\b(?:in the )?(?:morning|evening|tonight|night)\b/gi, ' ')
    .replace(/[.!?]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return title || fallback;
}

function niceDate(date: string, todayIso: string): string {
  if (date === todayIso) return 'today';
  if (date === addDays(todayIso, 1)) return 'tomorrow';
  return date;
}

function addMinutes(now: Date, minutes: number): { date: string; hour: number; minute: number } {
  const t = new Date(now.getTime() + minutes * 60_000);
  return { date: `${t.getFullYear()}-${two(t.getMonth() + 1)}-${two(t.getDate())}`, hour: t.getHours(), minute: t.getMinutes() };
}

function isValidIsoDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

function unknownCommand(): Command {
  return {
    type: 'unknown',
    summary: 'Sorry, I did not understand that. I can set alarms, reminders and calendar events. Try "remind me to drink water", "remind me in 20 minutes to stretch" or "add meeting tomorrow at 5 pm".',
  };
}

export function parseCommand(input: string, todayIso: string, now: Date = new Date()): Command {
  if (typeof input !== 'string' || typeof todayIso !== 'string' || !isValidIsoDate(todayIso)) {
    return unknownCommand();
  }

  const text = input.trim();
  const lower = text.toLowerCase();

  // Water breaks: "remind me to drink water", "water reminder every hour", "stop water reminders".
  if (/\b(drink(ing)?\s+(some\s+)?water|water\s+(reminders?|breaks?|alerts?)|hydrat\w*)\b/.test(lower)
    && /\b(remind|reminder|reminders|alert|notify|every|break|breaks|stop|turn off|disable|cancel)\b/.test(lower)) {
    if (/\b(stop|turn off|disable|cancel|no more|don'?t)\b/.test(lower)) {
      return { type: 'water-off', summary: 'Turn off the water-break reminders.' };
    }
    const every = lower.match(/\bevery\s+(\d{1,2}|an?|one|two|three|four)?\s*(hours?|hrs?)\b/);
    let everyHours = 2;
    if (every) everyHours = every[1] && /^\d+$/.test(every[1]) ? Number(every[1]) : NUMBER_WORDS[every[1] ?? 'a'] ?? 1;
    everyHours = Math.min(6, Math.max(1, Math.round(everyHours)));
    return {
      type: 'water',
      everyHours,
      start: '09:00',
      end: '21:00',
      summary: `Remind you to drink water every ${everyHours === 1 ? 'hour' : `${everyHours} hours`} from 9 am to 9 pm, with "Drank water" and "Not now" buttons.`,
    };
  }

  if (/\b(alarm|wake me)\b/.test(lower)) {
    const t = parseTime(lower);
    if (t) {
      const label = 'AURA';
      return {
        type: 'alarm',
        ...t,
        label,
        summary: `Set an alarm titled "${label}" for ${two(t.hour)}:${two(t.minute)}.`,
      };
    }
  }

  // Phone reminders: "remind me in 20 minutes to stretch", "remind me every day at 9 pm to take medicine".
  if (/\b(remind|reminder|notify me|alert me)\b/.test(lower) && !/\b(add|create|schedule)\b.*\b(event|meeting|class|session)\b/.test(lower)) {
    const title = reminderTitle(text, 'AURA reminder');
    const inMin = parseIn(lower);
    if (inMin !== null) {
      const at = addMinutes(now, inMin);
      return {
        type: 'reminder',
        title,
        ...at,
        summary: `Remind you to "${title}" in ${inMin >= 60 && inMin % 60 === 0 ? `${inMin / 60} hour${inMin === 60 ? '' : 's'}` : `${inMin} minute${inMin === 1 ? '' : 's'}`} (${timeLabel(at.hour, at.minute)}).`,
      };
    }
    const t = parseTime(lower);
    if (t && /\b(every\s*day|daily|each day|every morning|every evening|every night)\b/.test(lower)) {
      return { type: 'daily', title, ...t, summary: `Remind you to "${title}" every day at ${timeLabel(t.hour, t.minute)}.` };
    }
    if (t) {
      const date = parseDate(lower, todayIso);
      return { type: 'reminder', title, date, ...t, summary: `Remind you to "${title}" ${niceDate(date, todayIso)} at ${timeLabel(t.hour, t.minute)}.` };
    }
  }

  if (/\b(add|create|schedule|put|book)\b.*\b(event|meeting|reminder|class|session|appointment|call)\b/.test(lower)) {
    const t = parseTime(lower);
    if (t) {
      const date = parseDate(lower, todayIso);
      const title =
        text
          .replace(/^\s*(?:(?:please\s+)?(?:add|create|schedule|put|book))\b/i, ' ')
          .replace(/\b(?:day after tomorrow|(?:on|next)\s+\w+day|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi, ' ')
          .replace(/\b(?:a|an|the|event|reminder|tomorrow|today|at|to|on|for|in|my|calendar)\b/gi, ' ')
          .replace(/\d{1,2}(:\d{2})?\s*(am|pm)?/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim() || 'AURA event';
      return {
        type: 'event',
        title,
        date,
        ...t,
        summary: `Add calendar event "${title}" on ${date} at ${two(t.hour)}:${two(t.minute)}.`,
      };
    }
  }

  return unknownCommand();
}
