import { GEO } from '../engine/geometry.js';
import { RES, COST, PIPS, DESERT, DEV, KNIGHT, ROADS, PLENTY, MONOPOLY, PLAYER_COLORS } from '../engine/constants.js';
import {
  newGame, applyAction, actors, legalRoads, legalSettlements, legalCities, robberVictims, canAfford,
  publicVP, totalVP, portRates, sum, isValidOffer, fmtRes,
} from '../engine/game.js';
import { decide, respondTrade } from '../ai/bot.js';
import { nextBotOffer, pickPartner } from '../ai/driver.js';
import { LEVELS, MAX_LEVEL, levelConfig, plies } from '../ai/levels.js';
import { RATINGS } from '../ai/ratings.js';

const ICON = ['🌲', '🧱', '🐑', '🌾', '🪨'];
const HEX_COLOR = ['#3f7d3a', '#b5553a', '#9ccc65', '#e8c547', '#8d8f99'];
const DESERT_COLOR = '#d9c38f';
const BOT_NAMES = ['Ada', 'Bram', 'Cleo', 'Dax', 'Edda', 'Finn'];
const SAVE_KEY = 'kolonizer.save.v1';
const CFG_KEY = 'kolonizer.config.v1';
const HUMAN = 'human';

const $ = s => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'onclick') e.onclick = v;
    else if (k === 'class') e.className = v;
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : String(k));
  return e;
};
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

let S = null;                 // game state
let me = 0;                   // human seat
let ui = { mode: null, busy: false, speed: 200, offerMs: 5000, gen: 0 };
let tradeCtx = { turn: -1, tried: new Set() };

// ------------------------------------------------------------------ menu

function levelLabel(l) {
  const c = levelConfig(l);
  const elo = RATINGS[l] ? ` · ${RATINGS[l]}` : '';
  return `${l}. ${c.name} (${plies(c)} ply${elo})`;
}

function renderMenu() {
  const cfg = store.get(CFG_KEY) || {};
  $('#cfg-name').value = cfg.name || 'You';
  $('#cfg-count').value = String(cfg.count || 3);
  $('#cfg-speed').value = String(cfg.speed || 200);
  $('#cfg-offer').value = String(cfg.offerMs || 5000);
  $('#cfg-random-order').checked = !!cfg.randomOrder;
  const drawBots = () => {
    const n = +$('#cfg-count').value;
    const box = $('#cfg-bots');
    box.innerHTML = '';
    for (let i = 0; i < n; i++) {
      const sel = el('select', { id: `cfg-bot-${i}` });
      for (let l = 1; l <= MAX_LEVEL; l++) sel.append(el('option', { value: l }, levelLabel(l)));
      sel.value = String((cfg.levels && cfg.levels[i]) || 4);
      box.append(el('label', { class: 'row' }, `${BOT_NAMES[i]}`, sel));
    }
  };
  $('#cfg-count').onchange = drawBots;
  drawBots();
  const t = $('#levels-table');
  t.innerHTML = '';
  t.append(el('tr', {}, el('th', {}, 'Level'), el('th', {}, 'Depth'), el('th', {}, 'Rolls'), el('th', {}, 'Plies'), el('th', {}, 'Elo')));
  for (let l = 1; l <= MAX_LEVEL; l++) {
    const c = LEVELS[l];
    t.append(el('tr', {}, el('td', {}, `${l}. ${c.name}`), el('td', {}, c.depth), el('td', {}, c.ahead), el('td', {}, plies(c)), el('td', {}, RATINGS[l] ?? '–')));
  }
  $('#btn-continue').hidden = !store.get(SAVE_KEY);
  showScreen('menu');
}

function showScreen(id) {
  $('#menu').hidden = id !== 'menu';
  $('#game').hidden = id !== 'game';
}

