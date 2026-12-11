// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get as getActions } from '../src/aura/actionLog';
import { Design } from '../src/pages/Design';
import { FocusOverlayPreview } from '../src/components/FocusOverlayPreview';

let host: HTMLDivElement;
let root: Root;

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('Focus overlay preview', () => {
  it('renders the tier 1 nudge and dismisses it with OK', async () => {
    await act(async () => {
      root.render(<FocusOverlayPreview tier={1} appName="Instagram" focusEndTime="12:00" />);
    });

    expect(host.textContent).toContain("You're in Busy mode until 12:00.");
    expect(host.textContent).toContain('Instagram');
    await act(async () => {
      Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'OK')?.click();
    });
    expect(host.querySelector('[role="group"]')).toBeNull();
  });

  it('enables Open anyway only after the tier 2 countdown reaches zero', async () => {
    vi.useFakeTimers();
    await act(async () => {
      root.render(<FocusOverlayPreview tier={2} appName="Instagram" focusEndTime="12:00" />);
    });

    const openButton = () => Array.from(host.querySelectorAll('button'))
      .find((button) => button.textContent?.startsWith('Open anyway')) as HTMLButtonElement;
    expect(host.querySelector('.focus-overlay-countdown')?.textContent).toBe('10');
    expect(openButton().disabled).toBe(true);
    expect(openButton().textContent).toBe('Open anyway in 10s');

    for (let second = 0; second < 10; second++) {
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
    }

    expect(host.querySelector('.focus-overlay-countdown')?.textContent).toBe('0');
    expect(openButton().disabled).toBe(false);
    expect(openButton().textContent).toBe('Open anyway');
  });

  it('keeps tier 3 locked and tier 4 disabled with no open action', async () => {
    await act(async () => {
      root.render(<FocusOverlayPreview tier={3} appName="Instagram" focusEndTime="12:00" />);
    });
    expect(host.textContent).toContain('Instagram is locked until 12:00.');
    expect(host.textContent).toContain('Ends at 12:00');
    expect(Array.from(host.querySelectorAll('button')).map((button) => button.textContent)).toEqual(['Go back']);

    await act(async () => {
      root.render(<FocusOverlayPreview tier={4} appName="Instagram" focusEndTime="12:00" />);
    });
    const buttons = Array.from(host.querySelectorAll('button'));
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).toBe('Go back');
    expect(buttons[0].disabled).toBe(true);
    expect(host.textContent).not.toContain('Open anyway');
  });

  it('restarts the tier 2 countdown from the Design page control', async () => {
    vi.useFakeTimers();
    await act(async () => {
      root.render(<Design theme="dark" onToggleTheme={vi.fn()} />);
    });
    await act(async () => {
      Array.from(host.querySelectorAll('button')).find((button) => button.textContent === '2 Wait')?.click();
    });
    for (let second = 0; second < 3; second++) {
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
    }
    expect(host.querySelector('.focus-overlay-countdown')?.textContent).toBe('7');
    await act(async () => {
      Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Restart countdown')?.click();
    });
    expect(host.querySelector('.focus-overlay-countdown')?.textContent).toBe('10');
  });

  it('shows tier 4 as a selectable Design preview and logs the simulated action', async () => {
    await act(async () => {
      root.render(<Design theme="dark" onToggleTheme={vi.fn()} />);
    });

    const deepTierButton = Array.from(host.querySelectorAll('button'))
      .find((button) => button.textContent?.includes('4 Deep'));
    await act(async () => deepTierButton?.click());
    expect(host.textContent).toContain('Coming in Work 2: every app except calls from Critical contacts');
    expect(host.textContent).toContain('Say "Aura stop" to end focus.');

    await act(async () => {
      Array.from(host.querySelectorAll('button')).find((button) => button.textContent === 'Simulate focus event')?.click();
      await Promise.resolve();
    });
    expect(getActions()).toContainEqual(expect.objectContaining({
      kind: 'focus.override',
      detail: 'Opened Instagram anyway',
    }));
  });
});
