import { describe, expect, it } from 'vitest';
import { modeColor, tierColor } from '../src/aura/colors';

describe('AURA colors', () => {
  it('maps each mode to its theme-aware design token', () => {
    expect(modeColor('drive')).toBe('var(--ds-mode-drive)');
    expect(modeColor('office')).toBe('var(--ds-mode-office)');
    expect(modeColor('family')).toBe('var(--ds-mode-family)');
    expect(modeColor('sleep')).toBe('var(--ds-mode-sleep)');
    expect(modeColor('busy')).toBe('var(--ds-mode-busy)');
    expect(modeColor('free')).toBe('var(--ds-mode-free)');
  });

  it('maps each contact tier to its theme-aware design token', () => {
    expect(tierColor('critical')).toBe('var(--ds-tier-critical)');
    expect(tierColor('inform')).toBe('var(--ds-tier-inform)');
    expect(tierColor('auto')).toBe('var(--ds-tier-auto)');
    expect(tierColor('block')).toBe('var(--ds-tier-block)');
  });

  it('maps badge tiers to their theme-aware design tokens', () => {
    expect(tierColor('Bronze')).toBe('var(--ds-tier-bronze)');
    expect(tierColor('Silver')).toBe('var(--ds-tier-silver)');
    expect(tierColor('Gold')).toBe('var(--ds-tier-gold)');
    expect(tierColor('Diamond')).toBe('var(--ds-tier-diamond)');
  });
});
