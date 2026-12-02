// Bot thinking runs here so the UI never freezes.
import { decide } from '../ai/bot.js';
import { nextBotOffer } from '../ai/driver.js';

self.onmessage = e => {
  const { id, state, p, tried } = e.data;
  try {
    let offer = null;
    if (state.phase === 'main' && state.cur === p) {
      offer = nextBotOffer(state, { turn: state.turn, tried: new Set(tried) });
    }
    self.postMessage(offer ? { id, offer } : { id, action: decide(state, p) });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.stack || err) });
  }
};