function startNew() {
  const n = +$('#cfg-count').value;
  const levels = [...Array(n).keys()].map(i => +$(`#cfg-bot-${i}`).value);
  const name = $('#cfg-name').value.trim() || 'You';
  const randomOrder = $('#cfg-random-order').checked;
  ui.speed = +$('#cfg-speed').value;
  ui.offerMs = +$('#cfg-offer').value;
  store.set(CFG_KEY, { name, count: n, levels, speed: ui.speed, offerMs: ui.offerMs, randomOrder });
  let seats = [{ name, bot: null }, ...levels.map((l, i) => ({ name: BOT_NAMES[i], bot: l }))];
  if (randomOrder) seats = seats.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
  S = newGame({ players: seats });
  S.humanName = name;
  begin();
}

function continueSaved() {
  const saved = store.get(SAVE_KEY);
  if (!saved) return;
  S = saved;
  const cfg = store.get(CFG_KEY) || {};
  ui.speed = cfg.speed || 200;
  ui.offerMs = cfg.offerMs || 5000;
  begin();
}

function begin() {
  me = S.players.findIndex(p => p.bot == null);
  ui = { ...ui, mode: null, busy: false, gen: ui.gen + 1 };
  tradeCtx = { turn: -1, tried: new Set() };
  closeModal();
  showScreen('game');
  save();
  render();
  loop();
}

function save() {
  if (!S) return;
  if (S.log.length > 400) S.log = S.log.slice(-300);
  if (S.phase === 'over') store.del(SAVE_KEY);
  else store.set(SAVE_KEY, S);
}

// ------------------------------------------------------------------ game flow

function act(action) {
  try {
    applyAction(S, action);
  } catch (e) {
    toast(e.message);
    return false;
  }
  ui.mode = null;
  save();
  render();
  loop();
  return true;
}

function loop() {
  if (!S) return;
  if (S.phase === 'over') { showGameOver(); return; }
  if (ui.busy) return;
  const who = actors(S);
  const bot = who.find(p => S.players[p].bot != null);
  if (S.phase === 'discard') {
    if (bot !== undefined) runBot(bot);
    else if (who.includes(me)) showDiscard();
    return;
  }
  if (bot !== undefined) runBot(bot);
  else if (S.phase === 'robber' && S.cur === me) ui.mode = 'robber', render();
}

// Bot thinking happens in a Web Worker when possible.
let worker = null, workerSeq = 0;
const workerWaiting = new Map();
try {
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = e => { const cb = workerWaiting.get(e.data.id); workerWaiting.delete(e.data.id); cb && cb(e.data); };
  worker.onerror = () => { worker = null; workerWaiting.forEach(cb => cb({ fallback: true })); workerWaiting.clear(); };
} catch { worker = null; }

function think(p, tried) {
  const local = () => {
    let offer = null;
    if (S.phase === 'main' && S.cur === p) offer = nextBotOffer(S, { turn: S.turn, tried: new Set(tried) });
    return offer ? { offer } : { action: decide(S, p) };
  };
  if (!worker) return new Promise(r => setTimeout(() => r(local()), 0));
  return new Promise(resolve => {
    const id = ++workerSeq;
    workerWaiting.set(id, res => resolve(res.fallback ? local() : res));
    const { log, ...state } = S;
    worker.postMessage({ id, state, p, tried });
  });
}

async function runBot(p) {
  ui.busy = true;
  const gen = ui.gen;
  setStatus(`${S.players[p].name} is thinking…`);
  const started = performance.now();
  if (tradeCtx.turn !== S.turn) tradeCtx = { turn: S.turn, tried: new Set() };
  const res = await think(p, [...tradeCtx.tried]);
  const wait = Math.max(0, ui.speed - (performance.now() - started));
  await new Promise(r => setTimeout(r, wait));
  if (gen !== ui.gen) return;
  if (res.error) {
    // Worker failed: retry on the main thread so the game never stalls.
    console.error(res.error);
    worker = null;
    ui.busy = false;
    runBot(p);
    return;
  }
  if (res.offer) {
    tradeCtx.tried.add(res.offer.key);
    await resolveBotOffer(res.offer);
    if (gen !== ui.gen) return;
    ui.busy = false;
    save(); render(); loop();
    return;
  }
  ui.busy = false;
  try {
    applyAction(S, res.action);
  } catch (e) {
    console.error('Bot made illegal move', res.action, e);
    // Fall back to a safe action so the game never stalls.
    const fallback = S.phase === 'main' ? { type: 'endTurn' } : S.phase === 'roll' ? { type: 'roll' } : null;
    if (fallback) applyAction(S, fallback); else return;
  }
  save(); render(); loop();
}

