import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./desktop_pet.ps1', import.meta.url));
export const isConversationId = value => typeof value === 'string' &&
  /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value);
export const isProjectId = value => typeof value === 'string' && /^[\w-]{1,128}$/.test(value);

const ACTIVE_STATES = new Set(['approval', 'thinking', 'streaming', 'running', 'queued', 'waiting']);
const WORKING_STATES = new Set(['thinking', 'streaming', 'running', 'queued', 'waiting']);
const WORKING_RANK = { thinking: 5, streaming: 4, running: 3, queued: 2, waiting: 1 };
const BRIEF_CHEER_MS = 2600;
const RECENT_CANDIDATE_MS = 120_000;
const MEMORY_PRUNE_MS = 30 * 60_000;

export function desktopPetTurnState(id, snapshot, summary = null) {
  if (!id) return 'idle';
  const state = snapshot?.turnMetrics?.state;
  if (['queued', 'completed', 'failed', 'interrupted'].includes(state)) return state;
  const q = snapshot?.turnQueue;
  if (q?.hasApprovalWait || snapshot?.petPhase === 'approval') return 'approval';
  if (typeof summary?.status === 'string' && /WAITING/i.test(summary.status)) return 'approval';
  if (q?.hasActiveLookupTool) return 'thinking';
  if (q?.hasThinkingPlanner) return 'thinking';
  if (q?.hasStreamingPlanner || snapshot?.petPhase === 'streaming') return 'streaming';
  if (q?.hasActiveTool || snapshot?.petPhase === 'running') return 'running';
  if (q?.hasPendingPlanner || snapshot?.petPhase === 'thinking') return 'thinking';
  if (snapshot?.petPhase === 'queued') return 'queued';
  if (!q?.turnTerminal && q?.waitingSinceMs > 0) return 'waiting';
  if (state === 'running') return state;
  if (snapshot?.turnSpeed?.hasActiveStep) return 'running';
  if (typeof summary?.status === 'string' && /RUNNING/i.test(summary.status)) return 'running';
  return 'unknown';
}

function conversationIdOf(result) {
  return [result, result?.conversationId, result?.conversation_id, result?.cascadeId, result?.cascade_id,
    result?.trajectoryId, result?.trajectory_id, result?.id, result?.conversation?.id,
    result?.conversation?.conversationId, result?.response?.conversationId].find(isConversationId);
}

function resolveRootId(id, summaryById) {
  let cur = id;
  const visited = new Set();
  for (let hops = 0; hops < 8 && cur && !visited.has(cur); hops++) {
    visited.add(cur);
    const s = summaryById.get(cur);
    if (!s || (!s.parentId && !s.nestingDepth)) return cur;
    if (!s.parentId || !summaryById.has(s.parentId)) return s.parentId || cur;
    cur = s.parentId;
  }
  return cur;
}

