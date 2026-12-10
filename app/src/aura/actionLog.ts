import type { ActionLog } from '../types';
import { getAll, isUnlocked, putRecord } from '../lib/vault';

const ACTION_PREFIX = 'aura-action:';
const UNDO_PREFIX = 'aura-action-undo:';

const entries: ActionLog[] = [];
const listeners = new Set<(entries: ActionLog[], added?: ActionLog) => void>();

interface StoredActionLog {
  auraActionLog: true;
  entry: ActionLog;
}

function isStoredActionLog(value: unknown): value is StoredActionLog {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<StoredActionLog>;
  const entry = record.entry as Partial<ActionLog> | undefined;
  return record.auraActionLog === true && !!entry && typeof entry.id === 'string' &&
    typeof entry.at === 'string' && typeof entry.kind === 'string' && typeof entry.detail === 'string';
}

function notify(added?: ActionLog): void {
  const snapshot = get();
  for (const listener of listeners) listener(snapshot, added);
}

async function loadVaultEntries(): Promise<void> {
  if (!isUnlocked()) return;

  const records = await getAll<unknown>('settings');
  const storedEntries = records.filter(isStoredActionLog).map((record) => record.entry);
  const undoneTokens = new Set(
    records.flatMap((record) =>
      record && typeof record === 'object' && typeof (record as { auraUndoToken?: unknown }).auraUndoToken === 'string'
        ? [(record as { auraUndoToken: string }).auraUndoToken]
        : [],
    ),
  );
  const restored = storedEntries.filter((entry) => !entry.undo || !undoneTokens.has(entry.undo.token));
  for (const entry of restored) {
    const index = entries.findIndex((current) => current.id === entry.id);
    if (index === -1) entries.push(entry);
    else entries[index] = entry;
  }
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].undo && undoneTokens.has(entries[i].undo!.token)) entries.splice(i, 1);
  }
}

export function subscribe(listener: (entries: ActionLog[], added?: ActionLog) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function get(): ActionLog[] {
  return entries.map((entry) => ({ ...entry, ...(entry.undo ? { undo: { ...entry.undo } } : {}) }));
}

export async function loadEntries(): Promise<ActionLog[]> {
  await loadVaultEntries();
  return get();
}

export async function add(entry: ActionLog): Promise<void> {
  await loadVaultEntries();
  if (isUnlocked()) {
    const stored: StoredActionLog = { auraActionLog: true, entry };
    await putRecord('settings', `${ACTION_PREFIX}${entry.id}`, stored);
  }

  const existing = entries.findIndex((current) => current.id === entry.id);
  if (existing === -1) entries.push(entry);
  else entries[existing] = entry;
  notify(entry);
}

export async function undo(token: string): Promise<ActionLog | undefined> {
  await loadVaultEntries();
  const index = entries.findIndex((entry) => entry.undo?.token === token);
  if (index === -1) return undefined;

  const entry = entries[index];
  if (isUnlocked()) {
    await putRecord('settings', `${UNDO_PREFIX}${token}`, { auraUndoToken: token });
  }
  entries.splice(index, 1);
  notify();
  return entry;
}
