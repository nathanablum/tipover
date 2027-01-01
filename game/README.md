# Tipover game

Tipover is a browser puzzle game by Game Studio, played at https://tipover.apps.grok.bot. This folder contains the editable game source and a portable build.

## Files

- `src/tipover.tsx`: the whole game in one React file.
- `src/theme.json`: colors and other theme values.
- `build.cjs`: builds the game with esbuild.

## Build and run

From the repository root:

```sh
cd game && npm install && npm run build
```

The build writes `game/dist/index.html` and `game/dist/app.js`. Open `game/dist/index.html` in a browser, or serve it from the repository root with `npx serve game/dist`. Leaderboard and analytics API calls fail locally; the game handles this and remains playable.

## Release

1. Run `npm run release` in `game/`. This builds the game and copies the output to the repository root `index.html` and `app.js`.
2. Commit the source and the updated root files on a branch and push the branch.
3. The owner must approve before merging to `main`, because `main` auto-publishes. Publishing to https://tipover.apps.grok.bot happens through the Grok Build pipeline after a reviewed merge.

Do not edit the generated root `index.html` and `app.js` by hand. Do not change the live database or its data.

## Workflow

Work on a branch named `claude/<feature>`, and add a note of what changed at the bottom of `game/README.md` under 'Handoff log'.

## Handoff log

- 2027-01-01: Added game source for lb-9 and the portable build.
- 2027-01-01: lb-10 on `claude/leaderboard-prompt` (Claude). The save-your-score prompt now appears only when the score would change the board: a new best for a name already on it, or a top 10 score for anyone else. Quits are now logged on Restart and on leaving the page; a run left in the background is parked on the device and logged on the next visit unless play resumes. `build.cjs` now stops if the live-leaderboard switch is missing. Root `index.html` and `app.js` are regenerated with `npm run release`.
