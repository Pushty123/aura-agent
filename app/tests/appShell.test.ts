import { describe, expect, it } from 'vitest';
import { GROUPS, groupOf } from '../src/components/AppShell';

describe('primary navigation', () => {
  it('lists the six primary tabs in order', () => {
    expect(GROUPS.map(({ tabs }) => tabs[0])).toEqual([
      'aura-home',
      'modes',
      'activity',
      'health-hub',
      'privacy',
      'me',
    ]);
    expect(GROUPS.map(({ label }) => label)).toEqual([
      'Home',
      'Modes',
      'Activity',
      'Health',
      'Privacy',
      'Me',
    ]);
  });

  it('keeps legacy wellness and Me destinations grouped under their expected navigation', () => {
    for (const tab of [
      'dashboard',
      'checkin',
      'food',
      'exercise',
      'health',
      'routine',
      'report',
      'goals',
      'ask',
      'plan-goals',
      'bucket-list',
      'apps',
      'phone',
    ] as const) {
      expect(groupOf(tab).label).toBe('Wellness');
    }
    expect(groupOf('health-hub').label).toBe('Health');
    for (const tab of ['profile', 'permissions', 'vault', 'about'] as const) {
      expect(groupOf(tab).label).toBe('Account & settings');
    }
    expect(groupOf('me').label).toBe('Me');
  });
});