async function resolveBotOffer(offer) {
  const from = offer.from;
  const terms = `${resText(offer.give)} for ${resText(offer.get)}`;
  // Only stop for the human if they can actually take the deal; bot-to-bot trades stay instant.
  const humanAccepts = canAfford(S.players[me].res, offer.get) ? await offerPopup(offer) : false;
  const to = humanAccepts ? me : offer.accepters.length ? pickPartner(S, offer.accepters) : -1;
  if (to < 0) {
    logLocal(`${S.players[from].name} offered ${fmtRes(offer.give)} for ${fmtRes(offer.get)} — no takers`);
    return;
  }
  try {
    applyAction(S, { type: 'trade', to, give: offer.give, get: offer.get });
    feed(`${S.players[from].name} ⇄ ${to === me ? 'you' : S.players[to].name}: ${terms}`);
  } catch (e) { console.warn(e); }
}

/** Colonist-style popup: resolves true (accept) / false (decline or timeout). Board stays usable. */
function offerPopup(offer) {
  return new Promise(resolve => {
    const box = $('#offer');
    const bar = el('i');
    let done = false;
    const finish = v => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      box.hidden = true;
      box.innerHTML = '';
      resolve(v);
    };
    box.innerHTML = '';
    setStatus(`${S.players[offer.from].name} offers you a trade`);
    box.append(...[
      el('div', { class: 'who' }, `${S.players[offer.from].name} wants to trade`),
      el('div', { class: 'terms' },
        el('span', {}, el('small', {}, 'You get'), resText(offer.give)),
        el('span', {}, el('small', {}, 'You give'), resText(offer.get))),
      offer.accepters.length ? el('div', { class: 'muted' }, `${offer.accepters.map(a => S.players[a].name).join(', ')} accepted`) : null,
      el('div', { class: 'btns' },
        el('button', { onclick: () => finish(false) }, 'Decline'),
        el('button', { class: 'primary', onclick: () => finish(true) }, 'Accept')),
      el('div', { class: 'bar' }, bar)].filter(Boolean));
    box.hidden = false;
    bar.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: ui.offerMs, easing: 'linear', fill: 'forwards' });
    const timer = setTimeout(() => finish(false), ui.offerMs);
    pendingOfferCancel = () => finish(false);
  });
}
let pendingOfferCancel = null;

function feed(msg) {
  const box = $('#feed');
  const item = el('div', {}, msg);
  box.append(item);
  while (box.children.length > 3) box.firstChild.remove();
  setTimeout(() => item.remove(), 1800);
}

function logLocal(msg) { S.log.push({ turn: S.turn, msg }); }

// ------------------------------------------------------------------ rendering

function render() {
  if (!S) return;
  renderPlayers();
  renderBoard();
  renderStatus();
  renderHand();
  renderActions();
  renderLog();
}

function renderPlayers() {
  const box = $('#players');
  box.innerHTML = '';
  S.players.forEach((p, i) => {
    const isMe = i === me;
    const vp = isMe ? totalVP(S, i) : publicVP(S, i);
    const devs = sum(p.dev) + sum(p.newDev);
    box.append(el('div', { class: 'pl' + (i === S.cur ? ' cur' : ''), style: `border-color:${PLAYER_COLORS[i]}` },
      el('div', { class: 'nm' },
        el('span', {}, p.name, ' ', p.bot != null ? el('span', { class: 'lvl' }, `L${p.bot}`) : null),
        el('span', { class: 'vp' }, `${vp} VP`)),
      el('div', { class: 'st' },
        el('span', { title: 'Resource cards' }, `🂠 ${sum(p.res)}`),
        el('span', { title: 'Development cards' }, `★ ${devs}`),
        el('span', { title: 'Knights played' }, `⚔ ${p.knights}`),
        el('span', { title: 'Longest road' }, `═ ${p.roadLength}`),
        S.longest === i ? el('span', { class: 'badge' }, 'LR') : null,
        S.army === i ? el('span', { class: 'badge' }, 'LA') : null)));
  });
}

