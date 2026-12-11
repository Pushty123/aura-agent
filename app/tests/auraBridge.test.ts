import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionLog } from '../src/types';
import { add, get, subscribe, undo } from '../src/aura/actionLog';
import {
  getActiveMode,
  getCallLog,
  getHeldNotifications,
  on,
  simulateFocusOverride,
  setMode,
} from '../src/aura/auraBridge';
import { DEFAULT_MODES } from '../src/aura/modes';
import { isoDate, today } from '../src/lib/dates';
import { createVault, getAll, lock } from '../src/lib/vault';

afterEach(() => {
  vi.useRealTimers();
});

describe('AURA web bridge demo', () => {
  it.each([
    ['early morning', 0, 30],
    ['late night', 23, 30],
  ])('uses the in-memory modes, call log, and held notification samples at %s', async (_timeOfDay, hour, minute) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 11, hour, minute));

    const driveMode = DEFAULT_MODES.find((mode) => mode.id === 'drive')!;
    await setMode(driveMode);
    expect(await getActiveMode()).toMatchObject({ id: 'drive', notifPolicy: 'read-aloud' });

    const calls = await getCallLog(today());
    expect(calls).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Mom', tier: 'critical', outcome: 'rang' }),
      expect.objectContaining({
        name: 'Rahul',
        tier: 'inform',
        autoReply: 'In class, call you at 12',
      }),
      expect.objectContaining({ tier: 'block', outcome: 'blocked' }),
    ]));
    const notifications = await getHeldNotifications();
    expect(notifications).toHaveLength(23);
    expect(calls.every((call) => isoDate(new Date(call.at)) === today())).toBe(true);
    expect(notifications.every((item) => isoDate(new Date(item.at)) === today())).toBe(true);
    expect(new Set(notifications.map((item) => item.group))).toEqual(
      new Set(['shown', 'friends', 'work', 'social']),
    );
  });
});

describe('AURA action log', () => {
  it('records a simulated focus override through the bridge action listener', async () => {
    const listener = vi.fn();
    const unsubscribe = on('action', listener);
    const at = new Date().toISOString();

    await simulateFocusOverride({
      kind: 'focus.override',
      app: 'Instagram',
      tier: 2,
      at,
    });

    expect(listener).toHaveBeenCalledWith(expect.objectContaining({
      at,
      kind: 'focus.override',
      detail: 'Opened Instagram anyway',
    }));
    expect(get()).toContainEqual(expect.objectContaining({
      at,
      kind: 'focus.override',
      detail: 'Opened Instagram anyway',
    }));
    unsubscribe();
  });

  it('notifies subscribers on add and removes an undoable entry by token', async () => {
    const entry: ActionLog = {
      id: `test-${Date.now()}-${Math.random()}`,
      at: new Date().toISOString(),
      kind: 'test.action',
      detail: 'A test action',
      undo: { label: 'Undo test action', token: `undo-${Date.now()}-${Math.random()}` },
    };
    const listener = vi.fn();
    const unsubscribe = subscribe(listener);
    await add(entry);

    expect(get()).toContainEqual(entry);
    expect(listener.mock.calls[0][0]).toEqual(expect.arrayContaining([entry]));
    await expect(undo(entry.undo!.token)).resolves.toEqual(entry);
    expect(get()).not.toContainEqual(entry);
    unsubscribe();
  });

  it('persists and removes undoable entries in the unlocked vault', async () => {
    await createVault(`aura-test-${Date.now()}`);
    const entry: ActionLog = {
      id: `persist-${Date.now()}-${Math.random()}`,
      at: new Date().toISOString(),
      kind: 'test.persist',
      detail: 'Persist this action',
      undo: { label: 'Undo persisted action', token: `persist-undo-${Date.now()}-${Math.random()}` },
    };

    await add(entry);
    expect(await getAll<unknown>('settings')).toContainEqual({
      auraActionLog: true,
      entry,
    });
    await undo(entry.undo!.token);
    expect(await getAll<unknown>('settings')).toContainEqual({
      auraUndoToken: entry.undo!.token,
    });
    lock();
  });
});
