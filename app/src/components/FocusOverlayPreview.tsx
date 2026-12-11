import { useEffect, useState } from 'react';
import type { FocusTier } from '../types';
import './focus-overlay-preview.css';

/** DEMO: visual-only preview; it does not block or open apps. */
export function FocusOverlayPreview({
  tier,
  appName,
  focusEndTime,
  modeName = 'Busy',
  onDismiss,
  onOpenAnyway,
}: {
  tier: FocusTier;
  appName: string;
  focusEndTime: string;
  modeName?: string;
  onDismiss?: () => void;
  onOpenAnyway?: () => void;
}) {
  const [countdown, setCountdown] = useState(10);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (tier !== 2) {
      setCountdown(10);
      return;
    }
    if (countdown === 0) return;

    const timer = window.setTimeout(() => setCountdown((current) => Math.max(0, current - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [countdown, tier]);

  function dismiss() {
    setDismissed(true);
    onDismiss?.();
  }

  if (dismissed) {
    return <div className="focus-overlay focus-overlay-dismissed" aria-hidden="true" />;
  }

  return (
    <div className="focus-overlay" role="group" aria-label={`Focus overlay preview, tier ${tier}`}>
      <div className="focus-overlay-glow" aria-hidden="true" />
      <article className="focus-overlay-card">
        <div className="focus-overlay-app">
          <span className="focus-overlay-app-icon" aria-hidden="true">{appName.trim().charAt(0).toUpperCase()}</span>
          <span className="focus-overlay-app-name">{appName}</span>
        </div>

        {tier === 1 && (
          <>
            <p className="focus-overlay-message">You're in {modeName} mode until {focusEndTime}.</p>
            <button type="button" className="focus-overlay-button primary" onClick={dismiss}>OK</button>
          </>
        )}

        {tier === 2 && (
          <>
            <p className="focus-overlay-message">You wanted to focus until {focusEndTime}. Still want to open it?</p>
            <div className="focus-overlay-countdown" aria-live="polite" aria-label={`${countdown} seconds remaining`}>
              {countdown}
            </div>
            <button type="button" className="focus-overlay-button primary" onClick={dismiss}>Go back to work</button>
            <button
              type="button"
              className="focus-overlay-button secondary"
              disabled={countdown > 0}
              onClick={() => {
                if (countdown === 0) {
                  onOpenAnyway?.();
                  dismiss();
                }
              }}
            >
              {countdown > 0 ? `Open anyway in ${countdown}s` : 'Open anyway'}
            </button>
          </>
        )}

        {tier === 3 && (
          <>
            <p className="focus-overlay-message">{appName} is locked until {focusEndTime}.</p>
            <button type="button" className="focus-overlay-button primary" onClick={dismiss}>Go back</button>
            <p className="focus-overlay-note">Ends at {focusEndTime}</p>
          </>
        )}

        {tier === 4 && (
          <>
            <h2 className="focus-overlay-title">Deep Focus</h2>
            <p className="focus-overlay-message">
              Coming in Work 2: every app except calls from Critical contacts is locked until {focusEndTime}. It can only be ended early with a 30-second wait.
            </p>
            <button type="button" className="focus-overlay-button primary" disabled>Go back</button>
            <p className="focus-overlay-note">Say "Aura stop" to end focus.</p>
          </>
        )}
      </article>
    </div>
  );
}
