import type { ModeConfig } from '../types';

// DEMO defaults; Android enforcement depends on the native AuraNative contract.
export const DEFAULT_MODES: ModeConfig[] = [
  {
    id: 'drive',
    name: 'Drive',
    apps: [],
    focusTier: 1,
    callPolicy: 'all',
    notifPolicy: 'read-aloud',
    tone: 'casual',
  },
  {
    id: 'office',
    name: 'Office',
    apps: [],
    focusTier: 1,
    callPolicy: 'critical-and-inform',
    notifPolicy: 'batched-hourly',
    tone: 'formal',
  },
  {
    id: 'family',
    name: 'Family',
    apps: [],
    focusTier: 1,
    callPolicy: 'all',
    notifPolicy: 'normal',
    tone: 'warm',
  },
  {
    id: 'sleep',
    name: 'Sleep',
    apps: [],
    focusTier: 1,
    callPolicy: 'critical-only',
    notifPolicy: 'silenced',
    tone: 'warm',
  },
  {
    id: 'busy',
    name: 'Busy',
    apps: ['com.instagram.android', 'com.google.android.youtube'],
    focusTier: 3,
    callPolicy: 'critical-only',
    notifPolicy: 'batched-hourly',
    tone: 'formal',
  },
  {
    id: 'free',
    name: 'Free',
    apps: [],
    focusTier: 1,
    callPolicy: 'all',
    notifPolicy: 'normal',
    tone: 'casual',
  },
];
