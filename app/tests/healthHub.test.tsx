// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SideMenu } from '../src/components/SideMenu';
import { AuraHome, auraHomeRoute } from '../src/screens/AuraHome';
import { HealthHub, type HealthSection } from '../src/screens/HealthHub';

vi.mock('../src/pages/Food', () => ({ Food: () => <div>Food page content</div> }));
vi.mock('../src/pages/Exercise', () => ({ Exercise: () => <div>Exercise page content</div> }));
vi.mock('../src/pages/Health', () => ({ Health: () => <div>Health page content</div> }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement;
let root: Root;

async function click(label: string): Promise<void> {
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
  if (!(button instanceof HTMLButtonElement)) throw new Error(`Could not find button "${label}".`);
  await act(async () => {
    button.click();
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Health hub', () => {
  it('switches between the Food, Exercise, and Health pages', async () => {
    function Harness() {
      const [section, setSection] = useState<HealthSection>('Food');
      return <HealthHub section={section} onSectionChange={setSection} days={[]} />;
    }

    await act(async () => root.render(<Harness />));
    expect(container.textContent).toContain('Food page content');

    await click('Exercise');
    expect(container.textContent).toContain('Exercise page content');
    expect(container.querySelector('button[aria-pressed="true"]')?.textContent).toBe('Exercise');

    await click('Health');
    expect(container.textContent).toContain('Health page content');
    expect(container.querySelector('button[aria-pressed="true"]')?.textContent).toBe('Health');
  });

  it('shows one Health entry in the Wellness menu and keeps the other entries', () => {
    const html = renderToStaticMarkup(
      <SideMenu
        open={false}
        onClose={vi.fn()}
        tab="aura-home"
        onNavigate={vi.fn()}
        theme="dark"
        onToggleTheme={vi.fn()}
        onLock={vi.fn()}
      />,
    );

    expect(html.match(/Health – Food, exercise and health/g)).toHaveLength(1);
    expect(html).not.toContain('Track · Food');
    expect(html).not.toContain('Track · Exercise');
    expect(html).not.toContain('Track · Health');
    for (const entry of [
      'Today',
      'Track · Check-in',
      'Track · Routine',
      'Report',
      'Goals',
      'Ask',
      'Life goals',
      'Bucket list',
      'App usage &amp; limits',
    ]) {
      expect(html).toContain(entry);
    }
  });

  it('opens the Health tab from the Home Health tile', async () => {
    const onNavigate = vi.fn();
    await act(async () => {
      root.render(
        <AuraHome
          days={[]}
          onOpenVoice={vi.fn()}
          onOpenBriefing={vi.fn()}
          onNavigate={onNavigate}
        />,
      );
    });

    const tile = container.querySelector<HTMLButtonElement>('.aura-home-tile-wide');
    expect(tile?.getAttribute('aria-label')).toContain('Health.');
    await act(async () => tile?.click());
    expect(onNavigate).toHaveBeenCalledWith('health');
    expect(auraHomeRoute('health')).toEqual({ tab: 'health-hub', section: 'Health' });
  });
});
