import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { get as getActions } from '../src/aura/actionLog';
import { getActiveMode, setFocusTier, setMode } from '../src/aura/auraBridge';
import { createIntentPreview } from '../src/aura/intentPreview';
import { DEFAULT_MODES } from '../src/aura/modes';
import { applyVoicePreview, UnknownVoiceCommand } from '../src/components/VoiceSheet';

describe('voice sheet intent previews', () => {
  it('previews study mode with the requested duration and exact change rows', () => {
    const now = new Date(2026, 11, 10, 9, 42);
    const preview = createIntentPreview('Aura, study mode for two hours', now);

    expect(preview).toMatchObject({
      title: 'BUSY MODE · UNTIL 11:42',
      rows: [
        'Instagram, YouTube – Hard lock',
        'Calls – Critical only',
        'Notifications – Batched',
      ],
      action: { type: 'mode', mode: { id: 'busy', until: '11:42' } },
    });
  });

  it('applies Aura stop to end the active mode and focus with undoable log entries', async () => {
    const busyMode = DEFAULT_MODES.find((mode) => mode.id === 'busy')!;
    await setMode(busyMode);
    await setFocusTier(busyMode.apps, busyMode.focusTier);
    const activeMode = await getActiveMode();
    const preview = createIntentPreview('Aura stop', new Date(), activeMode)!;

    expect(preview.immediate).toBeUndefined();
    expect(preview.rows).toEqual(['End the active mode', 'Unlock focused apps', 'Restore calls and notifications']);
    const applied = await applyVoicePreview(preview, activeMode, vi.fn());
    expect(await getActiveMode()).toMatchObject({ id: 'free', focusTier: 1, apps: [] });
    expect(applied.undoTokens).toHaveLength(2);
    expect(applied.summary).toBe('AURA stopped.');
  });

  it('applies the study mode preview when Start runs and creates undo tokens', async () => {
    const officeMode = DEFAULT_MODES.find((mode) => mode.id === 'office')!;
    await setMode(officeMode);
    await setFocusTier(officeMode.apps, officeMode.focusTier);
    const previousMode = await getActiveMode();
    const preview = createIntentPreview(
      'Aura, study mode for two hours',
      new Date(2026, 11, 10, 9, 42),
      previousMode,
    )!;
    const entriesBefore = new Set(getActions().map((entry) => entry.id));
    const applied = await applyVoicePreview(preview, previousMode, vi.fn());

    expect(await getActiveMode()).toMatchObject({
      id: 'busy',
      focusTier: 3,
      until: '11:42',
    });
    expect(applied.undoTokens).toHaveLength(2);
    expect(getActions().filter((entry) => !entriesBefore.has(entry.id)).every((entry) => entry.undo)).toBe(true);
    expect(applied.summary).toBe('Busy mode on until 11:42.');
  });

  it('shows the retry state for an unknown command', () => {
    expect(createIntentPreview('do something mysterious')).toBeNull();
    const html = renderToStaticMarkup(createElement(UnknownVoiceCommand, { onRetry: vi.fn() }));
    expect(html).toContain('Sorry, I didn&#x27;t get that');
    expect(html).toContain('>Try again</button>');
  });
});
