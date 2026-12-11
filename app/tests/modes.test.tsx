// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { get as getActions } from '../src/aura/actionLog';
import { getActiveMode, setMode } from '../src/aura/auraBridge';
import { DEFAULT_MODES } from '../src/aura/modes';
import { db } from '../src/lib/db';
import { createVault, getRecord, lock } from '../src/lib/vault';
import { Modes } from '../src/screens/Modes';

let host: HTMLDivElement;
let root: Root;

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

vi.mock('../src/native/bridge', () => ({
  getAppUsage: vi.fn(),
  isNative: () => false,
}));

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function waitFor(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (condition()) return;
    await flush();
  }
  throw new Error('Timed out waiting for the UI action to finish.');
}

function findButton(name: string): HTMLButtonElement {
  const button = Array.from(host.querySelectorAll('button')).find((candidate) =>
    candidate.getAttribute('aria-label') === name || candidate.textContent?.trim() === name,
  );
  if (!button) throw new Error(`Could not find button "${name}".`);
  return button;
}

beforeEach(async () => {
  await db.meta.clear();
  await db.records.clear();
  await db.audit.clear();
  lock();
  await createVault('mode-tests-passphrase');
  const office = DEFAULT_MODES.find((mode) => mode.id === 'office')!;
  await setMode(office);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<Modes />);
  });
  await flush();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  lock();
});

describe('Life Modes', () => {
  it('renders six modes and marks the active mode on', () => {
    expect(host.querySelectorAll('.aura-mode-card-select')).toHaveLength(6);
    expect(host.textContent).toContain('Life Modes');
    expect(host.textContent).toContain('on · till');
  });

  it('opens the shared preview and Start changes the active mode', async () => {
    await act(async () => findButton('Busy mode: Focus, hard lock').click());
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain('Show before doing');
    await act(async () => findButton('Start').click());
    await waitFor(() => getActions().some((entry) => entry.detail === 'Mode changed to Busy' && entry.undo));
    expect(await getActiveMode()).toMatchObject({ id: 'busy' });
    expect(getActions().some((entry) => entry.detail === 'Mode changed to Busy' && entry.undo)).toBe(true);
  });

  it('traps focus in the show-before-doing dialog and closes it with Escape', async () => {
    await act(async () => findButton('Busy mode: Focus, hard lock').click());
    const dialog = host.querySelector<HTMLElement>('[role="dialog"][aria-labelledby="mode-preview-heading"]');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    const buttons = [...dialog!.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
    buttons[buttons.length - 1].focus();
    await act(async () => {
      buttons[buttons.length - 1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });
    expect(document.activeElement).toBe(buttons[0]);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(host.querySelector('[role="dialog"][aria-labelledby="mode-preview-heading"]')).toBeNull();
  });

  it('saves editor changes to the encrypted mode record', async () => {
    await act(async () => findButton('Edit Office mode').click());
    await flush();
    const tierThree = host.querySelector<HTMLInputElement>('input[aria-label="Focus tier 3 Lock"]');
    expect(tierThree).not.toBeNull();
    await act(async () => tierThree?.click());
    await act(async () => findButton('Save').click());
    await waitFor(() => getActions().some((entry) => entry.detail === 'Edited Office mode'));
    expect(await getRecord<typeof DEFAULT_MODES[number]>('aura-mode', 'office')).toMatchObject({ focusTier: 3 });
    expect(getActions().some((entry) => entry.detail === 'Edited Office mode')).toBe(true);
  });

  it('opens the selected focus tier preview and closes it with Escape', async () => {
    await act(async () => findButton('Edit Office mode').click());
    await waitFor(() => host.querySelector('input[aria-label="Focus tier 2 Wait (10s countdown)"]') !== null);
    await act(async () => host.querySelector<HTMLInputElement>('input[aria-label="Focus tier 2 Wait (10s countdown)"]')?.click());
    await act(async () => findButton('Preview').click());

    expect(host.querySelector('[role="dialog"][aria-labelledby="focus-preview-modal-title"]')?.textContent)
      .toContain('You wanted to focus until');
    await act(async () => {
      host.querySelector('[role="dialog"][aria-labelledby="focus-preview-modal-title"]')?.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    expect(host.querySelector('[role="dialog"][aria-labelledby="focus-preview-modal-title"]')).toBeNull();
    expect(host.querySelector('[role="dialog"][aria-labelledby="mode-editor-title"]')).not.toBeNull();
  });

  it('closes only the focus preview when its backdrop is clicked', async () => {
    await act(async () => findButton('Edit Office mode').click());
    await waitFor(() => host.querySelector('input[aria-label="Focus tier 2 Wait (10s countdown)"]') !== null);
    await act(async () => findButton('Preview').click());

    const backdrop = host.querySelector<HTMLElement>('.focus-preview-modal-backdrop');
    expect(backdrop).not.toBeNull();
    await act(async () => {
      backdrop!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(host.querySelector('[role="dialog"][aria-labelledby="focus-preview-modal-title"]')).toBeNull();
    expect(host.querySelector('[role="dialog"][aria-labelledby="mode-editor-title"]')).not.toBeNull();
  });

  it('traps focus in the focus overlay preview dialog', async () => {
    await act(async () => findButton('Edit Office mode').click());
    await waitFor(() => host.querySelector('input[aria-label="Focus tier 2 Wait (10s countdown)"]') !== null);
    await act(async () => host.querySelector<HTMLInputElement>('input[aria-label="Focus tier 2 Wait (10s countdown)"]')?.click());
    await act(async () => findButton('Preview').click());

    const dialog = host.querySelector<HTMLElement>('[role="dialog"][aria-labelledby="focus-preview-modal-title"]');
    const buttons = [...dialog!.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
    buttons[buttons.length - 1].focus();
    await act(async () => {
      buttons[buttons.length - 1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    });

    expect(document.activeElement).toBe(buttons[0]);
  });

  it('keeps payment apps protected and untoggleable', async () => {
    await act(async () => findButton('Edit Office mode').click());
    await waitFor(() => host.querySelector('input[aria-label="Lock Google Pay in Office mode"]') !== null);
    for (const app of ['Google Pay', 'PhonePe', 'Paytm', 'Bank app']) {
      const toggle = host.querySelector<HTMLInputElement>(`input[aria-label="Lock ${app} in Office mode"]`);
      expect(toggle).not.toBeNull();
      expect(toggle?.disabled).toBe(true);
      expect(host.textContent).toContain('Protected by The Wall');
    }
  });
});
