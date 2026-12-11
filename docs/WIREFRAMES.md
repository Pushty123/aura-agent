# UI wireframes

## AURA Home — **DEMO**

The home screen reads the profile name, current bridge mode, next-up fallback, and
local network ledger. On web, call and notification status use sample bridge data.
The Home voice orb opens a glass voice sheet with a typed web fallback and a review
card. Every recognized action, including "Aura stop", waits for Start; completing
it closes the sheet, adds an undoable action log entry, and shows a Toast Undo action.
Mode/focus enforcement remains **DEMO** until the Android bridge implements it.

The Home status grid also includes a full-width Health tile built from today's
stored food entries and exercise records (or the day record's exercise minutes).
The primary **Health** tab — between Activity and Privacy — groups the existing
Food, Exercise, and Health pages behind a remembered segmented control. Exercise
remains lazy-loaded because it includes MediaPipe.

## Life Modes — **BUILT** (local editor and preview); enforcement is **DEMO**

Six glass mode cards show the active mode and its settings summary. Selecting a
mode opens the same review card used by the voice sheet; changes take effect only
after Start and can be undone. Edit opens a full-screen sheet whose configuration
is encrypted in the local vault. Payment apps remain protected by The Wall.

```
Tuesday, 10 Dec
Hey <first name>
[● Office mode · until 5 PM]

             ( voice orb )
          Tap or say "Aura…"

NEXT UP
DBMS · 10:00 · leave 9:35

[Focus                 ][Calls                   ]
[Tier 2 · 3 apps locked][4 held · Mom gets through]
[Notifications         ][Privacy                 ]
[14 · batched till 12  ][0 B sent today          ]
[Health · today's food and exercise summary, full width]
```

## Health hub — **BUILT**

Health opens the existing Food, Exercise, and Health pages without duplicating
their logic. The Home Health tile opens the Health segment; older Food, Exercise,
and Health links open the corresponding segment. The tile reports only locally
stored entries for today and says "Nothing logged yet today" when none exist.

Manual check: open Health from the main navigation and switch all three segments.
At 360px and 390px, confirm the six bottom tabs fit without horizontal overflow
and the five Home tiles share the same layout in dark and light themes.

```
Unlock                     Today                         Check-in
+----------------------+   +------------------------+    +------------------------+
|        AURA          |   | AURA            [Lock] |    | How was today?         |
|  Your data in,       |   | [DEMO DATA banner]     |    | Sleep hours  [ 7.0 ]   |
|  insight out         |   |        ( 72 )          |    | Mood   1 2 3 4 5       |
|                      |   |     Balance Score      |    | Water  [-] 6 [+]       |
|  Passphrase [______] |   | Insight 1  [high]      |    | Caffeine [-] 2 [+]     |
|  [ Create / Unlock ] |   |  evidence + suggestion |    | Workout [x]            |
|                      |   | Insight 2 / 3          |    | [ Save ]               |
|  Works offline.      |   | [chart: sleep vs late  |    +------------------------+
+----------------------+   |  screen, 30 days]      |
                           | [Load demo][Test nudge]|
                           | Today|Check-in|Food|.. |
                           +------------------------+

Food                       Ask AURA                      My Data
+----------------------+   +------------------------+    +------------------------+
| "2 rotis and dal"    |   | [Why am I tired?]      |    | Network ledger         |
| [ Add ]              |   | [Set alarm 6:30 am]    |    |  requests / bytes sent |
| roti x2   200 kcal   |   | > set an alarm 6:30 am |    | Consent toggles        |
| dal x1    150 kcal   |   | +-- Confirm card ----+ |    |  [x] device [ ] demo   |
| Total ~350 kcal      |   | | Alarm 06:30        | |    | [Export] [Delete all]  |
| (approximate)        |   | | [Confirm][Cancel]  | |    | Audit log  chain: OK   |
+----------------------+   | +--------------------+ |    +------------------------+
                           +------------------------+
```

## Calls — **BUILT** screen; native call enforcement is **DEMO**

Activity → Calls shows the active mode's call policy, today's call counters,
filterable contacts, and a newest-first local-time call log. Contact tiers can be
changed in a focus-trapped sheet; saves create an ActionLog entry and a Toast
Undo action. Auto answering is marked **W2** and is not available yet. Browser
call/contact data comes from the in-memory bridge fallback; the Android
`AuraNative` contact and call-log methods are not implemented.

Manual check: open a contact, choose another tier, save, confirm the pill changes,
then use Undo and confirm the previous tier returns. Try each tier filter and
confirm spam numbers display masked.

## Activity notification digest — **BUILT** locally

The Activity → Digest view summarizes held notification counts, repeated
message senders, high-scoring notifications, and the remaining apps locally.
Groups are shown now, batched, or silenced. The server summarization helper is
not called by the app; the backend endpoint remains unimplemented.

Manual check: open Activity → Digest and confirm the local summary and four
notification groups render with sample data. Confirm the summary still renders
offline and that the server ledger remains unchanged unless the server helper
is explicitly invoked.

## Daily Briefing — **BUILT** locally; weather, calendar and messages are **DEMO**

Activity → Briefing reads today's locally stored routine and goal deadlines,
shows demo calendar/weather/message data, and saves played briefings encrypted
in the Vault. Playback uses the device voice offline; weather location lookup
is not implemented and makes no network request.

Manual check: open Activity → Briefing, expand Calendar, play then pause/resume
and stop the text, and confirm the play is saved in History. Change the briefing
time and confirm it persists after leaving and reopening the screen. Confirm the
weather location toggle starts off and the network ledger remains unchanged.
