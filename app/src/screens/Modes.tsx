import { useEffect, useRef, useState } from 'react';
import {
  BriefcaseBusiness,
  CarFront,
  Check,
  ChevronRight,
  Moon,
  Sun,
  UsersRound,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { get as getActions, undo } from '../aura/actionLog';
import { modeColor } from '../aura/colors';
import { getActiveMode, setMode } from '../aura/auraBridge';
import { DEFAULT_MODES } from '../aura/modes';
import { getRecord } from '../lib/vault';
import type { ActionLog, ModeConfig, ModeId } from '../types';
import { ModeEditor } from '../components/ModeEditor';
import { ModePreviewCard } from '../components/ModePreviewCard';
import { toastWithAction } from '../components/Toast';

const MODE_DETAILS: Record<ModeId, { description: string; icon: LucideIcon }> = {
  drive: { description: 'Read aloud', icon: CarFront },
  office: { description: 'Formal tone', icon: BriefcaseBusiness },
  family: { description: 'All unlocked', icon: UsersRound },
  sleep: { description: 'Emergency only', icon: Moon },
  busy: { description: 'Focus, hard lock', icon: Zap },
  free: { description: 'No rules', icon: Sun },
};

function formatUntil(until?: string): string {
  if (!until) return 'you turn it off';
  const match = until.match(/^(\d{1,2}):(\d{2})$/);
  const date = match ? null : new Date(until);
  const hour = match ? Number(match[1]) : date && !Number.isNaN(date.getTime()) ? date.getHours() : null;
  if (hour === null) return until;
  const minute = match ? Number(match[2]) : date?.getMinutes() ?? 0;
  const displayHour = hour % 12 || 12;
  return `${displayHour}${minute ? `:${String(minute).padStart(2, '0')}` : ''} ${hour >= 12 ? 'PM' : 'AM'}`;
}

function callLabel(policy: ModeConfig['callPolicy']): string {
  if (policy === 'critical-only') return 'Critical rings';
  if (policy === 'critical-and-inform') return 'Critical + Inform';
  if (policy === 'none') return 'None';
  return 'All ring';
}

function notificationLabel(policy: ModeConfig['notifPolicy']): string {
  if (policy === 'batched-hourly') return 'Hourly batch';
  if (policy === 'batched-until-end') return 'Batched until mode ends';
  if (policy === 'silenced') return 'Silenced';
  if (policy === 'read-aloud') return 'Read aloud';
  return 'Normal';
}

function modeRows(mode: ModeConfig): string[] {
  const apps = mode.apps.length
    ? `${mode.apps.length} ${mode.focusTier === 3 ? 'hard-locked' : `apps · Tier ${mode.focusTier}`}`
    : 'No apps locked';
  return [
    `Apps · ${apps}`,
    `Calls · ${callLabel(mode.callPolicy)}`,
    `Notifications · ${notificationLabel(mode.notifPolicy)}`,
  ];
}

function modePreviewRows(mode: ModeConfig): string[] {
  const apps = mode.apps.length
    ? `${mode.apps.length} app${mode.apps.length === 1 ? '' : 's'} · ${mode.focusTier === 3 ? 'Hard lock' : `Tier ${mode.focusTier}`}`
    : 'Apps · No apps locked';
  return [apps, `Calls · ${callLabel(mode.callPolicy)}`, `Notifications · ${notificationLabel(mode.notifPolicy)}`];
}

/** BUILT: local modes UI and encrypted editor; native mode enforcement remains DEMO. */
export function Modes() {
  const [activeMode, setActiveMode] = useState<ModeConfig>(() => DEFAULT_MODES[1]);
  const [savedModes, setSavedModes] = useState<Partial<Record<ModeId, ModeConfig>>>({});
  const [previewMode, setPreviewMode] = useState<ModeConfig | null>(null);
  const [editorMode, setEditorMode] = useState<ModeConfig | null>(null);
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const previewDialogRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!previewMode) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = previewDialogRef.current;
    const focusableSelector = 'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';
    dialog?.querySelector<HTMLElement>(focusableSelector)?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setPreviewMode(null);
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
  }, [previewMode]);

  useEffect(() => {
    let mounted = true;
    async function loadModes() {
      try {
        const [bridgeMode, storedModes] = await Promise.all([
          getActiveMode(),
          Promise.all(DEFAULT_MODES.map((mode) => getRecord<ModeConfig>('aura-mode', mode.id))),
        ]);
        if (!mounted) return;
        const configured: Partial<Record<ModeId, ModeConfig>> = {};
        DEFAULT_MODES.forEach((mode, index) => {
          const stored = storedModes[index];
          if (stored) configured[mode.id] = stored;
        });
        setSavedModes(configured);
        setActiveMode(configured[bridgeMode.id] ?? bridgeMode);
      } catch (reason) {
        if (mounted) setError(reason instanceof Error ? reason.message : 'Could not load life modes.');
      } finally {
        if (mounted) setLoading(false);
      }
    }
    void loadModes();
    return () => {
      mounted = false;
    };
  }, []);

  async function startMode(mode: ModeConfig) {
    setPending(true);
    setError('');
    try {
      const previousMode = await getActiveMode();
      const previousIds = new Set(getActions().map((entry) => entry.id));
      await setMode({ ...mode, apps: [...mode.apps] });
      setActiveMode(mode);
      const action = getActions().find((entry: ActionLog) => !previousIds.has(entry.id) && entry.undo);
      if (action?.undo) {
        toastWithAction(`${mode.name} mode is on.`, 'Undo', async () => {
          await setMode(previousMode);
          await undo(action.undo!.token);
          setActiveMode(previousMode);
        });
      }
      setPreviewMode(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not change mode.');
    } finally {
      setPending(false);
    }
  }

  function openEditor(mode: ModeConfig) {
    setEditorMode(mode);
    setPreviewMode(null);
  }

  function saveEditedMode(mode: ModeConfig) {
    setSavedModes((current) => ({ ...current, [mode.id]: mode }));
    if (activeMode.id === mode.id) setActiveMode(mode);
    setEditorMode(null);
  }

  const currentMode = savedModes[activeMode.id] ?? activeMode;

  return (
    <section className="aura-workspace aura-modes" aria-labelledby="aura-modes-title">
      <header className="aura-workspace-heading">
        <p className="aura-eyebrow">PERSONAL SETTINGS</p>
        <h2 id="aura-modes-title">Life Modes</h2>
        <p className="muted">One tap or one sentence</p>
      </header>

      <p className="aura-demo-note"><strong>DEMO</strong> Mode settings are saved on this device. Native enforcement is not available yet.</p>

      <div className="aura-mode-list">
        {DEFAULT_MODES.map((defaults) => {
          const mode = savedModes[defaults.id] ?? (activeMode.id === defaults.id ? activeMode : defaults);
          const selected = mode.id === currentMode.id;
          const Icon = MODE_DETAILS[mode.id].icon;
          return (
            <article
              key={mode.id}
              className={`aura-mode-tile card ${selected ? 'selected' : ''}`}
            >
              <button
                type="button"
                className="aura-mode-card-select"
                aria-pressed={selected}
                aria-label={`${mode.name} mode: ${MODE_DETAILS[mode.id].description}${selected ? ', active' : ''}`}
                disabled={pending || loading}
                onClick={() => setPreviewMode(mode)}
              >
                <span className="aura-mode-icon" aria-hidden="true"><Icon size={22} strokeWidth={1.8} /></span>
                <span className="aura-mode-card-title">
                  <strong style={{ color: modeColor(mode.id) }}>{mode.name}</strong>
                  {selected && <span className="aura-mode-current"><Check size={14} aria-hidden="true" /> on · till {formatUntil(mode.until)}</span>}
                </span>
                <span className="aura-mode-description">{MODE_DETAILS[mode.id].description}</span>
              </button>
              <div className="aura-mode-tile-footer">
                <button
                  type="button"
                  className="btn ghost sm"
                  aria-label={`Edit ${mode.name} mode`}
                  disabled={pending || loading}
                  onClick={() => openEditor(mode)}
                >
                  Edit
                </button>
              </div>
            </article>
          );
        })}
      </div>

      <section className="aura-mode-summary card" aria-labelledby="aura-mode-summary-title">
        <h3 id="aura-mode-summary-title" style={{ color: modeColor(currentMode.id) }}>
          {currentMode.name.toUpperCase()} MODE DOES
        </h3>
        {modeRows(currentMode).map((row, index) => {
          const label = ['Apps', 'Calls', 'Notifications'][index];
          return (
            <button
              type="button"
              key={label}
              className="aura-mode-summary-row"
              aria-label={`Edit ${currentMode.name} mode ${label.toLowerCase()}: ${row}`}
              onClick={() => openEditor(currentMode)}
            >
              <span>{row}</span>
              <ChevronRight size={17} aria-hidden="true" />
            </button>
          );
        })}
      </section>

      {loading && <p className="muted" role="status">Loading life modes…</p>}
      {error && <p className="status-banner error" role="alert">{error}</p>}

      {previewMode && (
        <div className="mode-preview-backdrop" role="presentation" onClick={() => setPreviewMode(null)}>
          <section
            ref={previewDialogRef}
            className="mode-preview-dialog card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mode-preview-heading"
            tabIndex={-1}
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="mode-preview-heading">Show before doing</h2>
            <ModePreviewCard
              title={`${previewMode.name.toUpperCase()} MODE`}
              rows={modePreviewRows(previewMode)}
              modeId={previewMode.id}
            />
            <div className="voice-actions">
              <button type="button" className="btn ghost" onClick={() => setPreviewMode(null)} disabled={pending}>Cancel</button>
              <button type="button" className="btn primary" onClick={() => void startMode(previewMode)} disabled={pending}>
                {pending ? 'Starting…' : 'Start'}
              </button>
            </div>
          </section>
        </div>
      )}

      {editorMode && (
        <ModeEditor
          key={editorMode.id}
          mode={editorMode}
          active={currentMode.id === editorMode.id}
          onClose={() => setEditorMode(null)}
          onSaved={saveEditedMode}
        />
      )}
    </section>
  );
}
