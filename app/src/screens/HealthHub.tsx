import { lazy, Suspense } from 'react';
import type { DayRecord } from '../types';

const Food = lazy(() => import('../pages/Food').then(({ Food: screen }) => ({ default: screen })));
const Exercise = lazy(() => import('../pages/Exercise').then(({ Exercise: screen }) => ({ default: screen })));
const Health = lazy(() => import('../pages/Health').then(({ Health: screen }) => ({ default: screen })));

export type HealthSection = 'Food' | 'Exercise' | 'Health';

const SECTIONS: HealthSection[] = ['Food', 'Exercise', 'Health'];

interface HealthHubProps {
  section: HealthSection;
  onSectionChange: (section: HealthSection) => void;
  days: DayRecord[];
}

/** BUILT: The existing Food, Exercise, and Health pages share one remembered hub. */
export function HealthHub({ section, onSectionChange, days }: HealthHubProps) {
  return (
    <section className="aura-workspace" aria-labelledby="aura-health-title">
      <header className="aura-workspace-heading">
        <p className="aura-eyebrow">YOUR WELLNESS</p>
        <h2 id="aura-health-title">Health</h2>
        <p className="muted">Food, exercise and health in one place</p>
      </header>

      <div className="aura-segmented-control" role="group" aria-label="Health sections">
        {SECTIONS.map((item) => (
          <button
            key={item}
            type="button"
            className={section === item ? 'active' : ''}
            aria-pressed={section === item}
            onClick={() => onSectionChange(item)}
          >
            {item}
          </button>
        ))}
      </div>

      <div className="aura-activity-panel" aria-live="polite">
        {section === 'Food' && (
          <Suspense fallback={<p className="muted" role="status">Loading food…</p>}>
            <Food />
          </Suspense>
        )}
        {section === 'Exercise' && (
          <Suspense fallback={<p className="muted" role="status">Loading exercise…</p>}>
            <Exercise />
          </Suspense>
        )}
        {section === 'Health' && (
          <Suspense fallback={<p className="muted" role="status">Loading health…</p>}>
            <Health days={days} />
          </Suspense>
        )}
      </div>
    </section>
  );
}
