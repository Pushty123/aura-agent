import { Capacitor, registerPlugin } from '@capacitor/core';
import { apiCall, getServer, getSession } from '../lib/account';
import { db } from '../lib/db';
import { audit } from '../lib/vault';

/**
 * Phone control (Work 1, Android part): modes, Focus app locks, the call filter,
 * held notifications, "next up" from the calendar, the morning briefing and the
 * heartbeat to the AURA server. The work happens in native-android/AuraControl.kt
 * and AuraPhoneServices.kt; everything stays on the phone except the heartbeat.
 *
 * Method names match app/src/aura/auraBridge.ts (the frontend's bridge).
 */
export type ModeId = 'drive' | 'office' | 'family' | 'sleep' | 'busy' | 'free';
export type FocusTier = 1 | 2 | 3 | 4;
export type ContactTier = 'critical' | 'inform' | 'auto' | 'block';

export interface ModeConfig {
  id: ModeId;
  name: string;
  apps: string[];
  focusTier: FocusTier;
  callPolicy: 'all' | 'critical-only' | 'critical-and-inform' | 'none';
  notifPolicy: 'normal' | 'batched-hourly' | 'batched-until-end' | 'silenced' | 'read-aloud';
  tone: 'casual' | 'formal' | 'warm';
  until?: string;
}

export interface ControlStatus {
  focus: boolean;
  notifications: boolean;
  dnd: boolean;
  callScreening: boolean;
  callScreeningSupported: boolean;
  calendar: boolean;
  contacts: boolean;
  serverState: string;
}

export interface CallEntry { id: string; name: string; number: string; tier: ContactTier; at: string; outcome: string }
export interface HeldNote { id: string; app: string; title: string; text: string; at: string; group: string; score: number }
export interface CalEvent { title: string; begin: number; end: number; location: string }

interface ControlPlugin {
  setMode(o: { modeConfig: ModeConfig }): Promise<void>;
  getActiveMode(): Promise<{ modeConfig: ModeConfig }>;
  stopEverything(): Promise<void>;
  findApp(o: { name: string }): Promise<{ found: boolean; pkg?: string; label?: string }>;
  setFocusTier(o: { apps: string[]; tier: FocusTier; until?: string }): Promise<{ apps: string[]; needsAccess: boolean }>;
  setContactTier(o: { contactId: string; tier: ContactTier; name?: string }): Promise<void>;
  getCallLog(o: { today: string }): Promise<{ entries: CallEntry[] }>;
  getHeldNotifications(): Promise<{ notifications: HeldNote[] }>;
  clearHeldNotifications(): Promise<void>;
  controlStatus(): Promise<ControlStatus>;
  openControlSettings(o: { which: keyof Omit<ControlStatus, 'serverState' | 'callScreeningSupported'> }): Promise<{ granted?: boolean }>;
  getNextUp(): Promise<{ allowed: boolean; events: CalEvent[] }>;
  getBriefing(): Promise<{ text: string }>;
  setBriefing(o: { enabled: boolean; hour: number; minute: number }): Promise<void>;
  setHeartbeat(o: { on: boolean; server?: string; token?: string; deviceId?: string; appVersion?: string }): Promise<void>;
  heartbeatStatus(): Promise<{ on: boolean; lastOk: number; lastError?: string; serverState: string; rulesChanged: boolean }>;
  dialContact(o: { name: string }): Promise<{ found: boolean; name: string }>;
}

const Native = registerPlugin<ControlPlugin>('AuraNative');
export const onPhone = (): boolean => Capacitor.isNativePlatform();

/** Apps most people want paused while focusing. Banking and UPI apps are never locked. */
export const DISTRACTING_APPS = ['Instagram', 'YouTube', 'Facebook', 'Snapchat', 'X', 'Reddit', 'ShareChat'];

export const MODES: Record<ModeId, ModeConfig> = {
  drive: { id: 'drive', name: 'Drive', apps: DISTRACTING_APPS, focusTier: 3, callPolicy: 'critical-only', notifPolicy: 'silenced', tone: 'casual' },
  office: { id: 'office', name: 'Office', apps: DISTRACTING_APPS, focusTier: 2, callPolicy: 'critical-and-inform', notifPolicy: 'batched-hourly', tone: 'formal' },
  family: { id: 'family', name: 'Family', apps: [], focusTier: 1, callPolicy: 'all', notifPolicy: 'normal', tone: 'warm' },
  sleep: { id: 'sleep', name: 'Sleep', apps: DISTRACTING_APPS, focusTier: 3, callPolicy: 'critical-only', notifPolicy: 'silenced', tone: 'casual' },
  busy: { id: 'busy', name: 'Study', apps: DISTRACTING_APPS, focusTier: 2, callPolicy: 'critical-and-inform', notifPolicy: 'batched-until-end', tone: 'casual' },
  free: { id: 'free', name: 'Free', apps: [], focusTier: 1, callPolicy: 'all', notifPolicy: 'normal', tone: 'casual' },
};

const needPhone = 'This works in the AURA Android app, not in the browser preview.';

function untilIso(minutes?: number): string | undefined {
  return minutes ? new Date(Date.now() + minutes * 60_000).toISOString() : undefined;
}

