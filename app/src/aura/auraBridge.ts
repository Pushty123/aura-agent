import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import type { ActionLog, CallLogEntry, ContactTier, FocusTier, HeldNotification, ModeConfig } from '../types';
import { audit, getRecord, isUnlocked, putRecord } from '../lib/vault';
import { isoDate } from '../lib/dates';
import { listen as voiceListen, speak as voiceSpeak } from '../voice/voice';
import { add, subscribe } from './actionLog';
import { DEFAULT_MODES } from './modes';
import {
  PERMISSION_STEPS,
  type AuraPermissionStatus,
  type AuraPermissionStatuses,
  type PermissionStepId,
} from './permissionSteps';

interface AuraNativePlugin {
  setMode?: (options: { modeConfig: ModeConfig }) => Promise<void>;
  getActiveMode?: () => Promise<{ modeConfig: ModeConfig }>;
  setFocusTier?: (options: { apps: string[]; tier: FocusTier; until?: string }) => Promise<void>;
  setContactTier?: (options: { contactId: string; tier: ContactTier; autoReply?: string }) => Promise<void>;
  getCallLog?: (options: { today: string }) => Promise<{ entries: CallLogEntry[] }>;
  getHeldNotifications?: () => Promise<{ notifications: HeldNotification[] }>;
  requestPermission?: (options: { id: PermissionStepId }) => Promise<{ granted: boolean }>;
  speak?: (options: { text: string }) => Promise<void>;
  listen?: () => Promise<{ transcript: string }>;
  addListener?: (
    eventName: 'action',
    listener: (entry: ActionLog) => void,
  ) => Promise<PluginListenerHandle>;
}

const Native = registerPlugin<AuraNativePlugin>('AuraNative');
const native = (): boolean => Capacitor.isNativePlatform();
const undoCallbacks = new Map<string, () => Promise<void>>();
const PERMISSION_STATUSES_KEY = 'aura-permission-statuses';
const PERMISSION_ONBOARDING_KEY = 'aura-permissions-onboarding';

type NativeResult<T> = { implemented: true; value: T } | { implemented: false };

export interface NextUp {
  title: string;
  startTime: string;
  leaveTime: string;
}

function isUnimplementedMethod(error: unknown, method: string): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const code =
    error && typeof error === 'object' && 'code' in error ? String(error.code) : '';
  return code === 'UNIMPLEMENTED' ||
    message.includes(`AuraNative.${method}() is not implemented`) ||
    message.includes('"AuraNative" plugin is not implemented') ||
    message.includes(`AuraNative does not have an implementation of "${method}"`);
}

async function callNative<T>(
  method: string,
  call: (() => Promise<T>) | undefined,
): Promise<NativeResult<T>> {
  if (!native() || !call) return { implemented: false };
  try {
    return { implemented: true, value: await call() };
  } catch (error) {
    if (isUnimplementedMethod(error, method)) return { implemented: false };
    throw error;
  }
}

export async function getAuraPermissionStatuses(): Promise<AuraPermissionStatuses> {
  return (await getRecord<AuraPermissionStatuses>('settings', PERMISSION_STATUSES_KEY)) ?? {};
}

export async function saveAuraPermissionStatus(
  id: PermissionStepId,
  status: AuraPermissionStatus,
): Promise<void> {
  const statuses = await getAuraPermissionStatuses();
  statuses[id] = status;
  await putRecord('settings', PERMISSION_STATUSES_KEY, statuses);
}

export async function shouldShowPermissionOnboarding(): Promise<boolean> {
  return (await getRecord<string>('settings', PERMISSION_ONBOARDING_KEY)) !== 'done';
}

export async function completePermissionOnboarding(): Promise<void> {
  await putRecord('settings', PERMISSION_ONBOARDING_KEY, 'done');
}

export async function requestPermission(id: PermissionStepId): Promise<AuraPermissionStatus> {
  const step = PERMISSION_STEPS.find((item) => item.id === id);
  if (!step) throw new Error('Unknown AURA permission.');

  let status: AuraPermissionStatus;
  if (!native()) {
    status = 'allowed';
  } else {
    const requestNativePermission = Native.requestPermission;
    const result = await callNative(
      'requestPermission',
      requestNativePermission ? () => requestNativePermission({ id }) : undefined,
    );
    status = result.implemented && result.value.granted ? 'allowed' : 'skipped';
  }

  await saveAuraPermissionStatus(id, status);
  return status;
}

