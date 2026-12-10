import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Capacitor } from '@capacitor/core';
import { Mic, X } from 'lucide-react';
import { get as getActions, undo } from '../aura/actionLog';
import { MODE_COLORS } from '../aura/colors';
import {
  getActiveMode,
  listen,
  setFocusTier,
  setMode,
  speak,
} from '../aura/auraBridge';
import { createIntentPreview, type IntentPreview, type ParsedCommand } from '../aura/intentPreview';
import { DEFAULT_MODES } from '../aura/modes';
import type { ModeConfig } from '../types';
import { toast, toastWithAction } from './Toast';

export const UNKNOWN_VOICE_MESSAGE = "Sorry, I didn't get that";
export const VOICE_RETRY_LABEL = 'Try again';

type Phase = 'idle' | 'listening' | 'transcript' | 'result' | 'unknown' | 'done';
type VoiceCommandRunner = (command: ParsedCommand) => Promise<{ ok: boolean; message: string }>;

function actionSummary(preview: IntentPreview): string {
  return preview.action.type === 'mode'
    ? `${preview.action.mode.name} mode on${preview.action.mode.until ? ` until ${preview.action.mode.until}` : ''}.`
    : preview.action.type === 'stop'
      ? 'AURA stopped.'
      : preview.action.type === 'lock-app'
        ? `${preview.action.label} locked.`
        : preview.action.type === 'unlock-app'
          ? `${preview.action.label} unlocked.`
          : preview.confirmation;
}

export async function applyVoicePreview(
  preview: IntentPreview,
  currentMode: ModeConfig | null,
  onRunCommand: VoiceCommandRunner,
): Promise<{ previousMode: ModeConfig; undoTokens: string[]; summary: string }> {
  const previousMode = currentMode ?? await getActiveMode();
  const before = new Set(getActions().map((entry) => entry.id));

  if (preview.action.type === 'mode') {
    const mode = preview.action.mode;
    await setMode(mode);
    await setFocusTier(mode.apps, mode.focusTier, mode.until);
  } else if (preview.action.type === 'stop') {
    const freeMode = DEFAULT_MODES.find((mode) => mode.id === 'free');
    if (!freeMode) throw new Error('The Free mode is not configured.');
    await setMode(freeMode);
    await setFocusTier([], freeMode.focusTier);
  } else if (preview.action.type === 'lock-app' || preview.action.type === 'unlock-app') {
    const appSet = new Set(previousMode.apps);
    if (preview.action.type === 'lock-app') appSet.add(preview.action.app);
    else appSet.delete(preview.action.app);
    const apps = [...appSet];
    const focusTier: ModeConfig['focusTier'] = apps.length ? 3 : 1;
    const mode = { ...previousMode, apps, focusTier };
    await setMode(mode);
    await setFocusTier(apps, mode.focusTier, mode.until);
  } else if (preview.action.type === 'command') {
    const result = await onRunCommand(preview.action.command);
    if (!result.ok) throw new Error(result.message);
  }

  const created = getActions().filter((entry) => !before.has(entry.id));
  return {
    previousMode,
    undoTokens: created.flatMap((entry) => entry.undo ? [entry.undo.token] : []),
    summary: actionSummary(preview),
  };
}

export function UnknownVoiceCommand({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="voice-unknown" role="alert">
      <p>{UNKNOWN_VOICE_MESSAGE}</p>
      <button type="button" className="btn primary" onClick={onRetry}>{VOICE_RETRY_LABEL}</button>
    </div>
  );
}

