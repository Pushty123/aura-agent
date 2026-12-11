import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { get, loadEntries, subscribe } from '../aura/actionLog';
import { buildDigest } from '../aura/digest';
import { getHeldNotifications } from '../aura/auraBridge';
import type { ActionLog, HeldNotification } from '../types';
import { Calls } from './Calls';
import { Briefing } from './Briefing';

export type ActivitySection = 'Calls' | 'Digest' | 'Briefing';
const ACTIVITY_SECTIONS: ActivitySection[] = ['Calls', 'Digest', 'Briefing'];

interface ActivityProps {
  section?: ActivitySection;
  onSectionChange?: (section: ActivitySection) => void;
}

function timeLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
}

export function Activity({ section: selectedSection, onSectionChange }: ActivityProps) {
  const [actions, setActions] = useState<ActionLog[]>(() => get());
  const [notifications, setNotifications] = useState<HeldNotification[]>([]);
  const [error, setError] = useState('');
  const [localSection, setLocalSection] = useState<ActivitySection>('Calls');
  const section = selectedSection ?? localSection;
  const digest = buildDigest(notifications);

  const selectSection = (next: ActivitySection) => {
    setLocalSection(next);
    onSectionChange?.(next);
  };

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribe((entries) => setActions(entries));
    void Promise.all([loadEntries(), getHeldNotifications()]).then(([loggedActions, held]) => {
      if (!active) return;
      setActions(loggedActions);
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
            onClick={() => selectSection(item)}
          >
            {item}
          </button>
        ))}
      </div>

      <div id="aura-activity-panel" className="aura-activity-panel" aria-live="polite">
        {section === 'Calls' && (
          <Calls />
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
              <p>{digest.summary}</p>
              <div className="aura-activity-grid">
                {digest.groups.map((group) => (
                  <section key={group.id} aria-label={`${group.label} notifications`}>
                    <h4 className="row gap-sm center-v">
                      {group.label}
                      <span className={`pill ${group.status === 'shown now' ? 'primary' : group.status === 'batched' ? 'warn' : ''}`}>
                        {group.status}
                      </span>
                    </h4>
                    {group.items.length ? (
                      <ul className="aura-activity-list">
                        {group.items.map((notification) => (
                          <li key={notification.id}>
                            <span>
                              <strong>{notification.title || notification.app}</strong>
                              <span>{notification.text}</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : <p className="muted">No notifications.</p>}
                  </section>
                ))}
              </div>
            </section>
          </div>
        )}

        {section === 'Briefing' && (
          <Briefing />
        )}
      </div>
      <p className="aura-demo-note"><strong>DEMO</strong> Browser activity uses sample call and notification records.</p>
      {error && <p className="status-banner error" role="alert">{error}</p>}
    </section>
  );
}
