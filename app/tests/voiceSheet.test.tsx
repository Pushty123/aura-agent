// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { get as getActions } from '../src/aura/actionLog';
import { getActiveMode, setFocusTier, setMode } from '../src/aura/auraBridge';
import { createIntentPreview } from '../src/aura/intentPreview';
import { DEFAULT_MODES } from '../src/aura/modes';
import { applyVoicePreview, UnknownVoiceCommand, VoiceSheet } from '../src/components/VoiceSheet';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let host: HTMLDivElement | undefined;
let root: Root | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 11, 12, 0));
});

afterEach(() => {
  if (root) act(() => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  vi.useRealTimers();
});

describe('voice sheet intent previews', () => {
  it('exposes an accessible modal focus loop and closes on Escape', async () => {
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    const onClose = vi.fn();

    await act(async () => {
      root!.render(createElement(VoiceSheet, {
        onClose,
        onRunCommand: vi.fn(async () => ({ ok: true, message: 'Done' })),
      }));
    });

    const dialog = host.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.getAttribute('aria-labelledby')).toBe('voice-sheet-title');

    const buttons = [...dialog!.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
    buttons[buttons.length - 1].focus();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    });
    expect(document.activeElement).toBe(buttons[0]);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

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
    const preview = createIntentPreview('Aura stop', new Date(2026, 11, 11, 12, 0), activeMode)!;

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
