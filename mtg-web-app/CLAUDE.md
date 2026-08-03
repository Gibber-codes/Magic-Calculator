# CLAUDE.md

Guidance for Claude Code when working in this repository. Read this before making changes.

---

## What this project is

**ComboCalc** (referred to as "Magic Calculator" in legal text) is a fan-content Magic: The Gathering **battlefield simulator and combat/combo damage calculator**. Users add cards to a virtual battlefield, step through MTG turn phases, track triggered abilities on a LIFO stack, and calculate damage — including astronomical combo damage requiring BigInt arithmetic.

The app is a **free web tool** monetized with display ads. It **must remain free** to stay compliant with the WotC Fan Content Policy — never add paywalls, subscriptions, or gated features.

**Primary target: landscape mobile.** Players prop their phone in landscape during games. Landscape (width > height, ≥640px) gets the two-column battlefield + dock layout; portrait keeps the legacy single-column layout with overlay menus. When adding UI, decide explicitly which layout(s) it belongs to.

**Tech stack:** React 19 · Vite 7 · Tailwind CSS 3.4 · ESLint 9 · deployed to Netlify. Card data from Scryfall (local JSON + live API). Framer Motion for animations. Tesseract.js + Fuse.js for the OCR card scanner. Also in use: `react-router-dom` (routing), `react-hot-toast` (toasts, e.g. the zone-pin shake), `react-webcam` (scanner camera capture), and `clsx` / `tailwind-merge` for class composition.

---

## Commands

```bash
npm install       # first time
npm run dev       # Vite dev server (HTTPS via @vitejs/plugin-basic-ssl — needed for camera on mobile)
npm run build     # production build to /dist
npm run preview   # preview the production build
npm run lint      # ESLint check — run before commits
npm test          # Vitest, single run — run before commits
npm run test:watch  # Vitest in watch mode
npm run test:ui   # Vitest browser UI
```

Tests use **Vitest** and live next to their module as `src/**/*.test.js` (e.g. `utils/combatUtils.test.js`), importing `describe`/`it`/`expect` explicitly from `vitest` (no globals). Seed coverage exists for `combatUtils.calculateUnblockedDamage` (BigInt cases), `keywordParser.extractTriggers`, and `gameEngine.applyModifiers` (doubler/BigInt-threshold paths). When touching those modules, extend the tests — TESTING.md remains the manual regression checklist for everything the unit tests don't cover.

---

## Architecture

The app is a single-page React app with routing between the main game view and legal pages.

### State ownership

- **`hooks/useGameState.js`** owns the core state: `cards`, `history`, `future`, `actionLog`, `currentPhase`, `currentCombatStep`, `turnNumber`, `abilityStack`, a `gameEngineRef`, plus the battlefield view state: `activeZone` (`'creatures' | 'others'`) and derived `zoneCounts` (**BigInt** — virtual token stacks count as N; display only via `formatBigNumber`). It also owns the phase sequence (`FULL_TURN_SEQUENCE`, `PHASE_ORDER`, `COMBAT_STEPS`). Treat these constants as canonical.
- **`hooks/useZoneView.js`** owns the stack → zone auto-force rule: while triggers are on the stack, the view is forced to the top item's source-card zone and the tabs are pinned (blocked switches shake + toast); the rule suspends during targeting mode so targets stay reachable; when the stack clears it unpins **without** snapping back. `getCardZone(card)` in `cardUtils.js` is the shared zone predicate.
- **`hooks/usePhaseHandlers.js`** wraps phase advancement, combat step progression, and the "auto-calculate full turn" logic. This file has a known simplified path in `handleAutoCalculate` — see "Known tech debt" below.
- **`hooks/useOpponents.js`** owns the opponent pod (default 3 opponents = a 4-player Commander game, adjustable 1–5), which opponent is currently selected, and the per-opponent hand-set damage totals. Deliberately outside `useGameState`: the corrections are display corrections the engine and undo history never act on. Attack assignments themselves live on the cards (`card.attackingTarget`), so undo/redo carries them for free.
- **`hooks/useTargetingMode.js`**, **`useTargetingConfirm.js`** — targeting UI state (single, multiple, declare-blockers modes). Declare Attackers is opponent-aware: `targetingMode.attackTargets` maps a card id to the opponent it is aimed at, while `selectedIds` stays the flat union so every existing consumer of it (card glow, count slider, Select All, effective-total readouts) is unaffected.
- **`hooks/useCardActions.js`**, **`useBattlefieldCardInteractions.js`**, **`useTouchInteractions.js`** — user input on cards.
- **`hooks/useScanner.js`** — OCR scanner state (in progress).
- **`hooks/useSearch.js`** — Scryfall search UX.
- **`hooks/useBattlefieldLayout.js`** — computes visual card stacking and 2D battlefield positions (using `CARD_WIDTH`/`CARD_GAP` and the `isCreature`/`isMinimalDisplayLand` predicates). Pure layout math, no game state.