const SVGNS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'onclick') e.addEventListener('click', v);
    else if (k === 'text') e.textContent = v;
    else e.setAttribute(k, v);
  }
  return e;
}

function renderBoard() {
  const b = $('#board');
  b.innerHTML = '';
  b.setAttribute('viewBox', '-5.3 -4.75 10.6 9.5');
  const g = svg('g');
  b.append(g);
  // Ports
  for (const port of S.board.ports) {
    const [a, c] = GEO.edges[port.edge];
    const va = GEO.vertices[a], vc = GEO.vertices[c];
    const mx = (va.x + vc.x) / 2, my = (va.y + vc.y) / 2;
    const len = Math.hypot(mx, my);
    const px = mx + (mx / len) * 0.55, py = my + (my / len) * 0.55;
    g.append(svg('line', { x1: va.x, y1: va.y, x2: px, y2: py, class: 'portline' }));
    g.append(svg('line', { x1: vc.x, y1: vc.y, x2: px, y2: py, class: 'portline' }));
    g.append(svg('circle', { cx: px, cy: py, r: 0.3, fill: port.type === 'any' ? '#52677d' : HEX_COLOR[port.type], stroke: '#e9dfc7', 'stroke-width': 0.04 }));
    g.append(svg('text', { x: px, y: py, class: 'port', text: port.type === 'any' ? '3:1' : '2:1' }));
  }
  // Hexes
  const hexHits = ui.mode === 'robber' && S.cur === me && S.phase === 'robber';
  GEO.hexes.forEach((h, i) => {
    const pts = GEO.hexVertices[i].map(v => `${GEO.vertices[v].x},${GEO.vertices[v].y}`).join(' ');
    const r = S.board.res[i];
    g.append(svg('polygon', { points: pts, class: 'hex', fill: r === DESERT ? DESERT_COLOR : HEX_COLOR[r] }));
    const n = S.board.num[i];
    if (n) {
      const hot = n === 6 || n === 8;
      g.append(svg('circle', { cx: h.x, cy: h.y, r: 0.36, class: 'tok' }));
      g.append(svg('text', { x: h.x, y: h.y - 0.05, class: 'num' + (hot ? ' hot' : ''), text: n }));
      const pips = PIPS[n];
      for (let k = 0; k < pips; k++) {
        g.append(svg('circle', { cx: h.x + (k - (pips - 1) / 2) * 0.08, cy: h.y + 0.2, r: 0.025, class: 'pip' + (hot ? ' hot' : '') }));
      }
    }
    if (S.dice && S.board.num[i] === S.dice[0] + S.dice[1]) {
      g.append(svg('polygon', { points: pts, class: 'last' }));
    }
  });
  // Robber
  const rh = GEO.hexes[S.robber];
  g.append(svg('ellipse', { cx: rh.x + 0.38, cy: rh.y - 0.35, rx: 0.14, ry: 0.22, class: 'robber' }));
  g.append(svg('circle', { cx: rh.x + 0.38, cy: rh.y - 0.6, r: 0.1, class: 'robber' }));
  // Roads
  S.road.forEach((o, e) => {
    if (o < 0) return;
    const [a, c] = GEO.edges[e].map(v => GEO.vertices[v]);
    const x1 = a.x + (c.x - a.x) * 0.12, y1 = a.y + (c.y - a.y) * 0.12, x2 = c.x - (c.x - a.x) * 0.12, y2 = c.y - (c.y - a.y) * 0.12;
    g.append(svg('line', { x1, y1, x2, y2, class: 'road-outline' }));
    g.append(svg('line', { x1, y1, x2, y2, class: 'road', stroke: PLAYER_COLORS[o] }));
  });
  // Buildings
  S.bOwner.forEach((o, v) => {
    if (o < 0) return;
    const { x, y } = GEO.vertices[v];
    const fill = PLAYER_COLORS[o];
    if (S.bCity[v]) {
      g.append(svg('path', { d: `M${x - 0.24},${y + 0.17} v-0.22 l0.12,-0.12 l0.12,0.12 h0.24 v0.22 z`, fill, class: 'bld' }));
    } else {
      g.append(svg('path', { d: `M${x - 0.14},${y + 0.13} v-0.15 l0.14,-0.13 l0.14,0.13 v0.15 z`, fill, class: 'bld' }));
    }
  });
  // Interaction targets
  const myTurn = S.cur === me;
  let vSpots = [], eSpots = [];
  if (myTurn) {
    if (S.phase === 'setupSettlement') vSpots = legalSettlements(S, me, true);
    else if (S.phase === 'setupRoad' || S.phase === 'roadBuilding') eSpots = legalRoads(S, me);
    else if (S.phase === 'main') {
      if (ui.mode === 'settlement') vSpots = legalSettlements(S, me);
      if (ui.mode === 'city') vSpots = legalCities(S, me);
      if (ui.mode === 'road') eSpots = legalRoads(S, me);
    }
  }
  for (const e of eSpots) {
    const [a, c] = GEO.edges[e].map(v => GEO.vertices[v]);
    g.append(svg('line', {
      x1: a.x + (c.x - a.x) * 0.2, y1: a.y + (c.y - a.y) * 0.2, x2: c.x - (c.x - a.x) * 0.2, y2: c.y - (c.y - a.y) * 0.2,
      class: 'hit-e', onclick: () => act({ type: 'road', e }),
    }));
  }
  for (const v of vSpots) {
    const { x, y } = GEO.vertices[v];
    const type = S.phase === 'main' && ui.mode === 'city' ? 'city' : 'settlement';
    g.append(svg('circle', { cx: x, cy: y, r: 0.16, class: 'hit-v', onclick: () => act({ type, v }) }));
  }
  if (hexHits) {
    GEO.hexes.forEach((h, i) => {
      if (i === S.robber) return;
      const pts = GEO.hexVertices[i].map(v => `${GEO.vertices[v].x},${GEO.vertices[v].y}`).join(' ');
      g.append(svg('polygon', { points: pts, class: 'hit-h', onclick: () => chooseRobberHex(i) }));
    });
  }
}

