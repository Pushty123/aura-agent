import { useEffect, useState } from 'react';
import { Bell, Focus, HeartPulse, Mic, Phone, Play, ShieldCheck } from 'lucide-react';
import { useMe } from '../avatar/AvatarContext';
import { hasPlayedBriefing } from '../aura/briefing';
import { subscribe as subscribeActions } from '../aura/actionLog';
import { modeColor } from '../aura/colors';
import {
  getActiveMode,
  getCallLog,
  getHeldNotifications,
  getHomeFallback,
  getNextUp,
  type NextUp,
} from '../aura/auraBridge';
import { getLedger, ledgerTotals, subscribeLedger } from '../lib/ledger';
import { isoDate, today } from '../lib/dates';
import { loadFood } from '../lib/store';
import { loadWorkouts } from '../exercise/workouts';
import type { CallLogEntry, HeldNotification, ModeConfig } from '../types';
import type { DayRecord } from '../types';
import { StatusTile } from '../components/StatusTile';

type AuraHomeDestination = 'modes' | 'focus' | 'calls' | 'notifications' | 'privacy' | 'health';

export function auraHomeRoute(destination: AuraHomeDestination) {
  if (destination === 'focus' || destination === 'modes') return { tab: 'modes' as const };
  if (destination === 'privacy') return { tab: 'privacy' as const };
  if (destination === 'health') return { tab: 'health-hub' as const, section: 'Health' as const };
  return {
    tab: 'activity' as const,
    section: destination === 'notifications' ? 'Digest' as const : 'Calls' as const,
  };
}

interface AuraHomeProps {
  days: DayRecord[];
  onOpenVoice: () => void;
  onNavigate: (destination: AuraHomeDestination) => void;
  onOpenBriefing: () => void;
}

interface HomeData {
  mode: ModeConfig;
  calls: CallLogEntry[];
  notifications: HeldNotification[];
  nextUp: NextUp | null;
  briefingPlayed: boolean;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] || 'there';
}

function dateLabel(date: Date): string {
  const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long' }).format(date);
  const dayAndMonth = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
  }).format(date);
  return `${weekday}, ${dayAndMonth}`;
}

function formatUntil(until?: string): string {
  if (!until) return '5 PM';
  const time = until.match(/^(\d{1,2}):(\d{2})$/);
  const date = time ? null : new Date(until);
  const hour = time ? Number(time[1]) : date && !Number.isNaN(date.getTime()) ? date.getHours() : null;
  if (hour === null) return until;
  const suffix = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour % 12 || 12;
  const minute = time ? Number(time[2]) : date?.getMinutes() ?? 0;
  return `${displayHour}${minute ? `:${String(minute).padStart(2, '0')}` : ''} ${suffix}`;
}

function sentBytesLabel(): string {
  const date = today();
  const entries = getLedger().filter((entry) => isoDate(new Date(entry.ts)) === date);
  const bytes = ledgerTotals(entries).bytesOut;
  if (bytes < 1024) return `${bytes} B sent today`;
  const kilobytes = bytes / 1024;
  return `${kilobytes < 10 ? kilobytes.toFixed(1) : Math.round(kilobytes)} KB sent today`;
}

function batchedCount(notifications: HeldNotification[]): number {
  return notifications.filter((notification) => notification.score < 80).length;
}

function heldCalls(calls: CallLogEntry[]): number {
  return calls.filter((call) => call.outcome !== 'rang').length;
}

function momGetsThrough(calls: CallLogEntry[]): boolean {
  return calls.some((call) => call.name === 'Mom' && call.tier === 'critical' && call.outcome === 'rang');
}

function loadHomeData(): Promise<[ModeConfig, CallLogEntry[], HeldNotification[], NextUp, boolean]> {
  return Promise.all([
    getActiveMode(),
    getCallLog(today()),
    getHeldNotifications(),
    getNextUp(),
    hasPlayedBriefing(today()),
  ]);
}

