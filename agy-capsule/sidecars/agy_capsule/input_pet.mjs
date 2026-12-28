// The input pet follows the conversation: idle, working, done, error, asleep and approval/question prompts.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createWallpaperStore } from './launch_panel.mjs';

export const PET_STATES = ['idle', 'running', 'done', 'failed', 'sleeping'];
export const PET_OPTIONAL_STATES = ['approval'];
export const PET_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

// One picture per state, kept beside settings.json as pet-<state>.<ext>.
export function createPetImageStore(directory = join(homedir(), '.gemini', 'config', 'agy-capsule')) {
  const allStates = [...PET_STATES, ...PET_OPTIONAL_STATES];
  const stores = Object.fromEntries(allStates.map(state => [state, createWallpaperStore(directory, 'pet-' + state, PET_IMAGE_MAX_BYTES)]));
  return {
    read(state) { return stores[state]?.read() ?? null; },
    save(state, dataUrl) { return stores[state] ? stores[state].save(dataUrl) : { error: 'state' }; },
    remove(state) { stores[state]?.remove(); },
    present() { return PET_STATES.filter(state => stores[state].read()); },
  };
}

// Only load the bundled WebPs on first use. User uploads stay in their own store.
let geminiImages;
export function readPetImages(kind, customStore) {
  if (kind === 'gemini') {
    return geminiImages ??= Object.fromEntries(PET_STATES.map(state => {
      const bytes = readFileSync(new URL(`./input-pet/gemini/${state}.webp`, import.meta.url));
      const key = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
      return [state, { key, dataUrl: 'data:image/webp;base64,' + bytes.toString('base64') }];
    }));
  }
  const images = {};
  if (kind === 'custom') for (const state of [...PET_STATES, ...PET_OPTIONAL_STATES]) {
    const image = customStore.read(state);
    if (image) images[state] = image;
  }
  return images;
}

// What the page needs: wording, size and which pictures exist (by content key).
export function buildPetView({ prefs = {}, presentation, images = {} }) {
  const t = presentation.dictionaries[prefs.language] || presentation.dictionaries.en;
  const label = key => t[key] ?? presentation.dictionaries.en[key] ?? key;
  const kind = prefs.inputPetKind ?? 'sprite';
  return {
    size: Number(prefs.inputPetSize) || 56,
    position: prefs.inputPetPosition ?? 100,
    preferSide: prefs.inputPetPreferSide === true,
    kind,
    sprite: SPRITE,
    images: kind === 'sprite' ? {} : Object.fromEntries(Object.entries(images).map(([state, image]) => [state, image.key])),
    labels: Object.fromEntries(PET_STATES.map(state => [state, label('pet_' + state)])),
    approvalLabel: label('pet_approval'),
    approvalPromptTip: label('pet_approval_tip'),
    approvalReadyTip: label('pet_approval_ready'),
  };
}

export const petSignature = view => createHash('sha256').update(JSON.stringify(view)).digest('hex').slice(0, 16);

export const INPUT_PET_CSS = `
:host{all:initial;position:absolute;z-index:30;display:block;pointer-events:none;transition:left .22s cubic-bezier(.2,.8,.2,1)}
.pet{position:relative;width:100%;pointer-events:auto;cursor:pointer;user-select:none;-webkit-tap-highlight-color:transparent}
.pet svg{display:block;width:100%;height:auto;overflow:visible;image-rendering:pixelated}
.pet.dark svg{filter:drop-shadow(0 0 1px rgba(255,255,255,.55))}
.pet img{display:block;width:100%;height:auto;object-fit:contain;backface-visibility:hidden}
.img{position:relative;transform-origin:50% 100%}
.img .leaving{position:absolute;bottom:0;left:0;width:100%;pointer-events:none}
.head,.eyes,.zz,.drop,.heart,.spark,.img{transform-box:fill-box}
.head{transform-origin:50% 100%}
.eyes{transform-origin:50% 50%}
.open,.happy,.shut,.half,.zz,.drop,.heart,.frown,.spark{opacity:0}
.st-running .spark{opacity:1}
.st-failed .mouth{opacity:0}.st-failed .frown{opacity:1}
.st-idle .open,.st-running .open,.st-approval .open{opacity:1}
.st-done .happy{opacity:1}
.st-sleeping .shut{opacity:1}
.st-failed .half,.st-failed .drop{opacity:1}
.st-sleeping .zz{opacity:1}
.tip{position:absolute;right:0;bottom:calc(100% + 4px);white-space:nowrap;font:11px/1.4 system-ui,sans-serif;padding:3px 9px;border-radius:999px;
  background:var(--tip-bg,#fff);color:var(--tip-fg,#333);box-shadow:0 2px 10px rgba(0,0,0,.14);border:1px solid var(--tip-bd,transparent);
  opacity:0;transform:translateY(3px);transition:opacity .15s,transform .15s;pointer-events:none}
.pet:hover .tip,.pet:focus-visible .tip,.pet.tip-flash .tip{opacity:1;transform:none}
.pet:focus-visible{outline:none}
@media (prefers-reduced-motion:no-preference){
  .st-idle .eyes,.st-approval .eyes{animation:blink 4.6s infinite}
  .st-idle .head{animation:breathe 3.6s ease-in-out infinite}
  .st-running .spark{animation:twinkle .5s steps(2) infinite}
  .st-running .head{animation:bob .5s steps(1,end) infinite}
  .st-done .head,.st-done .img{animation:hop .5s ease-out 2}
  .st-failed .drop{animation:drip 1.8s ease-in infinite}
  .st-sleeping .head{animation:breathe 5s ease-in-out infinite}
  .st-sleeping .zz{animation:float 3s ease-in-out infinite}
  .pet:not(.custom).st-running .img{animation:bob .64s ease-in-out infinite}
  .pet:not(.custom).st-idle .img{animation:breathe 3.6s ease-in-out infinite}
  .poke .head,.poke .img{animation:hop .4s ease-out 1}
  .poke .heart{animation:heart .9s ease-out 1}
  .react .head,.react .img{animation:ren-nod .32s cubic-bezier(.22,1,.36,1) 1}
  .expect .head,.expect .img{animation:ren-expect .56s ease-in-out infinite}
}
@keyframes blink{0%,94%,100%{transform:scaleY(1)}97%{transform:scaleY(.1)}}
@keyframes twinkle{0%{opacity:1}100%{opacity:.15}}
@keyframes breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.03,.98)}}
@keyframes bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-2px)}}
@keyframes hop{0%,100%{transform:translateY(0)}40%{transform:translateY(-7px)}}
@keyframes ren-nod{0%,100%{transform:translateY(0)}45%{transform:translateY(-3.5px)}}
@keyframes ren-expect{0%,100%{transform:translateY(0)}50%{transform:translateY(-2.5px)}}
@keyframes drip{0%{transform:translateY(-2px);opacity:0}30%{opacity:1}100%{transform:translateY(5px);opacity:0}}
@keyframes float{0%{transform:translate(0,2px);opacity:0}30%{opacity:1}100%{transform:translate(3px,-6px);opacity:0}}
@keyframes heart{0%{transform:translateY(2px) scale(.6);opacity:0}30%{opacity:1}100%{transform:translateY(-9px) scale(1);opacity:0}}
`;

