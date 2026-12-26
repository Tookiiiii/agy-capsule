# Tooki's Isuzu Ren Edition (`tooki-ren-edition`)

Personal customized backup based on `Lumidarin/agy-capsule` `v2.0.1` (`5aadf8d`, which already includes upstream PR #58, #59, #64, and #65).

## Included Customizations

### 1. Hand-Drawn Pencil/Crayon Isuzu Ren (五十铃怜) Dual Pet Pack
- **Desktop Pet Atlas (`1536×2288`, 8×11 cells, CAS luminance HD enhanced)**:
  - Row 0: Idle standing with gentle ~4.2s blink cadence
  - Row 3: Greeting wave
  - Row 4: Happy flower jump (`completed`)
  - Row 5: Tearful worried expression (`failed`)
  - Row 6: Chin-resting thinking (`waiting` / `queued`)
  - Row 7: Sitting laptop working (`running` / `streaming`)
  - Row 8: Lying prone flipping big book (`thinking` — broadened to local file/search tools, web search, and planner thinking)
  - Row 9: Hover gentle blush closed-mouth smile (separated from Row 6 via virtual Row 11)
  - Row 10: **Waiting for Approval (`approval`)** — blushing & shyly raising one hand (6-frame lift + calm blink loop)
- **Input Pet Animated WebPs (`512×384`)**: `pet-idle.webp`, `pet-running.webp`, `pet-done.webp`, `pet-failed.webp`, `pet-sleeping.webp`

### 2. Multi-Task Priority Scheduler (Scheme A)
- Reads Antigravity's global `conversation_summaries.db` (fingerprint-cached via `sqlitePairStamp`) to track all active/recently-finished top-level conversations (`nesting_depth = 0`) and roll up child subagents (`nesting_depth > 0`) onto their parent task.
- Priority order: **`approval` (needs user answer/permission) > unread `failed` > active working (prefers focused chat) > unread `completed` > focused fallback**.
- Instant `approval` detection for explicit user-wait signals (`status = 9`, in-memory buffered `ask_question`, `notify_user` `BlockedOnUser`, and `write_file`/`edit_file` `RequestFeedback`, plus `conversation_summaries.db` `WAITING` status).
- Reopens Antigravity foreground window cleanly when closed to tray (`Launch-AntigravityForeground`), and omits the post-completion Row 8 book flash on Ren's Pets v2 atlas.
- Brief ~2.6s celebrate animation when a background task finishes while another task is still running.
- Per-task unread acknowledgement and click-to-jump to the highest-priority background conversation (with multi-window fallback in `deck_injector.mjs`), plus right-click menu controls to pin a chat or toggle `全局多任务（自动）` / `仅跟随当前对话`.

### 3. Native High-DPI Clarity & Hover-Only Bubble
- Enables **Per-Monitor DPI Awareness v2** before WPF initialization (`desktop_pet.ps1`) and separates `DropShadowEffect` from bubble text so fonts render with crisp ClearType vectors.
- Exact **1:1 physical pixel lock** on high-DPI displays (`>= 115%`, e.g. `153.6×166.4` DIPs = `192×208` physical pixels at 125% DPI) in `pet-atlas.ps1` to eliminate fractional resampling blur.
- Compact bubble tucked neatly above Ren's hair and **hidden by default**, appearing smoothly only when hovering over Ren.

## One-Click Restore (Windows)

After an upstream `agy-capsule` hot update or fresh install, run from this branch:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\tooki-ren-pack\restore-tooki-ren.ps1
```
