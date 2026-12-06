# Template PWA Agent Notes

## Template lifecycle

- This repository is a starter template, not the user's finished application. Nothing from the template must be preserved for its own sake.
- Replace or remove any starter code, demo feature, page, styling, branding, schema, dependency, tool, or documentation when the user's application needs something else.
- The rules below describe the current starting point. They do not require keeping template features or architecture after the user asks to change them.
- Once the user starts requesting application features, update every affected `AGENTS.md` in the same change. Keep a concrete inventory of what is still template material and what is now the user's application, using file paths or feature names.
- Review that inventory after each feature request. Move adapted or replaced parts into the application inventory and remove stale template instructions. Do not describe the user's completed features as demos.
- When no template material remains, remove all template-specific instructions, inventories, and template wording from every `AGENTS.md`. Keep useful application instructions and describe only the user's application.

## Current ownership

- User application: **Windward**, a browser sailing simulator (English UI, keyboard + mouse).
  - `frontend/src/game/sim/` — pure TypeScript physics (sails with per-sail hoist/furl fraction, asymmetric gennaker, keel, rudder with heel ventilation, real-water hull resistance in `resistance.ts` (ITTC-57 friction on hull, keel and rudder, Delft-style residuary drag that climbs steeply past hull speed with heavier hulls making more, planing hump and soft cap for planing hulls, softer cap for cats, heel drag, lifting-line keel induced drag, added resistance in waves via `addedWaveResistance`; the board keeps `boardResistance` unchanged), heel with catamaran righting arm that turns negative (capsize), motor, every water force scaled by how wet the hull is so a flying boat keeps its momentum), hull shape and catamaran hull offsets (`hull.ts`), column-based hull buoyancy for heave/pitch/wave roll with free fall off crests, hull wetness, landing speed, the sails' pitch moment (`boat.ts` `sailPitchMoment`: each sail's drive at its own centre of effort tips the bow down, the jib and gennaker pull slightly upward and lift it) and dynamic lift of a moving hull toward its running trim (`runningTrim`: displacement hulls squat ~2° at hull speed, planing hulls run ~2-5° bow-up, cats ~1°; the lift fades once the bow is buried so a stuffed boat can still pitchpole), pitch up to ±86° (`buoyancy.ts`), wave loads: surfing push, sideways push and wave turning moment stronger downwind, slam speed loss, water grip (`seaway.ts`), capsize/pitchpole and the hold-U righting crew (`capsize.ts`), heading-hold PID autopilot (`autopilot.ts`), wind up to a 60 kn storm in two modes, "steady" and "natural" (bends, patches and swirls that drift; deterministic from the seed) (`wind.ts`), 16-wave random sea whose heights and periods follow the wind like a real wind sea (Pierson-Moskowitz spectrum, 200 km fetch up to 30 kn growing to ~640 km in a 60 kn storm (`effectiveFetch`: Hs ~3.4 m at 30 kn, ~8 m at 50 kn, ~12 m at 60 kn), plus a low swell; `pressureHeightAt` = wave pressure fading with depth) with storm sea states (`waves.ts`), race rules (`course.ts`: start line, countdown, over-early, rounding marks on the correct side, finish line, splits; windward-leeward and map-built courses), race bot skipper (`bot.ts`: laylines and corridor tacks, gybes, mark roundings with look-ahead, timed starts, gennaker handling, rights itself after a capsize; `BotEntry` = yacht + skill), eight boats (`yachts.ts`: Cruiser 25, Sport 20, Sprint 20 (light one-design planing sportboat with a bulb keel and a huge gennaker, nearly as fast as the cat downwind), Skiff 18, Racer 30, Cat 20 catamaran, Racer 40, Wave Rider windsurf board, each with shop price and 1-10 stats; `hasSail` tells which sails a boat has), board rules only for a spec with `board` (`board.ts`: the rider steers with the rig, turning in the air adds speed (air strafe, capped per jump by `maxAirGain`), landings keep speed, rider hiking arm, capped rig pull, pops off crests and stays level in pitch (in `buoyancy.ts`), quick righting; every other yacht is untouched). No three.js imports here, so a future server-side simulation can reuse it.
  - `frontend/src/game/render/` — three.js ocean shader (ripple detail texture from `waterDetail.ts`, domain-warped so it never tiles visibly, gust patches, wind lanes, sun sparkles, patchy colour, lingering whitecaps, foam lines along the wind, storm crest curl, crest curl and white water around a surfing boat (`uSurf`), underside seen from below with Snell's window and murk (`uUnderColor`), breaking foam and streaks), GPU wake foam (stamped only where the hull part touches the water: transom corners, rudder(s) with eddies, stern quarters, bow shoulders, stem; surf white water), spray and storm spindrift, sky/lighting, procedural yacht model (`BoatLook` hull and sail colours; `createBoatModel` picks `boardModel.ts` for the board: board, fin, free rig with wishbone, one sail, rider hanging out to windward) with closed hull and recessed cockpit (catamaran: two hulls, beams, trampoline, daggerboards, twin rudders), main that lowers/reefs in folds, roller-furling jib, cloth gennaker with retractable bowsprit (`gennakerCloth.ts`: air damping plus a soft pull to its flying shape keep a trimmed sail steady; it only flogs when luffing), race marks with start pins and a beacon over the next target (`marks.ts`).
  - `frontend/src/game/fleet.ts` — race bots on the water (up to 5 crews, each with its own yacht and skill from `BotEntry`; 3D boats in crew colours, name tags, wakes, wave loads), collision separation, race standings, `netStates()` for the room host, `resetTo()`.
  - Multiplayer: `frontend/src/game/remoteFleet.ts` (other players' boats in their chosen colours and the host's bots with negative ids, interpolated ~0.2 s in the past), `frontend/src/game/net/` (`multiplayer.ts` message handling, `useMultiplayer.ts` socket hook), `hud/RoomPanel.tsx` (players with colour dots, host Reset / Reset all, host bot editor: add/remove, boat, skill), `menu/LobbyPanel.tsx` (room list refreshed every 4 s, join by room name or code); server side `backend/ws/rooms.py` (room rules, pure Python) and `backend/ws/routes.py` (the `/ws` messages). Rooms are "open" (shared world) or "race" (shared course and host-started countdown, finish order checked against the server clock, coins paid by the server). Room wind, wind mode, seed and clock come from the server so wind and waves match. Race bots: the host picks them (`room.bots`), the host's browser sails them and sends their boats with its own (`boat.state` + `bots`, relayed as `bots.state`), reports their finishes (`race.bot_finish`); bots are entrants with id -(i+1) and appear in standings and results; if the host leaves, unfinished bots drop out. Multiplayer needs an account.
  - Accounts and boat shop: public sign-up `POST /api/auth/signup` (`backend/auth/routes.py`, per-IP limit in `backend/http/rate_limit.py`), `menu/AccountPanel.tsx` on the start screen; shop `frontend/src/game/shop/` (`BoatShop.tsx` with hull/sail colour swatches, `BoatPicture.tsx`, `useWallet.ts`, guest wallet in localStorage `wallet.ts`, boat colour palettes and guest colours `colors.ts`, `rewards.ts`) and `backend/game/` (`boats.py` prices, `rewards.py`, `colors.py` "#rrggbb" check, `routes.py` = `/api/shop/state|buy|select|race-reward|colors`), tables `player_profiles` (with `hull_color`, `sail_color` from `backend/migrations/005_add_boat_colors.py`) and `owned_boats` (`backend/migrations/004_create_player_profiles.py`, `backend/db/players.py`). All boats are free right now (price 0); a free boat counts as owned without buying. Boat prices and rewards exist on both sides: keep `sim/yachts.ts` + `shop/rewards.ts` in sync with `backend/game/boats.py` + `backend/game/rewards.py`.
  - `frontend/src/game/Game.ts`, `cameraRig.ts`, `input.ts`, `hud/Hud.tsx`, `hud/MapPanel.tsx`, `frontend/src/pages/SailingPage.tsx` — game loop (holding U to right a capsized boat counts real seconds, so it works at low fps), key bindings, cameras (chase/orbit drag is inverted on the horizontal axis only, on purpose; vertical drag is direct; dragging past the waterline dives under the water: fog, no sky, tint overlay), HUD (instruments, Beaufort force, sail bars with hoist state, autopilot, wind mode button, capsize banner with righting progress, Surfing!/Airborne! badge, underwater tint, course/race panel with standings for bots or room players, compass with mark bearing and autopilot target, Menu button), map (track, wind arrows, marks, bots and other players, place your own marks), start menu with account box and tabs Sail / Boat shop / Multiplayer. The game is the `/` route.
  - Key map: A/D steer, W/S main, ↑/↓ jib, R/F gennaker sheet, 1/2/3 main/jib/gennaker hoist, T auto-trim, K autopilot, `,`/`.` autopilot course, M motor, N or Tab map, G race three bots, Shift+R new course, [ ] wind direction, -/= wind speed (Shift: ×5; in a room only the host, and it is shared), V wind mode steady/natural (host only in a room, shared), U hold 3 s to right a capsized boat, C camera, H help, P pause. In a room G asks to start the shared race (host only).
  - Tests: `frontend/src/game/sim/boat.test.ts`, `seaTrial.test.ts`, `bowTrim.test.ts`, `board.test.ts`, `performance.test.ts` (top speeds, acceleration from rest, coasting, trim-independent drag, Wave Rider pinned), `capsize.test.ts`, `seaway.test.ts`, `bot.test.ts`, `yachts.test.ts`, `buoyancy.test.ts`, `waves.test.ts`, `autopilot.test.ts`, `course.test.ts`, `seaway.test.ts`, `capsize.test.ts`, `wind.test.ts`, `render/gennakerCloth.test.ts`, `shop/wallet.test.ts`, `shop/colors.test.ts`, `shop/BoatShop.test.tsx`, `menu/LobbyPanel.test.tsx`, `net/multiplayer.test.ts`, `backend/tests/test_signup.py`, `test_shop.py`, `test_rooms.py`, `frontend/tests/e2e/game.spec.ts`, `multiplayer.spec.ts`.
  - In dev builds the running game is available as `window.__windward` for browser checks (camera `rig.pitch`, boat state, `remote.list()`, `windMode`).
- Remaining template: the old `/account` pages (home, login, dashboard with notes and the WebSocket demo, admin user list), the notes table and endpoints, the dev seed user, and PWA icons. Auth (cookies, refresh sessions, admin) is now shared by the game's accounts.
- Roadmap the user agreed on: bot races → multiplayer on tlfpaas → more yachts and walking on deck → world map, marinas, time compression → breakdowns and missions. Done so far: autopilot, area map with own marks, race mode, storm weather, gennaker and sail handling, races against bots, eight boats with a catamaran, the Sprint 20 sportboat and the Wave Rider board, boat shop with coins, accounts, multiplayer rooms (open world and races), round 2: underwater camera, boat colours shared in rooms, wave yaw/broaching, surfing with crest curl, natural wind mode, capsize/pitchpole with righting, airborne hull, wakes from wet rudder/transom, hull-speed wall, bow lifts at speed (head-sail lift and planing trim), Wave Rider board with air strafe, bigger storm seas, real-water resistance, join rooms by name with a live list, host reset, bots inside multiplayer races. Not done yet: server-side physics (clients are trusted for their own positions; the host's browser is trusted for its bots), bots taken over by a new host.

## Working defaults

- The main user of this template is a school student who does not understand the technology deeply yet.
- Keep the template small and easy to read.
- Prefer the simplest working design over clever abstractions.
- Prefer explicit functions, explicit SQL, and explicit routes.
- Do not add heavy frameworks or hidden magic.
- Keep the current simplified web model unless the user asks for an architecture change:
  - production is same-origin behind nginx or Traefik;
  - dev-only CORS is for localhost splits;
  - browser API calls stay POST-based for this template.
- Keep production routing path-based for this template:
  - JSON endpoints live under `/api/...`;
  - websocket stays at `/ws`;
  - reverse proxy should send `/api` and `/ws` to backend and everything else to frontend.
- Keep all user-facing text in simple English.
- When adding backend DB code, place SQL only under `backend/db`.
- When adding frontend pages, keep routing and auth flow direct and beginner-friendly.
- Cover new behavior densely with tests: backend unit tests, frontend unit tests, and Playwright e2e tests where the
  feature crosses the browser boundary.
- Before calling any task done, run the full test suite (`make test`) and make sure every test passes.
  If a test breaks, fix it — do not skip or delete it.
- For auth, routing, cookies, WebSockets, startup, and other browser-sensitive flows, do not stop at tests. Also verify
  the real running app in a live browser session.
- After frontend, auth, routing, cookie, or WebSocket changes, verify the result in a live browser session, not only
  with tests.
- During that live check, look for browser console errors, failed network requests, cookie problems, and broken
  redirects before calling the task done.
- When local dev servers are already running, prefer checking the real dev app first and use tests as a second line of
  verification.
- For live checks, use the Playwright MCP server from the root `.mcp.json` (Claude Code and other MCP clients load it).
  Point it at the hidden agent runtime (`make aback` + `make afront`, URL from `.agent.env`). Use `make abrowser` for
  repeatable scripted checks. If the MCP browser cannot start, the student may need Google Chrome installed.
- The app icon lives in `frontend/public/icon.svg`. Once the student's app idea is clear, follow
  `frontend/icon/AGENTS.md` to draw a matching icon and regenerate favicon and phone icons.
- Every source file should start with a short plain-English header comment or docstring that explains what the file
  does.
- That file header should also say when the file should be edited, and whether it can be copied as a starting point for
  adding a new table, endpoint, page, test, or similar feature.
- Use module docstrings for Python files.
- Use short top-of-file comments for TS, TSX, JS, CJS, CSS, HTML, env examples, TOML, and the Makefile when the file
  format allows comments.
- If the file format does not support comments cleanly, skip the header instead of breaking the file.
- Keep every file header short. Answer only: what this file does, when to edit it, and when to copy it.
- When a student adds a new feature, prefer the pattern: route -> db/helper file -> page/component -> unit tests ->
  e2e test if the browser flow changed.
- Extend an existing file only when the new code belongs to the same small feature block. Start a sibling file when the
  new code would make the old file feel crowded or mixed.
- Add Python packages with `uv add` for runtime deps and `uv add --dev` for dev-only deps.
- Add frontend packages with `npm install` for runtime deps and `npm install -D` for dev-only deps.
- Do not edit dependency lists by hand unless there is a strong reason and it is explained.
- Student-facing configuration belongs only in the root `.env` and `.docker.env` files.
- Do not add new user-tuned ports, URLs, secrets, modes, or project names to `Makefile`, compose files, Playwright configs, or Dockerfiles.
- Hidden agent-only configuration belongs in the root `.agent.env` file.
- Treat `.claude/launch.json` as a local generated preview file. If needed, generate it from `.agent.env` and use the hidden runtime commands; do not commit a second set of ports or URLs.
- When normal human local ports are busy, prefer the hidden agent runtime instead of changing the student-facing commands.
- Hidden agent runtime commands:
  - `make aback`, `make aback-once`, `make afront`, `make aopen`, `make astop`, `make aclean`
  - `make abrowser SCRIPT=path/to/scenario.mjs`
  - `make alogin USER=user PASS=user`
  - `make apost API_PATH=/api/... BODY='{}'`
  - `make ahealth`, `make asql SQL='select ...'`, `make adb-path`
- `aback` and `aback-once` must always recreate the hidden agent DB from the normal local DB before startup.
- Hidden agent runtime files live under `.agent/`.
- Keep `.docker.env` as the Docker config filename for this repo. Do not rename it to `.env.docker` unless the user explicitly asks.
- Keep the base `docker-compose.yml` platform-safe for `tlfpaas`:
  - no `ports:`
  - no local-only `build.args`
  - no Compose `user:`
  - no external networks or volumes
  - route-target services use `tlfpaas.route`
- Keep local Docker-only browser behavior in `docker-compose.local.yml`, not in the base compose file.
- Keep `frontend` on exposed port `8080`, `backend` on exposed port `8081`, backend APIs under `/api/...`, and WebSocket
  under `/ws` unless the routing model is intentionally changed everywhere.
- Keep runtime Docker images non-root by using `USER` in the final Dockerfile stage, not by adding Compose `user:`.
- Treat `COOKIE_SECRET` in `.docker.env.example` as a local placeholder only; real production secrets belong in the
  tlfpaas Secrets UI and require `Redeploy now`.
- Before changing Docker artefacts, read `docs/tlfpaas-autodeploy.md`.
- Keep LAN dev mode intentionally simple: prefer the explicit macOS Wi-Fi `en0` helper over generic network auto-detection.
- Keep LAN ports separate from the default localhost ports unless the user asks otherwise.
- Do not expand LAN mode into a multi-interface discovery system unless the user asks for broader network support.

## Deploy (tlfpaas)

- Students deploy with tlfpaas. Every push to GitHub starts a deploy through a GitHub webhook. There is no separate CI,
  so a push with broken code goes straight to the public app. Always run `make test` before `git push`.
- tlfpaas sets these runtime values itself: `APP_MODE=prod`, `DB_PATH=/data/app.sqlite3`,
  `FRONTEND_ORIGIN=https://<project host>`, `VITE_BACKEND_URL=/api`. Do not commit `.docker.env` to change them.
- Production needs two secrets in the tlfpaas Secrets page (https://deploy.tlfedu.tech/my/projects), followed by
  `Redeploy now`:
  - `COOKIE_SECRET` — a long random string (32+ characters);
  - `ADMIN_PASSWORD` — the password of user `admin` (12+ characters). The backend creates `admin` on startup and resets
    its password when this secret changes.
  The backend refuses to start in prod without good values. Never print, log, or commit secret values.
- Where to look when a deploy fails: the deploy log on the dashboard, runtime logs at https://logs.tlfedu.tech, and
  read-only files (including the SQLite file) at https://files.tlfedu.tech.
- Platform rules for Docker files: https://deploy.tlfedu.tech/guides/docker/agents and `docs/tlfpaas-autodeploy.md`.

