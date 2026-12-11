// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get as getActions } from '../src/aura/actionLog';
import { getCallLog } from '../src/aura/auraBridge';
import { Toast } from '../src/components/Toast';
import { today } from '../src/lib/dates';
import { Calls } from '../src/screens/Calls';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement;
let root: Root;

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
}

function buttonByLabel(label: string): HTMLButtonElement {
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent?.trim() === label);
  if (!(button instanceof HTMLButtonElement)) throw new Error(`Could not find button "${label}".`);
  return button;
}

async function click(button: HTMLButtonElement): Promise<void> {
  await act(async () => {
    button.click();
    for (let i = 0; i < 8; i++) await Promise.resolve();
  });
}

describe('Calls screen', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 11, 12, 0));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(<><Calls /><Toast /></>);
      for (let i = 0; i < 8; i++) await Promise.resolve();
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  it('computes the rang, silenced, and blocked counters from today’s call log', async () => {
    const calls = await getCallLog(today());
    const expected = [
      ['rang', calls.filter((call) => call.outcome === 'rang').length],
      ['silenced', calls.filter((call) => call.outcome === 'silenced').length],
      ['blocked', calls.filter((call) => call.outcome === 'blocked').length],
    ];

    expect([...container.querySelectorAll('.aura-call-counter')].map((tile) => tile.textContent?.trim()))
      .toEqual(expected.map(([label, count]) => `${count}${label}`));
  });

  it('masks spam numbers in the contacts list', () => {
    expect(container.textContent).toContain('+91 98•• spam');
    expect(container.textContent).not.toContain('+1 555 0199');
  });

  it('changes Rahul to Block, logs the undoable action, and Undo restores Inform', async () => {
    const rahul = container.querySelector<HTMLButtonElement>('[aria-label="Edit Rahul, Inform"]');
    expect(rahul).not.toBeNull();
    await click(rahul!);

    const dialog = container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const blockOption = [...dialog!.querySelectorAll('button')].find((button) => button.textContent?.includes('Rejected silently'));
    expect(blockOption).toBeDefined();
    await click(blockOption as HTMLButtonElement);
    await click(buttonByLabel('Save'));
    await flush();

    expect(container.querySelector('[aria-label="Edit Rahul, Block"]')).not.toBeNull();
    const blockAction = getActions().find((entry) => entry.detail === 'Set Rahul to Block');
    expect(blockAction?.undo?.token).toBeTruthy();

    await click(buttonByLabel('Undo'));
    await flush();

    expect(container.querySelector('[aria-label="Edit Rahul, Inform"]')).not.toBeNull();
  });

  it('gives the contact settings dialog an accessible modal focus loop and Escape close', async () => {
    await click(container.querySelector<HTMLButtonElement>('[aria-label="Edit Rahul, Inform"]')!);

    const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.getAttribute('aria-labelledby')).toBe('aura-contact-sheet-title');

    const buttons = [...dialog!.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
    buttons[buttons.length - 1].focus();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    });
    expect(document.activeElement).toBe(buttons[0]);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(container.querySelector('[role="dialog"]')).toBeNull();
  });

  it('filters contacts by tier', async () => {
    await click(buttonByLabel('Auto'));

    expect(container.querySelector('[aria-label="Edit Delivery, Auto"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Edit Rahul, Inform"]')).toBeNull();
    expect(container.textContent).toContain('W2');
  });
});
