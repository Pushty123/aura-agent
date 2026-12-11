import { hasPermission } from '../lib/permissions';
import { audit } from '../lib/vault';
import { isNative, runCommand, type NativeResult } from '../native/bridge';
import { applyReminders, loadReminders, newReminder } from '../reminders/reminders';
import { loadWaterSettings, saveWaterSettings } from '../reminders/water';
import { timeLabel, type Command } from './parse';
import type { VoiceCommand } from '../voice/router';
import { callContact, getBriefingText, lockApp, stopEverything, switchMode } from '../native/control';

/** A one-time notification id that never clashes with the repeating reminders. */
const onceId = (at: Date) => 1_900_000_000 + (Math.floor(at.getTime() / 1000) % 200_000_000);

async function scheduleOnce(title: string, at: Date): Promise<NativeResult> {
  if (!(await hasPermission('notifications'))) {
    return { ok: false, message: 'Enable Notifications in Settings → Permissions first, then ask again.' };
  }
  if (at.getTime() <= Date.now()) return { ok: false, message: 'That time has already passed. Try a later time.' };
  if (!isNative()) {
    return { ok: false, message: `Preview only (web): on Android AURA would remind you to "${title}" at ${timeLabel(at.getHours(), at.getMinutes())}.` };
  }
  try {
    const { LocalNotifications } = await import('@capacitor/local-notifications');
    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') perm = await LocalNotifications.requestPermissions();
    if (perm.display !== 'granted') return { ok: false, message: 'Allow notifications for AURA in phone Settings → Apps → AURA → Notifications.' };
    await LocalNotifications.schedule({
      notifications: [{
        id: onceId(at),
        title: 'AURA reminder',
        body: title.charAt(0).toUpperCase() + title.slice(1),
        schedule: { at, allowWhileIdle: true },
        // Not marked `aura`, so rescheduling the repeating reminders never cancels it.
        extra: { kind: 'once' },
      }],
    });
    return { ok: true, message: `Done. I'll remind you to "${title}" at ${timeLabel(at.getHours(), at.getMinutes())}${at.toDateString() === new Date().toDateString() ? '' : ` on ${at.toDateString()}`}.` };
  } catch {
    return { ok: false, message: 'Could not set the reminder on this phone.' };
  }
}

/** Carry out a command the person has confirmed. Never called without a Confirm. */
export async function executeCommand(cmd: Command): Promise<NativeResult> {
  switch (cmd.type) {
    case 'alarm':
    case 'event':
    case 'unknown':
      return runCommand(cmd);
    case 'reminder': {
      const [y, m, d] = cmd.date.split('-').map(Number);
      const res = await scheduleOnce(cmd.title, new Date(y, m - 1, d, cmd.hour, cmd.minute));
      if (res.ok) await audit('command.reminder', `One-time reminder set for ${cmd.date} ${timeLabel(cmd.hour, cmd.minute)}`);
      return res;
    }
    case 'daily': {
      const time = `${String(cmd.hour).padStart(2, '0')}:${String(cmd.minute).padStart(2, '0')}`;
      const title = cmd.title.charAt(0).toUpperCase() + cmd.title.slice(1);
      const list = await loadReminders();
      const r = await applyReminders([...list, newReminder({ title, body: title, kind: 'daily', time })]);
      if (r.ok) await audit('command.daily', `Daily reminder added at ${time}`);
      return { ok: r.ok, message: r.ok ? `Done. I'll remind you to "${cmd.title}" every day at ${timeLabel(cmd.hour, cmd.minute)}. You can change it in Goals → Reminders.` : r.message };
    }
    case 'water':
    case 'water-off': {
      const on = cmd.type === 'water';
      const current = await loadWaterSettings();
      const next = on ? { ...current, enabled: true, intervalHours: cmd.everyHours, start: cmd.start, end: cmd.end } : { ...current, enabled: false };
      await saveWaterSettings(next);
      const r = await applyReminders(await loadReminders());
      await audit('command.water', on ? `Water reminders on, every ${cmd.everyHours} h` : 'Water reminders off');
      if (!r.ok) return { ok: false, message: `Water reminders saved, but: ${r.message}` };
      return {
        ok: true,
        message: on
          ? `Done. I'll remind you to drink water every ${cmd.everyHours === 1 ? 'hour' : `${cmd.everyHours} hours`} from 9 am to 9 pm. Tap "Drank water" on the notification and I'll count it on Home.`
          : 'Done. Water reminders are off.',
      };
    }
  }
}

/**
 * Carry out any confirmed voice command: phone control (modes, locks, "Aura
 * stop", briefing, calls) as well as reminders, alarms and calendar events.
 */
export async function executeVoice(cmd: VoiceCommand): Promise<NativeResult> {
  try {
    switch (cmd.type) {
      case 'stop':
        return { ok: true, message: await stopEverything() };
      case 'important':
        // Override: let every call and notification through again, right now.
        await stopEverything();
        return { ok: true, message: 'Understood, this is important. Every call and notification can reach you now.' };
      case 'mode':
        return { ok: true, message: await switchMode(cmd.mode, cmd.minutes) };
      case 'lock':
      case 'unlock':
        return { ok: true, message: await lockApp(cmd.app, cmd.type === 'lock') };
      case 'briefing':
        return { ok: true, message: await getBriefingText() };
      case 'call':
        return { ok: true, message: await callContact(cmd.contact) };
      default:
        return executeCommand(cmd);
    }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Could not do that.' };
  }
}

/** "Aura stop", briefings and opening the dialer are safe to do straight away. */
export const runsWithoutConfirm = (cmd: VoiceCommand): boolean => ['stop', 'important', 'briefing'].includes(cmd.type);
