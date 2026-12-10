import { describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createIntentPreview } from '../src/aura/intentPreview';
import { DEFAULT_MODES } from '../src/aura/modes';
import { UnknownVoiceCommand } from '../src/components/VoiceSheet';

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

  it('marks Aura stop as immediate and previews ending active focus', () => {
    const activeMode = DEFAULT_MODES.find((mode) => mode.id === 'busy')!;
    const preview = createIntentPreview('Aura stop', new Date(), activeMode);

    expect(preview).toMatchObject({
      immediate: true,
      action: { type: 'stop' },
      rows: ['End the active mode', 'Unlock focused apps', 'Restore calls and notifications'],
    });
  });

  it('shows the retry state for an unknown command', () => {
    expect(createIntentPreview('do something mysterious')).toBeNull();
    const html = renderToStaticMarkup(createElement(UnknownVoiceCommand, { onRetry: vi.fn() }));
    expect(html).toContain('Sorry, I didn&#x27;t get that.');
    expect(html).toContain('>Retry</button>');
  });
});
