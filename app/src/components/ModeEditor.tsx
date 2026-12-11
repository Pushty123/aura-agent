import { useEffect, useRef, useState } from 'react';
import { Lock, X } from 'lucide-react';
import { setMode } from '../aura/auraBridge';
import { DEFAULT_MODES } from '../aura/modes';
import { FocusOverlayPreview } from './FocusOverlayPreview';
import { getAppUsage, isNative, type AppUse } from '../native/bridge';
import { add as addAction } from '../aura/actionLog';
import { getRecord, putRecord } from '../lib/vault';
import type { FocusTier, ModeConfig } from '../types';

const WEB_APPS: AppUse[] = [
  { pkg: 'com.instagram.android', label: 'Instagram', minutes: 0, opens: 0 },
  { pkg: 'com.google.android.youtube', label: 'YouTube', minutes: 0, opens: 0 },
  { pkg: 'com.whatsapp', label: 'WhatsApp', minutes: 0, opens: 0 },
  { pkg: 'com.android.chrome', label: 'Chrome', minutes: 0, opens: 0 },
  { pkg: 'com.spotify.music', label: 'Spotify', minutes: 0, opens: 0 },
  { pkg: 'com.google.android.gm', label: 'Gmail', minutes: 0, opens: 0 },
  { pkg: 'com.google.android.apps.maps', label: 'Maps', minutes: 0, opens: 0 },
  { pkg: 'com.google.android.apps.nbu.paisa.user', label: 'Google Pay', minutes: 0, opens: 0 },
  { pkg: 'com.phonepe.app', label: 'PhonePe', minutes: 0, opens: 0 },
  { pkg: 'com.example.bank', label: 'Bank app', minutes: 0, opens: 0 },
  { pkg: 'net.one97.paytm', label: 'Paytm', minutes: 0, opens: 0 },
];

const CALL_OPTIONS: { value: ModeConfig['callPolicy']; label: string }[] = [
  { value: 'all', label: 'All ring' },
  { value: 'critical-and-inform', label: 'Critical + Inform' },
  { value: 'critical-only', label: 'Critical only' },
  { value: 'none', label: 'None' },
];

const NOTIFICATION_OPTIONS: { value: ModeConfig['notifPolicy']; label: string }[] = [
  { value: 'normal', label: 'Normal' },
  { value: 'batched-hourly', label: 'Batched hourly' },
  { value: 'batched-until-end', label: 'Batched until mode ends' },
  { value: 'silenced', label: 'Silenced' },
  { value: 'read-aloud', label: 'Read aloud' },
];

const TONE_OPTIONS: { value: ModeConfig['tone']; label: string }[] = [
  { value: 'casual', label: 'Casual' },
  { value: 'formal', label: 'Formal' },
  { value: 'warm', label: 'Warm' },
];
const FOCUS_TIERS: FocusTier[] = [1, 2, 3];

export function isProtectedPaymentApp(app: Pick<AppUse, 'pkg' | 'label'>): boolean {
  return /google.?pay|paisa\.user|phonepe|one97|paytm|bank|bhim|paypal|payment|sbi|hdfc|icici|axis|kotak|indusind|idfc|canara|pnb|federal/i
    .test(`${app.label} ${app.pkg}`);
}