const DIE = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];
function setStatus(t) { $('#status-text').textContent = t; }

function renderStatus() {
  $('#dice').textContent = S.dice ? `${DIE[S.dice[0]]}${DIE[S.dice[1]]} ${S.dice[0] + S.dice[1]}` : '';
  if (ui.busy) return;
  const cur = S.players[S.cur];
  const mine = S.cur === me;
  let t;
  switch (S.phase) {
    case 'setupSettlement': t = mine ? 'Place your settlement' : `${cur.name} is placing a settlement`; break;
    case 'setupRoad': t = mine ? 'Place a road next to it' : `${cur.name} is placing a road`; break;
    case 'roll': t = mine ? 'Your turn — roll the dice (or play a card)' : `${cur.name}'s turn`; break;
    case 'discard': t = S.discards[me] ? `Discard ${S.discards[me]} cards` : 'Waiting for discards'; break;
    case 'robber': t = mine ? 'Move the robber: tap a hex' : `${cur.name} is moving the robber`; break;
    case 'roadBuilding': t = mine ? `Place ${S.freeRoads} free road${S.freeRoads > 1 ? 's' : ''}` : `${cur.name} is building roads`; break;
    case 'main':
      t = mine ? ({ road: 'Tap where to build a road', settlement: 'Tap where to build a settlement', city: 'Tap a settlement to upgrade' }[ui.mode] || 'Build, trade or end your turn') : `${cur.name}'s turn`;
      break;
    case 'over': t = `${S.players[S.winner].name} wins!`; break;
    default: t = '';
  }
  setStatus(t);
}

function resText(arr) {
  return arr.map((c, i) => (c ? `${c}${ICON[i]}` : '')).filter(Boolean).join(' ') || '—';
}