// The built-in sprite: a slim 32×24 pixel cat in profile, the Gemini character as a cat: blue-violet
// fur, pink ears and nose, odd eyes (red and gold). It stands on the input box's top edge.
export const SPRITE = { width: 32, height: 24, edge: 21.6 };
const PALETTE = {
  O: '#2a2350', E: '#6064e2', I: '#f3a6c0', H: '#6b6ff0', h: '#4c4fc9', L: '#a0a8ff', K: '#c48cf0',
  M: '#8d93a8', m: '#4b5063', V: '#8a5cf5', v: '#cdaaff', S: '#ffe3d6', s: '#f2c4b6',
  T: '#ffd76a', t: '#7fe3e0', G: '#3f3f55', g: '#c3c5d0', C: '#eceaff', N: '#f07c9c', B: '#ff9fb2', W: '#ffffff',
  R: '#e2445c', r: '#9b2140', Y: '#f0b43a', y: '#a8701c', D: '#8cc4f5', Z: '#6064e2', P: '#f06b7c', X: '#ffd76a',
};
const SPRITE_ROWS = [
  '................................',
  '...O............................',
  '...OO....OO.....................',
  '...OHO..OHIO.............OOO....',
  '...OIHOOHHIO..............HH....',
  '...OHHHHHHHO..............HHO...',
  '...OHHHHHHHO..............HHO...',
  '..OHHHHHHHHO..............HHO...',
  '..OHHHHHHHHO..............HO....',
  '...OHHHHHHHO..............HO....',
  '...OHHIHHHHO..OOOOOO.....HOH....',
  '....OOOOHHHHOOHHHHHHOOO.HOH.....',
  '........OHHHHHHHHHHHHHHOHH......',
  '.........OHHHHHHHHHHHHHHO.......',
  '.........OHHHHHHHHHHHHHHO.......',
  '.........OHOHHHHHHHHHHOHO.......',
  '.........HH.HHOOOOOOHH.HH.......',
  '.........HH.HH......HH.HH.......',
  '.........HH.HH......HH.HH.......',
  '.........HH.HH......HH.HH.......',
  '.........HH.HH......HH.HH.......',
  '.........OO.OO......OO.OO.......',
  '................................',
  '................................',
];
// Face and effect layers, switched by mood: { colour: [[x, y], …] }.
const SPRITE_LAYERS = {
  open: { R: [[4, 8], [4, 9]], Y: [[8, 8], [8, 9]], W: [] },
  happy: { O: [[3, 9], [4, 8], [5, 9], [7, 9], [8, 8], [9, 9]] },
  shut: { O: [[3, 8], [4, 9], [5, 8], [7, 8], [8, 9], [9, 8]] },
  half: { O: [[3, 7], [4, 7], [8, 7], [9, 7]], R: [[4, 9]], Y: [[8, 9]] },
  mouth: { O: [[5, 11], [6, 11], [7, 11]] },
  frown: { O: [[5, 12], [6, 11], [7, 12]] },
  blush: {  },
  drop: { D: [[13, 4], [12, 5], [13, 5], [14, 5], [13, 6]] },
  zz: { Z: [[13, 0], [14, 0], [15, 0], [16, 0], [15, 1], [14, 2], [13, 3], [14, 3], [15, 3], [16, 3], [17, -3], [18, -3], [19, -3], [18, -2], [17, -1], [18, -1], [19, -1]] },
  heart: { P: [[5, -4], [6, -4], [8, -4], [9, -4], [4, -3], [5, -3], [6, -3], [7, -3], [8, -3], [9, -3], [10, -3], [5, -2], [6, -2], [7, -2], [8, -2], [9, -2], [6, -1], [7, -1], [8, -1], [7, 0]] },
  spark: { X: [[1, 15], [0, 16], [1, 16], [2, 16], [1, 17], [30, 9], [29, 10], [30, 10], [31, 10], [30, 11]] },
};
function pixelSvg() {
  const unit = 64 / SPRITE.width, height = SPRITE.height * unit;
  const rect = (x, y, w, fill) => `<rect x="${(x * unit).toFixed(2)}" y="${(y * unit).toFixed(2)}" width="${(w * unit + 0.05).toFixed(2)}" height="${(unit + 0.05).toFixed(2)}" fill="${fill}"/>`;
  let body = '', hands = '';
  SPRITE_ROWS.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (row[x] === '.') continue;
      let w = 1;
      while (row[x + w] === row[x]) w++;
      // The paw tips: kept as their own group, moving with the rest of the cat.
      if (y >= Math.floor(SPRITE.edge)) hands += rect(x, y, w, PALETTE[row[x]]);
      else body += rect(x, y, w, PALETTE[row[x]]);
      x += w - 1;
    }
  });
  const layer = name => `<g class="${name}">${Object.entries(SPRITE_LAYERS[name]).map(([k, pixels]) => pixels.map(([x, y]) => rect(x, y, 1, PALETTE[k])).join('')).join('')}</g>`;
  return `<svg viewBox="0 0 64 ${height.toFixed(2)}" shape-rendering="crispEdges" aria-hidden="true">
${layer('zz')}${layer('heart')}${layer('spark')}
<g class="head">${body}${layer('blush')}<g class="eyes">${layer('open')}${layer('happy')}${layer('shut')}${layer('half')}</g>${layer('mouth')}${layer('frown')}${layer('drop')}<g class="hands">${hands}</g></g>
</svg>`;
}
export const PET_SPRITE_SVG = pixelSvg();
// The same pixels, for tools that export the desktop pet frames (scripts/render-pet-assets.py).
export const SPRITE_ART = { rows: SPRITE_ROWS, layers: SPRITE_LAYERS, palette: PALETTE };

