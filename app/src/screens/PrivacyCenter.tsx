import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronUp, FileText, Shield, Undo2 } from 'lucide-react';
import { get as getActions, loadEntries, subscribe as subscribeActions, undo } from '../aura/actionLog';
import { restoreAction } from '../aura/auraBridge';
import { toast } from '../components/Toast';
import type { AppTab } from '../components/AppShell';
import { getLedger, ledgerTotals, subscribeLedger, type LedgerEntry } from '../lib/ledger';
import { isoDate, today } from '../lib/dates';
import { getAudit, verifyAudit } from '../lib/vault';
import type { ActionLog } from '../types';

interface PrivacyCenterProps {
  onNavigate: (tab: AppTab) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kilobytes = bytes / 1024;
  return `${kilobytes < 10 ? kilobytes.toFixed(1) : Math.round(kilobytes)} KB`;
}

function formatLocalTime(timestamp: number | string): string {
  return new Date(timestamp).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function serviceName(host: string): string {
  const labels = host.split('.').filter((label) => !['www', 'api', 'relay'].includes(label.toLowerCase()));
  const name = labels[0] ?? host;
  return name.replace(/(^|[-_])([a-z])/gi, (_match, separator: string, letter: string) =>
    `${separator}${letter.toUpperCase()}`,
  );
}

function isToday(timestamp: string): boolean {
  const date = new Date(timestamp);
  return !Number.isNaN(date.getTime()) && isoDate(date) === today();
}

/** BUILT: live privacy ledger, action history, audit status, and data controls. */
export function PrivacyCenter({ onNavigate }: PrivacyCenterProps) {
  const [ledger, setLedger] = useState<readonly LedgerEntry[]>(() => [...getLedger()]);
  const [actions, setActions] = useState<ActionLog[]>(() => getActions());
  const [showAllActions, setShowAllActions] = useState(false);
  const [actionError, setActionError] = useState('');
  const [auditStatus, setAuditStatus] = useState<'checking' | 'verified' | 'changed' | 'error'>('checking');
  const [auditError, setAuditError] = useState('');
  const [auditRows, setAuditRows] = useState<Awaited<ReturnType<typeof getAudit>>>([]);
  const [showAudit, setShowAudit] = useState(false);

  const currentDate = today();
  const todayLedger = useMemo(
    () => ledger.filter((entry) => isoDate(new Date(entry.ts)) === currentDate),
    [currentDate, ledger],
  );
  const todayTotals = ledgerTotals(todayLedger);
  const todayActions = useMemo(
    () => actions
      .filter((entry) => isToday(entry.at))
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
    [actions, currentDate],
  );
  const olderActions = useMemo(
    () => actions.filter((entry) => !isToday(entry.at)).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
    [actions, currentDate],
  );
  const visibleActions = showAllActions ? [...todayActions, ...olderActions] : todayActions;

  useEffect(() => {
    const unsubscribeLedger = subscribeLedger(() => setLedger([...getLedger()]));
    const refreshActions = () => setActions(getActions());
    const unsubscribeActions = subscribeActions(refreshActions);
    let active = true;

    void loadEntries()
      .then((loaded) => {
        if (active) setActions(loaded);
      })
      .catch((error: unknown) => {
        if (!active) return;
        const message = error instanceof Error ? error.message : 'Could not load action history.';
        setActionError(message);
      });

    void Promise.all([verifyAudit(), getAudit()])
      .then(([verified, rows]) => {
        if (!active) return;
        setAuditStatus(verified ? 'verified' : 'changed');
        setAuditRows(rows);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAuditStatus('error');
        setAuditError(error instanceof Error ? error.message : 'Could not verify the audit log.');
      });

    return () => {
      active = false;
      unsubscribeLedger();
      unsubscribeActions();
    };
  }, []);

  async function undoAction(entry: ActionLog): Promise<void> {
    if (!entry.undo) return;
    try {
      const restored = await restoreAction(entry.undo.token);
      const removed = await undo(entry.undo.token);
      if (!removed) {
        toast('This action is no longer available to undo.');
        return;
      }
      setActions(getActions());
      toast(restored ? `${entry.detail} undone.` : 'Action removed from history. Its effect could not be restored in this session.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not undo this action.';
      setActionError(message);
      toast(`Could not undo this action: ${message}`);
    }
  }

  async function toggleAudit(): Promise<void> {
    if (!showAudit) {
      try {
        setAuditRows(await getAudit());
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Could not load the audit log.';
        setAuditError(message);
        setAuditStatus('error');
        return;
      }
    }
    setShowAudit((visible) => !visible);
  }

  const heroText = todayTotals.requests === 0
    ? 'No personal data left today'
    : `${todayTotals.requests} small requests · ${formatBytes(todayTotals.bytesOut)} in total`;

  return (
    <section className="aura-workspace aura-privacy-center" aria-labelledby="aura-privacy-title">
      <header className="aura-workspace-heading">
        <p className="aura-eyebrow">YOUR DATA, YOUR CHOICE</p>
        <h2 id="aura-privacy-title">Privacy center</h2>
        <p className="muted">See what AURA sends and manage your data.</p>
      </header>

      <article className="card aura-privacy-hero">
        <p className="aura-eyebrow">NETWORK ACTIVITY TODAY</p>
        <h3>{heroText}</h3>
        <p>Your data is encrypted on your phone.</p>
      </article>

      <article className="card aura-privacy-card" aria-labelledby="aura-ledger-title">
        <h3 id="aura-ledger-title">NETWORK LEDGER</h3>
        {todayLedger.length ? (
          <ul className="aura-privacy-list">
            {todayLedger.map((entry, index) => (
              <li key={`${entry.ts}-${entry.host}-${index}`}>
                <span>{serviceName(entry.host)} · {entry.label}</span>
                <span className="aura-privacy-row-meta">
                  {formatBytes(entry.bytesOut)} · <time dateTime={new Date(entry.ts).toISOString()}>{formatLocalTime(entry.ts)}</time>
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Nothing has left your phone today.</p>
        )}
      </article>

      <article className="card aura-privacy-card" aria-labelledby="aura-actions-title">
        <h3 id="aura-actions-title">ACTIONS TODAY</h3>
        {visibleActions.length ? (
          <ul className="aura-privacy-list">
            {visibleActions.map((entry) => (
              <li key={entry.id}>
                <span>
                  {entry.detail}
                  {showAllActions && !isToday(entry.at) && (
                    <span className="aura-privacy-row-meta"> · {new Date(entry.at).toLocaleDateString()}</span>
                  )}
                  {' · '}
                  <time dateTime={entry.at}>{formatLocalTime(entry.at)}</time>
                </span>
                {entry.undo && (
                  <button
                    type="button"
                    className="btn sm ghost"
                    aria-label={`Undo: ${entry.detail}`}
                    onClick={() => void undoAction(entry)}
                  >
                    <Undo2 size={15} aria-hidden="true" />
                    Undo
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No actions recorded today.</p>
        )}
        {actionError && <p className="status-banner error" role="alert">Could not update action history: {actionError}</p>}
        {olderActions.length > 0 && (
          <button type="button" className="btn sm ghost aura-privacy-expand" onClick={() => setShowAllActions((shown) => !shown)}>
            {showAllActions ? 'Show today only' : 'Show all'}
            {showAllActions ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}
          </button>
        )}
      </article>

      <article className={`card aura-privacy-audit ${auditStatus === 'changed' || auditStatus === 'error' ? 'warning' : ''}`}>
        <div className="aura-privacy-audit-status" role="status" aria-live="polite">
          {auditStatus === 'verified' ? (
            <><Check size={18} aria-hidden="true" /><strong>Audit log verified</strong></>
          ) : auditStatus === 'checking' ? (
            <><Shield size={18} aria-hidden="true" /><strong>Checking audit log…</strong></>
          ) : (
            <><AlertTriangle size={18} aria-hidden="true" /><strong>Audit log changed – check it</strong></>
          )}
        </div>
        {auditError && <p role="alert">Could not verify audit log: {auditError}</p>}
        <button type="button" className="btn sm ghost" onClick={() => void toggleAudit()} aria-expanded={showAudit}>
          <FileText size={16} aria-hidden="true" />
          {showAudit ? 'Hide audit log' : 'View audit log'}
        </button>
        {showAudit && (
          auditRows.length ? (
            <ul className="aura-privacy-list aura-privacy-audit-list">
              {auditRows.map((row, index) => (
                <li key={`${row.id ?? row.ts}-${index}`}>
                  <span><strong>{row.action}</strong> · {row.detail}</span>
                  <time dateTime={new Date(row.ts).toISOString()}>{formatLocalTime(row.ts)}</time>
                </li>
              ))}
            </ul>
          ) : <p className="muted">No audit entries.</p>
        )}
      </article>

      <article className="card aura-privacy-card" aria-labelledby="aura-wall-title">
        <h3 id="aura-wall-title">THE WALL</h3>
        <p className="muted">What AURA will never do:</p>
        <ul className="aura-privacy-wall-list">
          <li>Never reads your SMS.</li>
          <li>Never touches banking or payment apps, including Google Pay, PhonePe, Paytm, BHIM, PayPal, SBI, HDFC, ICICI, Axis, Kotak, IndusInd, IDFC, Canara, PNB, Federal, and other bank or payment apps.</li>
          <li>Never sends a message or email without your tap.</li>
          <li>Never sells or shares your data.</li>
          <li>Never uninstalls apps or changes them silently.</li>
        </ul>
      </article>

      <article className="card aura-privacy-card" aria-labelledby="aura-data-title">
        <h3 id="aura-data-title">Your data</h3>
        <div className="aura-privacy-links">
          <button type="button" className="btn ghost" onClick={() => onNavigate('vault')}>Export my data</button>
          <button type="button" className="btn ghost" onClick={() => onNavigate('vault')}>Delete everything</button>
          <button type="button" className="btn ghost" onClick={() => onNavigate('permissions')}>Permissions</button>
          <button type="button" className="btn ghost" onClick={() => onNavigate('profile')}>Security settings</button>
        </div>
      </article>
    </section>
  );
}
