import { LockKeyhole, ShieldCheck } from 'lucide-react';
import type { AppTab } from '../components/AppShell';

interface PrivacyCenterProps {
  onNavigate: (tab: AppTab) => void;
}

export function PrivacyCenter({ onNavigate }: PrivacyCenterProps) {
  return (
    <section className="aura-workspace" aria-labelledby="aura-privacy-title">
      <header className="aura-workspace-heading">
        <p className="aura-eyebrow">YOUR DATA, YOUR CHOICE</p>
        <h2 id="aura-privacy-title">Privacy center</h2>
        <p className="muted">See where your data lives and manage device access.</p>
      </header>

      <div className="aura-privacy-grid">
        <article className="card aura-privacy-card">
          <LockKeyhole size={22} aria-hidden="true" />
          <h3>Encrypted on your phone</h3>
          <p>Your personal wellness records are encrypted on this device. AURA does not send them anywhere unless you choose an optional service.</p>
        </article>
        <article className="card aura-privacy-card">
          <ShieldCheck size={22} aria-hidden="true" />
          <h3>Sharing stays optional</h3>
          <p>AI and backup features are optional. Review what leaves the device before enabling a connected feature.</p>
        </article>
      </div>

      <div className="aura-privacy-actions">
        <button type="button" className="btn primary" onClick={() => onNavigate('vault')}>Open data controls</button>
        <button type="button" className="btn ghost" onClick={() => onNavigate('permissions')}>Review permissions</button>
      </div>
    </section>
  );
}
