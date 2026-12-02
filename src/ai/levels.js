// Bot strength ladder. Like a chess engine, strength comes mainly from how far
// ahead the bot searches:
//   depth  – how many of its own actions in a row it plans (build, trade, play card...)
//   ahead  – how many future dice rolls it looks through (expectimax over all 11 totals)
//   timeMs – thinking budget; deeper iterations that don't finish in time are dropped
//   setup  – opening lookahead: 0 greedy, 1 plans its 2nd settlement, 2 also predicts rivals' picks
// Lower levels also add evaluation noise / blunders, ignore opponents and trade naively.
// Elo values are measured by `npm run calibrate` (bot-vs-bot self play) and stored in ratings.js.

export const LEVELS = [
  null,
  { level: 1, timeMs: 500, name: 'Beginner',     depth: 1, ahead: 0, beam: 3, setup: 0, noise: 0.8,  blunder: 0.15, oppWeight: 0.0, trade: { propose: 0, margin: -0.15, guard: false } },
  { level: 2, timeMs: 500, name: 'Novice',       depth: 1, ahead: 0, beam: 4, setup: 0, noise: 0.35, blunder: 0.05, oppWeight: 0.2, trade: { propose: 1, margin: 0.0,  guard: false } },
  { level: 3, timeMs: 1000, name: 'Intermediate', depth: 2, ahead: 0, beam: 5, setup: 1, noise: 0.12, blunder: 0.0,  oppWeight: 0.4, trade: { propose: 1, margin: 0.05, guard: true } },
  { level: 4, timeMs: 1500, name: 'Advanced',     depth: 2, ahead: 1, beam: 5, setup: 1, noise: 0.04, blunder: 0.0,  oppWeight: 0.5, trade: { propose: 2, margin: 0.08, guard: true } },
  { level: 5, timeMs: 2000, name: 'Expert',       depth: 3, ahead: 1, beam: 6, setup: 2, noise: 0.0,  blunder: 0.0,  oppWeight: 0.55, trade: { propose: 2, margin: 0.1, guard: true } },
  { level: 6, timeMs: 2500, name: 'Master',       depth: 4, ahead: 1, beam: 6, setup: 2, noise: 0.0,  blunder: 0.0,  oppWeight: 0.6, trade: { propose: 2, margin: 0.12, guard: true } },
  { level: 7, timeMs: 3500, name: 'Grandmaster',  depth: 4, ahead: 2, beam: 6, setup: 2, noise: 0.0,  blunder: 0.0,  oppWeight: 0.6, trade: { propose: 2, margin: 0.12, guard: true } },
];

export const MAX_LEVEL = LEVELS.length - 1;

export function levelConfig(level) {
  return LEVELS[Math.max(1, Math.min(MAX_LEVEL, level | 0))];
}

/** "Plies" shown in the UI: own actions planned + 2 per dice roll looked through. */
export function plies(cfg) {
  return cfg.depth + 2 * cfg.ahead;
}
