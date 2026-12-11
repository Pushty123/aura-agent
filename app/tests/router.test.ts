import { describe, expect, it } from 'vitest';
import { routeCommand } from '../src/voice/router';

const route = (s: string) => routeCommand(s, '2026-12-11');

describe('routeCommand', () => {
  it('handles overrides', () => {
    expect(route('Aura stop').type).toBe('stop');
    expect(route('Aura, this is very important').type).toBe('important');
  });

  it('reads modes and durations', () => {
    expect(route('Aura, office mode')).toMatchObject({ type: 'mode', mode: 'office' });
    expect(route('Aura, study mode for two hours')).toMatchObject({ mode: 'busy', minutes: 120 });
    expect(route('turn off sleep mode')).toMatchObject({ mode: 'free' });
  });

  it('reads lock, unlock, briefing and call', () => {
    expect(route('lock Instagram')).toMatchObject({ type: 'lock', app: 'instagram' });
    expect(route('unblock YouTube')).toMatchObject({ type: 'unlock', app: 'youtube' });
    expect(route('give me my morning briefing').type).toBe('briefing');
    expect(route('call Mom')).toMatchObject({ type: 'call', contact: 'mom' });
  });

  it('still uses the old parser', () => {
    expect(route('set an alarm for 6:30 am').type).toBe('alarm');
    expect(route('remind me to call mom at 5 pm').type).toBe('reminder');
    expect(route('what is the weather').type).toBe('unknown');
  });
});
