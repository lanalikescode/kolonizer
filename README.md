# Kolonizer

Minimal settlers-style board game for the browser, played against bots. Works fully offline once loaded (installable PWA). No dependencies, no build step.

## Play

- **Hosted:** enable GitHub Pages for this repo (Settings → Pages → Source: *GitHub Actions*). Every push to `main` deploys. Open the page once while online, then it works offline. On a phone use *Add to Home Screen* for an app-like icon.
- **Local:** `npm run serve` → http://localhost:8080

Your game is saved after every move, so you can close the tab and continue later.

## Rules implemented (base game)

19-hex random board (no adjacent 6/8), 9 ports, snake-order setup with starting resources from the 2nd settlement, distance rule, roads must connect (blocked by opponent buildings), 7 → discard half over 7 cards → move robber → steal, bank supply limits (shortage rule), maritime trade 4:1 / 3:1 / 2:1, domestic trading, piece limits (15/5/4), full development deck (14 knights, 5 VP, 2 each of road building / year of plenty / monopoly), one dev card per turn and not on the turn bought, cards playable before rolling, Longest Road (≥5, broken by settlements, tie rules) and Largest Army (≥3), win at 10 VP on your own turn.

## Bot strength

Modelled on chess engines: strength = how far ahead the bot searches.

| Level | Name | Depth | Rolls ahead | Plies |
|---|---|---|---|---|
| 1 | Beginner | 1 | 0 | 1 |
| 2 | Novice | 1 | 0 | 1 |
| 3 | Intermediate | 2 | 0 | 2 |
| 4 | Advanced | 2 | 1 | 4 |
| 5 | Expert | 3 | 1 | 5 |
| 6 | Master | 4 | 1 | 6 |
| 7 | Grandmaster | 4 | 2 | 8 |

- **Depth** – how many of its own actions in a row the bot plans (bank trade → build settlement → buy card…), searched as a tree with beam pruning.
- **Rolls ahead** – at the end of each planned line, an expectimax over all 11 dice totals (weighted by probability), followed by the bot's best reply, nested once per roll looked ahead.
- **Plies** = depth + 2 × rolls ahead.
- Search uses **iterative deepening** with a time budget per level, so the game stays responsive on phones; bots think in a Web Worker.
- Lower levels additionally add evaluation noise, random blunders, ignore opponents' progress, accept bad trades and plan their opening greedily (higher levels plan their 2nd settlement and predict rivals' picks).

Ratings are **measured, not guessed**: `npm run calibrate [games] [workers]` plays bot-vs-bot 4-player games with random level mixes, converts finishing order into pairwise results and fits Elo (Bradley–Terry), anchored at Beginner = 800. Output goes to `src/ai/ratings.js` and is shown in the menu.

Bots trade: they propose 1:1 / 2:1 offers to everyone when it improves their turn. Bot-to-bot deals happen instantly; offers you can afford pop up colonist-style with a countdown (3/5/8 s, set in the menu) while the game waits for you, and evaluate your offers against their own position (stronger bots refuse to feed a player on 8+ points).

## Code

```
src/engine/   rules (game.js), board topology, constants, seeded RNG
src/ai/       evaluate.js (position eval), bot.js (search, setup, robber, trade), levels.js, driver.js
src/ui/       app.js (SVG board + controls), worker.js (bot thinking)
sw.js         offline cache — bump VERSION when files change
scripts/      serve, calibrate, play (headless game), bench, icons
test/         node --test
```

`npm test` runs the rules tests and full bot games.
