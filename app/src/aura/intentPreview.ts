import { parseCommand, type Command } from '../commands/parse';
import { DEFAULT_MODES } from './modes';
import type { ModeConfig } from '../types';

export type ParsedCommand = Exclude<Command, { type: 'unknown' }>;

export type VoiceAction =
  | { type: 'mode'; mode: ModeConfig }
  | { type: 'lock-app'; app: string; label: string }
  | { type: 'unlock-app'; app: string; label: string }
  | { type: 'stop' }
  | { type: 'briefing' }
  | { type: 'command'; command: ParsedCommand };

export interface IntentPreview {
  title: string;
  rows: string[];
  confirmation: string;
  action: VoiceAction;
  immediate?: boolean;
}

const APP_LABELS: Record<string, string> = {
  'com.instagram.android': 'Instagram',
  'com.google.android.youtube': 'YouTube',
  'com.whatsapp': 'WhatsApp',
  'com.android.chrome': 'Chrome',
  'com.spotify.music': 'Spotify',
  'com.google.android.gm': 'Gmail',
};

const APP_PACKAGES: Record<string, string> = Object.fromEntries(
  Object.entries(APP_LABELS).map(([app, label]) => [label.toLowerCase(), app]),
);

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
};

function commandDate(now: Date): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function cleanTranscript(transcript: string): string {
  return transcript.trim().replace(/^aura[\s,:-]+/i, '').replace(/[.!?]+$/, '').trim();
}

function durationHours(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const numeric = Number(value);
  const hours = Number.isFinite(numeric) ? numeric : NUMBER_WORDS[value.toLowerCase()];
  return hours && hours > 0 && hours <= 24 ? hours : undefined;
}

function untilTime(now: Date, hours: number): string {
  const until = new Date(now.getTime() + hours * 60 * 60 * 1000);
  return `${String(until.getHours()).padStart(2, '0')}:${String(until.getMinutes()).padStart(2, '0')}`;
}

function appName(app: string): string {
  const normalized = app.toLowerCase();
  return APP_LABELS[app] ?? APP_LABELS[APP_PACKAGES[normalized]] ?? app;
}

function appId(label: string, apps: string[]): string {
  const known = APP_PACKAGES[label.toLowerCase()];
  if (known) return known;
  const existing = apps.find((app) => app.toLowerCase() === label.toLowerCase());
  return existing ?? label.trim().toLowerCase().replace(/\s+/g, '.');
}

function policyLabel(policy: ModeConfig['callPolicy']): string {
  if (policy === 'critical-only') return 'Critical only';
  if (policy === 'critical-and-inform') return 'Critical and important';
  if (policy === 'none') return 'No calls';
  return 'All calls';
}

function notificationLabel(policy: ModeConfig['notifPolicy']): string {
  if (policy === 'batched-hourly' || policy === 'batched-until-end') return 'Batched';
  if (policy === 'silenced') return 'Silenced';
  if (policy === 'read-aloud') return 'Read aloud';
  return 'Normal';
}

function modePreview(mode: ModeConfig, hours: number | undefined, now: Date): IntentPreview {
  const until = hours === undefined ? undefined : untilTime(now, hours);
  const configured: ModeConfig = { ...mode, apps: [...mode.apps], ...(until ? { until } : {}) };
  const names = configured.apps.map(appName);
  const lockType = configured.focusTier >= 3 ? 'Hard lock' : `Focus tier ${configured.focusTier}`;
  const title = `${configured.name.toUpperCase()} MODE${until ? ` · UNTIL ${until}` : ''}`;
  return {
    title,
    rows: [
      `${names.length ? names.join(', ') : 'Apps'} – ${lockType}`,
      `Calls – ${policyLabel(configured.callPolicy)}`,
      `Notifications – ${notificationLabel(configured.notifPolicy)}`,
    ],
    confirmation: `${configured.name} mode preview is ready.`,
    action: { type: 'mode', mode: configured },
  };
}

function fallbackPreview(
  transcript: string,
  now: Date,
  currentMode: ModeConfig | undefined,
): IntentPreview | null {
  const text = cleanTranscript(transcript);
  const stop = text.match(/^stop(?:\s+everything)?$/i);
  if (stop) {
    return {
      title: 'STOP AURA',
      rows: ['End the active mode', 'Unlock focused apps', 'Restore calls and notifications'],
      confirmation: 'AURA mode and focus have been stopped.',
      action: { type: 'stop' },
      immediate: true,
    };
  }

  if (/^briefing$/i.test(text)) {
    return {
      title: 'AURA BRIEFING',
      rows: ["Read today's AURA briefing aloud"],
      confirmation: "Here's your AURA briefing.",
      action: { type: 'briefing' },
    };
  }

  const modeMatch = text.match(
    /^(study|sleep|busy|office|drive|family|free)(?:\s+mode)?(?:\s+for\s+([\w.]+)\s+hours?)?$/i,
  );
  if (modeMatch) {
    const requested = modeMatch[1].toLowerCase();
    const modeId = requested === 'study' ? 'busy' : requested;
    const mode = DEFAULT_MODES.find((candidate) => candidate.id === modeId);
    if (!mode) return null;
    return modePreview(mode, durationHours(modeMatch[2]), now);
  }

  const appMatch = text.match(/^(lock|unlock)\s+(.+)$/i);
  if (appMatch) {
    const label = appMatch[2].trim();
    const app = appId(label, currentMode?.apps ?? []);
    const locking = appMatch[1].toLowerCase() === 'lock';
    return {
      title: `${locking ? 'LOCK' : 'UNLOCK'} ${appName(label).toUpperCase()}`,
      rows: [`${appName(label)} – ${locking ? 'Hard lock' : 'Unlock'}`],
      confirmation: `${appName(label)} ${locking ? 'lock' : 'unlock'} preview is ready.`,
      action: { type: locking ? 'lock-app' : 'unlock-app', app, label: appName(label) },
    };
  }

  return null;
}

/** Turns parser intents into reviewable actions; the local patterns are temporary until parse.ts owns them. */
export function createIntentPreview(
  transcript: string,
  now = new Date(),
  currentMode?: ModeConfig,
): IntentPreview | null {
  const parsed = parseCommand(transcript, commandDate(now));
  if (parsed.type === 'alarm') {
    return {
      title: `ALARM · ${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}`,
      rows: [parsed.summary],
      confirmation: 'Alarm preview is ready.',
      action: { type: 'command', command: parsed },
    };
  }
  if (parsed.type === 'event') {
    return {
      title: 'CALENDAR EVENT',
      rows: [parsed.summary],
      confirmation: 'Calendar event preview is ready.',
      action: { type: 'command', command: parsed },
    };
  }

  // TODO: Move these temporary voice intents into parse.ts when its owner adds them.
  return fallbackPreview(transcript, now, currentMode);
}
