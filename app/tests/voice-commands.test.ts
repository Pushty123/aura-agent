import { describe, expect, it } from 'vitest';
import { parseCommand, timeLabel } from '../src/commands/parse';

const TODAY = '2026-12-11'; // a Friday
const NOW = new Date(2026, 11, 11, 10, 0);
const p = (s: string) => parseCommand(s, TODAY, NOW);

describe('voice commands', () => {
  it('turns "remind me to drink water" into water-break reminders', () => {
    expect(p('Remind me to drink water')).toMatchObject({ type: 'water', everyHours: 2 });
    expect(p('remind me to drink water every hour')).toMatchObject({ type: 'water', everyHours: 1 });
    expect(p('set a water reminder every 3 hours')).toMatchObject({ type: 'water', everyHours: 3 });
    expect(p('stop water reminders')).toMatchObject({ type: 'water-off' });
  });

  it('understands "in 20 minutes" and "after 2 hours"', () => {
    expect(p('remind me in 20 minutes to stretch')).toMatchObject({ type: 'reminder', title: 'stretch', date: TODAY, hour: 10, minute: 20 });
    expect(p('remind me to call mom after 2 hours')).toMatchObject({ type: 'reminder', title: 'call mom', hour: 12, minute: 0 });
    expect(p('remind me in half an hour to check the oven')).toMatchObject({ type: 'reminder', hour: 10, minute: 30 });
  });

  it('sets one-time reminders at a time, today, tomorrow or on a weekday', () => {
    expect(p('remind me to take medicine at 9 pm')).toMatchObject({ type: 'reminder', title: 'take medicine', date: TODAY, hour: 21 });
    expect(p('remind me to pay rent tomorrow at 10 am')).toMatchObject({ type: 'reminder', title: 'pay rent', date: '2026-12-12', hour: 10 });
    expect(p('remind me to submit the project on monday at 9 am')).toMatchObject({ type: 'reminder', title: 'submit the project', date: '2026-12-14' });
  });

  it('sets daily reminders', () => {
    expect(p('remind me every day at 9 pm to take medicine')).toMatchObject({ type: 'daily', title: 'take medicine', hour: 21, minute: 0 });
  });

  it('adds calendar events on weekdays and with more verbs', () => {
    expect(p('add meeting next friday at 4 pm')).toMatchObject({ type: 'event', title: 'meeting', date: '2026-12-18', hour: 16 });
    expect(p('book a doctor appointment tomorrow at 11 am')).toMatchObject({ type: 'event', date: '2026-12-12', hour: 11 });
  });

  it('formats times for people', () => {
    expect(timeLabel(21, 0)).toBe('9 pm');
    expect(timeLabel(0, 5)).toBe('12:05 am');
  });

  it('still refuses unclear requests', () => {
    expect(p('remind me sometime').type).toBe('unknown');
  });
});
