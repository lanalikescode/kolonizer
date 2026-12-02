// Shared bot turn driver used by the UI and headless simulations.
import { applyAction, actors, publicVP } from '../engine/game.js';
import { decide, proposeTrade, respondTrade } from './bot.js';

/** Per-turn memory of trade offers already made, keyed by turn number. */
export function tradeMemory(ctx, s) {
  if (ctx.turn !== s.turn) { ctx.turn = s.turn; ctx.tried = new Set(); }
  return ctx.tried;
}

/**
 * Next bot trade offer for the current player, or null.
 * Returns {from, give, get, key, accepters} where accepters are bots that would accept.
 */
export function nextBotOffer(s, ctx) {
  const p = s.cur;
  if (s.phase !== 'main' || s.players[p].bot == null) return null;
  const tried = tradeMemory(ctx, s);
  const offer = proposeTrade(s, p, tried);
  if (!offer) return null;
  tried.add(offer.key);
  const accepters = [];
  for (let o = 0; o < s.n; o++) {
    if (o === p || s.players[o].bot == null) continue;
    if (respondTrade(s, o, p, offer.give, offer.get)) accepters.push(o);
  }
  return { from: p, give: offer.give, get: offer.get, key: offer.key, accepters };
}

/** Pick which accepting player gets the deal: the one furthest behind. */
export function pickPartner(s, accepters) {
  return accepters.slice().sort((a, b) => publicVP(s, a) - publicVP(s, b))[0];
}

/** Fully automatic step for all-bot games. Returns false if game over. */
export function autoStep(s, ctx) {
  const who = actors(s);
  if (!who.length) return false;
  const p = who[0];
  if (s.phase === 'main' && p === s.cur) {
    const offer = nextBotOffer(s, ctx);
    if (offer) {
      if (offer.accepters.length) {
        const to = pickPartner(s, offer.accepters);
        applyAction(s, { type: 'trade', to, give: offer.give, get: offer.get });
      }
      return true;
    }
  }
  applyAction(s, decide(s, p));
  return true;
}
