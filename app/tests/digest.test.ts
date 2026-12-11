import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildDigest, removeNames, summarizeOnServer } from '../src/aura/digest';
import { getLedger, resetLedger } from '../src/lib/ledger';

vi.mock('../src/lib/account', () => ({
  getServer: async () => 'https://aura.test',
}));

const notification = (overrides: Partial<{
  id: string;
  app: string;
  title: string;
  text: string;
  group: 'shown' | 'friends' | 'work' | 'social';
  score: number;
}> = {}) => ({
  id: '1',
  app: 'Messages',
  title: 'Rahul',
  text: 'About the plan',
  at: '2026-12-11T09:00:00.000Z',
  group: 'friends' as const,
  score: 0.5,
  ...overrides,
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetLedger();
});

describe('notification digest', () => {
  it('builds a local summary and categorizes all notifications', () => {
    const held = [
      notification({ id: '1', score: 0.4 }),
      notification({ id: '2', score: 0.4 }),
      notification({ id: '3', app: 'Email', title: 'College', text: 'Assignment due Friday', group: 'work', score: 82 }),
      notification({ id: '4', app: 'Instagram', title: 'Activity', group: 'social', score: 0.2 }),
    ];

    const digest = buildDigest(held);
    expect(digest.total).toBe(4);
    expect(digest.summary).toContain('4 notifications.');
    expect(digest.summary).toContain('Rahul sent 2 messages');
    expect(digest.summary).toContain('College emailed: Assignment due Friday');
    expect(digest.summary).toContain('Instagram');
    expect(digest.groups.map(({ id, status }) => [id, status])).toEqual([
      ['shown', 'shown now'],
      ['friends', 'batched'],
      ['work', 'batched'],
      ['social', 'silenced'],
    ]);
    expect(digest.groups.find(({ id }) => id === 'friends')?.items).toHaveLength(2);
  });

  it('handles an empty digest and removes names, phone numbers, and emails', () => {
    expect(buildDigest([]).summary).toBe('No notifications.');
    expect(removeNames('Rahul called +1 (555) 010-1234 at rahul@example.com.', ['Rahul']))
      .toBe('[person] called [number] at [email].');
  });

  it('redacts before an explicitly requested ledgered server summary', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ summary: 'A short digest.' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(summarizeOnServer('Rahul: call 555-010-1234', ['Rahul'])).resolves.toBe('A short digest.');

    const request = fetchMock.mock.calls[0]?.[1];
    expect(request?.method).toBe('POST');
    expect(request?.body).toBe(JSON.stringify({ text: '[person]: call [number]' }));
    expect(getLedger()[0]).toMatchObject({ label: 'AURA server · digest text' });
  });
});
