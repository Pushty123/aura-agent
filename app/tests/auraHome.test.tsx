import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuraHome } from '../src/screens/AuraHome';

describe('AuraHome', () => {
  it('renders the current mode chip and all four status tiles', () => {
    const html = renderToStaticMarkup(
      <AuraHome
        onOpenVoice={vi.fn()}
        onOpenBriefing={vi.fn()}
        onNavigate={vi.fn()}
      />,
    );

    expect(html).toContain('Current mode: Office mode, until 5 PM');
    expect(html).toContain('background-color:var(--ds-mode-office)');
    expect(html).toContain('Focus. Tier 2 · 3 apps locked.');
    expect(html).toContain('Calls. 4 held · Mom gets through.');
    expect(html).toContain('Notifications. 14 · batched till 12.');
    expect(html).toContain('Privacy. 0 B sent today.');
  });
});
