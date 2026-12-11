import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as ledger from '../src/lib/ledger';
import { db } from '../src/lib/db';
import * as vault from '../src/lib/vault';
import {
  buildBriefingHeadline,
  buildBriefingText,
  getBriefingData,
  loadBriefingHistory,
  loadBriefingSettings,
  saveBriefingHistory,
  type BriefingData,
} from '../src/aura/briefing';
import { addDays, today } from '../src/lib/dates';

const emptyDay: BriefingData = {
  date: '2026-04-15',
  events: [],
  dueToday: [],
  messages: [],
};

describe('daily briefing', () => {
  beforeEach(async () => {
    await db.meta.clear();
    await db.records.clear();
    await db.audit.clear();
    vault.lock();
    await vault.createVault('passphrase-123');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 3, 15, 8, 0));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('builds a concise briefing for a busy day', () => {
    const data: BriefingData = {
      date: today(),
      events: [
        { title: 'Maths', time: '9:00' },
        { title: 'DBMS', time: '10:00', leaveBy: '9:35' },
        { title: 'Physics', time: '11:00' },
      ],
      weather: { tempC: 24, summary: 'rain', rainFrom: '3 PM' },
      commuteMin: 25,
      dueToday: [{ title: 'Assignment', time: '5 PM' }],
      messages: [{ from: 'Rahul', about: 'the project' }],
    };
    const text = buildBriefingText(data);

    expect(text).toContain('Three classes from 9:00');
    expect(text).toContain('Assignment due by 5 PM');
    expect(text).toContain('Rahul pinged about the project');
    expect(text.split(/\s+/).length).toBeLessThanOrEqual(60);
  });

  it('handles an empty day in one short sentence', () => {
    expect(buildBriefingText(emptyDay)).toBe('Morning. Your day is clear.');
    expect(buildBriefingText(emptyDay).split(/\s+/).length).toBeLessThanOrEqual(60);
  });

  it('builds an appropriate day headline', () => {
    expect(buildBriefingHeadline({
      ...emptyDay,
      events: [{ title: 'Class 1', time: '9:00' }, { title: 'Class 2', time: '10:00' }, { title: 'Class 3', time: '11:00' }],
    })).toBe('Big day, 3 classes');
    expect(buildBriefingHeadline(emptyDay)).toBe('Clear day');
  });

  it('keeps only the seven newest saved briefings', async () => {
    const first = today();
    for (let offset = 0; offset < 8; offset++) {
      const date = addDays(first, -offset);
      await saveBriefingHistory({ date, text: `Briefing for ${date}.` });
    }

    const history = await loadBriefingHistory();
    expect(history).toHaveLength(7);
    expect(history[0].date).toBe(first);
    expect(history[6].date).toBe(addDays(first, -6));
  });

  it('saves the default briefing time and keeps location weather opt-in off', async () => {
    expect(await loadBriefingSettings()).toEqual({
      briefingTime: '07:00',
      useLocationForWeather: false,
    });
    expect(await vault.getRecord('settings', 'aura-briefing-settings')).toEqual({
      briefingTime: '07:00',
      useLocationForWeather: false,
    });
  });

  it('does not make a network request by default', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const ledgerSpy = vi.spyOn(ledger, 'ledgerFetch');

    const data = await getBriefingData();

    expect(data.weather).toEqual({ tempC: 24, summary: 'rain', rainFrom: '3 PM' });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(ledgerSpy).not.toHaveBeenCalled();
  });
});