export function createDesktopPet({
  getPrefs, getContext, getTurn, newConversation, openConversation, disable,
  getSummaries = () => [], getActiveIds = () => [], now = Date.now,
  spawnChild = spawn, systemRoot = process.env.SystemRoot, log = console.error,
}) {
  let child = null;
  let attempted = false;
  let stopped = false;
  let pendingSend = false;
  let tracked = null;
  let mode = 'auto'; // 'auto' (global multi-task) | 'follow' (current chat only)
  let lastState = '';
  let lastHeroId = '';
  let lastHeroTitle = '';
  let lastFocusedKey = '';
  let dismissedFocusedKey = '';
  let prevFocusedId = '';
  let seeded = false;
  let briefCheerUntil = 0;
  const sessionStartedAt = now();
  const taskMemory = new Map();

  function safeGetTurn(id) {
    if (!isConversationId(id)) return null;
    try { return getTurn(id); } catch { return null; }
  }

  function safeGetSummaries() {
    try {
      const list = getSummaries();
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  function safeGetActiveIds() {
    try {
      const list = getActiveIds();
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  function write(message) {
    if (child?.stdin.writable) child.stdin.write(JSON.stringify(message) + '\n');
  }

  function ackTask(id) {
    if (isConversationId(id)) {
      const mem = taskMemory.get(id);
      if (mem) mem.unreadNotice = null;
      const focusedId = getContext().conversationId;
      if (id === focusedId && lastFocusedKey) dismissedFocusedKey = lastFocusedKey;
    }
    if (briefCheerUntil > now()) briefCheerUntil = 0;
  }

  function evaluateTasks(context) {
    const ts = now();
    const focusedId = isConversationId(context.conversationId) ? context.conversationId : '';
    const pinnedId = isConversationId(tracked?.id) ? tracked.id : '';
    const summaries = safeGetSummaries();
    const summaryById = new Map();
    for (const s of summaries) {
      if (isConversationId(s?.id)) summaryById.set(s.id, s);
    }
    const activeIdSet = new Set(safeGetActiveIds().filter(isConversationId));

    // When the user switches focus to another conversation inside Antigravity,
    // automatically clear any pending unread background notice for that target.
    if (focusedId && prevFocusedId && focusedId !== prevFocusedId) {
      const mem = taskMemory.get(focusedId);
      if (mem) mem.unreadNotice = null;
      dismissedFocusedKey = '';
    }
    if (focusedId) prevFocusedId = focusedId;

    // Group subagents (nestingDepth > 0 or parentId set) under their root top-level conversation.
    const childrenByRoot = new Map();
    for (const s of summaryById.values()) {
      if (s.nestingDepth > 0 || isConversationId(s.parentId)) {
        const rootId = resolveRootId(s.id, summaryById);
        if (isConversationId(rootId) && rootId !== s.id) {
          let list = childrenByRoot.get(rootId);
          if (!list) childrenByRoot.set(rootId, list = []);
          list.push(s);
        }
      }
    }

    // Build top-level candidate set.
    const candidateIds = new Set();
    if (focusedId) candidateIds.add(focusedId);
    if (pinnedId) candidateIds.add(pinnedId);
    for (const id of activeIdSet) {
      const s = summaryById.get(id);
      if (!s || (!s.nestingDepth && !isConversationId(s.parentId))) candidateIds.add(id);
    }
    for (const [id, mem] of taskMemory) {
      if (mem.everActive || mem.unreadNotice || ACTIVE_STATES.has(mem.lastState)) {
        candidateIds.add(id);
      }
    }
    for (const s of summaryById.values()) {
      if (s.nestingDepth > 0 || isConversationId(s.parentId)) continue;
      const running = s.status !== 'CASCADE_RUN_STATUS_IDLE' || s.notFullyIdle;
      const recent = s.lastModifiedMs > 0 && ts - s.lastModifiedMs < RECENT_CANDIDATE_MS;
      const hasActiveChild = (childrenByRoot.get(s.id) || []).some(
        c => c.status !== 'CASCADE_RUN_STATUS_IDLE' || c.notFullyIdle || activeIdSet.has(c.id),
      );
      if (running || recent || hasActiveChild) candidateIds.add(s.id);
    }

    // Prioritize and cap DB inspections so 1s polling stays negligible even with many chats.
    const orderedIds = [...candidateIds].sort((a, b) => {
      const score = id => {
        if (id === pinnedId) return 5;
        if (id === focusedId) return 4;
        const s = summaryById.get(id);
        if (s && (s.status !== 'CASCADE_RUN_STATUS_IDLE' || s.notFullyIdle)) return 3;
        const mem = taskMemory.get(id);
        if (mem?.unreadNotice || (mem && ACTIVE_STATES.has(mem.lastState))) return 2;
        return 1;
      };
      const diff = score(b) - score(a);
      if (diff !== 0) return diff;
      return (summaryById.get(b)?.lastModifiedMs || 0) - (summaryById.get(a)?.lastModifiedMs || 0);
    }).slice(0, 12);

    const tasks = [];
    let justCompletedAny = false;

    for (const id of orderedIds) {
      const summary = summaryById.get(id) || null;
      const turn = safeGetTurn(id);
      // Skip subagent DBs accidentally added via activeIdSet.
      if (turn?.subagent && id !== focusedId && id !== pinnedId) continue;

      const ownState = desktopPetTurnState(id, turn, summary);
      const children = childrenByRoot.get(id) || [];
      let activeSubagents = 0;
      let childApproval = false;
      let bestChildWorking = '';
      for (const child of children) {
        const childBusy = child.status !== 'CASCADE_RUN_STATUS_IDLE' || child.notFullyIdle || activeIdSet.has(child.id);
        if (!childBusy) continue;
        const cTurn = safeGetTurn(child.id);
        const cState = desktopPetTurnState(child.id, cTurn, child);
        if (cState === 'approval') {
          childApproval = true;
          activeSubagents++;
        } else if (WORKING_STATES.has(cState)) {
          activeSubagents++;
          if (!bestChildWorking || (WORKING_RANK[cState] || 0) > (WORKING_RANK[bestChildWorking] || 0)) {
            bestChildWorking = cState;
          }
        }
      }

      let effectiveState = ownState;
      if (ownState === 'approval' || childApproval) {
        effectiveState = 'approval';
      } else if (!ACTIVE_STATES.has(ownState)) {
        if (bestChildWorking) effectiveState = bestChildWorking;
        else if (summary?.notFullyIdle && ownState !== 'failed') effectiveState = 'running';
      }

      const endedAtMs = Number(turn?.turnMetrics?.endedAtMs || 0);
      const lastModifiedMs = Math.max(endedAtMs, Number(turn?.lastStepEpochMs || 0), summary?.lastModifiedMs || 0);
      const title = (id === pinnedId && tracked?.title) || summary?.title || '';

      let mem = taskMemory.get(id);
      if (!seeded) {
        mem = {
          lastState: effectiveState,
          lastEndedAtMs: endedAtMs,
          everActive: ACTIVE_STATES.has(effectiveState) || id === pinnedId,
          unreadNotice: null,
          lastSeenAt: ts,
        };
        taskMemory.set(id, mem);
      } else {
        if (!mem) {
          mem = {
            lastState: effectiveState,
            lastEndedAtMs: 0,
            everActive: ACTIVE_STATES.has(effectiveState) || id === pinnedId,
            unreadNotice: null,
            lastSeenAt: ts,
          };
          // A brand-new chat that finished within a single poll tick after session start.
          const freshTerminal = (effectiveState === 'completed' || effectiveState === 'failed') &&
            lastModifiedMs > sessionStartedAt && ts - lastModifiedMs < 15_000;
          if (freshTerminal) {
            mem.everActive = true;
            mem.unreadNotice = { state: effectiveState, key: `${id}:${effectiveState}:${endedAtMs || lastModifiedMs}`, at: ts };
            if (effectiveState === 'completed') justCompletedAny = true;
          }
          taskMemory.set(id, mem);
        } else {
          const wasActive = ACTIVE_STATES.has(mem.lastState);
          if (ACTIVE_STATES.has(effectiveState)) {
            mem.everActive = true;
            mem.unreadNotice = null;
          } else if (effectiveState === 'completed' || effectiveState === 'failed') {
            const newEnd = endedAtMs > 0 && endedAtMs > (mem.lastEndedAtMs || 0);
            if (wasActive || (mem.everActive && newEnd)) {
              mem.unreadNotice = { state: effectiveState, key: `${id}:${effectiveState}:${endedAtMs || ts}`, at: ts };
              if (effectiveState === 'completed') justCompletedAny = true;
            }
          } else if (effectiveState === 'interrupted') {
            mem.unreadNotice = null;
          }
          mem.lastState = effectiveState;
          if (endedAtMs > (mem.lastEndedAtMs || 0)) mem.lastEndedAtMs = endedAtMs;
          mem.lastSeenAt = ts;
        }
      }

      tasks.push({
        id,
        title,
        state: effectiveState,
        endedAtMs,
        lastModifiedMs,
        subagents: activeSubagents,
        unreadNotice: mem.unreadNotice,
        isFocused: id === focusedId,
        isPinned: id === pinnedId,
      });
    }

    seeded = true;

    // Prune stale idle memory entries.
    if (taskMemory.size > 48) {
      for (const [id, mem] of taskMemory) {
        if (id !== focusedId && id !== pinnedId && !mem.unreadNotice && !ACTIVE_STATES.has(mem.lastState) && ts - mem.lastSeenAt > MEMORY_PRUNE_MS) {
          taskMemory.delete(id);
        }
      }
    }

    const approvalTasks = tasks.filter(t => t.state === 'approval');
    const failedTasks = tasks.filter(t => t.unreadNotice?.state === 'failed');
    const workingTasks = tasks.filter(t => WORKING_STATES.has(t.state));
    const unreadDoneTasks = tasks.filter(t => t.unreadNotice?.state === 'completed');

    if (justCompletedAny && workingTasks.length > 0 && approvalTasks.length === 0 && failedTasks.length === 0) {
      briefCheerUntil = ts + BRIEF_CHEER_MS;
    }

    const focusedTask = tasks.find(t => t.id === focusedId) || null;
    if (focusedTask) {
      lastFocusedKey = `${focusedTask.id}:${focusedTask.state}:${focusedTask.endedAtMs || 0}`;
    } else {
      lastFocusedKey = '';
    }

    return {
      ts,
      focusedId,
      pinnedId,
      tasks,
      focusedTask,
      pinnedTask: tasks.find(t => t.id === pinnedId) || null,
      approvalTasks,
      failedTasks,
      workingTasks,
      unreadDoneTasks,
      summaryById,
    };
  }

  function pickHero(ev) {
    const { ts, focusedId, pinnedTask, focusedTask, approvalTasks, failedTasks, workingTasks, unreadDoneTasks } = ev;
    const byRecent = (a, b) => (b.lastModifiedMs || 0) - (a.lastModifiedMs || 0);

    // Pinned mode: stay locked to the pinned task, while still reporting background counts.
    if (pinnedTask) {
      const otherApprovals = approvalTasks.filter(t => t.id !== pinnedTask.id).length;
      const otherWorking = workingTasks.filter(t => t.id !== pinnedTask.id).length;
      const otherDone = unreadDoneTasks.filter(t => t.id !== pinnedTask.id).length;
      const otherFailed = failedTasks.filter(t => t.id !== pinnedTask.id).length;
      return {
        hero: pinnedTask,
        state: pinnedTask.state,
        animState: pinnedTask.state,
        noticeKey: pinnedTask.unreadNotice?.key || `${pinnedTask.id}:${WORKING_STATES.has(pinnedTask.state) ? 'working' : pinnedTask.state}:${otherApprovals}:${otherDone}`,
        counts: {
          approval: approvalTasks.length,
          failed: failedTasks.length,
          working: workingTasks.length,
          done: unreadDoneTasks.length,
          subagents: pinnedTask.subagents,
          otherApprovals,
          otherWorking,
          otherDone,
          otherFailed,
        },
        bubbleHidden: false,
      };
    }

    // Follow-current-only mode: mirror only the focused conversation.
    if (mode === 'follow') {
      const hero = focusedTask || { id: focusedId, title: '', state: focusedId ? 'unknown' : 'idle', subagents: 0, endedAtMs: 0 };
      const key = `${hero.id}:${WORKING_STATES.has(hero.state) ? 'working' : hero.state}:${hero.endedAtMs || 0}`;
      const hidden = Boolean(focusedId && lastFocusedKey && dismissedFocusedKey === lastFocusedKey && (hero.state === 'completed' || hero.state === 'failed'));
      return {
        hero,
        state: hero.state,
        animState: hero.state,
        noticeKey: key,
        counts: { approval: hero.state === 'approval' ? 1 : 0, failed: hero.state === 'failed' ? 1 : 0, working: WORKING_STATES.has(hero.state) ? 1 : 0, done: hero.state === 'completed' ? 1 : 0, subagents: hero.subagents || 0 },
        bubbleHidden: hidden,
      };
    }

    // Scheme A Auto Multi-Task Priority Arbitration:
    // P0: approval (explicit status=9 or prompt tool) > P1: unread failed > P2: working (prefer focused) > P3: unread completed > P4: focused fallback
    const counts = {
      approval: approvalTasks.length,
      failed: failedTasks.length,
      working: workingTasks.length,
      done: unreadDoneTasks.length,
      subagents: 0,
    };

    if (approvalTasks.length > 0) {
      const hero = approvalTasks.find(t => t.isFocused) || [...approvalTasks].sort(byRecent)[0];
      counts.subagents = hero.subagents;
      return {
        hero,
        state: 'approval',
        animState: 'approval',
        noticeKey: `approval:${hero.id}:${approvalTasks.length}`,
        counts,
        bubbleHidden: false,
      };
    }

    if (failedTasks.length > 0) {
      const hero = failedTasks.find(t => t.isFocused) || [...failedTasks].sort((a, b) => (b.unreadNotice?.at || 0) - (a.unreadNotice?.at || 0))[0];
      counts.subagents = hero.subagents;
      return {
        hero,
        state: 'failed',
        animState: 'failed',
        noticeKey: `failed:${hero.unreadNotice?.key || hero.id}:${failedTasks.length}`,
        counts,
        bubbleHidden: false,
      };
    }

    if (workingTasks.length > 0) {
      const focusedWorking = workingTasks.find(t => t.isFocused);
      const hero = focusedWorking || [...workingTasks].sort((a, b) => {
        const rd = (WORKING_RANK[b.state] || 0) - (WORKING_RANK[a.state] || 0);
        return rd !== 0 ? rd : byRecent(a, b);
      })[0];
      counts.subagents = hero.subagents;
      const cheer = ts < briefCheerUntil;
      return {
        hero,
        state: hero.state,
        animState: cheer ? 'completed' : hero.state,
        noticeKey: `working:${hero.id}:${counts.done}`,
        counts,
        bubbleHidden: false,
      };
    }

    if (unreadDoneTasks.length > 0) {
      const hero = [...unreadDoneTasks].sort((a, b) => (b.unreadNotice?.at || 0) - (a.unreadNotice?.at || 0))[0];
      return {
        hero,
        state: 'completed',
        animState: 'completed',
        noticeKey: `done:${hero.unreadNotice?.key || hero.id}:${unreadDoneTasks.length}`,
        counts,
        bubbleHidden: false,
      };
    }

    // Fallback: focused conversation (already acked or idle/interrupted).
    const hero = focusedTask || { id: focusedId, title: '', state: focusedId ? 'unknown' : 'idle', subagents: 0, endedAtMs: 0 };
    const dismissed = Boolean(focusedId && lastFocusedKey && dismissedFocusedKey === lastFocusedKey && (hero.state === 'completed' || hero.state === 'failed'));
    return {
      hero,
      state: hero.state,
      animState: hero.state,
      noticeKey: `focus:${hero.id}:${WORKING_STATES.has(hero.state) ? 'working' : hero.state}:${hero.endedAtMs || 0}`,
      counts,
      bubbleHidden: dismissed,
    };
  }

  async function onLine(owner, line) {
    if (child !== owner || stopped || !getPrefs().showDesktopPet || line.length > 40_000) return;
    let data;
    try { data = JSON.parse(line); } catch { return; }
    if (data?.action === 'hide') {
      disable();
      sync();
      return;
    }
    if (data?.action === 'ack') {
      ackTask(isConversationId(data.id) ? data.id : lastHeroId);
      sync();
      return;
    }
    if (data?.action === 'mode' && (data.mode === 'auto' || data.mode === 'follow') && !pendingSend) {
      mode = data.mode;
      tracked = null;
      sync();
      return;
    }
    if (data?.action === 'pin' && !pendingSend) {
      const id = isConversationId(data.id) ? data.id : (lastHeroId || getContext().conversationId);
      if (isConversationId(id)) {
        const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim().slice(0, 80) : lastHeroTitle;
        tracked = { id, anchor: getContext().conversationId, title };
      }
      sync();
      return;
    }
    if (data?.action === 'follow' && !pendingSend) {
      tracked = null;
      sync();
      return;
    }
    if (data?.action === 'open' && !pendingSend) {
      const id = isConversationId(data.id) ? data.id : (lastHeroId || tracked?.id || getContext().conversationId);
      ackTask(id);
      const opened = isConversationId(id) && await openConversation(id, tracked?.anchor).catch(() => false);
      if (child === owner) write({ result: opened ? 'opened' : 'openUnavailable' });
      sync();
      return;
    }
    if (data?.action !== 'send' || pendingSend) return;
    const message = typeof data.message === 'string' ? data.message.trim() : '';
    const { projectId, conversationId } = getContext();
    if (!message || message.length > 4000) { write({ result: 'invalidPrompt' }); return; }
    // A click is bound to the project the pet displayed when the user pressed Send.
    if (!isProjectId(projectId) || data.projectId !== projectId) {
      write({ result: 'projectChanged' });
      sync();
      return;
    }
    pendingSend = true;
    let result;
    try {
      const id = conversationIdOf(await newConversation(message, projectId));
      if (id) {
        const title = message.split('\n')[0].slice(0, 80);
        tracked = { id, anchor: conversationId, title };
        taskMemory.set(id, { lastState: 'queued', lastEndedAtMs: 0, everActive: true, unreadNotice: null, lastSeenAt: now() });
      }
      result = id ? 'sent' : 'unconfirmed';
    } catch {
      result = 'unconfirmed';
    } finally {
      pendingSend = false;
    }
    if (child === owner) write({ result });
    sync();
  }

  function start() {
    attempted = true;
    if (!systemRoot) return;
    const powershell = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
      /^(SystemRoot|windir|TEMP|TMP|USERPROFILE|LOCALAPPDATA|APPDATA|PATH|PATHEXT)$/i.test(key)));
    const owner = child = spawnChild(powershell, [
      '-NoProfile', '-NonInteractive', '-Sta', '-ExecutionPolicy', 'Bypass', '-File', script,
    ], { cwd: systemRoot, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const input = createInterface({ input: owner.stdout });
    input.on('line', line => {
      void onLine(owner, line).catch(() => log('[agy-capsule] desktop pet action failed'));
    });
    owner.stdin.on('error', () => {}); // Closing the desktop window can break a pending write.
    owner.stderr.resume(); // Consume helper diagnostics without logging user input or paths.
    owner.once('error', () => log('[agy-capsule] could not start desktop pet'));
    owner.once('close', code => {
      input.close();
      if (child !== owner) return;
      child = null;
      if (code) log('[agy-capsule] desktop pet exited; toggle its setting to restart it');
    });
    lastState = '';
  }

  function close() {
    const owner = child;
    child = null;
    owner?.stdin.end(); // EOF also closes the helper when the sidecar is killed.
  }

  function sync() {
    const prefs = getPrefs();
    if (stopped || !prefs.showDesktopPet) {
      close();
      attempted = false;
      return;
    }
    if (!child && !attempted) {
      try { start(); } catch { log('[agy-capsule] could not start desktop pet'); }
    }
    if (!child) return;
    const context = getContext();
    const { projectId } = context;
    const ev = evaluateTasks(context);
    const picked = pickHero(ev);
    const heroId = picked.hero?.id || '';
    lastHeroId = heroId;
    lastHeroTitle = picked.hero?.title || '';

    const state = {
      state: picked.state,
      animState: picked.animState,
      targetId: isConversationId(heroId) ? heroId : '',
      noticeKey: picked.noticeKey,
      bubbleHidden: picked.bubbleHidden === true,
      isBackground: Boolean(isConversationId(heroId) && ev.focusedId && heroId !== ev.focusedId),
      projectId: isProjectId(projectId) ? projectId : '',
      canOpen: isConversationId(heroId),
      pinned: !!tracked,
      mode,
      title: lastHeroTitle,
      counts: picked.counts,
      language: prefs.settingsLanguage,
    };
    const key = JSON.stringify(state);
    if (key === lastState) return;
    lastState = key;
    write(state);
  }

  return { sync, stop() { stopped = true; close(); } };
}