/** Switch mode: calls, notifications, Do Not Disturb and app locks together. */
export async function switchMode(id: ModeId, minutes?: number): Promise<string> {
  if (!onPhone()) throw new Error(needPhone);
  const mode: ModeConfig = { ...MODES[id], apps: [...MODES[id].apps], until: untilIso(minutes) };
  await Native.setMode({ modeConfig: mode });
  let note = '';
  if (mode.apps.length) {
    const r = await Native.setFocusTier({ apps: mode.apps, tier: mode.focusTier, until: mode.until });
    if (r.needsAccess) note = ' To pause apps too, turn on AURA Focus in Settings → Permissions → Phone control.';
  } else {
    await Native.setFocusTier({ apps: [], tier: 1 });
  }
  await audit('mode.change', `${mode.name} mode${minutes ? ` for ${minutes} min` : ''}`);
  const length = minutes ? ` for ${minutes >= 60 && minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? '' : 's'}` : `${minutes} minutes`}` : '';
  return `${mode.name} mode is on${length}.${note}`;
}

/** "Aura stop": Free mode, every lock removed, Do Not Disturb off. */
export async function stopEverything(): Promise<string> {
  if (!onPhone()) throw new Error(needPhone);
  await Native.stopEverything();
  await audit('aura.stop', 'Stopped everything: Free mode, no locks');
  return 'Stopped. Free mode is on, no apps are locked and Do Not Disturb is off.';
}

/** Lock or unlock one app by name ("Instagram"). */
export async function lockApp(name: string, lock: boolean): Promise<string> {
  if (!onPhone()) throw new Error(needPhone);
  const app = await Native.findApp({ name });
  if (!app.found || !app.pkg) return `I couldn't find an app called "${name}" on this phone.`;
  const current = (await Native.getActiveMode()).modeConfig;
  const apps = new Set(current.apps ?? []);
  if (lock) apps.add(app.pkg);
  else apps.delete(app.pkg);
  const r = await Native.setFocusTier({ apps: [...apps], tier: lock ? 3 : (current.focusTier ?? 2), until: current.until });
  await audit(lock ? 'focus.lock' : 'focus.unlock', `${lock ? 'Locked' : 'Unlocked'} ${app.label}`);
  if (lock && r.needsAccess) return `${app.label} is on the lock list, but AURA Focus is off. Turn it on in Settings → Permissions → Phone control.`;
  return lock ? `${app.label} is locked. Say "unlock ${app.label}" or "Aura stop" to open it again.` : `${app.label} is unlocked.`;
}

export async function getBriefingText(): Promise<string> {
  if (!onPhone()) throw new Error(needPhone);
  return (await Native.getBriefing()).text;
}

export async function callContact(name: string): Promise<string> {
  if (!onPhone()) throw new Error(needPhone);
  const r = await Native.dialContact({ name });
  return r.found ? `Opening the dialer for ${r.name}. Press call when you're ready.` : `I couldn't find ${name} in your contacts (allow Contacts in Phone control). Opening the dialer.`;
}

export const controlStatus = () => Native.controlStatus();
export const openControlSettings = (which: Parameters<ControlPlugin['openControlSettings']>[0]['which']) => Native.openControlSettings({ which });
export const getCallLog = (today: string) => Native.getCallLog({ today }).then((r) => r.entries);
export const getHeld = () => Native.getHeldNotifications().then((r) => r.notifications);
export const clearHeld = () => Native.clearHeldNotifications();
export const getNextUp = () => Native.getNextUp();
export const setContactTier = (contactId: string, tier: ContactTier, name?: string) => Native.setContactTier({ contactId, tier, name });
export const getActiveMode = () => Native.getActiveMode().then((r) => r.modeConfig);

export async function setBriefing(enabled: boolean, hour = 7, minute = 30): Promise<void> {
  await db.meta.put({ key: 'briefing', value: JSON.stringify({ enabled, hour, minute }) });
  if (onPhone()) await Native.setBriefing({ enabled, hour, minute });
}

export async function getBriefingSetting(): Promise<{ enabled: boolean; hour: number; minute: number }> {
  try {
    return JSON.parse((await db.meta.get('briefing'))?.value ?? '') as { enabled: boolean; hour: number; minute: number };
  } catch {
    return { enabled: false, hour: 7, minute: 30 };
  }
}

/** A random id the phone makes once and keeps (16–64 url-safe characters). */
async function deviceId(): Promise<string> {
  const row = await db.meta.get('device-id');
  if (row?.value) return row.value;
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const id = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await db.meta.put({ key: 'device-id', value: id });
  return id;
}

/**
 * Register this phone with the AURA server and start the heartbeat (kill
 * switch, rules). Sends only the device id, phone model and app version here;
 * the heartbeat itself sends the mode, which AURA parts are on and battery.
 */
export async function connectHeartbeat(on: boolean): Promise<string> {
  if (!onPhone()) throw new Error(needPhone);
  if (!on) {
    await Native.setHeartbeat({ on: false });
    return 'This phone no longer reports to the AURA server.';
  }
  const session = await getSession();
  if (!session) throw new Error('Log in to your AURA account first (☰ menu).');
  const id = await deviceId();
  const model = (navigator.userAgent.match(/Android [\d.]+; ([^;)]+)/)?.[1] ?? 'Android phone').slice(0, 60);
  await apiCall('/v1/devices', {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.token}` },
    body: JSON.stringify({ device_id: id, model, app_version: '1.0.0' }),
    label: 'device-register (device id, phone model, app version)',
    timeoutMs: 70_000,
  });
  await Native.setHeartbeat({ on: true, server: await getServer(), token: session.token, deviceId: id, appVersion: '1.0.0' });
  await audit('device.register', 'Connected this phone to the AURA server heartbeat');
  return 'This phone is connected. It checks in with the AURA server about every 15 minutes.';
}

export const heartbeatStatus = () => Native.heartbeatStatus();
