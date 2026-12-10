import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Capacitor } from '@capacitor/core';
import { Mic, X } from 'lucide-react';
import { get as getActions, undo } from '../aura/actionLog';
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
import { toastWithAction } from './Toast';

export const UNKNOWN_VOICE_MESSAGE = "Sorry, I didn't get that.";
export const VOICE_RETRY_LABEL = 'Retry';

type Phase = 'idle' | 'listening' | 'transcript' | 'result' | 'unknown' | 'done';

function closeOnEscape(event: KeyboardEvent, onClose: () => void): void {
  if (event.key === 'Escape') onClose();
}

function isStopCommand(transcript: string): boolean {
  return /^(?:aura[\s,:-]+)?stop(?:\s+everything)?[.!?]*$/i.test(transcript.trim());
}

export function UnknownVoiceCommand({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="voice-unknown" role="alert">
      <p>{UNKNOWN_VOICE_MESSAGE}</p>
      <button type="button" className="btn primary" onClick={onRetry}>{VOICE_RETRY_LABEL}</button>
    </div>
  );
}

function actionSummary(preview: IntentPreview): string {
  return preview.action.type === 'mode'
    ? `${preview.action.mode.name} mode started.`
    : preview.action.type === 'stop'
      ? 'AURA stopped.'
      : preview.action.type === 'lock-app'
        ? `${preview.action.label} locked.`
        : preview.action.type === 'unlock-app'
          ? `${preview.action.label} unlocked.`
          : preview.confirmation;
}

/** DEMO: mode and focus changes use the in-memory web bridge until Android enforces them. */
export function VoiceSheet({
  onClose,
  onRunCommand,
}: {
  onClose: () => void;
  onRunCommand: (command: ParsedCommand) => Promise<{ ok: boolean; message: string }>;
}) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [transcript, setTranscript] = useState('');
  const [preview, setPreview] = useState<IntentPreview | null>(null);
  const [previousMode, setPreviousMode] = useState<ModeConfig | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const webFallback = !Capacitor.isNativePlatform();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => closeOnEscape(event, onClose);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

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
      return;
    }
    try {
      const result = await listen();
      if (!result.trim()) {
        setError('I did not hear anything. Try again or type a command.');
        return;
      }
      setTranscript(result);
      if (isStopCommand(result)) void reviewTranscript(result);
      else setPhase('transcript');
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
      if (nextPreview.immediate) {
        await applyPreview(nextPreview, currentMode, false);
        return;
      }
      setPhase('result');
      void speak(nextPreview.confirmation).catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : 'Could not speak the confirmation.');
      });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not prepare that command.');
    }
  }

  async function applyPreview(
    nextPreview: IntentPreview,
    previousMode?: ModeConfig,
    showUndo = true,
  ) {
    setBusy(true);
    setError('');
    const before = new Set(getActions().map((entry) => entry.id));
    try {
      if (nextPreview.action.type === 'mode') {
        const mode = nextPreview.action.mode;
        await setMode(mode);
        await setFocusTier(mode.apps, mode.focusTier, mode.until);
      } else if (nextPreview.action.type === 'stop') {
        const freeMode = DEFAULT_MODES.find((mode) => mode.id === 'free')!;
        await setMode(freeMode);
        await setFocusTier([], freeMode.focusTier);
      } else if (nextPreview.action.type === 'lock-app' || nextPreview.action.type === 'unlock-app') {
        const activeMode = previousMode ?? await getActiveMode();
        const appSet = new Set(activeMode.apps);
        if (nextPreview.action.type === 'lock-app') appSet.add(nextPreview.action.app);
        else appSet.delete(nextPreview.action.app);
        const apps = [...appSet];
        const focusTier: ModeConfig['focusTier'] = apps.length ? 3 : 1;
        const mode = { ...activeMode, apps, focusTier };
        await setMode(mode);
        await setFocusTier(apps, mode.focusTier, mode.until);
      } else if (nextPreview.action.type === 'briefing') {
        await speak(nextPreview.confirmation);
      } else {
        const result = await onRunCommand(nextPreview.action.command);
        if (!result.ok) throw new Error(result.message);
      }

      const created = getActions().filter((entry) => !before.has(entry.id));
      const tokens = created.flatMap((entry) => entry.undo ? [entry.undo.token] : []);
      if (showUndo && tokens.length && previousMode) {
        toastWithAction(actionSummary(nextPreview), 'Undo', async () => {
          await setMode(previousMode);
          await setFocusTier(previousMode.apps, previousMode.focusTier, previousMode.until);
          for (const token of tokens) await undo(token);
        });
      }
      setPhase('done');
      void speak(actionSummary(nextPreview)).catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : 'Could not speak the confirmation.');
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
                  aria-label="Live transcript"
                  placeholder="Type what you want to say…"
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
              </form>
            ) : (
              <>
                <p className="voice-transcript" aria-live="polite">{transcript || 'Your words will appear here…'}</p>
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
              <h3>{preview.title}</h3>
              <ul>
                {preview.rows.map((row) => <li key={row}>{row}</li>)}
              </ul>
            </article>
            <div className="voice-actions">
              <button type="button" className="btn ghost" onClick={() => void beginListening()} disabled={busy}>Undo</button>
              <button type="button" className="btn primary" onClick={() => void applyPreview(preview, previousMode ?? undefined)} disabled={busy}>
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
