import { useEffect, useState } from 'react';
import { loadLimits } from '../apps/appUsage';
import { clearAuraNotifications, pushAppLimits, setPhoneStepsEnabled } from '../native/bridge';
import { getPermissions, PERMISSIONS, setPermission, type Permissions, type PermissionKey } from '../lib/permissions';
import { getAuraPermissionStatuses } from '../aura/auraBridge';
import { PERMISSION_STEPS, type AuraPermissionStatuses, type PermissionStepId } from '../aura/permissionSteps';
import { applyReminders, loadReminders } from '../reminders/reminders';
import { PhoneControl } from '../components/PhoneControl';
import { PermissionOnboarding } from '../screens/PermissionOnboarding';

export function PermissionsPage({ onChanged }: { onChanged: () => Promise<void> }) {
  const [permissions, setPermissions] = useState<Permissions | null>(null);
  const [auraStatuses, setAuraStatuses] = useState<AuraPermissionStatuses>({});
  const [reviewStep, setReviewStep] = useState<PermissionStepId | null>(null);
  const [busy, setBusy] = useState<PermissionKey | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [saved, savedAuraStatuses] = await Promise.all([getPermissions(), getAuraPermissionStatuses()]);
        setPermissions(saved);
        setAuraStatuses(savedAuraStatuses);
        if (!saved.notifications) await clearAuraNotifications();
        await setPhoneStepsEnabled(saved.steps);
        await pushAppLimits(saved.usage && saved.notifications ? await loadLimits() : []);
      } catch (error) {
        setStatus({ ok: false, text: error instanceof Error ? error.message : 'Could not load saved permissions.' });
      }
    })();
  }, []);

  async function change(permission: PermissionKey, enabled: boolean) {
    setBusy(permission);
    setStatus(null);
    try {
      await setPermission(permission, enabled);
      const saved = await getPermissions();
      setPermissions(saved);
      await onChanged();
      if (permission === 'notifications') {
        if (enabled) {
          const result = await applyReminders(await loadReminders());
          if (!result.ok) {
            setStatus({ ok: false, text: result.message });
            return;
          }
        } else {
          await clearAuraNotifications();
        }
      }
      if (permission === 'steps') await setPhoneStepsEnabled(enabled);
      if (permission === 'usage')
        await pushAppLimits(enabled && saved.notifications ? await loadLimits() : []);
      setStatus({ ok: true, text: `${PERMISSIONS.find((item) => item.id === permission)?.label} ${enabled ? 'enabled' : 'disabled'}.` });
    } catch (error) {
      try {
        setPermissions(await getPermissions());
        await onChanged();
      } catch (refreshError) {
        const detail = refreshError instanceof Error ? refreshError.message : 'Could not refresh the saved permission state.';
        setStatus({ ok: false, text: `${error instanceof Error ? error.message : 'Could not save this permission.'} ${detail}` });
        return;
      }
      setStatus({ ok: false, text: error instanceof Error ? error.message : 'Could not save this permission.' });
    } finally {
      setBusy(null);
    }
  }

  const RECOMMENDED: PermissionKey[] = ['notifications', 'steps', 'sleep', 'usage', 'heartRate', 'microphone', 'camera', 'healthRecords'];
  const missing = permissions ? RECOMMENDED.filter((id) => !permissions[id]) : [];

  async function allowRecommended() {
    for (const id of missing) await change(id, true);
    setStatus({ ok: true, text: 'Recommended controls enabled. Android may still ask you to confirm some of them.' });
  }

  async function closeReview() {
    setReviewStep(null);
    try {
      setAuraStatuses(await getAuraPermissionStatuses());
    } catch (error) {
      setStatus({ ok: false, text: error instanceof Error ? error.message : 'Could not refresh AURA phone controls.' });
    }
  }

  return (
    <section className="stack-lg">
      <article className="card stack-sm">
        <h2 style={{ margin: 0 }}>Permissions</h2>
        <p className="small muted" style={{ margin: 0 }}>
          These AURA controls are saved encrypted in your vault. They are separate from Android&apos;s own permission prompts.
          Turning a control off stops AURA from using that source.
        </p>
      </article>

      <article className="card stack-sm">
        <h3 style={{ margin: 0 }}>AURA phone controls</h3>
        <p className="small muted" style={{ margin: 0 }}>
          Optional Android access used by AURA features. Review what each control does before allowing it.
        </p>
        <div className="aura-phone-control-list" role="list" aria-label="AURA phone controls">
          {PERMISSION_STEPS.map(({ id, title, icon: Icon }) => {
            const savedStatus = auraStatuses[id];
            const statusLabel = savedStatus === 'allowed' ? 'Allowed' : savedStatus === 'skipped' ? 'Skipped' : 'Not asked';
            return (
              <div className="aura-phone-control-row" key={id} role="listitem">
                <Icon size={18} aria-hidden="true" />
                <strong>{title}</strong>
                <span className="xs muted">{statusLabel}</span>
                <button type="button" className="btn ghost sm" onClick={() => setReviewStep(id)}>Review</button>
              </div>
            );
          })}
        </div>
      </article>

      {missing.length > 0 && (
        <button type="button" className="btn primary" disabled={busy !== null} onClick={() => void allowRecommended()}>
          Allow recommended ({missing.length})
        </button>
      )}

      <div className="card stack-sm">
        {permissions ? PERMISSIONS.map(({ id, label, description }) => (
          <label key={id} className="toggle-row">
            <input
              type="checkbox"
              checked={permissions[id]}
              disabled={busy !== null}
              onChange={(event) => void change(id, event.target.checked)}
            />
            <span>
                <strong className="small">{label}</strong>
              <br />
              <span className="xs muted">{description}</span>
            </span>
          </label>
        )) : <p className="small muted">Loading permissions…</p>}
      </div>

      {status && <div className={`status-banner ${status.ok ? 'ok' : 'error'}`} role={status.ok ? 'status' : 'alert'}>{status.text}</div>}

      <PhoneControl />

      <p className="xs muted">
        Enabling an AURA control does not bypass Android&apos;s permission dialog. Location and family sharing are not accessed automatically.
      </p>
      {reviewStep && (
        <PermissionOnboarding
          initialStep={reviewStep}
          singleStep
          onComplete={() => void closeReview()}
          onClose={() => void closeReview()}
        />
      )}
    </section>
  );
}
