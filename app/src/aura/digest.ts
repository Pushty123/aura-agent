import type { HeldNotification } from '../types';
import { getServer } from '../lib/account';
import { ledgerFetch } from '../lib/ledger';

export interface NotificationDigest {
  total: number;
  summary: string;
  groups: {
    id: 'shown' | 'friends' | 'work' | 'social';
    label: string;
    status: 'shown now' | 'batched' | 'silenced';
    items: HeldNotification[];
  }[];
}

const GROUPS: NotificationDigest['groups'] = [
  { id: 'shown', label: 'Shown now', status: 'shown now', items: [] },
  { id: 'friends', label: 'Friends', status: 'batched', items: [] },
  { id: 'work', label: 'Work', status: 'batched', items: [] },
  { id: 'social', label: 'Social', status: 'silenced', items: [] },
];

const GENERIC_SENDER_TITLES = new Set([
  'activity',
  'direct message',
  'family group',
  'message',
  'new message',
  'project channel',
]);

function isImportant(notification: HeldNotification): boolean {
  const score = notification.score > 1 ? notification.score / 100 : notification.score;
  return score > 0.7;
}

function sentence(text: string): string {
  const trimmed = text.trim()
    .replace(/[.!?]+/g, ',')
    .replace(/,\s*,/g, ',')
    .replace(/,\s*$/, '');
  return `${trimmed}.`;
}

function shortText(notification: HeldNotification): string {
  const text = (notification.text.trim() || notification.title.trim() || 'important update')
    .replace(/[.!?]+/g, ',')
    .replace(/\s+/g, ' ')
    .replace(/,\s*,/g, ',')
    .replace(/,\s*$/, '');
  return text.length > 72 ? `${text.slice(0, 69).trimEnd()}...` : text;
}

function repeatedSenders(notifications: HeldNotification[]): { key: string; name: string; count: number }[] {
  const counts = new Map<string, { name: string; count: number }>();
  for (const notification of notifications) {
    if (!/message|chat|whatsapp|telegram|signal/i.test(notification.app)) continue;
    const name = notification.title.trim();
    if (!name || GENERIC_SENDER_TITLES.has(name.toLowerCase())) continue;
    const key = name.toLocaleLowerCase();
    const sender = counts.get(key);
    if (sender) sender.count += 1;
    else counts.set(key, { name, count: 1 });
  }
  return [...counts.values()]
    .filter((sender) => sender.count >= 2)
    .map((sender) => ({
      ...sender,
      key: sender.name.toLocaleLowerCase(),
    }));
}

function importantDescriptions(notifications: HeldNotification[]): string[] {
  return notifications.filter(isImportant).map((notification) => {
    const appIsEmail = /email|gmail|outlook/i.test(notification.app);
    const title = notification.title.trim();
    if (appIsEmail && title && !GENERIC_SENDER_TITLES.has(title.toLowerCase())) {
      return `${title} emailed: ${shortText(notification)}`;
    }
    return `${notification.app}: ${shortText(notification)}`;
  });
}

function summarize(notifications: HeldNotification[]): string {
  if (!notifications.length) return 'No notifications.';

  const clauses = [`${notifications.length} notification${notifications.length === 1 ? '' : 's'}`];
  const senders = repeatedSenders(notifications);
  const important = importantDescriptions(notifications);
  const details = [...senders.map(({ name, count }) => `${name} sent ${count} messages`), ...important];
  if (details.length) clauses.push(sentence(details.join('; ')));

  const mentioned = new Set(
    notifications.filter((notification) => isImportant(notification)
      || senders.some((sender) => sender.key === notification.title.trim().toLocaleLowerCase())),
  );
  const restApps = [...new Set(
    notifications
      .filter((notification) => !mentioned.has(notification))
      .map((notification) => notification.app.trim())
      .filter(Boolean),
  )];
  if (restApps.length) {
    const apps = restApps.length === 1
      ? restApps[0]
      : `${restApps.slice(0, -1).join(', ')} and ${restApps[restApps.length - 1]}`;
    clauses.push(sentence(`Rest is ${apps}, nothing urgent`));
  }

  return `${clauses[0]}.${clauses.slice(1).join(' ')}`;
}

/** BUILT: deterministic notification summary stays on-device. */
export function buildDigest(held: HeldNotification[]): NotificationDigest {
  const groups = GROUPS.map((group) => ({
    ...group,
    items: held.filter((notification) => notification.group === group.id),
  }));
  return { total: held.length, summary: summarize(held), groups };
}

/** Replace known contact names and common personal identifiers before any future sharing. */
export function removeNames(text: string, knownNames: string[]): string {
  let redacted = text.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]');
  redacted = redacted.replace(/\+?\d[\d\s().-]{5,}\d/g, (candidate) =>
    candidate.replace(/\D/g, '').length >= 7 ? '[number]' : candidate,
  );

  for (const name of [...knownNames].map((value) => value.trim()).filter(Boolean).sort((a, b) => b.length - a.length)) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(^|[^\\w])${escaped}(?=$|[^\\w])`, 'gi');
    redacted = redacted.replace(pattern, '$1[person]');
  }
  return redacted;
}

/**
 * NOT USED BY THE DIGEST: server summaries are opt-in future work; buildDigest
 * remains local-only. The payload is redacted before it can leave the device.
 */
export async function summarizeOnServer(text: string, knownNames: string[] = []): Promise<string> {
  const redactedText = removeNames(text, knownNames);

  // TODO: The backend teammate owns implementing the /v1/summarize endpoint.
  const server = await getServer();
  const response = await ledgerFetch(`${server}/v1/summarize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: redactedText }),
    label: 'AURA server · digest text',
  });
  if (!response.ok) throw new Error(`Digest server answered ${response.status}.`);

  const result: unknown = await response.json();
  if (typeof result === 'object' && result !== null && 'summary' in result
    && typeof result.summary === 'string') {
    return result.summary;
  }
  throw new Error('Digest server returned an invalid response.');
}
