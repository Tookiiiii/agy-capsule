# Tooki's Isuzu Ren Edition (`Tookiiiii/agy-capsule`)

Self-hosted personal fork of [`Lumidarin/agy-capsule`](https://github.com/Lumidarin/agy-capsule) (synced through upstream **`v2.0.2`**), with the bundled pixel cat and Gemini pets removed and replaced natively by hand-drawn pencil/crayon **Isuzu Ren (五十铃怜)** across both desktop and input-bar pets.

## What's Built-In

### 1. Native Dual Isuzu Ren (五十铃怜) Pets (No Extra Pets Bundled)
- **Built-in Desktop Pet (`agy-capsule/sidecars/agy_capsule/pet-assets/atlas.png`, `1536×2288` CAS HD 11-row atlas)**:
  - Idle slow blink, greeting wave, flower celebrate, tearful worried (`failed`), chin-rest thinking (`waiting`/`queued`), sitting laptop working (`running`/`streaming`), lying prone flipping big book (`thinking`), Row 9 gentle blush hover smile, and Row 10 blushing shy hand-raise (`approval`).
  - User overrides under `~/.gemini/config/agy-capsule/desktop-pet/` still take priority if present.
- **Built-in Input Pet (`agy-capsule/sidecars/agy_capsule/input-pet/ren/*.webp`, 6 states, `304×286` tight-crop CAS lossless `VP8L`)**:
  - `idle.webp`, `done.webp`
  - `running.webp`: Quietly sketching notes with a wooden pencil on a cream notepad (`B124 + A3` seamless splice)
  - `approval.webp`: Blushing & shyly raising one small hand (`Ask A`) when a question/approval card appears
  - `failed.webp`: Single-play (`loop_count = 1`) slump onto folded arms with replay-safe blob URL on repeated errors (no sit-up looping)
  - `sleeping.webp`: Gentle 4.0s slow breathing (`≤ 3.6px` lift, arms pinned) with hand-drawn floating `z → z Z → z Z Z`
  - Pixel-grid snapped HiDPI rendering (`devicePixelRatio` aligned, zero blurry continuous CSS scale transforms) + `v2.0.2` horizontal drag-to-reposition.

### 2. Interactive Ren Thought-Bubble Question Card
- Auto-detects Antigravity question/approval cards above the composer (`MutationObserver` + `turnQueue.hasApprovalWait`) and styles them as a symmetrical lavender-cobalt glowing rounded card with two gently bobbing frosted-glass mini-bubbles (`11px → 6px`) floating toward shy-hand-raising Ren — never blocking the bottom-right `提交` / `Submit` button.
- Micro-reactions on option selection (`「嗯嗯，记下来啦～」`), Submit-hover (`「选好啦？点提交吧～」`), and clicking Ren (pulses the bubble glow).

### 3. Multi-Task Desktop Pet Scheduler (Scheme A) & HiDPI Polish
- Reads `conversation_summaries.db` to track all active/recently-finished top-level conversations (`approval > unread failed > active working > unread completed > focused`), rolls up subagents, reopens foreground Antigravity from tray, and uses a hover-only compact ClearType bubble with Per-Monitor DPI v2 + 1:1 physical pixel lock.

### 4. Self-Hosted Update Source & Upstream Tracking
- `version_check.mjs` points `REPO` to `Tookiiiii/agy-capsule` (keeping `UPSTREAM_REPO = 'Lumidarin/agy-capsule'`) so auto-updates never overwrite this fork with upstream.
- To inspect new upstream commits anytime:
  ```powershell
  git fetch upstream
  git log --oneline v2.0.2..upstream/main
  ```

## One-Click Local Sync (Windows)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tooki-ren-pack\restore-tooki-ren.ps1
```
