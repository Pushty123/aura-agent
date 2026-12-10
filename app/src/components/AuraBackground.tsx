import { useEffect, useState, type CSSProperties } from 'react';
import { getActiveMode } from '../aura/auraBridge';
import { subscribe } from '../aura/actionLog';
import { MODE_COLORS } from '../aura/colors';
import type { ModeId } from '../types';

export function AuraBackground() {
  const [modeId, setModeId] = useState<ModeId>('office');

  useEffect(() => {
    let active = true;
    const refreshMode = async () => {
      try {
        const mode = await getActiveMode();
        if (active) setModeId(mode.id);
      } catch (error) {
        console.error('Unable to load the active mode for the background.', error);
      }
    };

    void refreshMode();
    const unsubscribe = subscribe(() => void refreshMode());
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return (
    <div
      className="aura-background"
      style={{ '--aura-mode-color': MODE_COLORS[modeId] } as CSSProperties}
      aria-hidden="true"
    >
      <span className="aura-background__glow aura-background__glow--top" />
      <span className="aura-background__glow aura-background__glow--right" />
      <span className="aura-background__glow aura-background__glow--bottom" />
      <span className="aura-background__grain" />
      <span className="aura-background__vignette" />
    </div>
  );
}