### The game engine

**`utils/gameEngine.js`** is the source of truth for rules resolution. It is instantiated once per session via `gameEngineRef` and mutated via `updateBattlefield(cards)` on each render. Do NOT split its responsibilities without discussion — the tight coupling of phases, triggers, and replacement effects is intentional.

Key methods:
- `processPhaseChange(phase, playerTurn)` — returns an array of resolved trigger objects for a phase transition. Handles standard triggers, delayed triggers, and token-entry cascades.
- `processEntersBattlefield(enteringCard)` — runs ETB triggers on the card itself, plus reactive triggers from other permanents (Wildwood Mentor-style, landfall, etc.).
- `findReplacementEffects(effectType, cards)` — currently handles `double_counters` (Doubling Season / Vorinclex) and `double_tokens` (Doubling Season / Mondrak) via regex patterns in `keywordParser.js`.
- `applyModifiers(baseValue, modifiers, effectType)` — switches to **BigInt exponential math** for token doublers once the doubler count exceeds `BIGINT_DOUBLER_THRESHOLD = 10`.

### Card abilities: parser vs signature

Two parallel systems supply card behavior:

1. **`utils/keywordParser.js` + `utils/keywordHandlers.js`** — regex/pattern-based extraction of triggered abilities, activated abilities, replacement effects, and keyword abilities from Scryfall `oracle_text`. Good for the common case (~80% of cards).
2. **`data/signatureCards.js`** (`SIGNATURE_DATA`) — hand-authored ability definitions for complex/edge-case cards where the parser is insufficient. **Always check `SIGNATURE_DATA` first** (see `getCardAbilities()` in `keywordParser.js`).

When adding a new problematic card, prefer adding it to `signatureCards.js` over patching the parser with a one-off pattern.

### Component structure

- **`pages/Game.jsx`** — the main game view composition. Orchestrates hooks, dispatches actions to the engine, renders the battlefield. Computes `isLandscape` / `isCompactLandscape` from window size and branches the chrome accordingly.
- **`components/BattlefieldList.jsx` + `BattlefieldCard.jsx` + `BattlefieldCardVisuals.jsx` + `RedesignedCardFrame.jsx`** — battlefield rendering. `BattlefieldList` renders **only the active zone** (tabs via `ZoneTabs.jsx`); the inactive zone is unmounted on purpose — don't "fix" that.
- **Landscape dock family:** `RightDock.jsx` (container; `overlay` variant is the <740px slide-over fallback), `DockCardDetail.jsx` (selection detail — includes the required artist/© credit), `DockTargetingPanel.jsx` (SELECT/CANCEL confirmation), `DockStackList.jsx` (expanded trigger stack), `StackStrip.jsx` (thin inline stack bar, unmounted when empty), `BottomBar.jsx` (thin persistent bar: Undo · Add · Next phase · Auto · More). **No modal overlays over the battlefield in landscape** — anything needing confirmation goes in the dock.
- **`components/LIFOStack.jsx`** — the triggered-ability stack overlay. **Portrait only**; landscape uses `StackStrip` + `DockStackList`.
- **`components/SelectionMenu.jsx`** — the full-screen card-detail overlay. **Portrait only**; landscape uses `DockCardDetail`.
- **`components/PhaseTracker.jsx`** — the phase/combat-step progress display.
- **`components/AddCardPanel.jsx`** — search + favorites + recents tabs for adding cards.
- **`components/CalculationMenu.jsx`, `CombatSummaryPanel.jsx`, `BottomControlPanel.jsx`, `MoreOptionsPanel.jsx`** — action panels.
- **Multi-opponent combat:** `AttackTargetPicker.jsx` (Declare Attackers — pick the opponent, then tap the creatures aimed at them; also hosts the pod-size stepper) and `OpponentDamageStrip.jsx` (per-opponent damage rows; tapping a total opens `DamageKeypad`). Both appear in `DockTargetingPanel` in landscape and in the floating step banners in portrait. `OpponentDamageStrip` is also the top half of `CombatSummaryPanel`, whose attacker breakdown belongs to the *selected* opponent only — the dock is ~300px wide, so listing every opponent's attackers at once would push the totals off screen.
- **`components/Scanner/`** — `ScannerModal`, `ScannerButton`, `CameraCapture`, `ConfirmationPanel`, `ScannedHistoryBar`, `DebugConsole` (OCR feature, in progress). `ScannerModal` is lazy-loaded via `React.lazy` in `Game.jsx` and only mounted while open — keep scanner-only dependencies out of static imports reachable from `Game.jsx`, or they'll re-enter the main bundle. Closing the modal unmounts it, which terminates the OCR worker; it re-initializes on reopen.
- **Other components:** `WelcomeScreen.jsx` (first-run screen), `PWAInstallPrompt.jsx` (install prompt), `XCostModal.jsx` (X spell cost entry), `HistoryPanel.jsx` + `UndoRedoButtons.jsx` (action log / undo-redo UI), `SelectedCardControls.jsx`, `ZoneIndicators.jsx`, `FavoritesTab.jsx`, `HeartIcon.jsx`, `AdBanner.jsx` (see AdSense gotcha below).
- **`pages/TermsOfService.jsx`, `pages/LegalNotices.jsx`, `components/Footer.jsx`** — legal pages (the two full pages live in `pages/`, the footer in `components/`). Their text is **not decorative** — see legal section below.

