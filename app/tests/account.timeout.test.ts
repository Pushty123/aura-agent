import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiCall } from '../src/lib/account';

vi.mock('../src/lib/db', () => ({
  db: { meta: { get: async () => undefined } },
}));

vi.mock('../src/lib/ledger', () => ({
  ledgerFetch: (url: RequestInfo | URL, init?: RequestInit) => fetch(url, init),
}));

vi.mock('../src/lib/vault', () => ({
  audit: vi.fn(),
}));

describe('server calls never hang', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 11, 12, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  it('gives up after the time limit with a clear message', async () => {
    vi.stubGlobal('fetch', () => new Promise(() => undefined)); // never answers
    const t0 = Date.now();
    const request = apiCall('/health', { method: 'GET', label: 't', timeoutMs: 200 });
    const rejection = expect(request).rejects.toThrow(/Could not reach the AURA server.*no answer/);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(200);
    await rejection;
    expect(Date.now() - t0).toBe(200);
  });
});
