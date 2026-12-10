import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Activity } from '../src/screens/Activity';

describe('Activity', () => {
  it('renders the action, call, and notification activity sections', () => {
    const html = renderToStaticMarkup(<Activity />);

    expect(html).toContain('Activity');
    expect(html).toContain('AURA actions');
    expect(html).toContain('Calls today');
    expect(html).toContain('Notifications');
    expect(html).toContain('DEMO');
  });
});
