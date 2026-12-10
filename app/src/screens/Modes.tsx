import { useEffect, useState } from 'react';
import { Check, Clock3, Focus } from 'lucide-react';
import { DEFAULT_MODES } from '../aura/modes';
import { getActiveMode, setMode } from '../aura/auraBridge';
import type { ModeConfig } from '../types';

function policyLabel(value: string): string {
  return value.replace(/-/g, ' ');
}

export function Modes() {
  const [activeMode, setActiveMode] = useState<ModeConfig>(() => DEFAULT_MODES[1]);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    void getActiveMode().then((mode) => {
      if (active) setActiveMode(mode);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Could not load the active mode.');
    });
    return () => {
      active = false;
    };
  }, []);

  const chooseMode = async (mode: ModeConfig) => {
    setPendingId(mode.id);
    setError('');
    try {
      await setMode({ ...mode, apps: [...mode.apps] });
      setActiveMode(mode);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not change mode.');
    } finally {
      setPendingId(null);
    }
  };

  return (
    <section className="aura-workspace" aria-labelledby="aura-modes-title">
      <header className="aura-workspace-heading">
        <p className="aura-eyebrow">PERSONAL SETTINGS</p>
        <h2 id="aura-modes-title">Life modes</h2>
        <p className="muted">Choose how AURA should handle focus, calls and notifications.</p>
      </header>

      <p className="aura-demo-note"><strong>DEMO</strong> Mode changes are previews in the browser; Android enforcement is not available yet.</p>

      <div className="aura-mode-list">
        {DEFAULT_MODES.map((mode) => {
          const selected = mode.id === activeMode.id;
          return (
            <button
              key={mode.id}
              type="button"
              className={`aura-mode-card card ${selected ? 'selected' : ''}`}
              aria-pressed={selected}
              disabled={pendingId !== null}
              onClick={() => void chooseMode(mode)}
            >
              <span className="aura-mode-card-title">
                <strong>{mode.name}</strong>
                {selected && <span className="aura-mode-current"><Check size={15} aria-hidden="true" /> Current</span>}
              </span>
              <span className="aura-mode-card-details">
                <span><Focus size={15} aria-hidden="true" /> Focus tier {mode.focusTier}</span>
                <span><Clock3 size={15} aria-hidden="true" /> Calls: {policyLabel(mode.callPolicy)}</span>
                <span>Notifications: {policyLabel(mode.notifPolicy)}</span>
              </span>
              {pendingId === mode.id && <span className="muted" role="status">Applying mode…</span>}
            </button>
          );
        })}
      </div>
      {error && <p className="status-banner error" role="alert">{error}</p>}
    </section>
  );
}
