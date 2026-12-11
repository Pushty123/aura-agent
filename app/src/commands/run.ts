import { hasPermission } from '../lib/permissions';
import { audit } from '../lib/vault';
import { isNative, runCommand, type NativeResult } from '../native/bridge';
import { applyReminders, loadReminders, newReminder } from '../reminders/reminders';
import { loadWaterSettings, saveWaterSettings } from '../reminders/water';
import { timeLabel, type Command } from './parse';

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
