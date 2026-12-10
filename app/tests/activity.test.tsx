import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Activity } from '../src/screens/Activity';

describe('Activity', () => {
  it('renders the Calls, Digest, and Briefing sections', () => {
    const html = renderToStaticMarkup(<Activity />);

    expect(html).toContain('Activity');
    expect(html).toContain('Activity sections');
    expect(html).toContain('Calls');
    expect(html).toContain('Digest');
    expect(html).toContain('Briefing');
    expect(html).toContain('Calls today');
    expect(html).toContain('DEMO');
  });
});
