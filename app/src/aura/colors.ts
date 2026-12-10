import type { ContactTier, ModeId } from '../types';

export function modeColor(id: ModeId): string {
  return `var(--ds-mode-${id})`;
}

export function tierColor(tier: ContactTier): string {
  return `var(--ds-tier-${tier})`;
}

export const MODE_COLORS: Record<ModeId, string> = {
  drive: modeColor('drive'),
  office: modeColor('office'),
  family: modeColor('family'),
  sleep: modeColor('sleep'),
  busy: modeColor('busy'),
  free: modeColor('free'),
};
