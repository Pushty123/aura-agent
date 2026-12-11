import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuraHome, auraHomeRoute } from '../src/screens/AuraHome';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 11, 12, 0));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('AuraHome', () => {
  it('renders the current mode chip and all five status tiles', () => {
    const html = renderToStaticMarkup(
      <AuraHome
        days={[]}
        onOpenVoice={vi.fn()}
        onOpenBriefing={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );

    expect(html).toContain('Current mode: Office mode, until 5 PM');
    expect(html).toContain('color:var(--ds-mode-office)');
    expect(html).toContain('Focus. Tier 2 · 3 apps locked.');
    expect(html).toContain('Calls. 4 held · Mom gets through.');
    expect(html).toContain('Notifications. 14 · batched till 12.');
    expect(html).toContain('Privacy. 0 B sent today.');
    expect(html).toContain('Health. Loading today’s health summary…');
  });

  it.each([
    ['focus', { tab: 'modes' }],
    ['calls', { tab: 'activity', section: 'Calls' }],
    ['notifications', { tab: 'activity', section: 'Digest' }],
    ['privacy', { tab: 'privacy' }],
    ['health', { tab: 'health-hub', section: 'Health' }],
  ] as const)('routes the %s tile to its matching screen', (destination, route) => {
    expect(auraHomeRoute(destination)).toEqual(route);
  });
});