### Data flow for card actions

User taps card → hook dispatches to `useCardActions` → engine method returns `{ newCards, triggers }` → `setCards(newCards)` → triggers get sorted by battlefield position (right-to-left priority) → reversed and pushed to the LIFO stack in resolution order.

---

## Non-obvious gotchas (READ THESE)

### 1. BigInt everywhere for damage and tokens

MTG combos routinely produce numbers that overflow `Number.MAX_SAFE_INTEGER`. The app uses **BigInt** for damage totals, token counts on virtual stacks, and modifier math. Look at `combatUtils.calculateUnblockedDamage` and `gameEngine.applyModifiers` for the pattern.

- Never do `Number(bigIntValue) + Number(anotherBigIntValue)` — precision loss.
- Use `formatBigNumber()` from `utils/formatters.js` for display.
- Threshold: `BIGINT_DOUBLER_THRESHOLD = 10` in `gameEngine.js` decides when to switch to exponential BigInt math.
- Threshold: `MAX_PHYSICAL_TOKENS = 20` — beyond this, tokens are represented as a "virtual stack" with a count, not individual card objects.

### 1b. Per-opponent damage must never lose damage

`combatUtils.buildOpponentDamage(cards, opponents, overrides)` is the single derivation behind the blockers strip, the combat summary and the More menu — don't recompute per-opponent damage anywhere else or they will drift apart. An attacker with no `attackingTarget`, or one aimed at an opponent since removed from the pod, folds onto the **first** opponent via `resolveAttackTarget` so the per-opponent totals always sum to `calculateUnblockedDamage`. That invariant is pinned by a test; keep it if you touch either function. Note `calculateUnblockedDamage` returns `0n` (not `0`) for an empty battlefield.

### 2. Scryfall API constraints (LEGAL)

`utils/scryfallService.js` calls the Scryfall API. Their rules:
- Maintain **50–100ms delay** between requests, max 10/sec.
- **Never** cover, crop, or remove the copyright notice or artist name from card images.
- **Never** distort, skew, stretch, or watermark card images.
- If using `art_crop` images, the artist name and copyright must appear elsewhere in the UI.

### 3. WotC Fan Content Policy (LEGAL)

- The app **must remain free**. No paywalls, subscriptions, mandatory registration, or premium tiers.
- The exact disclaimer text in `Footer.jsx` is legally required — do not modify wording without checking `App_legal_compliance_guide.md`.
- Cannot use WotC logos as app branding.
- No proxy/counterfeit card printing features.

### 4. AdSense placement (LEGAL / policy)

- Minimum **150px distance** between ads and interactive game elements — enforce this in layout changes.
- No pop-ups, no pop-unders, no ads on first page load in the game view.
- `AdBanner.jsx` renders a placeholder until `import.meta.env.PROD && ADSENSE_CONFIGURED` is true; going live requires real `ADSENSE_CLIENT_ID` and `ADSENSE_SLOT_ID` in `constants.js` (the `ADSENSE_CONFIGURED` flag flips automatically once the placeholder IDs are replaced).

### 5. Privacy / GDPR

- Analytics and ad scripts must NOT load before user consent.
- A cookie consent banner is required but not yet integrated (see launch-readiness backlog).

### 6. Phase names: canonical lowercase in the engine, title-case in the UI

`utils/phaseUtils.js` owns phase identity: canonical phases are lowercase (`'beginning' | 'main1' | 'combat' | 'main2' | 'end'`), `normalizePhase(input)` converts any spelling at the engine boundary, and the single shared `PHASE_TRIGGER_MAP` replaces the old per-method trigger maps. UI state still uses title-case (`'Main 2'` etc. in `PHASE_ORDER`) as a display concern. Two intentional behaviors are pinned by tests: **main-phase triggers fire only at precombat main, not Main 2**, and **`endTurn` resolves delayed end-step triggers only** (via `engine.processEndOfTurn()`), never standard end-step triggers — both prevent double-firing. New phase-accepting engine code should call `normalizePhase` at its boundary.

### 7. Signature card fallback in ETB

