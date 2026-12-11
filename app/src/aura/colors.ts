import type { ContactTier, ModeId } from '../types';

export type BadgeTier = 'Bronze' | 'Silver' | 'Gold' | 'Diamond';

export function modeColor(id: ModeId): string {
  return `var(--ds-mode-${id})`;
}

export function tierColor(tier: ContactTier | BadgeTier): string {
  return `var(--ds-tier-${tier.toLowerCase()})`;
}
