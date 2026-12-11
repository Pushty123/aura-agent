import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Check, type LucideIcon } from 'lucide-react';
import {
  completePermissionOnboarding,
  getAuraPermissionStatuses,
  requestPermission,
  saveAuraPermissionStatus,
} from '../aura/auraBridge';
import {
  PERMISSION_STEPS,
  type AuraPermissionStatus,
  type AuraPermissionStatuses,
  type PermissionStepId,
} from '../aura/permissionSteps';

interface PermissionOnboardingProps {
  initialStep?: PermissionStepId;
  singleStep?: boolean;
  onComplete: () => void;
  onClose?: () => void;
}

/** BUILT: encrypted permission onboarding; Android prompts depend on AuraNative.requestPermission. */
export function PermissionOnboarding({
  initialStep,
  singleStep = false,
  onComplete,
  onClose,
}: PermissionOnboardingProps) {
  const [stepIndex, setStepIndex] = useState(() => {
    const index = PERMISSION_STEPS.findIndex((step) => step.id === initialStep);
    return index < 0 ? 0 : index;
  });
  const [statuses, setStatuses] = useState<AuraPermissionStatuses>({});
  const [stage, setStage] = useState<'steps' | 'complete'>('steps');
  const [accessibilityChecked, setAccessibilityChecked] = useState(false);
  const [disclosureAgreed, setDisclosureAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const closeRef = useRef(onClose);
  const busyRef = useRef(busy);
  closeRef.current = onClose;
  busyRef.current = busy;

  const step = PERMISSION_STEPS[stepIndex];
  const Icon: LucideIcon | undefined = step?.icon;
  const isAccessibility = step?.id === 'accessibility';
  const canAllow = !isAccessibility || (accessibilityChecked && disclosureAgreed);

  useEffect(() => {
    let active = true;
    void getAuraPermissionStatuses().then((saved) => {
      if (active) setStatuses(saved);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : 'Could not load saved permission choices.');
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (busyRef.current) return;
        if (singleStep) closeRef.current?.();
        else void finish();
        return;
      }
      if (event.key !== 'Tab') return;

      const dialog = dialogRef.current;
      const focusable = dialog?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (!dialog || !focusable?.length) {
        event.preventDefault();
        dialog?.focus();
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
      document.body.style.overflow = previousOverflow;
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [singleStep]);

  useEffect(() => {
    headingRef.current?.focus();
    setAccessibilityChecked(false);
    setDisclosureAgreed(false);
    setError('');
  }, [stepIndex, stage]);

  function continueWith(status: AuraPermissionStatus) {
    if (singleStep) {
      onClose?.();
      return;
    }
    setStatuses((current) => ({ ...current, [step.id]: status }));
    if (stepIndex === PERMISSION_STEPS.length - 1) setStage('complete');
    else setStepIndex((current) => current + 1);
  }

  async function allow() {
    if (!step || !canAllow || busy) return;
    setBusy(true);
    setError('');
    try {
      const status = await requestPermission(step.id);
      setStatuses((current) => ({ ...current, [step.id]: status }));
      if (singleStep) onClose?.();
      else if (stepIndex === PERMISSION_STEPS.length - 1) setStage('complete');
      else setStepIndex((current) => current + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not request this permission.');
    } finally {
      setBusy(false);
    }
  }

  async function notNow() {
    if (!step || busy) return;
    setBusy(true);
    setError('');
    try {
      await saveAuraPermissionStatus(step.id, 'skipped');
      continueWith('skipped');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save this choice.');
    } finally {
      setBusy(false);
    }
  }

  async function skipAll() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await getAuraPermissionStatuses();
      for (const item of PERMISSION_STEPS) {
        if (next[item.id] === 'allowed') continue;
        await saveAuraPermissionStatus(item.id, 'skipped');
        next[item.id] = 'skipped';
      }
      setStatuses(next);
      setStage('complete');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save your permission choices.');
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    setBusy(true);
    setError('');
    try {
      await completePermissionOnboarding();
      onComplete();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not finish permission setup.');
    } finally {
      setBusy(false);
    }
  }

  function goBack() {
    if (singleStep) {
      onClose?.();
    } else if (stage === 'complete') {
      setStage('steps');
      setStepIndex(PERMISSION_STEPS.length - 1);
    } else if (stepIndex > 0) {
      setStepIndex((current) => current - 1);
    }
  }

  return (
    <div className="aura-permission-backdrop">
      <section
        ref={dialogRef}
        className="aura-permission-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="permission-onboarding-title"
        aria-describedby={stage === 'steps' ? 'permission-onboarding-progress' : undefined}
        tabIndex={-1}
      >
        <header className="aura-permission-header">
          <button type="button" className="btn ghost" onClick={goBack} disabled={!singleStep && stage === 'steps' && stepIndex === 0} aria-label="Back">
            <ArrowLeft size={18} aria-hidden="true" />
            Back
          </button>
          <span className="onboard-brand">AURA</span>
          {!singleStep && stage === 'steps' && (
            <button type="button" className="btn ghost sm" onClick={() => void skipAll()} disabled={busy}>
              Skip all
            </button>
          )}
        </header>

        {stage === 'steps' && step && Icon ? (
          <>
            <div className="aura-permission-progress" id="permission-onboarding-progress">
              <span>Step {stepIndex + 1} of {PERMISSION_STEPS.length}</span>
              <ol aria-hidden="true">
                {PERMISSION_STEPS.map((item, index) => (
                  <li key={item.id} className={index === stepIndex ? 'current' : index < stepIndex ? 'visited' : ''} />
                ))}
              </ol>
            </div>
            <div className="aura-permission-content">
              <div className="aura-permission-icon aura-ring" aria-hidden="true">
                <Icon size={34} strokeWidth={1.7} />
              </div>
              <h1 id="permission-onboarding-title" ref={headingRef} tabIndex={-1}>{step.title}</h1>

              <section className="aura-permission-copy">
                <h2>WHY AURA NEEDS IT</h2>
                <p>{step.why}</p>
              </section>
              <section className={`aura-permission-copy${isAccessibility ? ' disclosure' : ''}`}>
                <h2>WHAT AURA WILL NEVER DO</h2>
                <p>{step.never}</p>
              </section>
              <section className="aura-permission-copy">
                <h2>HOW TO TURN IT OFF</h2>
                <p>{step.howToTurnOff}</p>
              </section>

              {isAccessibility && (
                <div className="aura-accessibility-consent">
                  <label>
                    <input
                      type="checkbox"
                      checked={accessibilityChecked}
                      disabled={busy}
                      onChange={(event) => {
                        setAccessibilityChecked(event.target.checked);
                        if (!event.target.checked) setDisclosureAgreed(false);
                      }}
                    />
                    <span>I understand how AURA uses Accessibility</span>
                  </label>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={!accessibilityChecked || disclosureAgreed || busy}
                    onClick={() => setDisclosureAgreed(true)}
                  >
                    I agree
                  </button>
                </div>
              )}
            </div>

            <footer className="aura-permission-actions">
              <button type="button" className="btn primary" onClick={() => void allow()} disabled={busy || !canAllow}>
                Allow
              </button>
              <button type="button" className="btn ghost" onClick={() => void notNow()} disabled={busy}>
                Not now
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="aura-permission-content aura-permission-complete">
              <div className="aura-permission-icon aura-ring" aria-hidden="true">
                <Check size={34} strokeWidth={1.7} />
              </div>
              <h1 id="permission-onboarding-title" ref={headingRef} tabIndex={-1}>You&apos;re set</h1>
              <p className="muted">You can change these choices anytime in Me → Permissions.</p>
              <ul className="aura-permission-summary" aria-label="Permission choices">
                {PERMISSION_STEPS.map((item) => {
                  const status = statuses[item.id];
                  return (
                    <li key={item.id}>
                      <span>{item.title}</span>
                      <span>{status === 'allowed' ? '✓ Allowed' : '– Skipped'}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
            <footer className="aura-permission-actions">
              <button type="button" className="btn primary" onClick={() => void finish()} disabled={busy}>
                Open AURA
              </button>
            </footer>
          </>
        )}

        {error && <p className="status-banner error aura-permission-error" role="alert">{error}</p>}
      </section>
    </div>
  );
}
