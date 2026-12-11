// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fixtures = vi.hoisted(() => ({
  ledgerEntries: [] as Array<{ ts: number; host: string; method: string; bytesOut: number; label: string }>,
  ledgerListeners: new Set<() => void>(),
  actionEntries: [] as Array<{
    id: string;
    at: string;
    kind: string;
    detail: string;
    undo?: { label: string; token: string };
  }>,
  actionListeners: new Set<() => void>(),
  auditRows: [] as Array<{ id: number; ts: number; action: string; detail: string; prev: string; hash: string }>,
  auditVerified: true,
  restoreAction: vi.fn(async () => true),
}));

vi.mock('../src/lib/ledger', () => ({
  getLedger: () => fixtures.ledgerEntries,
  ledgerTotals: (source = fixtures.ledgerEntries) => ({
    requests: source.length,
    bytesOut: source.reduce((total, entry) => total + entry.bytesOut, 0),
  }),
  subscribeLedger: (listener: () => void) => {
    fixtures.ledgerListeners.add(listener);
    return () => fixtures.ledgerListeners.delete(listener);
  },
}));

vi.mock('../src/aura/actionLog', () => ({
  get: () => [...fixtures.actionEntries],
  loadEntries: async () => [...fixtures.actionEntries],
  subscribe: (listener: () => void) => {
    fixtures.actionListeners.add(listener);
    return () => fixtures.actionListeners.delete(listener);
  },
  undo: async (token: string) => {
    const index = fixtures.actionEntries.findIndex((entry) => entry.undo?.token === token);
    if (index < 0) return undefined;
    const [entry] = fixtures.actionEntries.splice(index, 1);
    fixtures.actionListeners.forEach((listener) => listener());
    return entry;
  },
}));

vi.mock('../src/aura/auraBridge', () => ({
  restoreAction: fixtures.restoreAction,
}));

vi.mock('../src/lib/vault', () => ({
  getAudit: async () => [...fixtures.auditRows],
  verifyAudit: async () => fixtures.auditVerified,
}));

import { Toast } from '../src/components/Toast';
import { PrivacyCenter } from '../src/screens/PrivacyCenter';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let host: HTMLDivElement;
let root: Root;

async function flush(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 8; index++) await Promise.resolve();
  });
}

async function clickButton(label: string): Promise<void> {
  const button = [...host.querySelectorAll('button')].find((item) =>
    item.textContent?.trim() === label || item.getAttribute('aria-label') === label,
  );
  if (!(button instanceof HTMLButtonElement)) throw new Error(`Could not find button "${label}".`);
  await act(async () => {
    button.click();
    await flush();
  });
}

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : [path];
  });
}

describe('PrivacyCenter', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 11, 12, 0));
    fixtures.ledgerEntries.length = 0;
    fixtures.ledgerListeners.clear();
    fixtures.actionEntries.length = 0;
    fixtures.actionListeners.clear();
    fixtures.auditRows.length = 0;
    fixtures.auditVerified = true;
    fixtures.restoreAction.mockClear();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root.render(<><PrivacyCenter onNavigate={vi.fn()} /><Toast /></>);
      await flush();
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  it('shows an empty-today hero and updates to the total for today only', async () => {
    expect(host.textContent).toContain('No personal data left today');

    fixtures.ledgerEntries.push(
      { ts: Date.now(), host: 'api.open-meteo.com', method: 'GET', bytesOut: 212, label: 'weather' },
      { ts: Date.now(), host: 'relay.aura.example', method: 'PUT', bytesOut: 300, label: 'encrypted backup' },
      { ts: new Date(2026, 11, 10, 23, 50).getTime(), host: 'relay.aura.example', method: 'PUT', bytesOut: 900, label: 'older data' },
    );
    await act(async () => {
      fixtures.ledgerListeners.forEach((listener) => listener());
      await flush();
    });

    expect(host.textContent).toContain('2 small requests · 512 B in total');
    expect(host.textContent).not.toContain('1,412 B in total');
  });

  it('renders today’s ledger rows with service, label, size, and local time', async () => {
    fixtures.ledgerEntries.push({
      ts: new Date(2026, 11, 11, 10, 12).getTime(),
      host: 'api.open-meteo.com',
      method: 'GET',
      bytesOut: 212,
      label: 'weather',
    });
    await act(async () => {
      fixtures.ledgerListeners.forEach((listener) => listener());
      await flush();
    });

    expect(host.textContent).toContain('Open-Meteo · weather');
    expect(host.textContent).toContain('212 B');
    expect(host.textContent).toContain('10:12');
  });

  it('restores an action through the bridge, removes its log, and shows a toast', async () => {
    fixtures.actionEntries.push({
      id: 'action-1',
      at: new Date(2026, 11, 11, 10, 12).toISOString(),
      kind: 'focus.tier',
      detail: 'Locked Instagram',
      undo: { label: 'Undo focus change', token: 'undo-1' },
    });
    await act(async () => {
      fixtures.actionListeners.forEach((listener) => listener());
      await flush();
    });

    expect(host.querySelector('[aria-label="Undo: Locked Instagram"]')).not.toBeNull();
    await clickButton('Undo: Locked Instagram');

    expect(fixtures.restoreAction).toHaveBeenCalledWith('undo-1');
    expect(host.querySelector('[aria-labelledby="aura-actions-title"]')?.textContent).not.toContain('Locked Instagram');
    expect(host.textContent).toContain('Locked Instagram undone.');
  });

  it('shows the verified audit badge and The Wall protections', async () => {
    await flush();
    fixtures.auditRows.push({
      id: 1,
      ts: new Date(2026, 11, 11, 9, 40).getTime(),
      action: 'consent.set',
      detail: 'weather = on',
      prev: 'genesis',
      hash: 'audit-hash',
    });

    expect(host.textContent).toContain('Audit log verified');
    for (const protection of [
      'Never reads your SMS.',
      'Never touches banking or payment apps',
      'Never sends a message or email without your tap.',
      'Never sells or shares your data.',
      'Never uninstalls apps or changes them silently.',
      'Google Pay',
      'PhonePe',
      'Paytm',
    ]) {
      expect(host.textContent).toContain(protection);
    }

    await clickButton('View audit log');
    expect(host.textContent).toContain('consent.set');
    expect(host.textContent).toContain('weather = on');
  });

  it('does not include forbidden security claims anywhere in app/src', () => {
    const contents = sourceFiles(resolve(process.cwd(), 'src'))
      .map((path) => readFileSync(path, 'utf8'))
      .join('\n');

    expect(contents).not.toMatch(/cannot be hacked|100% offline|unhackable/i);
  });
});
