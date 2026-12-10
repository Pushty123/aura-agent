import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { PrivacyCenter } from '../src/screens/PrivacyCenter';

describe('PrivacyCenter', () => {
  it('explains local encryption and exposes privacy controls', () => {
    const html = renderToStaticMarkup(<PrivacyCenter onNavigate={vi.fn()} />);

    expect(html).toContain('Privacy center');
    expect(html).toContain('Encrypted on your phone');
    expect(html).toContain('Open data controls');
    expect(html).toContain('Review permissions');
  });
});
