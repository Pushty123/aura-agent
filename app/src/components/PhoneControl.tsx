import { useCallback, useEffect, useState } from 'react';
import {
  connectHeartbeat,
  controlStatus,
  getBriefingSetting,
  heartbeatStatus,
  onPhone,
  openControlSettings,
  setBriefing,
  type ControlStatus,
} from '../native/control';

type Access = Exclude<keyof ControlStatus, 'serverState' | 'callScreeningSupported'>;

/** Each access, why AURA needs it (design rule 4: explain every permission). */
const ACCESSES: { id: Access; label: string; why: string }[] = [
  { id: 'focus', label: 'AURA Focus (Accessibility)', why: 'Pauses or locks the apps you chose during a mode. AURA only sees which app opens, never the screen.' },
  { id: 'dnd', label: 'Do Not Disturb', why: 'Sleep, Study and Drive modes turn on Do Not Disturb so only the right people get through.' },
  { id: 'callScreening', label: 'Call filter', why: 'Lets AURA silence or block calls by contact tier. AURA never answers or sends messages.' },
  { id: 'notifications', label: 'Notification digest', why: 'In quiet modes AURA holds notifications and gives you a digest later. One-time codes are never held.' },
  { id: 'calendar', label: 'Calendar', why: 'For "next up" on Home and your morning briefing. Event titles stay on this phone.' },
  { id: 'contacts', label: 'Contacts', why: 'Shows names for filtered calls and lets you say "call Mom".' },
];

export function PhoneControl() {
  const [status, setStatus] = useState<ControlStatus | null>(null);
  const [beat, setBeat] = useState<{ on: boolean; lastOk: number; lastError?: string; serverState: string } | null>(null);
  const [brief, setBrief] = useState({ enabled: false, hour: 7, minute: 30 });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setBrief(await getBriefingSetting());
    if (!onPhone()) return;
    try {
      setStatus(await controlStatus());
      setBeat(await heartbeatStatus());
    } catch {
      setMsg({ ok: false, text: 'Update the AURA app to use phone control.' });
    }
  }, []);

  useEffect(() => {
    void refresh();
    // Coming back from Android settings: show the new state.
    const onVis = () => document.visibilityState === 'visible' && void refresh();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [refresh]);

  async function run(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    setMsg(null);
    try {
      const r = await fn();
      if (typeof r === 'string') setMsg({ ok: true, text: r });
      else if (done) setMsg({ ok: true, text: done });
      await refresh();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not change that.' });
    } finally {
      setBusy(false);
    }
  }

  if (!onPhone()) {
    return (
      <article className="card stack-sm">
        <h2 style={{ margin: 0 }}>Phone control</h2>
        <p className="small muted" style={{ margin: 0 }}>
          Modes, app locks, the call filter and the notification digest work in the AURA Android app.
        </p>
      </article>
    );
  }

  const time = `${String(brief.hour).padStart(2, '0')}:${String(brief.minute).padStart(2, '0')}`;

  return (
    <article className="card stack-sm" aria-labelledby="phone-control-title">
      <h2 id="phone-control-title" style={{ margin: 0 }}>Phone control</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Android asks for each of these separately. Turn on what you want AURA to do; say &quot;Aura stop&quot; any time to undo every lock.
      </p>
      {status?.serverState && status.serverState !== 'trusted' && (
        <div className="status-banner error" role="alert">AURA is paused by the server ({status.serverState}). Phone control is frozen.</div>
      )}
      {ACCESSES.filter((a) => a.id !== 'callScreening' || status?.callScreeningSupported !== false).map((a) => {
        const on = status?.[a.id] ?? false;
        return (
          <div key={a.id} className="row between center-v gap">
            <span>
              <strong className="small">{a.label}</strong> <span className={`pill ${on ? 'ok' : ''}`}>{on ? 'On' : 'Off'}</span>
              <br />
              <span className="xs muted">{a.why}</span>
            </span>
            {!on && (
              <button type="button" className="btn sm" disabled={busy} onClick={() => void run(() => openControlSettings(a.id))}>
                Turn on
              </button>
            )}
          </div>
        );
      })}

      <label className="toggle-row">
        <input
          type="checkbox"
          checked={brief.enabled}
          disabled={busy}
          onChange={(e) => void run(() => setBriefing(e.target.checked, brief.hour, brief.minute), e.target.checked ? `Morning briefing set for ${time}.` : 'Morning briefing is off.')}
        />
        <span>
          <strong className="small">Morning briefing</strong>
          <br />
          <span className="xs muted">A notification each morning with your first event and what AURA held overnight.</span>
        </span>
      </label>
      {brief.enabled && (
        <label className="small row gap center-v">
          Time
          <input
            type="time"
            value={time}
            disabled={busy}
            onChange={(e) => {
              const [h, m] = e.target.value.split(':').map(Number);
              if (Number.isFinite(h) && Number.isFinite(m)) void run(() => setBriefing(true, h, m), `Morning briefing set for ${e.target.value}.`);
            }}
          />
        </label>
      )}

      <label className="toggle-row">
        <input type="checkbox" checked={beat?.on ?? false} disabled={busy} onChange={(e) => void run(() => connectHeartbeat(e.target.checked))} />
        <span>
          <strong className="small">Connect to the AURA server</strong>
          <br />
          <span className="xs muted">
            Lets you lock or wipe this phone remotely if it is lost. Sends only a device id, the mode, which parts are on and battery level.
            {beat?.on && (beat.lastOk ? ` Last check-in ${new Date(beat.lastOk).toLocaleTimeString()}.` : ' Waiting for the first check-in.')}
            {beat?.lastError && ` Last problem: ${beat.lastError}.`}
          </span>
        </span>
      </label>

      {msg && <div className={`status-banner ${msg.ok ? 'ok' : 'error'}`} role={msg.ok ? 'status' : 'alert'}>{msg.text}</div>}
    </article>
  );
}