function makeId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `aura-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function copyMode(mode: ModeConfig): ModeConfig {
  return { ...mode, apps: [...mode.apps] };
}

function withoutProtectedApps(mode: ModeConfig, apps: AppUse[]): ModeConfig {
  const protectedIds = new Set(apps.filter(isProtectedPaymentApp).map((app) => app.pkg));
  return {
    ...mode,
    apps: mode.apps.filter((pkg) =>
      !protectedIds.has(pkg) && !isProtectedPaymentApp({ pkg, label: pkg }),
    ),
  };
}

export function ModeEditor({
  mode,
  active,
  onClose,
  onSaved,
}: {
  mode: ModeConfig;
  active: boolean;
  onClose: () => void;
  onSaved: (mode: ModeConfig) => void;
}) {
  const [draft, setDraft] = useState<ModeConfig>(() => copyMode(mode));
  const [apps, setApps] = useState<AppUse[]>([]);
  const [appError, setAppError] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [focusPreviewOpen, setFocusPreviewOpen] = useState(false);
  const dialogRef = useRef<HTMLElement>(null);
  const focusPreviewRef = useRef<HTMLElement>(null);
  const focusPreviewOpenRef = useRef(focusPreviewOpen);
  const onCloseRef = useRef(onClose);
  const savingRef = useRef(saving);
  focusPreviewOpenRef.current = focusPreviewOpen;
  onCloseRef.current = onClose;
  savingRef.current = saving;

  useEffect(() => {
    let mounted = true;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.querySelector<HTMLElement>('button:not([disabled]), input:not([disabled])')?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      const inFocusPreview = focusPreviewOpenRef.current &&
        target instanceof Element && target.closest('.focus-preview-modal');
      if (event.key === 'Escape' && !savingRef.current) {
        if (inFocusPreview) return;
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key === 'Tab') {
        if (inFocusPreview) return;
        const dialog = dialogRef.current;
        const focusable = dialog?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (!dialog || !focusable?.length) {
          event.preventDefault();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);

    async function loadEditor() {
      try {
        const [stored, usage] = await Promise.all([
          getRecord<ModeConfig>('aura-mode', mode.id),
          isNative() ? getAppUsage() : Promise.resolve(null),
        ]);
        if (!mounted) return;
        const initial = active ? mode : stored ?? mode;
        const discovered = usage
          ? usage.ok
            ? usage.apps
            : WEB_APPS.filter(isProtectedPaymentApp)
          : WEB_APPS;
        const knownApps = new Set(discovered.map((app) => app.pkg));
        const existingApps = initial.apps
          .filter((pkg) => !knownApps.has(pkg))
          .map((pkg) => ({ pkg, label: pkg, minutes: 0, opens: 0 }));
        const catalog = [...discovered, ...existingApps];
        setApps(catalog);
        if (usage && !usage.ok) setAppError(usage.message);
        setDraft(withoutProtectedApps(initial, catalog));
      } catch (reason) {
        if (mounted) setError(reason instanceof Error ? reason.message : 'Could not load this mode.');
      } finally {
        if (mounted) setLoading(false);
      }
    }

    void loadEditor();
    return () => {
      mounted = false;
      window.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [mode]);

  useEffect(() => {
    if (!focusPreviewOpen) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = focusPreviewRef.current;
    const focusableSelector = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';
    dialog?.querySelector<HTMLElement>(focusableSelector)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setFocusPreviewOpen(false);
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;

      const focusable = dialog.querySelectorAll<HTMLElement>(focusableSelector);
      if (!focusable.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [focusPreviewOpen]);

  function toggleApp(app: AppUse, enabled: boolean) {
    if (isProtectedPaymentApp(app)) return;
    setDraft((current) => ({
      ...current,
      apps: enabled
        ? [...new Set([...current.apps, app.pkg])]
        : current.apps.filter((pkg) => pkg !== app.pkg),
    }));
  }

  function resetToDefault() {
    const defaults = DEFAULT_MODES.find((candidate) => candidate.id === mode.id);
    if (!defaults) {
      setError('Could not find this mode’s defaults.');
      return;
    }
    setDraft(withoutProtectedApps(copyMode(defaults), apps));
    setError('');
  }

  async function save() {
    setSaving(true);
    setError('');
    try {
      const safeDraft = withoutProtectedApps(draft, apps);
      await putRecord('aura-mode', mode.id, safeDraft);
      if (active) {
        await setMode(safeDraft);
      }
      await addAction({
        id: makeId(),
        at: new Date().toISOString(),
        kind: 'mode.edit',
        detail: `Edited ${safeDraft.name} mode`,
      });
      onSaved(safeDraft);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save this mode.');
    } finally {
      setSaving(false);
    }
  }

  function setFocusTier(tier: FocusTier) {
    setDraft((current) => ({ ...current, focusTier: tier }));
  }

  return (
    <div className="mode-editor-backdrop" role="presentation" onClick={onClose}>
      <section
        ref={dialogRef}
        className="mode-editor card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mode-editor-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="mode-editor-header">
          <div>
            <p className="aura-eyebrow">LIFE MODE SETTINGS</p>
            <h2 id="mode-editor-title">Edit {mode.name} mode</h2>
          </div>
          <button type="button" className="btn ghost sm" aria-label={`Close ${mode.name} mode editor`} onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        {loading ? <p role="status">Loading mode settings…</p> : (
          <div className="mode-editor-content">
            <section aria-labelledby="mode-apps-title">
              <h3 id="mode-apps-title">Apps</h3>
              {appError && <p className="mode-editor-notice" role="status">{appError}</p>}
              <ul className="mode-app-list">
                {apps.map((app) => {
                  const protectedApp = isProtectedPaymentApp(app);
                  const checked = draft.apps.includes(app.pkg);
                  return (
                    <li key={app.pkg} className={protectedApp ? 'protected' : ''}>
                      <label className="mode-app-toggle">
                        <span className="mode-app-label">
                          {protectedApp && <Lock size={15} aria-hidden="true" />}
                          {app.label}
                        </span>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={protectedApp}
                          aria-label={`Lock ${app.label} in ${mode.name} mode`}
                          onChange={(event) => toggleApp(app, event.target.checked)}
                        />
                      </label>
                      {protectedApp && (
                        <span className="mode-wall-note">Protected by The Wall – AURA never locks or automates payment apps</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>

            <fieldset className="mode-option-group">
              <legend className="mode-focus-legend">
                <span>Focus tier</span>
                <button type="button" className="mode-focus-preview-link" onClick={() => setFocusPreviewOpen(true)}>
                  Preview
                </button>
              </legend>
              <div className="mode-option-grid">
                {FOCUS_TIERS.map((tier) => (
                  <label key={tier} className="mode-choice">
                    <input
                      type="radio"
                      name={`focus-tier-${mode.id}`}
                      value={tier}
                      checked={draft.focusTier === tier}
                      aria-label={`Focus tier ${tier} ${tier === 1 ? 'Nudge' : tier === 2 ? 'Wait (10s countdown)' : 'Lock'}`}
                      onChange={() => setFocusTier(tier)}
                    />
                    <span>{tier} {tier === 1 ? 'Nudge' : tier === 2 ? 'Wait (10s countdown)' : 'Lock'}</span>
                  </label>
                ))}
                <label className="mode-choice disabled">
                  <input type="radio" name={`focus-tier-${mode.id}`} disabled aria-label="Focus tier 4 Deep, Coming in Work 2" />
                  <span>4 Deep <small>Coming in Work 2</small></span>
                </label>
              </div>
            </fieldset>

            <RadioOptions
              title="Calls"
              name={`calls-${mode.id}`}
              value={draft.callPolicy}
              options={CALL_OPTIONS}
              onChange={(callPolicy) => setDraft((current) => ({ ...current, callPolicy }))}
            />
            <RadioOptions
              title="Notifications"
              name={`notifications-${mode.id}`}
              value={draft.notifPolicy}
              options={NOTIFICATION_OPTIONS}
              onChange={(notifPolicy) => setDraft((current) => ({ ...current, notifPolicy }))}
            />
            <RadioOptions
              title="Tone"
              name={`tone-${mode.id}`}
              value={draft.tone}
              options={TONE_OPTIONS}
              onChange={(tone) => setDraft((current) => ({ ...current, tone }))}
            />

            <div className="mode-end-time">
              <label htmlFor={`mode-until-${mode.id}`}>End time</label>
              <input
                id={`mode-until-${mode.id}`}
                className="input"
                type="time"
                value={draft.until?.match(/^\d{2}:\d{2}$/) ? draft.until : ''}
                aria-label={`End time for ${mode.name} mode`}
                onChange={(event) => setDraft((current) => ({
                  ...current,
                  until: event.target.value || undefined,
                }))}
              />
              <span className="muted small">{draft.until ? `Until ${draft.until}` : 'Until I turn it off'}</span>
            </div>
          </div>
        )}

        {error && <p className="voice-error" role="alert">{error}</p>}
        <footer className="mode-editor-actions">
          <button type="button" className="btn ghost" onClick={resetToDefault} disabled={loading || saving}>
            Reset to default
          </button>
          <div>
            <button type="button" className="btn ghost" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="button" className="btn primary" onClick={() => void save()} disabled={loading || saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </footer>
      </section>
      {focusPreviewOpen && (
        <div
          className="focus-preview-modal-backdrop"
          onClick={(event) => {
            event.stopPropagation();
            if (event.target === event.currentTarget) setFocusPreviewOpen(false);
          }}
        >
          <section
            ref={focusPreviewRef}
            className="focus-preview-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="focus-preview-modal-title"
            tabIndex={-1}
            onClick={(event) => event.stopPropagation()}
          >
            <header className="focus-preview-modal-header">
              <h2 id="focus-preview-modal-title">Focus overlay preview</h2>
              <button type="button" className="btn ghost sm" onClick={() => setFocusPreviewOpen(false)}>Close</button>
            </header>
            <div className="focus-preview-modal-canvas">
              <FocusOverlayPreview
                key={`${draft.focusTier}-${draft.until ?? ''}`}
                tier={draft.focusTier}
                appName="Instagram"
                modeName={mode.name}
                focusEndTime={draft.until || '12:00'}
              />
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function RadioOptions<T extends string>({
  title,
  name,
  value,
  options,
  onChange,
}: {
  title: string;
  name: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="mode-option-group">
      <legend>{title}</legend>
      <div className="mode-option-grid">
        {options.map((option) => (
          <label key={option.value} className="mode-choice">
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              aria-label={option.label}
              onChange={() => onChange(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