function renderHand() {
  const box = $('#hand');
  box.innerHTML = '';
  const p = S.players[me];
  RES.forEach((r, i) => box.append(el('span', { class: 'chip' + (p.res[i] ? '' : ' zero'), title: r }, ICON[i], ' ', p.res[i])));
  DEV.forEach((d, i) => {
    if (p.dev[i]) box.append(el('span', { class: 'chip dev', title: d }, devIcon(i), ' ', p.dev[i]));
    if (p.newDev[i]) box.append(el('span', { class: 'chip dev new', title: d + ' (bought this turn)' }, devIcon(i), ' ', p.newDev[i]));
  });
  const rates = portRates(S, me);
  if (rates.some(r => r < 4)) box.append(el('span', { class: 'chip muted', title: 'Your trade rates' }, rates.map((r, i) => (r < 4 ? `${ICON[i]}${r}:1` : '')).filter(Boolean).join(' ')));
}
function devIcon(i) { return ['⚔', '🏆', '🛣', '🎁', '💰'][i]; }

function costText(c) { return c.map((n, i) => ICON[i].repeat(n)).join(''); }

function renderActions() {
  const box = $('#actions');
  box.innerHTML = '';
  const p = S.players[me];
  const mine = S.cur === me && !ui.busy;
  const main = mine && S.phase === 'main';
  const canDev = mine && (S.phase === 'main' || S.phase === 'roll') && !S.devPlayed && p.dev.some((c, i) => c > 0 && i !== 1);
  const mode = m => () => { ui.mode = ui.mode === m ? null : m; render(); };
  const btn = (label, cost, enabled, onclick, cls = '') =>
    el('button', { disabled: !enabled, onclick, class: cls }, label, cost ? el('span', { class: 'cost' }, cost) : null);
  box.append(
    btn('🎲 Roll', null, mine && S.phase === 'roll', () => act({ type: 'roll' }), mine && S.phase === 'roll' ? 'primary' : ''),
    btn('Road', costText(COST.road), main && canAfford(p.res, COST.road) && legalRoads(S, me).length > 0, mode('road'), ui.mode === 'road' ? 'active' : ''),
    btn('Settlement', costText(COST.settlement), main && canAfford(p.res, COST.settlement) && legalSettlements(S, me).length > 0, mode('settlement'), ui.mode === 'settlement' ? 'active' : ''),
    btn('City', costText(COST.city), main && canAfford(p.res, COST.city) && legalCities(S, me).length > 0, mode('city'), ui.mode === 'city' ? 'active' : ''),
    btn('Buy card', costText(COST.dev), main && canAfford(p.res, COST.dev) && S.deck.length > 0, () => act({ type: 'buyDev' })),
    btn('Play card', null, canDev, showPlayDev),
    btn('Trade', null, main && sum(p.res) > 0, showTrade),
    btn('End turn', null, main, () => act({ type: 'endTurn' }), main ? 'primary' : ''),
  );
}

function renderLog() {
  const box = $('#log');
  box.innerHTML = '';
  for (const l of S.log.slice(-80).reverse()) box.append(el('li', {}, l.msg));
}

// ------------------------------------------------------------------ modals

let modalBlocking = false;
function openModal(...content) {
  modalBlocking = false;
  const box = $('#modal-box');
  box.innerHTML = '';
  box.append(...content);
  $('#modal').hidden = false;
}
function closeModal() { $('#modal').hidden = true; }

function askModal(title, body, buttons) {
  return new Promise(resolve => {
    openModal(el('h2', {}, title), body,
      el('div', { class: 'btns' }, buttons.map(([label, val], i) =>
        el('button', { class: i === buttons.length - 1 ? 'primary' : '', onclick: () => { closeModal(); resolve(val); } }, label))));
    modalBlocking = true;
  });
}

function stepperRow(label, get, set, max) {
  const val = el('span', { class: 'val' }, get());
  const upd = () => { val.textContent = get(); };
  return el('div', { class: 'stepper' }, label,
    el('button', { onclick: () => { if (get() > 0) set(get() - 1); upd(); } }, '−'), val,
    el('button', { onclick: () => { if (get() < max()) set(get() + 1); upd(); } }, '+'));
}

