import { useEffect, useState } from 'react';
import { Bell, Focus, Mic, Phone, Play, ShieldCheck } from 'lucide-react';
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
import type { CallLogEntry, HeldNotification, ModeConfig } from '../types';

type AuraHomeDestination = 'modes' | 'focus' | 'calls' | 'notifications' | 'privacy';

export function auraHomeRoute(destination: AuraHomeDestination) {
  if (destination === 'focus' || destination === 'modes') return { tab: 'modes' as const };
  if (destination === 'privacy') return { tab: 'privacy' as const };
  return {
    tab: 'activity' as const,
    section: destination === 'notifications' ? 'Digest' as const : 'Calls' as const,
  };
}

interface AuraHomeProps {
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
export function AuraHome({ onOpenVoice, onNavigate, onOpenBriefing }: AuraHomeProps) {
  const me = useMe();
  const [home, setHome] = useState<HomeData>(() => ({ ...getHomeFallback(), briefingPlayed: false }));
  const [sentToday, setSentToday] = useState(sentBytesLabel);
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
        {tiles.map(({ label, detail, destination, icon: Icon }) => (
          <button
            key={label}
            type="button"
            className="aura-home-tile"
            aria-label={`${label}. ${detail}. Open ${label} screen.`}
            onClick={() => onNavigate(destination)}
          >
            <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
            <span className="aura-home-tile-copy">
              <strong>{label}</strong>
              <span>{detail}</span>
            </span>
          </button>
        ))}
      </div>
      {error && <p className="aura-home-error" role="alert">Could not refresh home data: {error}</p>}
    </section>
  );
}
