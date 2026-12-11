import { parseCommand, type Command } from '../commands/parse';

export type Mode = 'drive' | 'office' | 'family' | 'sleep' | 'busy' | 'free';

export type VoiceCommand =
  | Command
  | { type: 'stop'; summary: string }
  | { type: 'important'; summary: string }
  | { type: 'mode'; mode: Mode; minutes?: number; summary: string }
  | { type: 'lock' | 'unlock'; app: string; summary: string }
  | { type: 'briefing'; summary: string }
  | { type: 'call'; contact: string; summary: string };

const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5 };

function parseMinutes(text: string): number | null {
  if (text === 'half an hour') return 30;
  const m = text.match(/^(\d+|an?|one|two|three|four|five) (hour|hr|minute|min)s?$/);
  if (!m) return null;
  const n = NUMBERS[m[1]] ?? Number(m[1]);
  return m[2].startsWith('h') ? n * 60 : n;
}

export function routeCommand(input: string, todayIso: string): VoiceCommand {
  const text = String(input)
    .toLowerCase()
    .trim()
    .replace(/[.!?]+$/, '')
    .replace(/^(?:hey\s+)?aura\b[\s,]*/, '')
    .replace(/^please\s+/, '');

  // Overrides are checked first so they beat everything else.
  if (/^stop(?: everything)?$/.test(text)) {
    return { type: 'stop', summary: 'Stop everything AURA is doing.' };
  }
  if (/^(?:(?:this|it) is |it's )?very important\b/.test(text)) {
    return { type: 'important', summary: 'Override the current mode: very important.' };
  }

  if (/^(?:end|stop|turn off|exit) (?:drive|office|family|sleep|busy|study) mode$/.test(text)) {
    return { type: 'mode', mode: 'free', summary: 'Switch to free mode.' };
  }

  const mode = text.match(
    /^(?:(?:start|set|turn on|switch to|enable) )?(drive|office|family|sleep|busy|free|study) mode(?: for (.+))?$/,
  );
  if (mode) {
    const id = (mode[1] === 'study' ? 'busy' : mode[1]) as Mode;
    const minutes = mode[2] ? parseMinutes(mode[2]) : undefined;
    if (minutes !== null) {
      const length = minutes ? ` for ${minutes} minutes` : '';
      return { type: 'mode', mode: id, minutes, summary: `Switch to ${id} mode${length}.` };
    }
  }

  const lock = text.match(/^(lock|block|unlock|unblock) (.+)$/);
  if (lock) {
    const type = lock[1].startsWith('un') ? 'unlock' : 'lock';
    return { type, app: lock[2], summary: `${type === 'lock' ? 'Lock' : 'Unlock'} ${lock[2]}.` };
  }

  if (/^(?:brief me|(?:(?:give|read|play|tell)(?: me)? )?(?:(?:my|the) )?(?:(?:morning|daily) )?briefing)$/.test(text)) {
    return { type: 'briefing', summary: 'Read your daily briefing.' };
  }

  const call = text.match(/^call (.+)$/);
  if (call) {
    return { type: 'call', contact: call[1], summary: `Call ${call[1]}.` };
  }

  // Alarms and calendar events still use the existing parser.
  return parseCommand(input, todayIso);
}
