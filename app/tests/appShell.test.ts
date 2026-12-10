import { describe, expect, it } from 'vitest';
import { GROUPS } from '../src/components/AppShell';

describe('primary navigation', () => {
  it('lists the five primary tabs in order', () => {
    expect(GROUPS.map(({ label }) => label)).toEqual([
      'Home',
      'Modes',
      'Activity',
      'Privacy',
      'Me',
    ]);
  });
});
