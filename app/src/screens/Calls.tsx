import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  MessageCircleReply,
  PhoneIncoming,
  PhoneOff,
  ShieldBan,
  type LucideIcon,
} from 'lucide-react';
import { tierColor } from '../aura/colors';
import { getActiveMode, getCallLog } from '../aura/auraBridge';
import { today } from '../lib/dates';
import type { CallLogEntry, ContactTier, ModeConfig } from '../types';
import { ContactTierPicker } from '../components/ContactTierPicker';

const TIERS: Array<{ value: ContactTier | 'all'; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'critical', label: 'Critical' },
  { value: 'inform', label: 'Inform' },
  { value: 'auto', label: 'Auto' },
  { value: 'block', label: 'Block' },
];

const OUTCOME_DETAILS: Record<CallLogEntry['outcome'], { label: string; icon: LucideIcon }> = {
  rang: { label: 'RANG', icon: PhoneIncoming },
  silenced: { label: 'SILENCED', icon: PhoneOff },
  blocked: { label: 'BLOCKED', icon: ShieldBan },
  'auto-replied': { label: 'AUTO-REPLIED', icon: MessageCircleReply },
};

function tierName(tier: ContactTier): string {
  return tier[0].toUpperCase() + tier.slice(1);
}

function callPolicyLabel(policy: ModeConfig['callPolicy']): string {
  if (policy === 'critical-and-inform') return 'Critical + Inform ring';
  if (policy === 'critical-only') return 'Critical ring';
  if (policy === 'none') return 'No calls ring';
  return 'Everyone rings';
}

function localTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(date);
}

function isSpam(entry: Pick<CallLogEntry, 'id' | 'name'>): boolean {
  return entry.id.toLowerCase() === 'spam' || /spam|unknown/i.test(entry.name);
}

function maskedNumber(entry: CallLogEntry): string {
  return isSpam(entry) ? '+91 98•• spam' : entry.number;
}

export function Calls() {
  const [calls, setCalls] = useState<CallLogEntry[]>([]);
  const [mode, setMode] = useState<ModeConfig | null>(null);
  const [selectedContact, setSelectedContact] = useState<CallLogEntry | null>(null);
  const [filter, setFilter] = useState<ContactTier | 'all'>('all');
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      const [activeMode, callEntries] = await Promise.all([
        getActiveMode(),
        getCallLog(today()),
      ]);
      setMode(activeMode);
      setCalls(callEntries);
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not load calls.');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const newestFirst = useMemo(
    () => [...calls].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()),
    [calls],
  );
  const contacts = useMemo(() => {
    const unique = new Map<string, CallLogEntry>();
    for (const call of newestFirst) {
      if (!unique.has(call.id)) unique.set(call.id, call);
    }
    return [...unique.values()];
  }, [newestFirst]);
  const visibleContacts = filter === 'all'
    ? contacts
    : contacts.filter((contact) => contact.tier === filter);

  const counters = [
    { outcome: 'rang', label: 'rang' },
    { outcome: 'silenced', label: 'silenced' },
    { outcome: 'blocked', label: 'blocked' },
  ] as const;

  return (
    <section className="aura-calls" aria-labelledby="aura-calls-title">
      <header className="aura-calls-heading">
        <div>
          <p className="aura-eyebrow">COMMUNICATIONS</p>
          <h2 id="aura-calls-title">Calls</h2>
          <p className="muted">Who gets through right now</p>
        </div>
        <p className="aura-calls-mode" aria-live="polite">
          {mode ? `${mode.name} mode · ${callPolicyLabel(mode.callPolicy)}` : 'Loading active mode…'}
        </p>
      </header>

      <div className="aura-call-counters" aria-label="Today's call totals">
        {counters.map(({ outcome, label }) => (
          <div className="card aura-call-counter" key={outcome}>
            <strong>{calls.filter((call) => call.outcome === outcome).length}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>

      <section className="card aura-calls-section" aria-labelledby="aura-call-contacts-title">
        <div className="aura-calls-section-heading">
          <h3 id="aura-call-contacts-title">Contacts</h3>
          <div className="aura-call-filters" role="group" aria-label="Filter contacts by tier">
            {TIERS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                className={filter === value ? 'active' : ''}
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {visibleContacts.length ? (
          <ul className="aura-call-contacts">
            {visibleContacts.map((contact) => (
              <li key={contact.id}>
                <button
                  type="button"
                  className="aura-call-contact"
                  aria-label={`Edit ${contact.name}, ${tierName(contact.tier)}`}
                  onClick={() => setSelectedContact(contact)}
                >
                  <span className="aura-call-avatar" aria-hidden="true">{contact.name.trim().charAt(0).toUpperCase()}</span>
                  <span className="aura-call-contact-copy">
                    <strong>{contact.name}</strong>
                    <span>{maskedNumber(contact)}</span>
                  </span>
                  <span className="aura-call-contact-tier">
                    <span
                      className="aura-call-tier-pill"
                      style={{ color: tierColor(contact.tier), borderColor: tierColor(contact.tier) }}
                    >
                      {tierName(contact.tier)}
                    </span>
                    {contact.tier === 'auto' && (
                      <span className="aura-call-work-badge" title="AI answering comes in Work 2" aria-label="AI answering comes in Work 2">
                        W2
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="muted">No contacts match this tier today.</p>}
      </section>

      <section className="card aura-calls-section" aria-labelledby="aura-call-log-title">
        <h3 id="aura-call-log-title">Today's call log</h3>
        {newestFirst.length ? (
          <ul className="aura-call-log">
            {newestFirst.map((call) => {
              const { label, icon: Icon } = OUTCOME_DETAILS[call.outcome];
              return (
                <li key={call.id}>
                  <div className="aura-call-log-line">
                    <strong>{isSpam(call) ? maskedNumber(call).toUpperCase() : call.name.toUpperCase()}</strong>
                    <span aria-hidden="true">·</span>
                    <time dateTime={call.at}>{localTime(call.at)}</time>
                    <span aria-hidden="true">·</span>
                    <span className="aura-call-outcome"><Icon size={15} aria-hidden="true" />{label}</span>
                  </div>
                  {call.autoReply && <p className="aura-call-auto-reply">Auto-reply sent: '{call.autoReply}'</p>}
                </li>
              );
            })}
          </ul>
        ) : <p className="muted">No call activity today.</p>}
      </section>

      {error && <p className="status-banner error" role="alert">{error}</p>}
      {selectedContact && (
        <ContactTierPicker
          key={selectedContact.id}
          contact={selectedContact}
          onClose={() => setSelectedContact(null)}
          onChanged={refresh}
        />
      )}
    </section>
  );
}
