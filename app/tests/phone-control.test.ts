import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { executeVoice, runsWithoutConfirm } from '../src/commands/run';
import { MODES } from '../src/native/control';
import { routeCommand } from '../src/voice/router';

const route = (s: string) => routeCommand(s, '2026-12-11');

describe('phone control commands', () => {
  it('acts at once only for safe commands', () => {
    expect(runsWithoutConfirm(route('Aura stop'))).toBe(true);
    expect(runsWithoutConfirm(route('brief me'))).toBe(true);
    expect(runsWithoutConfirm(route('lock Instagram'))).toBe(false);
    expect(runsWithoutConfirm(route('office mode'))).toBe(false);
  });

  it('explains honestly that phone control needs the Android app', async () => {
    const r = await executeVoice(route('lock Instagram'));
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/Android app/);
  });

  it('never locks payment apps by default and keeps Free open', () => {
    for (const m of Object.values(MODES)) expect(m.apps.join(' ')).not.toMatch(/Paytm|PhonePe|GPay|BHIM/i);
    expect(MODES.free).toMatchObject({ apps: [], callPolicy: 'all', notifPolicy: 'normal' });
    expect(MODES.sleep.callPolicy).toBe('critical-only');
  });
});
