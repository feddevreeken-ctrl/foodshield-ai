# FoodShield (www.foodshield.nl)

A static site: one `index.html` plus `js/fs-*.js`, fed by JSON files in `data/`. Python collectors in `scripts/` refresh the data
on GitHub Actions every six hours. Vercel deploys every push to `main`, so a push is a publish.

## Rules
- Never read, edit or commit `.env`. Keys live in GitHub and Vercel secrets. Page code never holds a key.
- No invented numbers. Each value on the page shows its source and its "as of" date. Observed is solid, modelled is dashed.
- Every block is fed by the scheduled run. Do not add a feed that somebody has to refresh by hand.
- A failed fetch keeps the last good file and shows as degraded (`keep_last_good` in `scripts/_common.py`). Never write an empty feed.
- Do not run `run_all.py` on a laptop without keys, and do not commit data from such a run (it empties `openaq` and `hapi`).
- Maps: fixed-size marks, never circles scaled by value. Laptop first (1440x900, 1280x800); 390 px must not break.
- Page text: short sentences, plain hyphens, "Niño" with the tilde, volumes in "MT" or "Mt".

## Where things are
- Crop levels: `scripts/build_crop_signals.py` (rules in its `rules` text) -> `data/crop_signals.json` -> `js/fs-crop-signal.js`.
- Map > Satellite: `js/fs-satellite.js` (layers), `fs-sat-dots.js` (marks), `fs-sat-rail.js` (side panel), `fs-news-map.js` (news and conflict).
- Watch > Early warning: `js/fs-warning.js`. El Niño tabs: `enso*` functions in `index.html`, builders `scripts/build_enso_*.py`.
- Feed registry: `scripts/build_source_manifest.py`. Search-engine text: `seo.json`, then `python3 scripts/build_seo.py`.

## Test before a commit
pytest is not installed; each test file runs by itself. Run them at the same time, except the panel test, which needs the browser alone.
1. `for t in tests/test_*.py scripts/test_*.py` (without `test_elnino_panel.py`): `python3 $t`
2. `for t in tests/*.cjs scripts/*.mjs`: `node $t`
3. `python3 scripts/qa_checks.py`
4. `python3 tests/test_elnino_panel.py </dev/null` (Playwright, a few minutes)
5. After any change to `index.html`, refresh the score snapshot, then validate:
   `python3 -c "import sys;sys.path.insert(0,'scripts');import build_countries_dataset as b;b.publish_displayed()"` and
   `python3 scripts/validate_data.py`

## Publish
- Never start the refresh workflow on a branch to try something: it pushes to `main`.
- Ask the owner before each push. `git fetch` first: the scheduled run pushes data to `main` all day.
- Conflict in `data/*.json`: take the version from `main`, then rebuild our own derived files.
- A new file the page fetches from `data/ref/` needs a `!` line in `.vercelignore`. A new browser host goes in the CSP in `vercel.json`.