function showDiscard() {
  const need = S.discards[me];
  const cards = [0, 0, 0, 0, 0];
  const p = S.players[me];
  const info = el('p', { class: 'muted' });
  const upd = () => { info.textContent = `Selected ${sum(cards)} / ${need}`; };
  const rows = RES.map((r, i) => stepperRow(`${ICON[i]} ${r} (${p.res[i]})`, () => cards[i], v => { cards[i] = v; upd(); }, () => Math.min(p.res[i], cards[i] + need - sum(cards))));
  upd();
  openModal(el('h2', {}, `Rolled a 7 — discard ${need} cards`), ...rows, info,
    el('div', { class: 'btns' }, el('button', { class: 'primary', onclick: () => {
      if (sum(cards) !== need) return toast(`Pick exactly ${need}`);
      closeModal();
      act({ type: 'discard', p: me, cards });
    } }, 'Discard')));
  modalBlocking = true;
}

function chooseRobberHex(hex) {
  const victims = robberVictims(S, hex, me);
  if (victims.length <= 1) return act({ type: 'robber', hex, victim: victims.length ? victims[0] : -1 });
  openModal(el('h2', {}, 'Steal from whom?'),
    el('div', { class: 'btns' }, victims.map(v => el('button', { onclick: () => { closeModal(); act({ type: 'robber', hex, victim: v }); } },
      `${S.players[v].name} (${sum(S.players[v].res)} cards)`))),
    el('div', { class: 'btns' }, el('button', { onclick: closeModal }, 'Cancel')));
}

function resPicker(onPick, disabled = () => false) {
  return el('div', { class: 'pick' }, RES.map((r, i) => el('button', { title: r, disabled: disabled(i), onclick: () => onPick(i) }, ICON[i])));
}

function showPlayDev() {
  const p = S.players[me];
  const items = [];
  if (p.dev[KNIGHT]) items.push(el('button', { onclick: () => { closeModal(); act({ type: 'knight' }) && (ui.mode = 'robber', render()); } }, `⚔ Knight (${p.dev[KNIGHT]}) — move the robber`));
  if (p.dev[ROADS]) items.push(el('button', { disabled: p.roads === 0, onclick: () => { closeModal(); act({ type: 'roadBuilding' }); } }, `🛣 Road building (${p.dev[ROADS]}) — 2 free roads`));
  if (p.dev[PLENTY]) items.push(el('button', { onclick: pickPlenty }, `🎁 Year of plenty (${p.dev[PLENTY]}) — take 2 cards`));
  if (p.dev[MONOPOLY]) items.push(el('button', { onclick: pickMonopoly }, `💰 Monopoly (${p.dev[MONOPOLY]}) — take all of one resource`));
  openModal(el('h2', {}, 'Play a development card'), el('div', { class: 'btns', style: 'flex-direction:column' }, items),
    el('div', { class: 'btns' }, el('button', { onclick: closeModal }, 'Cancel')));
}

function pickPlenty() {
  const chosen = [];
  const label = el('p', { class: 'muted' }, 'Pick 2 resources');
  const draw = () => {
    openModal(el('h2', {}, 'Year of plenty'), label, resPicker(i => {
      chosen.push(i);
      label.textContent = 'Chosen: ' + chosen.map(c => ICON[c]).join(' ');
      if (chosen.length === 2) { closeModal(); act({ type: 'plenty', r: chosen }); }
    }, i => S.bank[i] - chosen.filter(c => c === i).length <= 0),
    el('div', { class: 'btns' }, el('button', { onclick: closeModal }, 'Cancel')));
  };
  draw();
}

function pickMonopoly() {
  openModal(el('h2', {}, 'Monopoly — take all of:'), resPicker(i => { closeModal(); act({ type: 'monopoly', r: i }); }),
    el('div', { class: 'btns' }, el('button', { onclick: closeModal }, 'Cancel')));
}

