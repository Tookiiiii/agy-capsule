import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  classifyQuotaFailure,
  createQuotaScheduler,
  QUOTA_BASE_INTERVAL_MS,
  QUOTA_JITTER_MS,
  QUOTA_COMPLETION_DELAY_MIN_MS,
  QUOTA_COMPLETION_DELAY_MAX_MS,
  QUOTA_AUTO_FORCE_REFRESH_MIN_GAP_MS,
  QUOTA_STEP_THROTTLE_MS,
  QUOTA_RATE_LIMIT_BACKOFF_MS,
  QUOTA_ERROR_BACKOFF_STEPS_MS,
} from '../agy-capsule/sidecars/agy_capsule/quota_scheduler.mjs';
import {
  buildRuntimeBundle,
  createQuotaSnapshot,
  normalizeQuotaGroups,
  readComposerQuota,
  readNativeReduxQuota,
} from '../agy-capsule/sidecars/agy_capsule/deck_injector.mjs';
import { createPresentation } from '../agy-capsule/sidecars/agy_capsule/ui.mjs';

function createFakeClock(start = 1_000_000) {
  let current = start;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => current,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { id, fn, at: current + ms, delay: ms });
      return id;
    },
    clearTimer: id => { timers.delete(id); },
    activeCount: () => timers.size,
    pendingDelays: () => [...timers.values()].map(t => t.delay),
    async advance(ms) {
      const target = current + ms;
      while (true) {
        let earliest = null;
        for (const t of timers.values()) {
          if (t.at <= target && (!earliest || t.at < earliest.at)) earliest = t;
        }
        if (!earliest) break;
        current = earliest.at;
        timers.delete(earliest.id);
        earliest.fn();
        await Promise.resolve();
        await Promise.resolve();
      }
      current = target;
    },
    async flush() {
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

test('fallback loop uses recursive setTimeout with 60s +/- 15s jitter and resets on each fetch', async () => {
  const clock = createFakeClock();
  const samples = [0, 0.5, 1]; // -> 45s, 60s, 75s
  let idx = 0;
  let calls = 0;
  const scheduler = createQuotaScheduler({
    now: clock.now,
    random: () => samples[idx++ % samples.length],
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    fetcher: async () => { calls++; return { ok: true }; },
  });

  scheduler.setActive(true);
  await clock.flush();
  assert.equal(calls, 1, 'initial activation fetches once');
  assert.deepEqual(clock.pendingDelays(), [QUOTA_BASE_INTERVAL_MS - QUOTA_JITTER_MS]);

  await clock.advance(44_999);
  assert.equal(calls, 1);
  await clock.advance(1);
  assert.equal(calls, 2);
  assert.deepEqual(clock.pendingDelays(), [QUOTA_BASE_INTERVAL_MS]);

  await clock.advance(60_000);
  assert.equal(calls, 3);
  assert.deepEqual(clock.pendingDelays(), [QUOTA_BASE_INTERVAL_MS + QUOTA_JITTER_MS]);

  scheduler.dispose();
  assert.equal(clock.activeCount(), 0);
});

test('blur/hidden stops all timers immediately with 0 background fetches; focus applies 30s cooldown', async () => {
  const clock = createFakeClock();
  let calls = 0;
  const scheduler = createQuotaScheduler({
    now: clock.now,
    random: () => 0.5, // 60s
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    fetcher: async () => { calls++; return { ok: true }; },
  });

  scheduler.setActive(true);
  await clock.flush();
  assert.equal(calls, 1);
  assert.equal(clock.activeCount(), 1);

  // Window blurs / hides: timer destroyed, 0 requests during long idle.
  scheduler.setActive(false);
  assert.equal(clock.activeCount(), 0);
  await clock.advance(10 * 60_000);
  assert.equal(calls, 1, 'strictly 0 background quota fetches while inactive');

  // Return after >= 30s -> immediate 1 fetch + reset fallback timer.
  scheduler.setActive(true);
  await clock.flush();
  assert.equal(calls, 2);
  assert.deepEqual(clock.pendingDelays(), [60_000]);

  // Leave for 20s (< 30s cooldown) and return -> NO immediate fetch, resume timer.
  scheduler.setActive(false);
  assert.equal(clock.activeCount(), 0);
  await clock.advance(20_000);
  scheduler.setActive(true);
  await clock.flush();
  assert.equal(calls, 2, 'cooldown < 30s does not fire immediately on refocus');
  assert.equal(clock.activeCount(), 1);

  // Remaining 40s expires -> fallback fires.
  await clock.advance(40_000);
  assert.equal(calls, 3);

  scheduler.dispose();
});

test('completion hook waits 1.5s-2.5s, uses forceRefresh with 30s burst coalescing, and preserves background completions for refocus', async () => {
  const clock = createFakeClock();
  const calls = [];
  const scheduler = createQuotaScheduler({
    now: clock.now,
    random: () => 0.5, // completion delay = 2000ms, fallback = 60_000ms
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    fetcher: async ({ reason, forceRefresh }) => { calls.push({ reason, forceRefresh }); return { ok: true }; },
  });

  scheduler.setActive(true);
  await clock.flush();
  assert.deepEqual(calls, [{ reason: 'focus', forceRefresh: false }], 'passive focus uses LS 300s cache (forceRefresh: false)');

  await clock.advance(25_000);
  scheduler.notifyCompletion();
  const midDelay = Math.round((QUOTA_COMPLETION_DELAY_MIN_MS + QUOTA_COMPLETION_DELAY_MAX_MS) / 2);
  assert.equal(midDelay, 2_000);
  await clock.advance(midDelay - 1);
  assert.equal(calls.length, 1);
  await clock.advance(1);
  assert.deepEqual(calls[1], { reason: 'completion', forceRefresh: true }, 'turn completion breaks LS 300s cache after accounting settle window');
  assert.deepEqual(clock.pendingDelays(), [60_000]);

  // Burst turn completions within 30s coalesce to a single trailing forceRefresh.
  await clock.advance(5_000);
  scheduler.notifyCompletion();
  await clock.advance(5_000);
  scheduler.notifyCompletion();
  assert.equal(calls.length, 2, 'burst completions within 30s do not spam forceRefresh');
  await clock.advance(QUOTA_AUTO_FORCE_REFRESH_MIN_GAP_MS - 10_000);
  assert.equal(calls.length, 3, 'trailing coalesced completion fires once at 30s boundary');
  assert.deepEqual(calls[2], { reason: 'completion', forceRefresh: true });

  // While inactive, completion hook schedules 0 background timers/fetches,
  // but records pendingCompletion so refocusing refreshes automatically.
  scheduler.setActive(false);
  scheduler.notifyCompletion();
  assert.equal(clock.activeCount(), 0);
  assert.equal(scheduler.getState().pendingCompletion, true);
  await clock.advance(20_000);
  assert.equal(calls.length, 3, 'strictly 0 background requests while inactive');

  // Refocus after 20s (< 30s auto forceRefresh gap): coalesces to the remaining 10s boundary.
  scheduler.setActive(true);
  await clock.flush();
  assert.equal(calls.length, 3);
  await clock.advance(10_000);
  assert.deepEqual(calls[3], { reason: 'focus-completion', forceRefresh: true });
  assert.equal(scheduler.getState().pendingCompletion, false);

  scheduler.dispose();
});

test('step progress obeys strict >=30s throttle, ignores inactive state, and external native Redux updates avoid duplicate RPCs', async () => {
  const clock = createFakeClock();
  const calls = [];
  const scheduler = createQuotaScheduler({
    now: clock.now,
    random: () => 0.5,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    fetcher: async ({ reason, forceRefresh }) => { calls.push({ reason, forceRefresh }); return { ok: true }; },
  });

  scheduler.setActive(true);
  await clock.flush();
  assert.deepEqual(calls, [{ reason: 'focus', forceRefresh: false }]);

  // Mid-turn step progress after 5s waits the remaining throttle window to satisfy 30s floor.
  await clock.advance(5_000);
  scheduler.notifyStepProgress();
  await clock.advance(QUOTA_STEP_THROTTLE_MS - 5_000 - 1);
  assert.equal(calls.length, 1);
  await clock.advance(1);
  assert.deepEqual(calls[1], { reason: 'step-progress', forceRefresh: true });

  // While inactive, mid-turn step progress must NOT mark pendingCompletion.
  scheduler.setActive(false);
  scheduler.notifyStepProgress();
  assert.equal(scheduler.getState().pendingCompletion, false);
  scheduler.setActive(true);
  await clock.flush();
  assert.equal(calls.length, 2, 'glancing back mid-tool-run does not trigger focus-completion');

  // External native Redux success resets fallback timer and force-refresh baseline so no duplicate RPC fires.
  await clock.advance(20_000);
  scheduler.recordExternalSuccess(clock.now());
  assert.deepEqual(clock.pendingDelays(), [60_000]);
  await clock.advance(59_999);
  assert.equal(calls.length, 2, 'fallback timer was reset by native Redux update');
  await clock.advance(1);
  assert.deepEqual(calls[2], { reason: 'fallback', forceRefresh: false });

  scheduler.dispose();
});

test('readNativeReduxQuota parses Antigravity Redux modelQuotaApi cleanly with standard billingMode enum', () => {
  const mockStore = {
    getState: () => ({
      modelQuotaApi: {
        queries: {
          all: {
            status: 'fulfilled',
            fulfilledTimeStamp: 1798643970000,
            data: {
              groups: [{
                displayName: 'Gemini Models',
                description: 'Models within this group: Gemini Neon',
                buckets: [
                  { window: 'weekly', displayName: 'Weekly Limit Remaining', remaining: { case: 'remainingFraction', value: 0.96 }, resetTime: { seconds: 1798955359n } },
                  { window: '5h', displayName: 'Five Hour Limit Remaining', remaining: { case: 'remainingFraction', value: 0.86 }, resetTime: { seconds: '1798660132' } },
                ],
              }],
            },
          },
        },
      },
      userStatus: { userTier: { id: 'g1-pro-tier' } },
    }),
  };

  const quota = readNativeReduxQuota(mockStore);
  assert.ok(quota);
  assert.equal(quota.at, 1798643970000);
  assert.equal(quota.billingMode, 'other');
  assert.equal(quota.groups.length, 1);
  assert.equal(quota.groups[0].buckets.length, 2);
  assert.equal(quota.groups[0].buckets[1].remainingFraction, 0.86);
  assert.equal(quota.groups[0].buckets[1].resetTime, new Date(1798660132 * 1000).toISOString());

  // Safe null fallback on missing/malformed stores
  assert.equal(readNativeReduxQuota(null), null);
  assert.equal(normalizeQuotaGroups(null), null);
});

test('readComposerQuota passes forceRefresh=true and falls back cleanly on non-rate-limit host argument errors', async () => {
  const makeFooter = retrieveUserQuotaSummary => {
    const trigger = {
      __reactFiber$test: {
        memoizedProps: { value: { core: { cloudCodeService: { retrieveUserQuotaSummary } } } },
        return: null,
      },
    };
    return { querySelector: sel => (sel === 'button[data-testid="model-selector-trigger"]' ? trigger : null) };
  };
  const sampleReply = {
    response: {
      groups: [{
        displayName: 'Gemini Models',
        buckets: [{ window: '5h', displayName: '5h', remaining: { case: 'remainingFraction', value: 0.72 } }],
      }],
    },
  };

  const seenArgs = [];
  const okFooter = makeFooter(async (...args) => { seenArgs.push(args); return sampleReply; });
  assert.equal((await readComposerQuota(okFooter, { forceRefresh: false }))[0].buckets[0].remainingFraction, 0.72);
  assert.equal((await readComposerQuota(okFooter, { forceRefresh: true }))[0].buckets[0].remainingFraction, 0.72);
  assert.deepEqual(seenArgs, [[], [true]]);

  const fallbackArgs = [];
  const legacyFooter = makeFooter(async (...args) => {
    fallbackArgs.push(args);
    if (args.length > 0) throw new Error('invalid_argument: unexpected field');
    return sampleReply;
  });
  assert.equal((await readComposerQuota(legacyFooter, { forceRefresh: true }))[0].buckets[0].remainingFraction, 0.72);
  assert.deepEqual(fallbackArgs, [[true], []]);

  let rateCalls = 0;
  const limitedFooter = makeFooter(async () => {
    rateCalls++;
    throw Object.assign(new Error('HTTP 429 too many requests'), { status: 429 });
  });
  await assert.rejects(() => readComposerQuota(limitedFooter, { forceRefresh: true }), /429/);
  assert.equal(rateCalls, 1);
});

test('server loadQuotaOnce stratifies forceRefresh with HTTP 400 fallback + body cancel, and observeNativeQuota respects accountLookupDone', async t => {
  const home = mkdtempSync(join(tmpdir(), 'agy-quota-force-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const env = {
    HOME: home,
    USERPROFILE: home,
    ANTIGRAVITY_EXECUTABLE_DATA_DIR: home,
    ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:55931',
    ANTIGRAVITY_CSRF_TOKEN: 'fixture-csrf',
  };
  const old = Object.fromEntries(Object.keys(env).map(k => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => { for (const [k, v] of Object.entries(old)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });

  const sentBodies = [];
  let cancelCount = 0;
  let rejectForceWith400 = false;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (url.endsWith('/RetrieveUserQuotaSummary')) {
      sentBodies.push(opts.body);
      if (rejectForceWith400 && opts.body.includes('forceRefresh')) {
        return { ok: false, status: 400, body: { cancel: async () => { cancelCount++; } } };
      }
      return {
        ok: true,
        json: async () => ({
          groups: [{ displayName: 'Gemini Models', buckets: [{ window: '5h', remainingFraction: 0.64 }] }],
        }),
      };
    }
    throw new Error('unexpected url: ' + url);
  });

  const { loadQuotaOnce, observeNativeQuota, inspectConversation } = await import('../agy-capsule/sidecars/agy_capsule/server.mjs?quota-force-test');

  assert.equal((await loadQuotaOnce({ reason: 'fallback' })).ok, true);
  assert.equal(sentBodies.at(-1), '{}');

  assert.equal((await loadQuotaOnce({ reason: 'manual' })).ok, true);
  assert.equal(sentBodies.at(-1), '{"forceRefresh":true}');

  rejectForceWith400 = true;
  assert.equal((await loadQuotaOnce({ reason: 'completion' })).ok, true);
  assert.equal(cancelCount, 1);
  assert.deepEqual(sentBodies.slice(-2), ['{"forceRefresh":true}', '{}']);

  const newerAt = Date.now() + 2_000;
  observeNativeQuota({
    at: newerAt,
    billingMode: 'other',
    groups: [{ displayName: 'Gemini Models', buckets: [{ window: '5h', remainingFraction: 0.55 }] }],
  });
  const snap = await inspectConversation();
  assert.equal(snap.quotaGroups[0].buckets[0].remainingFraction, 0.55);
  assert.equal(snap.quotaUpdatedAt, newerAt);
  assert.equal(existsSync(join(home, '.gemini', 'config', 'agy-capsule', 'quota-history.json')), false);

  observeNativeQuota({
    at: newerAt - 10_000,
    billingMode: 'other',
    groups: [{ displayName: 'Gemini Models', buckets: [{ window: '5h', remainingFraction: 0.99 }] }],
  });
  const afterStale = await inspectConversation();
  assert.equal(afterStale.quotaGroups[0].buckets[0].remainingFraction, 0.55);
});

test('a completion arriving during an in-flight passive fetch is preserved and runs a follow-up forceRefresh', async () => {
  const clock = createFakeClock();
  const calls = [];
  let releasePassive;
  const scheduler = createQuotaScheduler({
    now: clock.now,
    random: () => 0.5,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    fetcher: ({ reason, forceRefresh }) => {
      calls.push({ reason, forceRefresh });
      if (calls.length === 1) {
        return new Promise(resolve => { releasePassive = () => resolve({ ok: true }); });
      }
      return Promise.resolve({ ok: true });
    },
  });

  scheduler.setActive(true);
  assert.deepEqual(calls, [{ reason: 'focus', forceRefresh: false }]);

  // Turn completes while the passive focus fetch is still in flight.
  scheduler.notifyCompletion();
  assert.equal(scheduler.getState().pendingCompletion, true);

  // Passive fetch finishes -> schedules follow-up completion forceRefresh automatically.
  releasePassive();
  await clock.flush();
  assert.equal(calls.length, 1);

  const midDelay = Math.round((QUOTA_COMPLETION_DELAY_MIN_MS + QUOTA_COMPLETION_DELAY_MAX_MS) / 2);
  await clock.advance(midDelay);
  assert.deepEqual(calls[1], { reason: 'completion', forceRefresh: true });
  assert.equal(scheduler.getState().pendingCompletion, false);

  scheduler.dispose();
});

test('in-flight lock and manual refresh 1s debounce prevent overlapping requests', async () => {
  const clock = createFakeClock();
  let calls = 0;
  let release;
  const scheduler = createQuotaScheduler({
    now: clock.now,
    random: () => 0.5,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    fetcher: () => {
      calls++;
      return new Promise(resolve => { release = () => resolve({ ok: true }); });
    },
  });

  scheduler.setActive(true);
  assert.equal(calls, 1);
  // Concurrent triggers while request is in flight are dropped/merged.
  scheduler.requestManualRefresh();
  scheduler.notifyCompletion();
  assert.equal(calls, 1);

  release();
  await clock.flush();

  // Rapid manual clicks within 1000ms are debounced.
  scheduler.requestManualRefresh();
  assert.equal(calls, 2);
  release();
  await clock.flush();

  await clock.advance(300);
  scheduler.requestManualRefresh();
  scheduler.requestManualRefresh();
  assert.equal(calls, 2, 'second click within 1s is debounced');

  await clock.advance(700);
  assert.equal(calls, 3, 'debounced manual refresh fires at 1s mark');
  release();
  await clock.flush();

  scheduler.dispose();
});

test('403/429 pauses polling for 15m and manual refresh recovers; transient errors back off 2m -> 5m -> 10m', async () => {
  assert.equal(classifyQuotaFailure({ status: 403 }), 'rate_limited');
  assert.equal(classifyQuotaFailure({ status: 429 }), 'rate_limited');
  assert.equal(classifyQuotaFailure({ status: 500, body: { code: 'permission_denied' } }), 'rate_limited');
  assert.equal(classifyQuotaFailure({ error: new Error('RESOURCE_EXHAUSTED') }), 'rate_limited');
  assert.equal(classifyQuotaFailure({ status: 502 }), 'transient');

  const clock = createFakeClock();
  let mode = 'transient';
  let calls = 0;
  const scheduler = createQuotaScheduler({
    now: clock.now,
    random: () => 0.5,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    fetcher: async () => {
      calls++;
      if (mode === 'transient') return { ok: false, status: 503 };
      if (mode === 'rate_limited') return { ok: false, status: 403 };
      return { ok: true };
    },
  });

  scheduler.setActive(true);
  await clock.flush();
  assert.equal(calls, 1);
  assert.deepEqual(clock.pendingDelays(), [QUOTA_ERROR_BACKOFF_STEPS_MS[0]]); // 2m

  await clock.advance(QUOTA_ERROR_BACKOFF_STEPS_MS[0]);
  assert.equal(calls, 2);
  assert.deepEqual(clock.pendingDelays(), [QUOTA_ERROR_BACKOFF_STEPS_MS[1]]); // 5m

  await clock.advance(QUOTA_ERROR_BACKOFF_STEPS_MS[1]);
  assert.equal(calls, 3);
  assert.deepEqual(clock.pendingDelays(), [QUOTA_ERROR_BACKOFF_STEPS_MS[2]]); // 10m

  // Switch to 403 -> enters 15m pause.
  mode = 'rate_limited';
  await clock.advance(QUOTA_ERROR_BACKOFF_STEPS_MS[2]);
  assert.equal(calls, 4);
  assert.equal(scheduler.getState().paused, true);
  assert.deepEqual(clock.pendingDelays(), [QUOTA_RATE_LIMIT_BACKOFF_MS]);

  // Blur + refocus during 403 pause does NOT fire upstream requests.
  scheduler.setActive(false);
  await clock.advance(60_000);
  scheduler.setActive(true);
  await clock.flush();
  assert.equal(calls, 4, 'refocus during 403 pause must not fetch');

  // Manual refresh clears pause and recovers.
  mode = 'ok';
  scheduler.requestManualRefresh();
  await clock.flush();
  assert.equal(calls, 5);
  assert.equal(scheduler.getState().paused, false);
  assert.deepEqual(clock.pendingDelays(), [60_000]);

  scheduler.dispose();
});

test('runtime bundle serializes scheduler cleanly, quotaStaleNote formats paused state, and snapshot retains valid data across 60s+ cycles', () => {
  const bundle = buildRuntimeBundle(12345);
  assert.ok(bundle.code.includes('createQuotaScheduler'));
  assert.ok(bundle.code.includes('classifyQuotaFailure'));
  assert.ok(bundle.code.includes('readNativeReduxQuota'));
  assert.ok(bundle.code.includes('findNativeReduxStore'));
  assert.ok(bundle.code.includes('removeEventListener'));
  // Ensure generated bundle is syntactically valid JavaScript.
  assert.doesNotThrow(() => new Function(bundle.code));

  const pres = createPresentation();
  assert.match(pres.quotaStaleNote(null, { language: 'en' }, true), /Paused/i);
  assert.match(pres.quotaStaleNote(null, { language: 'zh-CN' }, true), /已暂停/);

  let now = 10_000;
  const snap = createQuotaSnapshot(() => now);
  snap.observe({ groups: [{ displayName: 'Gemini', buckets: [] }], at: now, billingMode: 'sub' });
  now += 75_000; // Normal max jitter cycle should not drop or mark stale.
  const mid = snap.read();
  assert.ok(mid);
  assert.equal(mid.groups.length, 1);
  assert.equal(mid.stale, false);

  snap.observe({ stale: true, paused: true });
  const paused = snap.read();
  assert.equal(paused.paused, true);
  assert.equal(paused.stale, true);
  assert.equal(paused.groups.length, 1);
});