function makeId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `aura-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function logAction(
  kind: string,
  detail: string,
  undo?: ActionLog['undo'],
  restore?: () => Promise<void>,
): Promise<void> {
  const entry: ActionLog = {
    id: makeId(),
    at: new Date().toISOString(),
    kind,
    detail,
    ...(undo ? { undo } : {}),
  };
  await recordAction(entry);
  if (undo && restore) undoCallbacks.set(undo.token, restore);
}

export async function restoreAction(token: string): Promise<boolean> {
  const restore = undoCallbacks.get(token);
  if (!restore) return false;
  await restore();
  undoCallbacks.delete(token);
  return true;
}

async function recordAction(entry: ActionLog): Promise<void> {
  await add(entry);
  if (isUnlocked()) await audit(`aura.${entry.kind}`, entry.detail);
}

// DEMO data lives in memory and is replaced by AuraNative methods when available.
const officeMode = DEFAULT_MODES.find((mode) => mode.id === 'office')!;
let activeMode: ModeConfig = {
  ...officeMode,
  apps: ['com.instagram.android', 'com.google.android.youtube', 'com.zhiliaoapp.musically'],
  focusTier: 2,
  until: '17:00',
};
const contactTiers: Record<string, ContactTier> = {
  mom: 'critical',
  rahul: 'inform',
  'prof-sharma': 'inform',
  delivery: 'auto',
  spam: 'block',
};

const DEMO_TIMES: [number, number][] = [
  [8, 10],
  [9, 5],
  [9, 40],
  [10, 12],
  [10, 48],
];

function atToday(hour: number, minute: number): string {
  const date = new Date();
  date.setHours(hour, minute, 0, 0);
  return date.toISOString();
}

const callLog: Omit<CallLogEntry, 'at'>[] = [
  { id: 'mom', name: 'Mom', number: '+1 555 0101', tier: 'critical', outcome: 'rang' },
  {
    id: 'rahul',
    name: 'Rahul',
    number: '+1 555 0102',
    tier: 'inform',
    outcome: 'auto-replied',
    autoReply: 'In class, call you at 12',
  },
  { id: 'prof-sharma', name: 'Prof. Sharma', number: '+1 555 0103', tier: 'inform', outcome: 'silenced' },
  { id: 'delivery', name: 'Delivery', number: '+1 555 0104', tier: 'auto', outcome: 'auto-replied' },
  { id: 'spam', name: 'Spam', number: '+1 555 0199', tier: 'block', outcome: 'blocked' },
];

const notificationSamples: Omit<HeldNotification, 'id' | 'at'>[] = [
  { app: 'Messages', title: 'Mom', text: 'Call me when you get a chance.', group: 'shown', score: 98 },
  { app: 'Calendar', title: 'Upcoming event', text: 'Team check-in starts in 15 minutes.', group: 'shown', score: 92 },
  { app: 'Phone', title: 'Missed call', text: 'Mom called while you were busy.', group: 'shown', score: 90 },
  { app: 'Messages', title: 'Rahul', text: 'Are we still meeting for lunch?', group: 'friends', score: 82 },
  { app: 'Messages', title: 'Anika', text: 'Sent you the photos from yesterday.', group: 'friends', score: 79 },
  { app: 'Messages', title: 'Family group', text: 'Sunday lunch at 1?', group: 'friends', score: 77 },
  { app: 'Instagram', title: 'New message', text: 'You have a new message request.', group: 'social', score: 46 },
  { app: 'YouTube', title: 'Recommended', text: 'A new video is ready to watch.', group: 'social', score: 28 },
  { app: 'Instagram', title: 'Activity', text: 'Someone liked your recent post.', group: 'social', score: 32 },
  { app: 'Work Chat', title: 'Project channel', text: 'A teammate shared an update.', group: 'work', score: 87 },
  { app: 'Email', title: 'Meeting notes', text: 'Notes from this morning are ready.', group: 'work', score: 83 },
  { app: 'Calendar', title: 'Deadline reminder', text: 'Your report is due tomorrow.', group: 'work', score: 81 },
  { app: 'Messages', title: 'Prof. Sharma', text: 'Please review the reading before class.', group: 'work', score: 80 },
  { app: 'Shopping', title: 'Order update', text: 'Your package is out for delivery.', group: 'shown', score: 72 },
  { app: 'Weather', title: 'Rain expected', text: 'Light rain may start this evening.', group: 'shown', score: 69 },
  { app: 'Bank', title: 'Payment received', text: 'Your scheduled payment was processed.', group: 'shown', score: 85 },
  { app: 'News', title: 'Daily briefing', text: 'Your morning headlines are ready.', group: 'social', score: 39 },
  { app: 'Instagram', title: 'Suggested for you', text: 'See what is trending today.', group: 'social', score: 22 },
  { app: 'Work Chat', title: 'Direct message', text: 'Can you share the latest draft?', group: 'work', score: 76 },
  { app: 'Email', title: 'Weekly digest', text: 'Your weekly summary is available.', group: 'work', score: 54 },
  { app: 'Messages', title: 'Auntie', text: 'Hope you are doing well!', group: 'friends', score: 71 },
  { app: 'Social', title: 'New followers', text: 'Two people followed your profile.', group: 'social', score: 35 },
  { app: 'Delivery', title: 'Driver nearby', text: 'Your order should arrive soon.', group: 'shown', score: 73 },
];

function getDemoCallLog(): CallLogEntry[] {
  return callLog.map((entry, index) => ({
    ...entry,
    at: atToday(...DEMO_TIMES[index % DEMO_TIMES.length]),
  }));
}

function getDemoNotifications(): HeldNotification[] {
  return notificationSamples.map((sample, index) => ({
    ...sample,
    id: `demo-notification-${index + 1}`,
    at: atToday(...DEMO_TIMES[index % DEMO_TIMES.length]),
  }));
}

const nextUp: NextUp = { title: 'DBMS', startTime: '10:00', leaveTime: '9:35' };

export function getHomeFallback() {
  return {
    mode: { ...activeMode, apps: [...activeMode.apps] },
    calls: getDemoCallLog(),
    notifications: getDemoNotifications(),
    nextUp: { ...nextUp },
  };
}

export function getNextUp(): NextUp {
  return { ...nextUp };
}

export async function setMode(modeConfig: ModeConfig): Promise<void> {
  const setNativeMode = Native.setMode;
  await callNative('setMode', setNativeMode ? () => setNativeMode({ modeConfig }) : undefined);
  const previousMode = { ...activeMode, apps: [...activeMode.apps] };
  const previousName = previousMode.name;
  activeMode = { ...modeConfig, apps: [...modeConfig.apps] };
  await logAction('mode.change', `Mode changed to ${modeConfig.name}`, {
    label: `Return to ${previousName}`,
    token: makeId(),
  }, async () => {
    const restoreNativeMode = Native.setMode;
    await callNative(
      'setMode',
      restoreNativeMode ? () => restoreNativeMode({ modeConfig: previousMode }) : undefined,
    );
    activeMode = { ...previousMode, apps: [...previousMode.apps] };
  });
}

export async function getActiveMode(): Promise<ModeConfig> {
  const getNativeMode = Native.getActiveMode;
  const result = await callNative(
    'getActiveMode',
    getNativeMode ? () => getNativeMode() : undefined,
  );
  if (result.implemented) {
    activeMode = { ...result.value.modeConfig, apps: [...result.value.modeConfig.apps] };
    return { ...activeMode, apps: [...activeMode.apps] };
  }
  return { ...activeMode, apps: [...activeMode.apps] };
}

export async function setFocusTier(apps: string[], tier: FocusTier, until?: string): Promise<void> {
  const previousMode = { ...activeMode, apps: [...activeMode.apps] };
  const setNativeFocusTier = Native.setFocusTier;
  await callNative(
    'setFocusTier',
    setNativeFocusTier
      ? () => setNativeFocusTier({ apps, tier, ...(until ? { until } : {}) })
      : undefined,
  );
  activeMode = { ...activeMode, apps: [...apps], focusTier: tier, until };
  await logAction('focus.tier', `Focus tier ${tier} set for ${apps.join(', ') || 'all apps'}`, {
    label: 'Undo focus change',
    token: makeId(),
  }, async () => {
    const restoreNativeFocusTier = Native.setFocusTier;
    await callNative(
      'setFocusTier',
      restoreNativeFocusTier
        ? () => restoreNativeFocusTier({
          apps: previousMode.apps,
          tier: previousMode.focusTier,
          ...(previousMode.until ? { until: previousMode.until } : {}),
        })
        : undefined,
    );
    activeMode = { ...previousMode, apps: [...previousMode.apps] };
  });
}

export async function setContactTier(
  contactId: string,
  tier: ContactTier,
  autoReply?: string,
): Promise<{ previousTier: ContactTier; previousAutoReply?: string; undoToken: string }> {
  const contact = callLog.find((entry) => entry.id === contactId);
  const previousTier = contactTiers[contactId] ?? contact?.tier ?? 'inform';
  const previousAutoReply = contact?.autoReply;
  const setNativeContactTier = Native.setContactTier;
  await callNative(
    'setContactTier',
    setNativeContactTier
      ? () => setNativeContactTier({ contactId, tier, ...(autoReply === undefined ? {} : { autoReply }) })
      : undefined,
  );
  contactTiers[contactId] = tier;
  if (contact) {
    contact.tier = tier;
    if (autoReply !== undefined) contact.autoReply = autoReply;
  }
  const tierName = tier[0].toUpperCase() + tier.slice(1);
  const undoToken = makeId();
  await logAction(
    tier === 'block' ? 'contact.block' : 'contact.tier',
    `Set ${contact?.name ?? contactId} to ${tierName}`,
    {
      label: `Undo ${contact?.name ?? contactId} tier`,
      token: undoToken,
    },
    async () => {
      const restoreNativeContactTier = Native.setContactTier;
      await callNative(
        'setContactTier',
        restoreNativeContactTier
          ? () => restoreNativeContactTier({
            contactId,
            tier: previousTier,
            ...(previousAutoReply === undefined ? {} : { autoReply: previousAutoReply }),
          })
          : undefined,
      );
      contactTiers[contactId] = previousTier;
      if (contact) {
        contact.tier = previousTier;
        if (previousAutoReply === undefined) delete contact.autoReply;
        else contact.autoReply = previousAutoReply;
      }
    },
  );
  return {
    previousTier,
    ...(previousAutoReply === undefined ? {} : { previousAutoReply }),
    undoToken,
  };
}

export async function getCallLog(today: string): Promise<CallLogEntry[]> {
  const getNativeCallLog = Native.getCallLog;
  const result = await callNative(
    'getCallLog',
    getNativeCallLog ? () => getNativeCallLog({ today }) : undefined,
  );
  if (result.implemented) {
    return result.value.entries;
  }
  return getDemoCallLog().filter((entry) => isoDate(new Date(entry.at)) === today);
}

export async function getHeldNotifications(): Promise<HeldNotification[]> {
  const getNativeNotifications = Native.getHeldNotifications;
  const result = await callNative(
    'getHeldNotifications',
    getNativeNotifications ? () => getNativeNotifications() : undefined,
  );
  if (result.implemented) {
    return result.value.notifications;
  }
  return getDemoNotifications();
}

export async function speak(text: string): Promise<void> {
  const speakNative = Native.speak;
  const result = await callNative('speak', speakNative ? () => speakNative({ text }) : undefined);
  if (!result.implemented) {
    await voiceSpeak(text);
  }
  await logAction('voice.speak', 'Voice output requested');
}

export async function listen(): Promise<string> {
  let transcript: string;
  const listenNative = Native.listen;
  const result = await callNative('listen', listenNative ? () => listenNative() : undefined);
  if (result.implemented) {
    transcript = result.value.transcript;
  } else {
    try {
      transcript = await (await voiceListen()).result;
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (!message.startsWith('Voice input needs ') && !message.startsWith('Enable Microphone in Settings')) throw error;
      transcript = globalThis.prompt?.('Type what you want to say to AURA.') ?? '';
    }
  }
  await logAction('voice.listen', 'Voice input requested');
  return transcript;
}

/** DEMO: records a simulated focus override without opening or blocking an app. */
export async function simulateFocusOverride(event: {
  kind: 'focus.override';
  app: string;
  tier: FocusTier;
  at: string;
}): Promise<void> {
  await recordAction({
    id: makeId(),
    at: event.at,
    kind: event.kind,
    detail: `Opened ${event.app} anyway`,
  });
}

export function on(_event: 'action', cb: (entry: ActionLog) => void): () => void {
  const unsubscribe = subscribe((_entries, added) => {
    if (added) cb(added);
  });
  let handle: PluginListenerHandle | undefined;
  let removed = false;
  const addNativeListener = Native.addListener;
  if (addNativeListener) {
    void callNative('addListener', () => addNativeListener('action', (entry) => {
      void recordAction(entry).catch((error: unknown) => {
        console.error('Could not record a native AURA action.', error);
      });
    })).then((result) => {
      if (!result.implemented) return;
      const registered = result.value;
      if (removed) void registered.remove();
      else handle = registered;
    }, (error: unknown) => {
      console.error('Could not subscribe to native AURA actions.', error);
    });
  }
  return () => {
    removed = true;
    unsubscribe();
    void handle?.remove();
  };
}
