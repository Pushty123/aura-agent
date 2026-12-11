import { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Pause, Play, Square } from 'lucide-react';
import * as auraBridge from '../aura/auraBridge';
import {
  buildBriefingHeadline,
  buildBriefingText,
  getBriefingData,
  loadBriefingHistory,
  loadBriefingSettings,
  saveBriefingHistory,
  saveBriefingSettings,
  type BriefingData,
  type BriefingHistoryEntry,
  type BriefingSettings,
} from '../aura/briefing';
import { stopSpeaking } from '../voice/voice';

type PlaybackState = 'idle' | 'playing' | 'paused';

function estimateDuration(text: string): number {
  return Math.max(1, Math.round(text.trim().split(/\s+/).filter(Boolean).length * 60 / 150));
}

function timeLabel(seconds: number): string {
  const wholeSeconds = Math.floor(seconds);
  return `${Math.floor(wholeSeconds / 60)}:${String(wholeSeconds % 60).padStart(2, '0')}`;
}

function displayTime(value: string): string {
  const match = value.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return value;
  const hour = Number(match[1]);
  return `${hour % 12 || 12}${Number(match[2]) ? `:${match[2]}` : ''} ${hour >= 12 ? 'PM' : 'AM'}`;
}

function historyDate(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** BUILT: local briefing, encrypted history and accessible playback. Weather and calendar/message samples are DEMO. */
export function Briefing() {
  const [data, setData] = useState<BriefingData | null>(null);
  const [history, setHistory] = useState<BriefingHistoryEntry[]>([]);
  const [settings, setSettings] = useState<BriefingSettings>({ briefingTime: '07:00', useLocationForWeather: false });
  const [selectedText, setSelectedText] = useState('');
  const [playback, setPlayback] = useState<PlaybackState>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [duration, setDuration] = useState(1);
  const [calendarExpanded, setCalendarExpanded] = useState(false);
  const [error, setError] = useState('');
  const elapsedRef = useRef(0);
  const durationRef = useRef(1);
  const startedAtRef = useRef(0);
  const runIdRef = useRef(0);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  useEffect(() => {
    let active = true;
    void loadBriefingSettings().then((savedSettings) =>
      Promise.all([getBriefingData(savedSettings), loadBriefingHistory()]).then(([briefing, entries]) => {
        if (!active) return;
        setData(briefing);
        setSelectedText(buildBriefingText(briefing));
        setHistory(entries);
        setSettings(savedSettings);
      }),
    )
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Could not load your briefing.');
      });
    return () => {
      active = false;
      window.speechSynthesis?.cancel();
      void stopSpeaking();
    };
  }, []);

  useEffect(() => {
    if (playback !== 'playing') return;
    const timer = window.setInterval(() => {
      const current = elapsedRef.current + Math.max(0, Date.now() - startedAtRef.current) / 1000;
      setElapsed(Math.min(duration, current));
    }, 200);
    return () => window.clearInterval(timer);
  }, [playback, duration]);

  const setProgress = (seconds: number) => {
    elapsedRef.current = seconds;
    startedAtRef.current = Date.now();
    setElapsed(seconds);
  };

  const finishPlayback = (runId: number) => {
    if (runId !== runIdRef.current) return;
    elapsedRef.current = durationRef.current;
    setElapsed(durationRef.current);
    setPlayback('idle');
  };

  const speakNative = (text: string, runId: number, startWord = 0) => {
    const words = text.trim().split(/\s+/);
    const remaining = words.slice(startWord).join(' ');
    setPlayback('playing');
    startedAtRef.current = Date.now();
    void auraBridge.speak(remaining).then(
      () => finishPlayback(runId),
      (reason: unknown) => {
        if (runId !== runIdRef.current) return;
        setPlayback('idle');
        setError(reason instanceof Error ? reason.message : 'Could not play the briefing.');
      },
    );
  };

  const startPlayback = async (text: string, remember = false) => {
    const say = text.trim();
    if (!say) return;
    const length = estimateDuration(say);
    const runId = ++runIdRef.current;
    durationRef.current = length;
    setDuration(length);
    setProgress(0);
    setError('');

    try {
      const nativePlayback = Capacitor.isNativePlatform();
      if (!nativePlayback && !('speechSynthesis' in window)) {
        throw new Error('This browser cannot speak.');
      }
      if (remember && data) {
        const entry = { date: data.date, text: say };
        await saveBriefingHistory(entry);
        setHistory(await loadBriefingHistory());
      }
      if (runId !== runIdRef.current) return;

      if (nativePlayback) {
        speakNative(say, runId);
        return;
      }
      setPlayback('playing');
      const utterance = new SpeechSynthesisUtterance(say);
      utteranceRef.current = utterance;
      utterance.onboundary = (event) => {
        if (runId !== runIdRef.current || !say.length) return;
        const ratio = Math.min(1, Math.max(0, event.charIndex / say.length));
        setProgress(Math.max(elapsedRef.current, ratio * length));
      };
      utterance.onend = () => finishPlayback(runId);
      utterance.onerror = (event) => {
        if (runId !== runIdRef.current || event.error === 'canceled' || event.error === 'interrupted') return;
        setPlayback('idle');
        setError('Could not play the briefing.');
      };
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    } catch (reason) {
      if (runId !== runIdRef.current) return;
      setPlayback('idle');
      setError(reason instanceof Error ? reason.message : 'Could not play the briefing.');
    }
  };

  const pausePlayback = async () => {
    const current = elapsedRef.current + Math.max(0, Date.now() - startedAtRef.current) / 1000;
    setProgress(Math.min(duration, current));
    if (Capacitor.isNativePlatform()) {
      runIdRef.current++;
      await stopSpeaking();
    } else {
      window.speechSynthesis.pause();
    }
    setPlayback('paused');
  };

  const resumePlayback = () => {
    if (Capacitor.isNativePlatform()) {
      const words = selectedText.trim().split(/\s+/);
      const startWord = Math.min(words.length, Math.floor(elapsedRef.current / duration * words.length));
      const runId = ++runIdRef.current;
      speakNative(selectedText, runId, startWord);
    } else {
      startedAtRef.current = Date.now();
      window.speechSynthesis.resume();
      setPlayback('playing');
    }
  };

  const stopPlayback = async () => {
    runIdRef.current++;
    window.speechSynthesis?.cancel();
    await stopSpeaking();
    utteranceRef.current = null;
    setProgress(0);
    setPlayback('idle');
  };

  const changeSettings = async (next: BriefingSettings) => {
    setSettings(next);
    setError('');
    try {
      await saveBriefingSettings(next);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save briefing settings.');
    }
  };

  if (!data) {
    return (
      <section className="card aura-activity-section aura-briefing" aria-labelledby="aura-briefing-title">
        <p className="aura-eyebrow">MORNING BRIEFING</p>
        <h3 id="aura-briefing-title">Your day, at a glance</h3>
        {error ? <p className="status-banner error" role="alert">{error}</p> : <p className="muted">Loading your briefing…</p>}
      </section>
    );
  }

  const headline = buildBriefingHeadline(data);
  const progressPercent = Math.min(100, Math.round((elapsed / duration) * 100));
  const weatherDetail = data.weather
    ? `${data.weather.tempC}° · ${data.weather.summary}${data.weather.rainFrom ? ` ${data.weather.rainFrom}` : ''}`
    : 'Not available';
  const dueDetail = data.dueToday.length
    ? `${data.dueToday.length} · ${data.dueToday[0].time}`
    : 'Nothing due';

  return (
    <section className="aura-briefing" aria-labelledby="aura-briefing-title">
      <header className="aura-briefing-heading">
        <p className="aura-eyebrow">MORNING BRIEFING</p>
        <h3 id="aura-briefing-title">{headline}</h3>
      </header>

      <section className="card aura-briefing-player" aria-label="Briefing audio player">
        <button
          type="button"
          className={`voice-aura-ring aura-briefing-play${playback === 'playing' ? ' is-playing' : ''}`}
          aria-label={playback === 'playing' ? 'Pause briefing' : 'Play briefing'}
          onClick={() => {
            if (playback === 'playing') void pausePlayback();
            else if (playback === 'paused') resumePlayback();
            else void startPlayback(selectedText, selectedText === buildBriefingText(data));
          }}
        >
          <span>{playback === 'playing' ? <Pause size={28} aria-hidden="true" /> : <Play size={28} aria-hidden="true" />}</span>
        </button>
        <div className="aura-briefing-progress-wrap">
          <div
            className="aura-briefing-progress"
            role="progressbar"
            aria-label="Briefing playback progress"
            aria-valuemin={0}
            aria-valuemax={duration}
            aria-valuenow={Math.floor(elapsed)}
          >
            <span style={{ width: `${progressPercent}%` }} />
          </div>
          <p aria-live="off"><span>{timeLabel(elapsed)}</span> / <span>{timeLabel(duration)}</span></p>
        </div>
        {playback !== 'idle' && (
          <button type="button" className="btn ghost icon-only aura-briefing-stop" aria-label="Stop briefing" onClick={() => void stopPlayback()}>
            <Square size={18} aria-hidden="true" />
          </button>
        )}
      </section>

      <div className="aura-briefing-tiles" aria-label="Today's overview">
        <div className="card aura-briefing-tile"><strong>Weather</strong><span>{weatherDetail}</span></div>
        <div className="card aura-briefing-tile"><strong>Commute</strong><span>{data.commuteMin === undefined ? 'Not set' : `${data.commuteMin} min`}</span></div>
        <button
          type="button"
          className="card aura-briefing-tile"
          aria-expanded={calendarExpanded}
          aria-controls="aura-briefing-events"
          onClick={() => setCalendarExpanded((expanded) => !expanded)}
        >
          <strong>Calendar</strong><span>{data.events.length} events</span>
        </button>
        <div className="card aura-briefing-tile"><strong>Due today</strong><span>{dueDetail}</span></div>
      </div>

      {calendarExpanded && (
        <section id="aura-briefing-events" className="card aura-briefing-events" aria-label="Today's calendar events">
          {data.events.length ? (
            <ul className="aura-activity-list">
              {data.events.map((event) => (
                <li key={`${event.time}-${event.title}`}>
                  <span><strong>{event.title}</strong>{event.leaveBy && <span>Leave by {event.leaveBy}</span>}</span>
                  <time>{displayTime(event.time)}</time>
                </li>
              ))}
            </ul>
          ) : <p className="muted">No events today.</p>}
        </section>
      )}

      <section className="card aura-activity-section aura-briefing-said" aria-labelledby="aura-briefing-said-title">
        <h4 id="aura-briefing-said-title">WHAT AURA SAID</h4>
        <p>{selectedText}</p>
      </section>

      <section className="card aura-activity-section aura-briefing-history" aria-labelledby="aura-briefing-history-title">
        <h4 id="aura-briefing-history-title">HISTORY</h4>
        {history.length ? (
          <ul className="aura-activity-list">
            {history.map((entry) => (
              <li key={entry.date}>
                <button
                  type="button"
                  className="aura-briefing-history-entry"
                  aria-label={`Read briefing from ${historyDate(entry.date)}`}
                  onClick={() => {
                    setSelectedText(entry.text);
                    void startPlayback(entry.text);
                  }}
                >
                  <strong>{historyDate(entry.date)}</strong>
                  <span>{entry.text.split(/[.!?]/, 1)[0]}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="muted">Played briefings will be saved here.</p>}
      </section>

      <section className="card aura-activity-section aura-briefing-settings" aria-labelledby="aura-briefing-settings-title">
        <h4 id="aura-briefing-settings-title">SETTINGS</h4>
        <label>
          <span>Briefing time</span>
          <input
            type="time"
            value={settings.briefingTime}
            onChange={(event) => void changeSettings({ ...settings, briefingTime: event.target.value })}
          />
        </label>
        <label>
          <span>Use my location for weather</span>
          <input
            type="checkbox"
            checked={settings.useLocationForWeather}
            onChange={(event) => void changeSettings({ ...settings, useLocationForWeather: event.target.checked })}
          />
        </label>
        <p className="muted">Weather is sample data for now. Location-based weather is not connected.</p>
      </section>

      <p className="aura-demo-note"><strong>DEMO</strong> Calendar, weather, and messages use sample data. Your routine and goal deadlines come from this device.</p>
      {error && <p className="status-banner error" role="alert">{error}</p>}
    </section>
  );
}
