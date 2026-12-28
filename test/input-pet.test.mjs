import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { INPUT_PET_CSS, PET_STATES, SPRITE, buildPetView, createPetImageStore, petSignature, readPetImages } from '../agy-capsule/sidecars/agy_capsule/input_pet.mjs';
import { createPresentation } from '../agy-capsule/sidecars/agy_capsule/ui.mjs';
import { DEFAULT_SETTINGS, normalizeSettings } from '../agy-capsule/sidecars/agy_capsule/settings.mjs';
import { buildRuntimeBundle } from '../agy-capsule/sidecars/agy_capsule/deck_injector.mjs';

const presentation = createPresentation();

test('input pet is off by default, defaults to built-in Isuzu Ren, and validates settings', () => {
  assert.equal(DEFAULT_SETTINGS.inputPet, false);
  assert.equal(DEFAULT_SETTINGS.inputPetKind, 'ren');
  assert.equal(DEFAULT_SETTINGS.inputPetPosition, 100);
  assert.equal(DEFAULT_SETTINGS.inputPetPreferSide, false);
  assert.equal(normalizeSettings({ inputPetPosition: -1 }).inputPetPosition, 100);
  assert.equal(normalizeSettings({ inputPetPosition: 'center' }).inputPetPosition, 50);
  const legacy = normalizeSettings({ inputPetPosition: 'side', inputPetKind: 'gemini' });
  assert.deepEqual([legacy.inputPetPosition, legacy.inputPetPreferSide, legacy.inputPetKind], [50, true, 'ren']);
  const prefs = normalizeSettings({ inputPetPosition: 0, inputPetPreferSide: true, inputPetSize: 180 });
  const view = buildPetView({ prefs, presentation });
  assert.equal(view.position, 0);
  assert.equal(view.preferSide, true);
  assert.equal(view.size, 180);
  assert.notEqual(petSignature(view), petSignature({ ...view, position: 25 }));
  assert.notEqual(petSignature(view), petSignature({ ...view, preferSide: false }));
  const next = normalizeSettings({ inputPet: true, inputPetKind: 'sprite', inputPetSize: 300, inputPetImages: ['done', 'nope', 'idle', 'approval'] });
  assert.deepEqual([next.inputPet, next.inputPetKind, next.inputPetSize, next.inputPetImages], [true, 'ren', 64, ['idle', 'done', 'approval']]);
});

test('built-in Isuzu Ren loads all six lossless animated WebPs with single-play failed animation', () => {
  const images = readPetImages('ren');
  assert.equal(readPetImages('ren'), images);
  assert.deepEqual(Object.keys(images), PET_STATES);
  assert.equal(PET_STATES.length, 6);
  for (const state of PET_STATES) {
    const url = images[state].dataUrl;
    assert.match(url, /^data:image\/webp;base64,/);
    const bytes = Buffer.from(url.split(',')[1], 'base64');
    assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');
    assert.ok(bytes.includes('ANIM') && bytes.includes('ANMF') && bytes.includes('VP8L'), state);
    if (state === 'failed') {
      const animIdx = bytes.indexOf('ANIM');
      assert.ok(animIdx > 0);
      assert.equal(bytes.readUInt16LE(animIdx + 12), 1, 'failed WebP plays once (loop_count=1) and holds collapsed frame');
    }
  }
  const view = buildPetView({ prefs: { ...DEFAULT_SETTINGS, language: 'zh-CN' }, presentation, images });
  assert.equal(view.kind, 'ren');
  assert.equal(new Set(Object.values(view.images)).size, PET_STATES.length);
  assert.equal(view.labels.done, '完成啦！');
  assert.equal(view.approvalLabel, '那个…选哪个好呢？');
  assert.equal(view.approvalReadyTip, '选好啦？点提交吧～');
  assert.doesNotMatch(JSON.stringify(view), /base64/);
});

test('custom mode overlays user pictures onto built-in Isuzu Ren per state', t => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-pet-custom-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = createPetImageStore(dir);
  const gif = 'data:image/gif;base64,' + Buffer.from('GIF89a' + '\0'.repeat(10), 'latin1').toString('base64');
  assert.deepEqual(store.save('running', gif), { ok: true });
  assert.deepEqual(store.save('approval', gif), { ok: true });
  assert.deepEqual(store.save('party', gif), { error: 'state' });
  assert.deepEqual(store.present(), ['running', 'approval']);
  assert.deepEqual(readdirSync(dir).sort(), ['pet-approval.gif', 'pet-running.gif']);
  const merged = readPetImages('custom', store);
  assert.equal(merged.running.dataUrl, gif);
  assert.equal(merged.approval.dataUrl, gif);
  assert.match(merged.idle.dataUrl, /^data:image\/webp;base64,/, 'unset custom state falls back to built-in Isuzu Ren');
  store.remove('running');
  assert.deepEqual(store.present(), ['approval']);
});

test('runtime bundle carries Isuzu Ren input pet with drag and question-bubble support', () => {
  assert.ok(SPRITE.edge > 0 && SPRITE.edge < SPRITE.height);
  const { code } = buildRuntimeBundle(1);
  assert.ok(code.includes('createInputPetRuntime') && code.includes('applyInputPet') && code.includes('ackInputPetSync'));
  assert.match(INPUT_PET_CSS, /:host\{[^}]*z-index:30\b/, 'input pet paints above the chat fade and composer menu');
  assert.doesNotThrow(() => new Function(code));
  const m = code.match(/const ACTION_BTN_RE = (\/.*?\/[a-z]*);/);
  assert.ok(m, 'ACTION_BTN_RE exported in runtime bundle');
  const re = new Function(`return ${m[1]};`)();
  for (const ok of ['提交', '提交 ↵', '跳过', '确认', '允许一次', 'Submit', 'Confirm', 'Skip', 'Allow once']) {
    assert.equal(re.test(ok), true, `expected match for "${ok}"`);
  }
  for (const no of ['继续生成更多', '提交记录', 'Summary', '']) {
    assert.equal(re.test(no), false, `expected no match for "${no}"`);
  }
});
