/** One record per day. All values are optional because sources may be switched off. */
export type DataSource = 'demo' | 'device' | 'manual' | 'csv';

export interface DayRecord {
  /** ISO date, YYYY-MM-DD. This is also the record id. */
  date: string;
  /** Hours slept the night ending on this date. */
  sleepHours?: number;
  steps?: number;
  /** Total screen time that day, in minutes. */
  screenMinutes?: number;
  /** Screen time after 23:00 on the evening before this date's sleep, in minutes. */
  lateScreenMin?: number;
  /** 1 (low) – 5 (great). */
  mood?: 1 | 2 | 3 | 4 | 5;
  waterGlasses?: number;
  /** Estimated water amount in ml; a manually added glass is treated as 250 ml. */
  waterMl?: number;
  caffeineCups?: number;
  workout?: boolean;
  /** Average heart rate for the day (bpm), from a band via Health Connect. */
  avgHeartRate?: number;
  /** Daily average blood pressure in mmHg, from Health Connect. */
  bloodPressureSystolic?: number;
  bloodPressureDiastolic?: number;
  /** Minutes of recorded exercise sessions. */
  exerciseMinutes?: number;
  /** Fields the person typed themselves; phone sync never overwrites these. */
  manualFields?: string[];
  source: DataSource;
}

export interface FoodEntry {
  id: string;
  date: string;
  text: string;
  kcal: number;
  proteinG: number;
  unmatched: string[];
  /** Optional meal photo (small JPEG data URL, stored encrypted). */
  photo?: string;
  meal?: 'breakfast' | 'lunch' | 'dinner' | 'snack';
}

export interface Evidence {
  /** Number of days used. */
  n: number;
  /** Effect in human units (e.g. -72 minutes of sleep). */
  effect: number;
  unit: string;
  /** Spearman rank correlation, if relevant. */
  rho?: number;
  /** Permutation-test p-value, if relevant. */
  p?: number;
  /** Days that matched the pattern, for "14 of 18 nights" style text. */
  matched?: number;
}

export interface Insight {
  id: string;
  title: string;
  detail: string;
  evidence?: Evidence;
  confidence: 'low' | 'medium' | 'high';
  /** What the user can do about it. */
  suggestion?: string;
  /** Used for ranking. */
  score: number;
  /** True when there was not enough data and this is a placeholder. */
  notEnoughData?: boolean;
}

export type DataKind = 'day' | 'food' | 'goal' | 'settings' | 'workout' | 'health' | 'cycle' | 'aura-mode' | 'aura-briefing';

// Shared contract – change only via a PR approved by all three.
export type ModeId = 'drive' | 'office' | 'family' | 'sleep' | 'busy' | 'free';
/** 1 = nudge, 2 = 10-second countdown, 3 = hard lock, 4 = Deep Focus (Work 2). */
export type FocusTier = 1 | 2 | 3 | 4;
export type ContactTier = 'critical' | 'inform' | 'auto' | 'block';

export interface ModeConfig {
  id: ModeId;
  name: string;
  apps: string[];
  focusTier: FocusTier;
  callPolicy: 'all' | 'critical-only' | 'critical-and-inform' | 'none';
  notifPolicy: 'normal' | 'batched-hourly' | 'batched-until-end' | 'silenced' | 'read-aloud';
  tone: 'casual' | 'formal' | 'warm';
  until?: string;
}

export interface ActionLog {
  id: string;
  at: string;
  kind: string;
  detail: string;
  undo?: { label: string; token: string };
}

export interface Rule {
  id: string;
  version: number;
  type: string;
  value: unknown;
}

export interface CallLogEntry {
  id: string;
  name: string;
  number: string;
  tier: ContactTier;
  at: string;
  outcome: 'rang' | 'silenced' | 'blocked' | 'auto-replied';
  autoReply?: string;
}

export interface HeldNotification {
  id: string;
  app: string;
  title: string;
  text: string;
  at: string;
  group: 'shown' | 'friends' | 'work' | 'social';
  score: number;
}
