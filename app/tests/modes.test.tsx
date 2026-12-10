import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { Modes } from '../src/screens/Modes';

describe('Modes', () => {
  it('shows all available life modes and marks the active mode', () => {
    const html = renderToStaticMarkup(<Modes />);

    expect(html).toContain('Life modes');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Drive');
    expect(html).toContain('Office');
    expect(html).toContain('Family');
    expect(html).toContain('Sleep');
    expect(html).toContain('Busy');
    expect(html).toContain('Free');
    expect(html).toContain('DEMO');
  });
});
