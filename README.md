# Guildfordians U7 Coaches

Who's coaching on Sunday, and the plan for the session. A static web app with no build step, installable to a phone home screen. Hosted on Vercel with Upstash Redis (both free tiers).

## What it does
- **Sundays** (`#sundays`): every session this season (10:00–11:30) with Yes / Maybe / No buttons for you, the tally, the lead coach and whether there's a plan.
- **Training day**: on a Sunday with a plan, the home screen opens on "Today's plan": a live bar (starts in / now on, time left, what's next), the block on now highlighted and blocks already done folded away. It refreshes every 30 seconds, London time.
- **A Sunday** (`#s-YYYY-MM-DD`): pick the lead coach, see who's in, build or edit the plan, copy it as text for the group chat, mark it as a festival (availability only, no plan) or remove it.
- **Who's in** (`#grid`): the whole season as a grid, coaches across, Sundays down, fitted to the screen width (long names are cut short). Tap your own column to cycle your answer.
- **Modules** (`#modules`): the drill library. Each has a title, a type (warm-up, drill, game, break, closeout), a minimum time and a short description. Archive hides one from the planner without breaking old plans.
- **Setup** (`#setup`): people (coach, or admin who doesn't coach), season dates, removed Sundays (bring back), festivals, backup download.

## Plans
A plan is a list of modules in order, each with its own minutes. A block starts at the module's minimum and goes up in 5s (never below the minimum). The editor shows the clock time of each block and the total against 90 minutes. "Copy a past plan" starts from any other Sunday's plan.

## No login
On first use the app asks "who are you?" and remembers the answer on that phone (localStorage `gu-me`). Anyone with the link can read and change anything. That's deliberate.

## Data (`api/data.js`)
Split across Redis keys so people saving different things never clash:
- `gu:season` `{ start, end, removed[], festivals[] }`, `gu:coaches` `[{ id, name, role: coach|admin, inactive? }]`, `gu:modules` `[{ id, title, cat, mins, desc, archived? }]`: one JSON value each, revision in `gu:rev:<name>`
- `gu:avail`: hash, `"<date>|<coachId>"` → `yes | maybe | no`
- `gu:plans`: hash, `<date>` → `{ lead, blocks: [{ moduleId, mins }], editedBy, editedAt }`, revisions in `gu:planrev`
- `gu:history`: the last 50 overwritten values, to undo a bad edit by hand from the Upstash console

Saves of a list or a plan carry the revision they were based on; a Lua script compares and sets in one step and refuses a stale one (409). For lists the app re-applies the change to the latest copy and retries. For a plan being edited it keeps your version and says who saved in between, so you choose.

On first load with an empty database the app writes `seed.json`: the season (20 Dec 2026 to 30 May 2027), Ben and Olly, and the modules taken from the Week 1, 2, 3, 7 and 13 PDFs.

Modules added to `seed.json` later reach the live library on the next load (`syncSeedModules()` in app.js): a seed module whose id isn't there yet is added once. `seed.json` `updates` (`{ id, field, from, to }`) change a seeded module only while its live value still equals `from`, so edits made in the app are never overwritten.

## Hosting on Vercel
1. Import this repo in Vercel. Preset "Other", root `./`, no build settings.
2. In the project's Storage tab add **Upstash for Redis** (free) from the Marketplace and connect it. It sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`.
3. Redeploy so the function picks them up. Open the site: it seeds itself.

Branch previews share the production database unless the Preview environment has its own.

## Running locally
Serve the folder with any static server (`npx serve .`). With no `/api/data` it saves in the browser's localStorage instead ("Test mode" in the footer), so nothing touches the live data.

## Offline
`sw.js` caches the app's files, and the app keeps the last data it loaded, so a plan still opens pitchside with no signal (read only). Bump `CACHE` in `sw.js` if the `SHELL` list changes.