/** DEMO: mode and focus changes use the in-memory web bridge until Android enforces them. */
export function VoiceSheet({
  onClose,
  onRunCommand,
}: {
  onClose: () => void;
  onRunCommand: VoiceCommandRunner;
}) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [transcript, setTranscript] = useState('');
  const [preview, setPreview] = useState<IntentPreview | null>(null);
  const [previousMode, setPreviousMode] = useState<ModeConfig | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const webFallback = !Capacitor.isNativePlatform();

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
        onCloseRef.current();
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
  }, []);

  useEffect(() => {
    if (webFallback && phase === 'listening') inputRef.current?.focus();
  }, [phase, webFallback]);

  async function beginListening() {
    setError('');
    setPhase('listening');
    setTranscript('');
    setPreview(null);
    setPreviousMode(null);
    if (webFallback) {
      inputRef.current?.focus();
      void listen().then((result) => {
        if (!result.trim()) return;
        setTranscript((current) => current.trim() ? current : result);
        setPhase((current) => current === 'listening' ? 'transcript' : current);
      }).catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : 'Could not listen. Type a command instead.');
      });
      return;
    }
    try {
      const result = await listen();
      if (!result.trim()) {
        setError('I did not hear anything. Try again or type a command.');
        return;
      }
      setTranscript(result);
      setPhase('transcript');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not listen. Try again.');
    }
  }

  async function reviewTranscript(nextTranscript = transcript) {
    setTranscript(nextTranscript);
    setError('');
    try {
      const currentMode = await getActiveMode();
      const nextPreview = createIntentPreview(nextTranscript, new Date(), currentMode);
      if (!nextPreview) {
        setPhase('unknown');
        return;
      }
      setPreview(nextPreview);
      setPreviousMode(currentMode);
      setPhase('result');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not prepare that command.');
    }
  }

  async function applyPreview(nextPreview: IntentPreview) {
    setBusy(true);
    setError('');
    try {
      const applied = await applyVoicePreview(nextPreview, previousMode, onRunCommand);
      if (applied.undoTokens.length) {
        toastWithAction(applied.summary, 'Undo', async () => {
          await setMode(applied.previousMode);
          await setFocusTier(
            applied.previousMode.apps,
            applied.previousMode.focusTier,
            applied.previousMode.until,
          );
          for (const token of applied.undoTokens) await undo(token);
        });
      }
      setPhase('done');
      onCloseRef.current();
      void speak(applied.summary).catch((reason: unknown) => {
        toast(`Could not speak the confirmation: ${reason instanceof Error ? reason.message : 'unknown error'}`);
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not apply that command.');
    } finally {
      setBusy(false);
    }
  }

  function submitWebTranscript(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!transcript.trim()) return;
    setPhase('transcript');
  }

  return (
    <div className="sheet-backdrop voice-sheet-backdrop" role="presentation" onClick={onClose}>
      <section
        ref={dialogRef}
        className="sheet card voice-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="voice-sheet-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="voice-sheet-header">
          <div>
            <p className="voice-sheet-eyebrow">AURA VOICE · DEMO</p>
            <h2 id="voice-sheet-title">Talk to AURA</h2>
          </div>
          <button type="button" className="btn ghost sm" aria-label="Close voice sheet" onClick={onClose}>
            <X size={18} />
          </button>
        </header>

        {phase === 'idle' && (
          <div className="voice-listening">
            <div className="voice-aura-ring"><span><Mic size={27} aria-hidden="true" /></span></div>
            <strong>Ready when you are</strong>
            <button type="button" className="btn primary" onClick={() => void beginListening()}>Start listening</button>
          </div>
        )}

        {(phase === 'listening' || phase === 'transcript') && (
          <div className="voice-listening">
            <div className="voice-aura-ring" data-listening={phase === 'listening'}>
              <span><Mic size={27} aria-hidden="true" /></span>
            </div>
            <strong>{phase === 'listening' ? 'Listening…' : 'I heard'}</strong>
            {webFallback ? (
              <form className="voice-input-form" onSubmit={submitWebTranscript}>
                <input
                  ref={inputRef}
                  className="input"
                  aria-label="Type a command"
                  placeholder="Type a command"
                  value={transcript}
                  onChange={(event) => setTranscript(event.target.value)}
                />
                {phase === 'listening' ? (
                  <button type="submit" className="btn primary" disabled={!transcript.trim()}>Review transcript</button>
                ) : (
                  <button type="button" className="btn primary" onClick={() => void reviewTranscript()} disabled={!transcript.trim()}>
                    Review command
                  </button>
                )}
                <p className="voice-transcript" aria-live="polite" aria-atomic="true">
                  {transcript || 'Your words will appear here…'}
                </p>
              </form>
            ) : (
              <>
                <p className="voice-transcript" aria-live="polite" aria-atomic="true">
                  {transcript || 'Your words will appear here…'}
                </p>
                {phase === 'transcript' && (
                  <button type="button" className="btn primary" onClick={() => void reviewTranscript()}>
                    Review command
                  </button>
                )}
                {phase === 'listening' && error && (
                  <button type="button" className="btn primary" onClick={() => void beginListening()}>Retry listening</button>
                )}
              </>
            )}
          </div>
        )}

        {phase === 'result' && preview && (
          <div className="voice-result">
            <p className="voice-transcript">“{transcript}”</p>
            <article className="voice-preview-card" aria-label="Command preview">
              <h3 className="voice-preview-title">
                {preview.action.type === 'mode' && (
                  <span
                    className="voice-preview-mode-dot"
                    style={{ backgroundColor: MODE_COLORS[preview.action.mode.id] }}
                    aria-hidden="true"
                  />
                )}
                {preview.title}
              </h3>
              <ul>
                {preview.rows.map((row) => <li key={row}>{row}</li>)}
              </ul>
            </article>
            <div className="voice-actions">
              <button type="button" className="btn ghost" onClick={() => void beginListening()} disabled={busy}>Undo</button>
              <button type="button" className="btn primary" onClick={() => void applyPreview(preview)} disabled={busy}>
                {busy ? 'Starting…' : 'Start'}
              </button>
            </div>
          </div>
        )}

        {phase === 'unknown' && <UnknownVoiceCommand onRetry={() => void beginListening()} />}

        {phase === 'done' && (
          <div className="voice-done" role="status">
            <strong>Done</strong>
            <p>{preview ? actionSummary(preview) : 'Your command is complete.'}</p>
            <button type="button" className="btn primary" onClick={onClose}>Close</button>
          </div>
        )}

        {error && <p className="voice-error" role="alert">{error}</p>}
        <footer className="voice-sheet-footer">Say &quot;Aura stop&quot; anytime to end everything</footer>
      </section>
    </div>
  );
}