function showTrade() {
  const p = S.players[me];
  const give = [0, 0, 0, 0, 0], get = [0, 0, 0, 0, 0];
  const results = el('div');
  const giveRows = RES.map((r, i) => stepperRow(`${ICON[i]} (${p.res[i]})`, () => give[i], v => { give[i] = v; if (v) get[i] = 0; redrawGet(); results.innerHTML = ''; }, () => p.res[i]));
  const getBox = el('div');
  const redrawGet = () => {
    getBox.innerHTML = '';
    RES.forEach((r, i) => getBox.append(stepperRow(`${ICON[i]}`, () => get[i], v => { get[i] = v; results.innerHTML = ''; }, () => (give[i] ? 0 : 19))));
  };
  redrawGet();
  const propose = () => {
    results.innerHTML = '';
    if (!isValidOffer(give, get)) return toast('Pick cards to give and to get (different resources)');
    const offer = { give: give.slice(), get: get.slice() };
    for (let o = 0; o < S.n; o++) {
      if (o === me) continue;
      const bot = S.players[o];
      const ok = bot.bot != null && respondTrade(S, o, me, offer.give, offer.get);
      results.append(el('div', { class: 'row' },
        el('span', {}, bot.name, ' ', ok ? el('span', { class: 'ok' }, 'accepts') : el('span', { class: 'no' }, canAfford(bot.res, offer.get) ? 'declines' : "can't")),
        ok ? el('button', { class: 'primary', onclick: () => { closeModal(); act({ type: 'trade', to: o, give: offer.give, get: offer.get }); } }, 'Trade') : null));
    }
  };
  // Bank / port trade
  const rates = portRates(S, me);
  let bankGive = -1;
  const bankInfo = el('p', { class: 'muted' }, 'Give:');
  const bankGet = el('div', { class: 'pick' });
  const bankGiveRow = resPicker(i => {
    bankGive = i;
    bankInfo.textContent = `Give ${rates[i]} ${ICON[i]} for 1 of:`;
    bankGet.innerHTML = '';
    RES.forEach((r, j) => bankGet.append(el('button', { disabled: j === i || S.bank[j] <= 0, onclick: () => { closeModal(); act({ type: 'bank', give: bankGive, get: j }); } }, ICON[j])));
  }, i => p.res[i] < rates[i]);
  openModal(
    el('h2', {}, 'Trade with players'),
    el('p', { class: 'muted' }, 'You give'), ...giveRows,
    el('p', { class: 'muted' }, 'You get'), getBox,
    el('div', { class: 'btns' }, el('button', { class: 'primary', onclick: propose }, 'Propose to all')),
    results,
    el('h2', { style: 'margin-top:16px' }, 'Trade with bank / port'),
    el('p', { class: 'muted' }, 'Rates: ' + rates.map((r, i) => `${ICON[i]} ${r}:1`).join('  ')),
    bankGiveRow, bankInfo, bankGet,
    el('div', { class: 'btns' }, el('button', { onclick: closeModal }, 'Close')));
}

function showGameOver() {
  const rows = S.players.map((p, i) => ({ p, i, vp: totalVP(S, i) })).sort((a, b) => b.vp - a.vp);
  openModal(el('h2', {}, S.winner === me ? '🏆 You win!' : `${S.players[S.winner].name} wins`),
    el('div', {}, rows.map(r => el('div', { class: 'row' }, el('span', {}, r.p.name, r.p.bot != null ? ` (L${r.p.bot} ${levelConfig(r.p.bot).name})` : ''), el('b', {}, `${r.vp} VP`)))),
    el('p', { class: 'muted' }, `${S.turn} turns`),
    el('div', { class: 'btns' },
      el('button', { onclick: () => { closeModal(); } }, 'View board'),
      el('button', { class: 'primary', onclick: () => { closeModal(); renderMenu(); } }, 'New game')));
}

let toastTimer = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

// ------------------------------------------------------------------ boot

$('#btn-new').onclick = startNew;
$('#btn-continue').onclick = continueSaved;
$('#btn-menu').onclick = () => { ui.gen++; ui.busy = false; pendingOfferCancel && pendingOfferCancel(); closeModal(); renderMenu(); };
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal' && !modalBlocking) closeModal(); });

renderMenu();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('./sw.js').then(() => {
    $('#offline-status').textContent = 'Ready to play offline.';
  }).catch(() => {
    $('#offline-status').textContent = 'Offline mode unavailable in this browser.';
  });
}
