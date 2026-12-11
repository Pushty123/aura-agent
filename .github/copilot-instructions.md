# AURA – rules for Copilot

Project: AURA, a privacy-first phone manager. React 18 + TypeScript + Vite + Capacitor (Android). Frontend code lives in app/src.

I am the FRONTEND person. Only edit files in app/src/pages, app/src/components, app/src/screens, app/src/aura, app/src/styles.css, app/tests and app/src/components/design-system.

NEVER edit app/native-android, relay/ or server/. Do not edit app/src/types.ts unless the prompt says so (it is shared with the team).

Do not delete existing features (vault, check-in, food, goals, health, routine, ask, etc.). Keep them reachable from the side menu.

Use the existing design system in app/src/components/design-system (design-system.css tokens, ScreenHeader, MetricCard, IconTile, BottomTabBar). No new UI libraries. Icons: lucide-react (already installed) or components/Icons.tsx.

All native calls go through app/src/aura/auraBridge.ts. On web it uses fake data, so every screen works in the browser.

Design rules:
1. Show before doing: every voice action shows a result card with Confirm and Undo. Nothing changes silently.
2. One colour, one meaning: mode colours and call-tier colours are never used for decoration.
3. Voice first: every screen must make sense when read aloud (real text, aria-labels, no meaning in colour alone).
4. Explain every permission.
5. Honest copy: say "encrypted on your phone". Never write "cannot be hacked" or "100% offline".

Dark first, calm, flat. The only gradient is the aura ring (teal #35CFC8 → blue → violet), used for voice and brand only.

Every new screen gets a small vitest test in app/tests. Code must pass: npm run typecheck, npm test, npm run build (inside app/).
