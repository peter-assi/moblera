# Agent instructions

## Project

- This is a static, dependency-light floor-plan furniture planner. There is no build step; read `README.md` for the user-facing workflow.
- The app is vanilla JavaScript. Keep changes consistent with the existing `app.js`, `style.css`, and `index.html` patterns.
- Plans are listed in menu order in `plans/index.js`. Each plan lives in `plans/<id>/` and normally has a `plan.js` configuration and `plan.png` image.

## Adding or updating a plan

- Use a lowercase, hyphenated plan ID and preserve the supplied source drawing in that plan folder when practical.
- Use `tools/make_plan.py` to generate plan assets. It accepts PDFs and images Pillow can read, and supports listing links (`--url`), filled walls (`--wall-color`), outlined walls (`--outline-walls`), and manually bounded usable floor areas (`--floor-region`).
- If the listing gives a floor area, prefer it for the scale (`--area`) and ensure manual floor regions cover the usable interior, not balconies. Otherwise, estimate scale from the labeled fridge (`K`), usually 60 cm wide, and make the estimate clear in the plan documentation.
- If a requested plan has multiple levels, combine them side by side only when requested; keep the levels at the same scale, visibly distinguish them, and bound each usable floor region separately. Do not imply that furniture can move between levels.
- Add the plan ID to `plans/index.js`, and keep the `name` and listing `url` in its `plan.js`.
- Document non-obvious scale or masking assumptions in `README.md`. Keep source drawings local to the repo; `publish.sh` publishes the generated plan images/configuration, not the source files.

## Validation and publishing

- Before committing plan changes, run `node --check app.js`, `node --check` on changed plan scripts, and `.venv/bin/python -m py_compile tools/make_plan.py` when the generator changed.
- Review `git status` and the generated image/mask before committing.
- Pushing Git changes and publishing the live site are separate actions. Run `./publish.sh` only when the user asks to publish; it reads the ignored local `here-now.json`, so never print or commit that file or its credentials.
