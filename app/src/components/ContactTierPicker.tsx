import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { undo } from '../aura/actionLog';
import { setContactTier } from '../aura/auraBridge';
import type { CallLogEntry, ContactTier } from '../types';
import { toast, toastWithAction } from './Toast';

const OPTIONS: Array<{ tier: ContactTier; description: string }> = [
  { tier: 'critical', description: 'Always rings, even in Sleep mode' },
  { tier: 'inform', description: 'Silent; you see it later. Optional auto-reply' },
  { tier: 'auto', description: 'AURA answers for you (coming in Work 2)' },
  { tier: 'block', description: 'Rejected silently' },
];

function tierLabel(tier: ContactTier): string {
  return tier[0].toUpperCase() + tier.slice(1);
}

export function ContactTierPicker({
  contact,
  onClose,
  onChanged,
}: {
  contact: CallLogEntry;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const [tier, setTier] = useState<ContactTier>(contact.tier);
  const [autoReply, setAutoReply] = useState(contact.autoReply ?? 'In class, call you at 12');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    dialogRef.current?.querySelector<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    )?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (!busy) onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;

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
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [busy]);

  async function save() {
    setBusy(true);
    setError('');
    let closeAfterSave = false;
    try {
      const change = await setContactTier(
        contact.id,
        tier,
        tier === 'inform' ? autoReply : undefined,
      );
      await onChanged();
      toastWithAction(`${contact.name} set to ${tierLabel(tier)}.`, 'Undo', async () => {
        await setContactTier(
          contact.id,
          change.previousTier,
          change.previousAutoReply,
        );
        await undo(change.undoToken);
        await onChanged();
        toast(`${contact.name}'s tier restored to ${tierLabel(change.previousTier)}.`);
      });
      closeAfterSave = true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not update this contact.');
    } finally {
      setBusy(false);
      if (closeAfterSave) onCloseRef.current();
    }
  }

  return (
    <div className="sheet-backdrop aura-contact-sheet-backdrop" role="presentation" onClick={() => !busy && onClose()}>
      <section
        ref={dialogRef}
        className="sheet card aura-contact-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="aura-contact-sheet-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="voice-sheet-header">
          <div>
            <p className="voice-sheet-eyebrow">CALL PREFERENCE</p>
            <h2 id="aura-contact-sheet-title">{contact.name}</h2>
          </div>
          <button type="button" className="btn ghost sm" aria-label="Close contact settings" onClick={onClose} disabled={busy}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="aura-contact-tier-options" role="group" aria-label="Call tier">
          {OPTIONS.map(({ tier: option, description }) => (
            <button
              key={option}
              type="button"
              className="aura-contact-tier-option"
              aria-pressed={tier === option}
              onClick={() => setTier(option)}
              disabled={busy}
            >
              <span className="aura-contact-tier-option-heading">
                <strong>{tierLabel(option)}</strong>
                {option === 'auto' && <span className="aura-call-work-badge" title="AI answering comes in Work 2" aria-label="AI answering comes in Work 2">W2</span>}
              </span>
              <span>{description}</span>
            </button>
          ))}
        </div>

        {tier === 'inform' && (
          <div className="aura-contact-auto-reply">
            <label htmlFor="aura-contact-auto-reply">Auto-reply text</label>
            <input
              id="aura-contact-auto-reply"
              className="input"
              value={autoReply}
              onChange={(event) => setAutoReply(event.target.value)}
              disabled={busy}
            />
            <p className="muted">Auto-replies are only sent by the Android app after you turn them on.</p>
          </div>
        )}

        {error && <p className="status-banner error" role="alert">{error}</p>}
        <div className="aura-contact-sheet-actions">
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="btn primary" onClick={() => void save()} disabled={busy}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </section>
    </div>
  );
}
