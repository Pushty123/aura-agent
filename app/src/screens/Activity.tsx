import { useEffect, useState } from 'react';
import { Bell, Phone } from 'lucide-react';
import { get, loadEntries, subscribe } from '../aura/actionLog';
import { getCallLog, getHeldNotifications } from '../aura/auraBridge';
import { today } from '../lib/dates';
import type { ActionLog, CallLogEntry, HeldNotification } from '../types';

type ActivitySection = 'Calls' | 'Digest' | 'Briefing';
const ACTIVITY_SECTIONS: ActivitySection[] = ['Calls', 'Digest', 'Briefing'];

function timeLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
}

export function Activity() {
  const [actions, setActions] = useState<ActionLog[]>(() => get());
  const [calls, setCalls] = useState<CallLogEntry[]>([]);
  const [notifications, setNotifications] = useState<HeldNotification[]>([]);
  const [error, setError] = useState('');
  const [section, setSection] = useState<ActivitySection>('Calls');

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribe((entries) => setActions(entries));
    void Promise.all([loadEntries(), getCallLog(today()), getHeldNotifications()]).then(([loggedActions, callEntries, held]) => {
      if (!active) return;
      setActions(loggedActions);
      setCalls(callEntries);
      setNotifications(held);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Could not load activity.');
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return (
    <section className="aura-workspace" aria-labelledby="aura-activity-title">
      <header className="aura-workspace-heading">
        <p className="aura-eyebrow">YOUR DAY</p>
        <h2 id="aura-activity-title">Activity</h2>
        <p className="muted">Recent AURA actions and communication activity.</p>
      </header>

      <div className="aura-segmented-control" role="group" aria-label="Activity sections">
        {ACTIVITY_SECTIONS.map((item) => (
          <button
            key={item}
            type="button"
            className={section === item ? 'active' : ''}
            aria-pressed={section === item}
            onClick={() => setSection(item)}
          >
            {item}
          </button>
        ))}
      </div>

      <div id="aura-activity-panel" className="aura-activity-panel" aria-live="polite">
        {section === 'Calls' && (
          <section className="card aura-activity-section" aria-labelledby="aura-calls-title">
            <h3 id="aura-calls-title"><Phone size={17} aria-hidden="true" /> Calls today</h3>
            {calls.length ? (
              <ul className="aura-activity-list">
                {calls.map((call) => (
                  <li key={call.id}>
                    <span><strong>{call.name}</strong><span>{call.outcome.replace(/-/g, ' ')}</span></span>
                    <time dateTime={call.at}>{timeLabel(call.at)}</time>
                  </li>
                ))}
              </ul>
            ) : <p className="muted">No call activity today.</p>}
          </section>
        )}

        {section === 'Digest' && (
          <div className="aura-activity-grid">
            <section className="card aura-activity-section" aria-labelledby="aura-actions-title">
              <h3 id="aura-actions-title">AURA actions</h3>
              {actions.length ? (
                <ul className="aura-activity-list">
                  {[...actions].reverse().map((entry) => (
                    <li key={entry.id}>
                      <span><strong>{entry.kind.replace(/\./g, ' ')}</strong><span>{entry.detail}</span></span>
                      <time dateTime={entry.at}>{timeLabel(entry.at)}</time>
                    </li>
                  ))}
                </ul>
              ) : <p className="muted">No recent AURA actions yet.</p>}
            </section>

            <section className="card aura-activity-section" aria-labelledby="aura-notifications-title">
              <h3 id="aura-notifications-title"><Bell size={17} aria-hidden="true" /> Notifications</h3>
              <p><strong>{notifications.length}</strong> notifications in the activity view.</p>
              <p className="muted">Notification access and grouping can be reviewed in settings.</p>
            </section>
          </div>
        )}

        {section === 'Briefing' && (
          <section className="card aura-activity-section" aria-labelledby="aura-briefing-title">
            <h3 id="aura-briefing-title">Briefing</h3>
            <p className="muted">Your daily briefing will appear here.</p>
          </section>
        )}
      </div>
      <p className="aura-demo-note"><strong>DEMO</strong> Browser activity uses sample call and notification records.</p>
      {error && <p className="status-banner error" role="alert">{error}</p>}
    </section>
  );
}
