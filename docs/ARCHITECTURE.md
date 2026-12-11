# Architecture

```
React UI ──► vault.ts ──► WebCrypto (PBKDF2 → HKDF → AES-GCM) ──► IndexedDB (Dexie): ciphertext only
   │             └─► audit log (hash chain) · consent flags (plaintext, no health data)
   ├─► insights/ (stats → detectors → engine → ranked top 3)
   ├─► aura/auraBridge.ts ──► Capacitor plugin `AuraNative` (Android) or in-memory DEMO fallback
   │                          └─► aura/actionLog.ts ──► encrypted vault records when unlocked
   ├─► native/bridge.ts ──► Capacitor plugin `AuraNative` (Android) or web fallback
   └─► lib/ledger.ts (ledgerFetch) ──► optional relay (FastAPI, ciphertext blobs)
```

Key rules
1. Plaintext health data exists only in memory while the vault is unlocked.
2. Every network call goes through `ledgerFetch` so the UI can show what left the device.
3. Insights must carry evidence (n, effect, p-value) and a confidence label; below the minimum sample they return `notEnoughData`.
4. Native actions (alarm, calendar) always require an explicit Confirm tap.

The shared AURA mode and contact contract plus the web bridge fallback are **DEMO**.
The Life Modes screen, encrypted mode editor, and show-before-doing previews are
**BUILT**. Mode/focus enforcement remains **DEMO**; the Android `AuraNative`
plugin must implement the mode/focus contract before enforcement is real.
The Calls screen, tier picker, local call-log display, and undoable contact-tier
actions are **BUILT**. Call and contact enforcement remains **DEMO** until
`AuraNative` implements the contact and call-log contract.
The Home voice sheet and its local mode/focus previews are **DEMO**.
The Android `AuraNative` plugin does not yet implement these mode, focus, contact,
call-log, notification, or voice methods. `AuraHome` is also **DEMO**: its mode,
call, notification, and next-calendar-item values come from the in-memory bridge
fallback until the native contract is implemented.

Record ids are `kind:key` (e.g. `day:2026-11-24`). The id is the AES-GCM AAD, so a ciphertext cannot be moved to another id.

## Diagrams

### Key handling

```mermaid
flowchart LR
  P[Passphrase] -->|PBKDF2-SHA256 310k + salt| K[Vault key]
  K -->|HKDF purpose and record id| R[Per-record AES-256-GCM key]
  R --> E[Ciphertext, AAD = record id]
  E --> D[(IndexedDB)]
  X[Delete everything] -->|erase salt + key check| S[Data unreadable]
```

### Optional backup

```mermaid
sequenceDiagram
  participant App
  participant Ledger
  participant Relay
  App->>Ledger: ledgerFetch(PUT ciphertext)
  Ledger->>Relay: PUT /v1/mailbox/{random id}/blob/{seq}
  Relay-->>Ledger: stored
  Ledger-->>App: bytes sent shown in My Data
```