// Runs in the host page; serialized into the deck bundle, so it uses no imports.
export function createInputPetRuntime(cssText, spriteSvg) {
  let view = null, sig = '', images = {};
  let host = null, container = null, restorePosition = null, resize = null, domObs = null, rendered = '';
  let lastRunning = new Map(), doneUntil = 0, pokeTimer = 0, reactTimer = 0, tipFlashTimer = 0, pulseTimer = 0, cardRaf = 0;
  let currentBox = null, currentState = 'idle', lastEntry = null;
  let activeCard = null, activeCardListeners = null, activeBubbleMode = '', activeDotsEl = null;
  let bubbleStyleEl = null, failedBlobUrl = '';
  const SLEEP_AFTER_MS = 10 * 60_000;
  const ACTION_BTN_RE = /^(?:(?:提交|确认|确定|允许|批准|跳过|拒绝|继续|总是允许|允许一次|全部允许)(?:\s|$|[↵⏎(（!！])|(?:Submit|Confirm|Proceed|Allow|Approve|Skip|Reject|Deny|Accept|Continue|Run)\b)/i;
  const CONFIRM_BTN_RE = /^(?:(?:提交|确认|确定|允许|批准|继续|总是允许|允许一次|全部允许)(?:\s|$|[↵⏎(（!！])|(?:Submit|Confirm|Proceed|Allow|Approve|Accept|Continue|Run)\b)/i;
  const DISMISS_BTN_RE = /^(?:(?:跳过|取消|拒绝|关闭)(?:\s|$|[↵⏎(（!！])|(?:Skip|Cancel|Reject|Deny|Close)\b)/i;
  const REN_BUBBLE_CSS = `
[data-agy-ren-bubble]{
  position:relative !important;
  box-sizing:border-box !important;
  overflow:visible !important;
  border-radius:18px !important;
  outline:none !important;
  transition:width .22s cubic-bezier(.2,.8,.2,1),max-width .22s cubic-bezier(.2,.8,.2,1),margin .22s cubic-bezier(.2,.8,.2,1),border-color .22s ease,box-shadow .22s ease !important;
}
[data-agy-ren-bubble="side"]{
  width:var(--agy-ren-bubble-w,calc(100% - 94px)) !important;
  max-width:var(--agy-ren-bubble-w,calc(100% - 94px)) !important;
  margin-left:var(--agy-ren-ml,0px) !important;
  margin-right:auto !important;
}
[data-agy-ren-bubble="above"]{
  margin-bottom:var(--agy-ren-lift,78px) !important;
}
[data-agy-ren-bubble][data-agy-ren-theme="dark"]{
  border:1.5px solid rgba(176,196,255,0.62) !important;
  box-shadow:inset 0 1px 0 rgba(226,224,255,0.16),0 10px 28px -10px rgba(79,134,247,0.34),0 0 16px -3px rgba(160,178,255,0.24) !important;
}
[data-agy-ren-bubble][data-agy-ren-theme="light"]{
  border:1.5px solid rgba(94,130,238,0.52) !important;
  box-shadow:inset 0 1px 0 rgba(255,255,255,0.82),0 10px 24px -10px rgba(79,134,247,0.22),0 0 14px -3px rgba(132,152,244,0.20) !important;
}
[data-agy-ren-bubble][data-agy-ren-pulse="1"][data-agy-ren-theme="dark"]{
  border-color:rgba(210,224,255,0.95) !important;
  box-shadow:inset 0 1px 0 rgba(235,235,255,0.28),0 10px 30px -8px rgba(79,134,247,0.52),0 0 22px -1px rgba(176,192,255,0.44) !important;
}
[data-agy-ren-bubble][data-agy-ren-pulse="1"][data-agy-ren-theme="light"]{
  border-color:rgba(66,112,242,0.90) !important;
  box-shadow:inset 0 1px 0 rgba(255,255,255,0.92),0 10px 28px -8px rgba(79,134,247,0.38),0 0 18px -1px rgba(110,144,248,0.34) !important;
}
[data-agy-ren-dots]{
  position:absolute;
  inset:0;
  pointer-events:none;
  overflow:visible;
  z-index:20;
}
[data-agy-ren-dots] > span{
  position:absolute;
  border-radius:999px;
  box-sizing:border-box;
  backdrop-filter:blur(8px);
  -webkit-backdrop-filter:blur(8px);
  transition:border-color .22s ease,box-shadow .22s ease,background-color .22s ease;
}
[data-agy-ren-bubble][data-agy-ren-theme="dark"] [data-agy-ren-dots] > span{
  background:rgba(44,49,68,0.62);
  border:1.4px solid rgba(176,196,255,0.68);
  box-shadow:inset 0 1px 0 rgba(232,236,255,0.22),0 2px 8px rgba(79,134,247,0.24),0 0 8px rgba(164,186,255,0.20);
}
[data-agy-ren-bubble][data-agy-ren-theme="light"] [data-agy-ren-dots] > span{
  background:rgba(248,250,255,0.82);
  border:1.4px solid rgba(94,130,238,0.58);
  box-shadow:inset 0 1px 0 rgba(255,255,255,0.88),0 2px 8px rgba(79,134,247,0.18),0 0 8px rgba(132,152,244,0.16);
}
[data-agy-ren-bubble][data-agy-ren-pulse="1"][data-agy-ren-theme="dark"] [data-agy-ren-dots] > span{
  border-color:rgba(216,228,255,0.96);
  box-shadow:0 0 12px rgba(176,196,255,0.55);
}
[data-agy-ren-bubble][data-agy-ren-pulse="1"][data-agy-ren-theme="light"] [data-agy-ren-dots] > span{
  border-color:rgba(66,112,242,0.92);
  box-shadow:0 0 10px rgba(94,130,238,0.42);
}
[data-agy-ren-bubble="side"] [data-agy-ren-dots] .d1,
[data-agy-ren-bubble="side-outer"] [data-agy-ren-dots] .d1{
  width:11px;height:11px;right:-17px;bottom:26px;
}
[data-agy-ren-bubble="side"] [data-agy-ren-dots] .d2,
[data-agy-ren-bubble="side-outer"] [data-agy-ren-dots] .d2{
  width:6px;height:6px;right:-26px;bottom:17px;
}
[data-agy-ren-bubble="above"] [data-agy-ren-dots] .d1{
  width:11px;height:11px;right:34px;bottom:-17px;
}
[data-agy-ren-bubble="above"] [data-agy-ren-dots] .d2{
  width:6px;height:6px;right:26px;bottom:-26px;
}
@media (prefers-reduced-motion:no-preference){
  [data-agy-ren-dots] .d1{animation:agy-ren-dot-float 2.8s ease-in-out infinite}
  [data-agy-ren-dots] .d2{animation:agy-ren-dot-float 2.8s ease-in-out .45s infinite}
}
@keyframes agy-ren-dot-float{
  0%,100%{transform:translateY(0)}
  50%{transform:translateY(-1.5px)}
}
`;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ensureBubbleStyle = () => {
    if (bubbleStyleEl?.isConnected) return;
    if (!document.head) return;
    bubbleStyleEl = document.createElement('style');
    bubbleStyleEl.setAttribute('data-agy-ren-bubble-css', '');
    bubbleStyleEl.textContent = REN_BUBBLE_CSS;
    document.head.appendChild(bubbleStyleEl);
  };
  const ensureCardDots = (card) => {
    if (activeDotsEl && activeDotsEl.isConnected && activeDotsEl.parentElement === card) return;
    activeDotsEl?.remove();
    const wrap = document.createElement('span');
    wrap.setAttribute('data-agy-ren-dots', '');
    wrap.setAttribute('aria-hidden', 'true');
    const d1 = document.createElement('span');
    d1.className = 'd1';
    const d2 = document.createElement('span');
    d2.className = 'd2';
    wrap.append(d1, d2);
    card.appendChild(wrap);
    activeDotsEl = wrap;
  };
  const triggerReact = (tipText = '') => {
    const pet = host?.shadowRoot?.querySelector('.pet');
    if (!pet) return;
    pet.classList.remove('react');
    void pet.offsetWidth;
    pet.classList.add('react');
    clearTimeout(reactTimer);
    reactTimer = setTimeout(() => host?.shadowRoot?.querySelector('.pet')?.classList.remove('react'), 360);
    if (tipText) flashTip(tipText, 1300);
  };
  const setExpect = (on) => {
    const pet = host?.shadowRoot?.querySelector('.pet');
    if (!pet) return;
    pet.classList.toggle('expect', on);
    if (on) {
      const tip = pet.querySelector('.tip');
      if (tip && view?.approvalReadyTip) tip.textContent = view.approvalReadyTip;
      pet.classList.add('tip-flash');
      clearTimeout(tipFlashTimer);
    } else {
      pet.classList.remove('tip-flash');
      const tip = pet.querySelector('.tip');
      if (tip) tip.textContent = labelFor(currentState);
    }
  };
  const flashTip = (text, ms = 1400) => {
    const pet = host?.shadowRoot?.querySelector('.pet');
    const tip = pet?.querySelector('.tip');
    if (!pet || !tip) return;
    tip.textContent = text;
    pet.classList.add('tip-flash');
    clearTimeout(tipFlashTimer);
    tipFlashTimer = setTimeout(() => {
      const p = host?.shadowRoot?.querySelector('.pet');
      if (!p) return;
      p.classList.remove('tip-flash');
      const t = p.querySelector('.tip');
      if (t) t.textContent = labelFor(currentState);
    }, ms);
  };
  const clearCard = () => {
    if (!activeCard) return;
    const card = activeCard;
    activeCard = null;
    activeBubbleMode = '';
    activeDotsEl?.remove();
    activeDotsEl = null;
    if (activeCardListeners) {
      card.removeEventListener('click', activeCardListeners.onClick, true);
      card.removeEventListener('input', activeCardListeners.onInput, true);
      card.removeEventListener('mouseover', activeCardListeners.onOver, true);
      card.removeEventListener('mouseout', activeCardListeners.onOut, true);
      activeCardListeners = null;
    }
    card.removeAttribute('data-agy-ren-bubble');
    card.removeAttribute('data-agy-ren-theme');
    card.removeAttribute('data-agy-ren-pulse');
    card.style.removeProperty('--agy-ren-bubble-w');
    card.style.removeProperty('--agy-ren-lift');
    card.style.removeProperty('--agy-ren-ml');
    setExpect(false);
  };
  const remove = () => {
    clearCard();
    if (cardRaf) { cancelAnimationFrame(cardRaf); cardRaf = 0; }
    domObs?.disconnect();
    domObs = null;
    resize?.disconnect();
    resize = null;
    host?.remove();
    host = null;
    if (container && restorePosition !== null) container.style.position = restorePosition;
    container = null;
    restorePosition = null;
    rendered = '';
    currentBox = null;
  };
  const darkAt = el => {
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const match = getComputedStyle(node).backgroundColor.match(/rgba?\(([^)]+)\)/);
      if (!match) continue;
      const [r, g, b, a = 1] = match[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      if (a > 0.5) return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5;
    }
    return matchMedia('(prefers-color-scheme: dark)').matches;
  };
  const hasVisualFrame = el => {
    try {
      const st = getComputedStyle(el);
      const rad = parseFloat(st.borderRadius) || 0;
      const bw = Math.max(parseFloat(st.borderTopWidth) || 0, parseFloat(st.borderRightWidth) || 0, parseFloat(st.borderBottomWidth) || 0, parseFloat(st.borderLeftWidth) || 0);
      const bg = st.backgroundColor || '';
      const hasBg = bg && bg !== 'transparent' && !/rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0\s*\)/.test(bg);
      return rad >= 6 || bw > 0 || hasBg || (st.backdropFilter && st.backdropFilter !== 'none');
    } catch { return false; }
  };
  const buttonLabel = btn => ((btn.textContent || '').replace(/\s+/g, ' ').trim() || btn.getAttribute('aria-label') || '').trim();
  const hasPromptControls = (el, awaitingApproval) => {
    const buttons = [...el.querySelectorAll('button, [role="button"]')].filter(b => {
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    if (!buttons.length) return false;
    const hasAction = buttons.some(b => ACTION_BTN_RE.test(buttonLabel(b)));
    const hasInputs = Boolean(el.querySelector('input, textarea, [role="radio"], [role="checkbox"], [contenteditable="true"]'));
    if (hasAction && (buttons.length >= 2 || hasInputs)) return true;
    if (awaitingApproval && buttons.length >= 2) return true;
    return false;
  };
  const isPromptCard = (el, box, boxRect, awaitingApproval) => {
    if (!el || el.nodeType !== 1 || el === host || el === document.body || el === document.documentElement) return false;
    if (el.hasAttribute('data-agy-input-pet') || el.contains(box) || box.contains(el)) return false;
    if (el.matches?.('[data-testid="conversation-view"], [data-testid="agent-input-box"]')) return false;
    if (el.querySelector?.('[data-testid="agent-response"], [data-testid="user-message"], [data-testid="conversation-view"], [data-testid="agent-input-box"]')) return false;
    const r = el.getBoundingClientRect();
    if (r.width < Math.max(200, boxRect.width * 0.42) || r.width > boxRect.width + 64) return false;
    if (r.height < 36 || r.height > Math.max(460, window.innerHeight * 0.74)) return false;
    if (r.bottom < boxRect.top - 140 || r.bottom > boxRect.top + 18) return false;
    if (el !== activeCard && r.bottom < boxRect.top - 48) return false;
    const overlap = Math.min(r.right, boxRect.right) - Math.max(r.left, boxRect.left);
    if (overlap < Math.min(r.width, boxRect.width) * 0.5) return false;
    return hasPromptControls(el, awaitingApproval);
  };
  const unwrapCard = (el, box, boxRect, awaitingApproval) => {
    let cur = el;
    for (let i = 0; i < 4 && cur; i++) {
      if (hasVisualFrame(cur)) return cur;
      const visChildren = [...cur.children].filter(ch => {
        const cr = ch.getBoundingClientRect();
        return cr.width > 0 && cr.height > 0;
      });
      if (visChildren.length === 1 && isPromptCard(visChildren[0], box, boxRect, awaitingApproval)) {
        cur = visChildren[0];
      } else break;
    }
    return cur;
  };
  const findQuestionCard = (box, awaitingApproval) => {
    if (!box?.isConnected) return null;
    const boxRect = box.getBoundingClientRect();
    if (boxRect.width < 160 || boxRect.height <= 0) return null;
    if (activeCard?.isConnected && isPromptCard(activeCard, box, boxRect, awaitingApproval)) {
      return activeCard;
    }
    const candidates = new Set();
    for (let node = box, depth = 0; node && node !== document.body && depth < 6; node = node.parentElement, depth++) {
      const parent = node.parentElement;
      if (!parent) break;
      for (const sib of parent.children) {
        if (sib !== node && sib !== host) candidates.add(sib);
      }
    }
    if (typeof document.elementsFromPoint === 'function') {
      const probes = [
        [boxRect.right - 36, boxRect.top - 24],
        [boxRect.left + boxRect.width * 0.5, boxRect.top - 28],
        [boxRect.left + 48, boxRect.top - 24],
      ];
      for (const [px, py] of probes) {
        if (px < 0 || py < 0 || px > window.innerWidth || py > window.innerHeight) continue;
        for (const hit of document.elementsFromPoint(px, py)) {
          if (hit === host || hit.closest?.('[data-agy-input-pet]')) continue;
          for (let anc = hit, d = 0; anc && anc !== document.body && d < 8; anc = anc.parentElement, d++) {
            if (anc.contains(box)) break;
            candidates.add(anc);
          }
        }
      }
    }
    let best = null, bestScore = -1;
    for (const raw of candidates) {
      if (!isPromptCard(raw, box, boxRect, awaitingApproval)) continue;
      const card = unwrapCard(raw, box, boxRect, awaitingApproval);
      if (!isPromptCard(card, box, boxRect, awaitingApproval)) continue;
      const r = card.getBoundingClientRect();
      const framed = hasVisualFrame(card) ? 1000 : 0;
      const areaBonus = Math.min(500, (r.width * r.height) / 400);
      const proximity = Math.max(0, 100 - Math.abs(boxRect.top - r.bottom));
      const score = framed + areaBonus + proximity;
      if (score > bestScore) { bestScore = score; best = card; }
    }
    return best;
  };
  const attachCardListeners = (card) => {
    const onClick = (ev) => {
      const btn = ev.target?.closest?.('button, [role="button"]');
      if (btn && DISMISS_BTN_RE.test(buttonLabel(btn))) return;
      if (btn && CONFIRM_BTN_RE.test(buttonLabel(btn))) {
        triggerReact();
        return;
      }
      if (btn || ev.target?.closest?.('[role="radio"], [role="checkbox"], [role="option"], label, li')) {
        triggerReact(view?.approvalPromptTip || '');
      }
    };
    const onInput = () => triggerReact();
    const onOver = (ev) => {
      const btn = ev.target?.closest?.('button, [role="button"]');
      if (btn && CONFIRM_BTN_RE.test(buttonLabel(btn))) setExpect(true);
    };
    const onOut = (ev) => {
      const btn = ev.target?.closest?.('button, [role="button"]');
      if (!btn || !CONFIRM_BTN_RE.test(buttonLabel(btn))) return;
      if (!ev.relatedTarget || !btn.contains(ev.relatedTarget)) setExpect(false);
    };
    card.addEventListener('click', onClick, true);
    card.addEventListener('input', onInput, true);
    card.addEventListener('mouseover', onOver, true);
    card.addEventListener('mouseout', onOut, true);
    activeCardListeners = { onClick, onInput, onOver, onOut };
  };
  const labelFor = state => state === 'approval'
    ? (view?.approvalLabel || view?.labels?.idle || '')
    : (view?.labels?.[state] || view?.labels?.idle || '');
  // The conversation's own record decides the mood; "done" is the moment a running turn ends cleanly.
  const stateOf = (data, conversationId, hasQuestionCard) => {
    const now = Date.now();
    const awaitingApproval = hasQuestionCard || data?.turnQueue?.hasApprovalWait === true;
    const running = data?.turnSpeed?.hasActiveStep === true;
    const failed = !running && data?.requestError?.kind && data.requestError.kind !== 'none';
    const was = lastRunning.get(conversationId);
    lastRunning.set(conversationId, running);
    if (lastRunning.size > 20) lastRunning.delete(lastRunning.keys().next().value);
    if (was && !running && !failed) doneUntil = now + 2600;
    if (awaitingApproval) return 'approval';
    if (running) return 'running';
    if (failed) return 'failed';
    if (now < doneUntil) return 'done';
    const last = Number(data?.lastStepEpochMs) || 0;
    if (last && now - last > SLEEP_AFTER_MS) return 'sleeping';
    return 'idle';
  };
  const renderedHeightOf = (size) => {
    const img = host?.shadowRoot?.querySelector('.img img:not(.leaving)');
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) return size * (img.naturalHeight / img.naturalWidth);
    return size * (view.sprite.height / view.sprite.width);
  };
  const syncQuestionBubble = (box, area, size, side, dark) => {
    const awaiting = lastEntry?.data?.turnQueue?.hasApprovalWait === true;
    const card = findQuestionCard(box, awaiting);
    if (!card) { clearCard(); return false; }
    ensureBubbleStyle();
    if (activeCard !== card) {
      clearCard();
      activeCard = card;
      attachCardListeners(card);
    }
    ensureCardDots(card);
    const boxRect = box.getBoundingClientRect();
    const renderedH = renderedHeightOf(size);
    const edgeFrac = side ? 1 : (view.sprite.edge / view.sprite.height);
    // Reserve space for Ren + two floating frosted thought-bubbles (11px -> 6px) with airy spacing.
    const reserve = Math.round(size + 32);
    const mode = side ? 'side-outer' : (boxRect.width - reserve >= 340 ? 'side' : 'above');
    activeBubbleMode = mode;
    const theme = dark ? 'dark' : 'light';
    if (card.getAttribute('data-agy-ren-bubble') !== mode) card.setAttribute('data-agy-ren-bubble', mode);
    if (card.getAttribute('data-agy-ren-theme') !== theme) card.setAttribute('data-agy-ren-theme', theme);
    if (mode === 'side') {
      const targetW = Math.max(280, Math.round(boxRect.width - reserve));
      const parentRect = card.parentElement?.getBoundingClientRect();
      const ml = parentRect && parentRect.width > boxRect.width + 6 ? Math.max(0, Math.round(boxRect.left - parentRect.left)) : 0;
      card.style.setProperty('--agy-ren-bubble-w', targetW + 'px');
      card.style.setProperty('--agy-ren-ml', ml + 'px');
      card.style.removeProperty('--agy-ren-lift');
    } else if (mode === 'above') {
      const lift = Math.round(renderedH * edgeFrac + 26);
      card.style.setProperty('--agy-ren-lift', lift + 'px');
      card.style.removeProperty('--agy-ren-bubble-w');
      card.style.removeProperty('--agy-ren-ml');
    } else {
      card.style.removeProperty('--agy-ren-bubble-w');
      card.style.removeProperty('--agy-ren-lift');
      card.style.removeProperty('--agy-ren-ml');
    }
    return true;
  };
  const place = () => {
    if (!host || !currentBox?.isConnected) return;
    const area = container.getBoundingClientRect(), box = currentBox.getBoundingClientRect();
    const gap = 8;
    const side = view.preferSide && area.right - box.right >= view.size + 2 * gap;
    const size = side ? view.size : Math.min(view.size, box.width);
    const dark = darkAt(currentBox);
    syncQuestionBubble(currentBox, area, size, side, dark);
    const renderedH = renderedHeightOf(size);
    const edgeFrac = side ? 1 : (view.sprite.edge / view.sprite.height);
    let left;
    if (side) {
      left = box.right + gap;
    } else if (activeCard && activeBubbleMode === 'side') {
      left = box.right - size - 2;
    } else {
      left = box.left + (box.width - size) * view.position / 100;
    }
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const snap = v => Math.round(v * dpr) / dpr;
    const topPx = (side ? box.bottom : box.top) - area.top + container.scrollTop - renderedH * edgeFrac;
    host.style.width = size + 'px';
    host.style.left = snap(left - area.left + container.scrollLeft) + 'px';
    host.style.top = snap(topPx) + 'px';
    host.style.transform = 'none';
  };
  const pictureFor = state => view.kind === 'sprite' ? '' : (images[state] || images.idle || '');
  const revokeFailedUrl = (immediate = false) => {
    const old = failedBlobUrl;
    if (!old) return;
    failedBlobUrl = '';
    const release = () => { try { URL.revokeObjectURL(old); } catch {} };
    if (immediate) release();
    else setTimeout(release, 400);
  };
  const displayPictureFor = (state) => {
    const raw = pictureFor(state);
    if (!raw || state !== 'failed' || !raw.startsWith('data:image/') || typeof URL?.createObjectURL !== 'function' || typeof Blob !== 'function') {
      revokeFailedUrl();
      return raw;
    }
    try {
      const sep = raw.indexOf(',');
      if (sep < 0) return raw;
      const mime = raw.slice(5, sep).split(';')[0] || 'image/webp';
      const bin = atob(raw.slice(sep + 1));
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const nextUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
      revokeFailedUrl();
      failedBlobUrl = nextUrl;
      return nextUrl;
    } catch {
      return raw;
    }
  };
  const markup = (state, dark) => {
    const picture = displayPictureFor(state);
    const body = picture ? `<div class="img"><img alt="" draggable="false" src="${esc(picture)}"></div>` : spriteSvg;
    const tipColors = dark
      ? '--tip-bg:rgba(36,41,58,.94);--tip-fg:#eef2ff;--tip-bd:rgba(164,186,255,.45)'
      : '--tip-bg:rgba(255,255,255,.96);--tip-fg:#2b3042;--tip-bd:rgba(94,130,238,.38)';
    const customCls = view.kind === 'custom' ? ' custom' : '';
    const txt = labelFor(state);
    return `<style>${cssText}</style><div class="pet st-${state}${dark ? ' dark' : ''}${customCls}" style="${tipColors}" tabindex="0" role="img" aria-label="${esc(txt)}"><span class="tip">${esc(txt)}</span>${body}</div>`;
  };
  const bindImgLoad = () => {
    const img = host?.shadowRoot?.querySelector('.img img');
    if (img && !img.complete) img.addEventListener('load', place, { once: true });
  };
  const switchPicture = (stage, picture) => {
    const current = stage.lastElementChild;
    stage.pending = null;
    if (current.getAttribute('src') === picture) return;
    const next = new Image();
    next.alt = '';
    next.draggable = false;
    stage.pending = next;
    next.onload = () => {
      if (!stage.isConnected || stage.pending !== next) return;
      stage.pending = null;
      stage.querySelector('.leaving')?.remove();
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        current.replaceWith(next);
        place();
        return;
      }
      current.className = 'leaving';
      stage.append(next);
      place();
      current.animate({ opacity: [1, 0] }, 220).onfinish = () => current.remove();
      next.animate({ opacity: [0, 1] }, { duration: 220, easing: 'ease-out' });
    };
    next.src = picture;
  };
  const isOwnNode = node => node?.nodeType === 1 && (node.hasAttribute?.('data-agy-ren-dots') || node.hasAttribute?.('data-agy-input-pet'));
  const scheduleDomSync = (records) => {
    if (Array.isArray(records) && records.every(r => [...r.addedNodes, ...r.removedNodes].every(isOwnNode))) return;
    if (cardRaf || !lastEntry || !view) return;
    cardRaf = requestAnimationFrame(() => {
      cardRaf = 0;
      if (lastEntry && view) sync(lastEntry);
    });
  };
  function sync(entry) {
    lastEntry = entry || null;
    const box = entry?.footer?.closest?.('[data-testid="agent-input-box"]');
    if (!view || !box) { remove(); return; }
    const owner = box.closest('[data-media-drop-scope]') || entry.view || box.parentElement;
    if (container !== owner) {
      remove();
      container = owner;
      if (getComputedStyle(container).position === 'static') { restorePosition = container.style.position; container.style.position = 'relative'; }
    }
    if (!host?.isConnected) {
      host = document.createElement('div');
      host.setAttribute('data-agy-input-pet', '');
      host.attachShadow({ mode: 'open' });
      host.shadowRoot.addEventListener('click', () => {
        const pet = host?.shadowRoot.querySelector('.pet');
        if (!pet) return;
        pet.classList.remove('poke');
        void pet.offsetWidth;
        pet.classList.add('poke');
        clearTimeout(pokeTimer);
        pokeTimer = setTimeout(() => host?.shadowRoot.querySelector('.pet')?.classList.remove('poke'), 900);
        if (activeCard?.isConnected) {
          activeCard.setAttribute('data-agy-ren-pulse', '1');
          clearTimeout(pulseTimer);
          pulseTimer = setTimeout(() => activeCard?.removeAttribute('data-agy-ren-pulse'), 560);
          flashTip(labelFor('approval'), 1600);
        }
      });
      container.appendChild(host);
      rendered = '';
      resize?.disconnect();
      resize = new ResizeObserver(place);
      resize.observe(container);
      domObs?.disconnect();
      domObs = new MutationObserver(scheduleDomSync);
      domObs.observe(container, { childList: true, subtree: true });
    }
    if (currentBox !== box) {
      if (currentBox) resize?.unobserve(currentBox);
      currentBox = box;
      resize?.observe(box);
    }
    const dark = darkAt(box);
    const area = container.getBoundingClientRect();
    const boxRect = box.getBoundingClientRect();
    const gap = 8;
    const side = view.preferSide && area.right - boxRect.right >= view.size + 2 * gap;
    const size = side ? view.size : Math.min(view.size, boxRect.width);
    const hasQuestionCard = syncQuestionBubble(box, area, size, side, dark);
    currentState = stateOf(entry.data, entry.conversationId || '', hasQuestionCard);
    const key = [sig, currentState, dark].join('|');
    if (key !== rendered) {
      const pet = host.shadowRoot.querySelector('.pet');
      const stage = pet?.querySelector('.img');
      const picture = pictureFor(currentState);
      if (pet && rendered.split('|')[0] === sig && rendered.split('|')[2] === String(dark) && !!stage === !!picture) {
        if (stage) switchPicture(stage, displayPictureFor(currentState));
        pet.className = pet.className.replace(/\bst-\w+/, 'st-' + currentState);
        const txt = labelFor(currentState);
        pet.setAttribute('aria-label', txt);
        if (!pet.classList.contains('tip-flash')) pet.querySelector('.tip').textContent = txt;
      } else {
        host.shadowRoot.innerHTML = markup(currentState, dark);
        bindImgLoad();
      }
      rendered = key;
    }
    place();
  }
  return {
    sync,
    apply(next, nextImages, nextSig) {
      view = next && typeof next === 'object' ? next : null;
      images = {};
      for (const [state, url] of Object.entries(nextImages || {})) if (typeof url === 'string' && url.startsWith('data:image/')) images[state] = url;
      sig = view ? String(nextSig || '') : '';
      rendered = '';
      if (!view) remove();
      return true;
    },
    state() { return { sig, mood: currentState }; },
    dispose() {
      view = null;
      lastEntry = null;
      clearTimeout(pokeTimer);
      clearTimeout(reactTimer);
      clearTimeout(tipFlashTimer);
      clearTimeout(pulseTimer);
      remove();
      revokeFailedUrl(true);
      bubbleStyleEl?.remove();
      bubbleStyleEl = null;
    },
  };
}
