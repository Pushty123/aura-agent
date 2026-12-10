import { describe, expect, it, vi } from 'vitest';
import type { ActionLog } from '../src/types';
import { add, get, subscribe, undo } from '../src/aura/actionLog';
import {
  getActiveMode,
  getCallLog,
  getHeldNotifications,
  setMode,
} from '../src/aura/auraBridge';
import { DEFAULT_MODES } from '../src/aura/modes';
import { createVault, getAll, lock } from '../src/lib/vault';

describe('AURA web bridge demo', () => {
  it('uses the in-memory modes, call log, and held notification samples', async () => {
    const driveMode = DEFAULT_MODES.find((mode) => mode.id === 'drive')!;
    await setMode(driveMode);
    expect(await getActiveMode()).toMatchObject({ id: 'drive', notifPolicy: 'read-aloud' });

    const calls = await getCallLog(new Date().toISOString().slice(0, 10));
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
    expect(new Set(notifications.map((item) => item.group))).toEqual(
      new Set(['shown', 'friends', 'work', 'social']),
    );
  });
});

describe('AURA action log', () => {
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