/** DEMO: mode, call, notification, and calendar values use in-memory bridge fallbacks on web. */
export function AuraHome({ days, onOpenVoice, onNavigate, onOpenBriefing }: AuraHomeProps) {
  const me = useMe();
  const [home, setHome] = useState<HomeData>(() => ({ ...getHomeFallback(), briefingPlayed: false }));
  const [sentToday, setSentToday] = useState(sentBytesLabel);
  const [healthSummary, setHealthSummary] = useState('Loading today’s health summary…');
  const [healthSummaryError, setHealthSummaryError] = useState('');
  const [error, setError] = useState('');
  const [date] = useState(() => new Date());

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const [mode, calls, notifications, nextUp, briefingPlayed] = await loadHomeData();
        if (!active) return;
        setHome({ mode, calls, notifications, nextUp, briefingPlayed });
        setError('');
      } catch (reason) {
        if (!active) return;
        setError(reason instanceof Error ? reason.message : 'Could not refresh AURA home data.');
      }
    };

    void refresh();
    const unsubscribeActions = subscribeActions(() => void refresh());
    const unsubscribeLedger = subscribeLedger(() => setSentToday(sentBytesLabel()));
    return () => {
      active = false;
      unsubscribeActions();
      unsubscribeLedger();
    };
  }, []);

  // BUILT: This summary uses today's stored food and exercise records only.
  useEffect(() => {
    let active = true;
    void Promise.all([loadFood(), loadWorkouts()]).then(([food, workouts]) => {
      if (!active) return;
      const date = today();
      const meals = food.filter((entry) => entry.date === date).length;
      const todaysWorkouts = workouts.filter((workout) => workout.date === date);
      const workoutMinutes = Math.round(todaysWorkouts.reduce((total, workout) => total + workout.seconds, 0) / 60);
      const dayExerciseMinutes = days.find((day) => day.date === date)?.exerciseMinutes ?? 0;
      const exerciseMinutes = todaysWorkouts.length ? workoutMinutes : dayExerciseMinutes;
      const hasExercise = todaysWorkouts.length > 0 || dayExerciseMinutes > 0;
      const details = [
        meals ? `${meals} meal${meals === 1 ? '' : 's'}` : '',
        exerciseMinutes ? `${exerciseMinutes} min exercise` : hasExercise ? 'Exercise' : '',
      ].filter(Boolean);
      setHealthSummary(details.length ? `${details.join(' · ')} logged today` : 'Nothing logged yet today.');
      setHealthSummaryError('');
    }).catch((reason: unknown) => {
      if (!active) return;
      setHealthSummary('Health summary unavailable.');
      setHealthSummaryError(reason instanceof Error ? reason.message : 'Could not load today’s health summary.');
    });
    return () => {
      active = false;
    };
  }, [days]);

  const tiles = [
    {
      label: 'Focus',
      detail: `Tier ${home.mode.focusTier} · ${home.mode.apps.length} apps locked`,
      destination: 'focus' as const,
      icon: Focus,
    },
    {
      label: 'Calls',
      detail: `${heldCalls(home.calls)} held · ${momGetsThrough(home.calls) ? 'Mom gets through' : 'Priority callers protected'}`,
      destination: 'calls' as const,
      icon: Phone,
    },
    {
      label: 'Notifications',
      detail: `${batchedCount(home.notifications)} · batched till 12`,
      destination: 'notifications' as const,
      icon: Bell,
    },
    {
      label: 'Privacy',
      detail: sentToday,
      destination: 'privacy' as const,
      icon: ShieldCheck,
    },
    {
      label: 'Health',
      detail: healthSummary,
      destination: 'health' as const,
      icon: HeartPulse,
    },
  ];

  return (
    <section className="aura-home" aria-labelledby="aura-home-title">
      <header className="aura-home-greeting">
        <time className="aura-home-date" dateTime={isoDate(date)}>{dateLabel(date)}</time>
        <h1 id="aura-home-title">Hey {firstName(me.name)}</h1>
      </header>

      <button
        type="button"
        className="aura-home-mode"
        aria-label={`Current mode: ${home.mode.name} mode, until ${formatUntil(home.mode.until)}. Open Modes tab.`}
        onClick={() => onNavigate('modes')}
      >
        <span style={{ color: modeColor(home.mode.id) }}>
          {home.mode.name} mode · until {formatUntil(home.mode.until)}
        </span>
      </button>

      <div className="aura-home-voice">
        <button
          type="button"
          className="aura-home-orb"
          aria-label="Open AURA voice"
          aria-describedby="aura-home-voice-hint"
          onClick={onOpenVoice}
        >
          <Mic size={38} strokeWidth={1.6} aria-hidden="true" />
        </button>
        <p id="aura-home-voice-hint">Tap or say &quot;Aura…&quot;</p>
      </div>

      <section className="aura-home-next" aria-labelledby="aura-home-next-title">
        <h2 id="aura-home-next-title">NEXT UP</h2>
        {home.nextUp ? (
          <p>
            <strong>{home.nextUp.title}</strong>
            <span aria-hidden="true"> · </span>
            <time dateTime={home.nextUp.startTime}>{home.nextUp.startTime}</time>
            <span aria-hidden="true"> · </span>
            <span>leave {home.nextUp.leaveTime}</span>
          </p>
        ) : (
          <p>No upcoming calendar events.</p>
        )}
        {date.getHours() < 12 && !home.briefingPlayed && (
          <button type="button" className="aura-home-briefing-card" onClick={onOpenBriefing}>
            <span>Your morning briefing is ready</span>
            <Play size={15} fill="currentColor" aria-hidden="true" />
          </button>
        )}
      </section>

      <div className="aura-home-tiles" aria-label="Status and settings">
        {tiles.map(({ label, detail, destination, icon }) => (
          <StatusTile
            key={label}
            label={label}
            detail={detail}
            icon={icon}
            wide={label === 'Health'}
            onClick={() => onNavigate(destination)}
          />
        ))}
      </div>
      {error && <p className="aura-home-error" role="alert">Could not refresh home data: {error}</p>}
      {healthSummaryError && <p className="aura-home-error" role="alert">Could not load today’s health summary: {healthSummaryError}</p>}
    </section>
  );
}
