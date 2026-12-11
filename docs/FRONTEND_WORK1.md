# Work 1 frontend handoff

## Screen map

| Screen | File | What it does |
|---|---|---|
| AURA Home | `app/src/screens/AuraHome.tsx` | Mode/status overview, voice entry, briefing shortcut, and navigation tiles. |
| Life Modes | `app/src/screens/Modes.tsx` | Select a mode, preview changes, and open the encrypted mode editor. Enforcement is DEMO on web. |
| Calls | `app/src/screens/Calls.tsx` | Contact tiers and today's call log. Web call screening is DEMO. |
| Activity | `app/src/screens/Activity.tsx` | Switches between Calls, Digest, and Briefing. |
| Notification Digest | `app/src/aura/digest.ts` (shown by `app/src/screens/Activity.tsx`) | Groups held notifications and explains which are shown or batched. |
| Morning Briefing | `app/src/screens/Briefing.tsx` | Local briefing text, playback, history, and preferences; sample content is marked DEMO. |
| Privacy Center | `app/src/screens/PrivacyCenter.tsx` | Network ledger, action history and Undo, audit status, and data controls. |
| Permission Onboarding | `app/src/screens/PermissionOnboarding.tsx` | Explains permissions, records the user's choice, and completes first-run setup. |
| Voice command sheet | `app/src/components/VoiceSheet.tsx` | Listens or accepts typed commands, previews the result, and applies the chosen action. |
| Mode editor | `app/src/components/ModeEditor.tsx` | Edits a mode's app, focus, call, notification, and tone settings. |
| Contact tier picker | `app/src/components/ContactTierPicker.tsx` | Changes a contact's call tier and optional auto-reply. |
| Focus overlay preview | `app/src/components/FocusOverlayPreview.tsx` | Shows the visual-only focus overlay; it does not block or open apps. |
| Today | `app/src/pages/Dashboard.tsx` | Daily wellness dashboard and summary. |
| Track / Check-in | `app/src/pages/CheckIn.tsx` | Records a daily check-in. |
| Track / Food | `app/src/pages/Food.tsx` | Adds and reviews food entries. |
| Track / Exercise | `app/src/pages/Exercise.tsx` | Exercise logging and pose-based repetition demo; loaded on demand. |
| Track / Health | `app/src/pages/Health.tsx` | Health and optional cycle information. |
| Track / Routine | `app/src/pages/Routine.tsx` | Routine schedules, progress, and reminders. |
| Report | `app/src/pages/Report.tsx` | Weekly wellness report and charts; loaded on demand. |
| Goals | `app/src/pages/Goals.tsx` | Personal goals and progress. |
| Plan / Life goals | `app/src/pages/PlanGoals.tsx` | Longer-term goals, milestones, and target dates. |
| Bucket list | `app/src/pages/BucketList.tsx` | Dreams and planned experiences. |
| Ask AURA | `app/src/pages/Ask.tsx` | Questions about locally available personal data. |
| App usage | `app/src/pages/AppUsage.tsx` | Screen time and per-app limits. |
| Phone & band data | `app/src/pages/PhoneData.tsx` | Device and Health Connect data controls/status. |
| Me | `app/src/pages/Me.tsx` | Entry point to Profile, Permissions, Vault, About, theme, and preferences. |
| Profile | `app/src/pages/Profile.tsx` | Local profile and character settings. |
| Permissions | `app/src/pages/Permissions.tsx` | Reviews and changes device data permissions. |
| Vault / My data | `app/src/pages/VaultPage.tsx` | Exports or deletes local vault data and manages backup settings. |
| About | `app/src/pages/About.tsx` | Product, privacy, and help information. |
| Account | `app/src/pages/Account.tsx` | Optional account sign-in and verification. |
| Unlock | `app/src/pages/Unlock.tsx` | Unlocks the local encrypted vault. |
| First-run introduction | `app/src/components/Onboarding.tsx` | Introduces AURA before local account setup. |
| Design preview | `app/src/pages/Design.tsx` | Internal design-system and focus-overlay preview at `/design`. |

The legacy wellness pages remain in the side menu under **Wellness** and load
on demand. Profile, Permissions, Vault, and About remain reachable from the
**Me** tab. Exercise and Report are also loaded on demand.

## Android handoff (C): bridge methods still simulated on web

`app/src/aura/auraBridge.ts` uses in-memory DEMO behavior or browser fallbacks
when the Capacitor native plugin is unavailable:

| Bridge method | Web behavior today |
|---|---|
| `setMode` | Changes the in-memory active mode and records an action; does not enforce it. |
| `getActiveMode` | Reads the in-memory mode. |
| `setFocusTier` | Changes in-memory focus settings and logs the change; does not block apps. |
| `setContactTier` | Changes the sample contact tier in memory; does not affect calls. |
| `getCallLog` | Returns seeded sample call records for the selected local date. |
| `getHeldNotifications` | Returns seeded sample notifications; does not capture notifications. |
| `speak` | Uses the browser speech fallback where available. |
| `listen` | Uses browser speech recognition where available, otherwise asks for typed input. |
| `on('action')` | Subscribes to the local action log; native events are used only when implemented. |
| `requestPermission` | Treats the web choice as allowed/skipped and saves it in the vault; it never opens an OS permission prompt. |

Implement and verify these methods in `AuraNativePlugin` on an Android device
before describing mode/focus enforcement, call screening, notification capture,
or native voice as working.

## Backend handoff (A): planned calls

- Implement `POST /v1/summarize` for digest and briefing summarization. Remove
  names and other identifying details on-device before any request; send only
  the minimum needed after the user's explicit consent.
- Connect opt-in weather lookup through `ledgerFetch`, so the request is visible
  in the Privacy Center ledger.
- Add optional Tier 2 mailbox backup for mode configurations and contact tiers.
  Until implemented, these settings are local-only.

## Vault records and shared types

- `aura-mode:<modeId>` stores a `ModeConfig`.
- `aura-briefing:<date>` stores a briefing history entry.
- Action entries and Undo markers are encrypted `settings` records with the
  `aura-action:<id>` and `aura-action-undo:<token>` keys.
- The permission onboarding completion flag is the encrypted
  `settings:aura-permissions-onboarding` record; permission choices are stored
  separately in `settings:aura-permission-statuses`.

No change to `app/src/types.ts` was made during this final polish. Its existing
`DataKind` includes `aura-mode` and `aura-briefing`; action and onboarding data
remain under the existing `settings` kind. Any future shared type change still
needs approval from the full team.

## Work 1 browser demo

1. On Home, open voice, enter **“Aura, office mode”**, review the preview, and
   choose **Start**.
2. Open **Modes**, edit Office, and open the Focus tier **Preview** to show the
   10-second countdown.
3. Open **Activity → Calls**. Show the sample spam call as blocked while Mom's
   sample call rang.
4. Open **Activity → Digest** to show held and batched sample notifications.
5. Open **Activity → Briefing** to review or play the briefing.
6. Open **Privacy** and use **Undo** on the recorded mode action.

On web, the typed voice command, mode/focus changes, call outcomes, held
notifications, and focus overlay are simulated with local or seeded data. The
countdown is a visual preview only; no app is blocked. Calls are not screened,
notifications are not captured, the calendar/weather/message items are sample
data, and no server summary or mailbox backup is made. Voice playback/input
depends on browser support. The mode action is locally logged and can be undone
while its in-memory restore callback remains available.
