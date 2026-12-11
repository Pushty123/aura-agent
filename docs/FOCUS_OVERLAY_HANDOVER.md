# Focus overlay hand-over

Status: tiers 1–3 are **DEMO previews**. Focus enforcement and the Android overlay are not implemented. Tier 4 is **Work 2 – do not build yet**.

## Shared presentation

- Render a full-screen overlay above the blocked app with a `#070F0D` background at 96% opacity and a soft aura glow behind the card.
- Center a glass card with `#15211E`, 20px corner radius, and 24px padding.
- Show the blocked app as a 56px rounded-square initial icon followed by its app name.
- The React preview uses Instagram, Busy mode, and a 12:00 end time. The native implementation should take the actual app, mode, and focus end time from the focus event.

## Tiers

### Tier 1 — Nudge

Show: `You're in Busy mode until 12:00.` Include one `OK` button. Tapping it dismisses the overlay.

### Tier 2 — Wait

Show: `You wanted to focus until 12:00. Still want to open it?` Add an aura-ring countdown number, 64px, counting from 10 to 0. Provide a primary `Go back to work` button and a disabled secondary `Open anyway in 7s` button. Once the countdown reaches 0, enable the secondary button and label it `Open anyway`.

### Tier 3 — Lock

Show: `Instagram is locked until 12:00.` Include only `Go back` and the line `Ends at 12:00`. There is no open action.

### Tier 4 — Deep Focus

**Work 2 – do not build yet.** The Design page may show a disabled preview: title `Deep Focus`; body `Coming in Work 2: every app except calls from Critical contacts is locked until {until}. It can only be ended early with a 30-second wait.` Show one disabled `Go back` button and the small print `Say "Aura stop" to end focus.` It has no dismiss or open action.

## App preview and simulation

- Design → `Focus overlay (native)` provides tier buttons `1 Nudge`, `2 Wait`, `3 Lock`, and `4 Deep` with a `W2` badge. Tier 4 is greyed but selectable for preview there only. The phone frame is 360×780.
- `Restart countdown` is available for tier 2.
- `Simulate focus event` sends `{ kind: 'focus.override', app: 'Instagram', tier: 2, at: now }` through the local bridge action-recording path. Privacy → Actions today should show `Opened Instagram anyway`. This is a demo log event; it does not open Instagram or enforce a lock.
- Modes → edit a mode → Focus tier → `Preview` opens a dialog for the currently selected tier. Escape and `Close` dismiss that preview.

## Android implementation notes

The Android teammate owns the native overlay and app launch/return behavior. Keep the visual tokens and tier-specific actions above aligned with the React preview. Tier 4 remains out of scope until Work 2; do not enable it as a mode setting or implement its behavior now.

## Manual check

1. Open Design and inspect each tier; confirm tier 2 starts at 10 and `Open anyway` stays disabled until 0.
2. Restart tier 2 and confirm it returns to 10.
3. Simulate a focus event, then open Privacy → Actions and confirm today's `Opened Instagram anyway` entry.
4. Open a mode editor, select tiers 1, 2, or 3, click `Preview`, then test Escape and `Close`.
5. Select tier 4 on Design only and confirm the W2 label, disabled `Go back`, and no open or dismiss action.