`processEntersBattlefield` has a **fallback** that loads abilities from `SIGNATURE_DATA` if the incoming card doesn't have them attached. This is intentional — some code paths add cards without pre-populating abilities. Do not remove without tracing all card-creation call sites.

### 8. HTTPS in dev

Vite is configured with `@vitejs/plugin-basic-ssl` so the dev server runs on HTTPS. This is required for `getUserMedia()` (the scanner's camera access) on mobile. Expect a browser cert warning locally — this is normal.

---

## Coding conventions

- **Functional components + hooks.** No class components.
- **Tailwind for styling.** No CSS modules. Global styles only in `index.css`, `App.css`, `mobile.css`.
- **Icons: `lucide-react`.** Don't add another icon library.
- **File layout:** `src/` holds `components/`, `hooks/`, `utils/`, `utils/scanner/`, `data/`, `config/`, `pages/` (routed pages: `Game.jsx`, `TermsOfService.jsx`, `LegalNotices.jsx`), and `styles/`. Build/asset scripts live in `scripts/` (`resize-icons.js`, `setup_icons.js`, `compress-banners.js`).
- **State:** prefer custom hooks over prop drilling for anything used in more than 2 components.
- **useCallback + useMemo** where dependencies matter for the engine ref or trigger sorting — the engine expects a stable card array reference within a render.
- **console.log:** existing debug logs (e.g. `[ETB]` prefix) are useful during scanner and engine work. Keep them behind a debug flag or remove before shipping — don't leave new ones in shipped code.

---

## Known tech debt (proceed carefully)

1. **`usePhaseHandlers.handleAutoCalculate`** — marked `// SIMPLIFIED APPROACH` in comments. Runs phases sequentially but doesn't cleanly thread the card-state mutations between phases. A proper fix is a new `engine.simulateFullTurn(cards)` method.
2. ~~Phase casing inconsistency~~ — resolved via `phaseUtils.js` (see gotcha #6). UI components still compare title-case strings directly; migrating them to `PHASES` constants is optional polish. Note: `BottomControlPanel.jsx` compares `currentPhase === 'Main 1'`, which is never a real phase value (`'Main'` is) — dormant UI bug, untouched.
3. ~~`AdBanner.jsx` has `isProduction = false` hardcoded~~ — resolved. It now gates on `import.meta.env.PROD && ADSENSE_CONFIGURED`, so real ads load only in production builds *and* only once real AdSense IDs are set (see #4).
4. **`ADSENSE_CLIENT_ID` and `ADSENSE_SLOT_ID` in `constants.js` are placeholders** (`ca-pub-XXXXXXXXXX` / `YYYYYYYY`). The exported `ADSENSE_CONFIGURED` flag stays `false` until both are replaced with real IDs, which is what keeps `AdBanner` from rendering live ad markup.
5. ~~No test suite~~ — Vitest seed suite exists (see Commands); coverage is still thin outside `combatUtils`/`keywordParser`/`gameEngine.applyModifiers`/`phaseUtils`.
6. **Scanner is in progress** — `combocalc-scanner-implementation.md` is the design doc. Auto-scan concurrency lock (`isAutoScanBusy` ref) is a fresh addition, monitor for edge cases.

---

## Workflow for Claude Code

- **Plan first, edit second** for anything touching `gameEngine.js`, `useGameState.js`, or the phase sequence. Print the plan, wait for approval.
- **One feature per session.** Don't mix scanner work with engine changes.
- **Feature branches** for anything non-trivial. Commit at logical stopping points.
- **Run `npm run lint`** before declaring a task done.
- **Run the relevant `TESTING.md` sections** before declaring a task done — it's a manual regression checklist (no automated test suite exists yet). See its "Regression protocol by change type" table for which sections apply to your change.
- **Verify legal text** if you touch `Footer.jsx`, `TermsOfService.jsx`, `LegalNotices.jsx`, or any Scryfall image handling.
- **Ask before**: removing debug logs in engine code, changing the phase sequence, altering `SIGNATURE_DATA` entries, modifying legal disclaimer text, changing ad placement.

---

## Deployment

Netlify, configured via `netlify.toml` — note this lives at the **repo root** (one level above this `mtg-web-app/` app directory), alongside the top-level `package.json`. Preview builds run on PR; production builds run on `main`. Icons are managed via `scripts/resize-icons.js` and `scripts/setup_icons.js`; banner assets via `scripts/compress-banners.js` (uses `sharp`).

**Repo layout note:** this `CLAUDE.md` and the app live in `mtg-web-app/`, but several referenced docs sit at the **repo root**: `App_legal_compliance_guide.md`, `combocalc-scanner-implementation.md`, and `LANDSCAPE_LAYOUT_BRIEF.md`. Reference them as `../App_legal_compliance_guide.md` etc. from here.
