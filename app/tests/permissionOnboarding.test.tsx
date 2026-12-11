// @vitest-environment jsdom
import { act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getAuraPermissionStatuses, shouldShowPermissionOnboarding } from '../src/aura/auraBridge';
import { PERMISSION_STEPS } from '../src/aura/permissionSteps';
import { db } from '../src/lib/db';
import { createVault, lock } from '../src/lib/vault';
import { PermissionOnboarding } from '../src/screens/PermissionOnboarding';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let host: HTMLDivElement;
let root: Root;

async function clickButton(label: string): Promise<void> {
  const button = Array.from(host.querySelectorAll('button')).find((candidate) =>
    candidate.textContent?.trim() === label,
  );
  if (!button) throw new Error(`Could not find button "${label}".`);
  await act(async () => {
    button.click();
  });
}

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
  throw new Error('Timed out waiting for the permission flow to update.');
}

function mount(node: React.ReactNode): void {
  root = createRoot(host);
  act(() => root.render(node));
}

function FirstRunHarness() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    void shouldShowPermissionOnboarding().then(setShow);
  }, []);
  return show
    ? <PermissionOnboarding onComplete={() => setShow(false)} />
    : <p>AURA is open</p>;
}

beforeEach(async () => {
  await db.meta.clear();
  await db.records.clear();
  await db.audit.clear();
  lock();
  await createVault('permission-tests-passphrase');
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(() => {
  act(() => root?.unmount());
  host.remove();
  lock();
});

describe('AURA permission onboarding', () => {
  it('keeps the requested permission step order and never mentions SMS or forbidden claims', () => {
    expect(PERMISSION_STEPS.map((step) => step.id)).toEqual([
      'microphone',
      'usage',
      'accessibility',
      'callScreening',
      'notifications',
      'dnd',
      'calendar',
      'postNotifications',
    ]);
    const copy = JSON.stringify(PERMISSION_STEPS).toLowerCase();
    expect(copy).not.toContain('sms');
    expect(copy).not.toContain('cannot be hacked');
    expect(copy).not.toContain('100% offline');
  });

  it('moves to the next permission when Not now is selected', async () => {
    mount(<PermissionOnboarding onComplete={() => undefined} />);
    await flush();
    expect(host.querySelector('h1')?.textContent).toBe('Microphone');

    await clickButton('Not now');

    await waitFor(() => host.querySelector('h1')?.textContent === 'Usage access');
    expect(host.querySelector('h1')?.textContent).toBe('Usage access');
    expect(await getAuraPermissionStatuses()).toMatchObject({ microphone: 'skipped' });
  });

  it('marks a web permission allowed and saves the result in the vault', async () => {
    mount(<PermissionOnboarding onComplete={() => undefined} />);
    await flush();

    await clickButton('Allow');

    await waitFor(() => host.querySelector('h1')?.textContent === 'Usage access');
    expect(await getAuraPermissionStatuses()).toMatchObject({ microphone: 'allowed' });
  });

  it('ends the steps with Skip all and lists skipped permissions', async () => {
    mount(<PermissionOnboarding onComplete={() => undefined} />);
    await flush();

    await clickButton('Skip all');

    await waitFor(() => host.querySelector('h1')?.textContent === "You're set");
    expect(host.querySelector('h1')?.textContent).toBe("You're set");
    expect(host.querySelectorAll('.aura-permission-summary li')).toHaveLength(8);
    expect((await getAuraPermissionStatuses()).postNotifications).toBe('skipped');
  });

  it('requires the Accessibility checkbox and the separate I agree action before Allow', async () => {
    mount(<PermissionOnboarding initialStep="accessibility" onComplete={() => undefined} />);
    await flush();
    const allow = Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Allow');
    const checkbox = host.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(allow?.disabled).toBe(true);
    expect(checkbox).not.toBeNull();

    await act(async () => {
      checkbox!.click();
      for (let index = 0; index < 8; index++) await Promise.resolve();
    });
    expect(allow?.disabled).toBe(true);

    await clickButton('I agree');
    expect(allow?.disabled).toBe(false);
  });

  it('does not show the flow again after the done flag is saved in the vault', async () => {
    mount(<FirstRunHarness />);
    await waitFor(() => host.querySelector('[role="dialog"]') !== null);
    await clickButton('Skip all');
    await waitFor(() => host.querySelector('h1')?.textContent === "You're set");
    await clickButton('Open AURA');
    await waitFor(() => host.textContent?.includes('AURA is open') ?? false);
    expect(await shouldShowPermissionOnboarding()).toBe(false);

    act(() => root.unmount());
    mount(<FirstRunHarness />);
    await flush();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(host.textContent).toContain('AURA is open');
  });

  it('closes the first-run dialog with Escape and saves completion', async () => {
    mount(<FirstRunHarness />);
    await waitFor(() => host.querySelector('[role="dialog"]') !== null);
    expect(host.querySelector('[role="dialog"]')?.getAttribute('aria-modal')).toBe('true');

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });

    await waitFor(() => host.querySelector('[role="dialog"]') === null);
    expect(await shouldShowPermissionOnboarding()).toBe(false);
  });
});
