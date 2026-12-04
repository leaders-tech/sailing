/*
Full-screen sailing game page. Starts the 3D game in a container, draws the React HUD on top, and
shows the menu: account, boat shop with boat colours, solo sailing, and multiplayer rooms.
Edit this file to change the menu or how the HUD, shop and multiplayer talk to the game.
Copy this file as a starting point for another full-screen game mode page.
*/

import { useEffect, useRef, useState } from "react";
import { useAuth } from "../app/auth";
import { Game, ordinal, type GameEvent, type Telemetry } from "../game/Game";
import { Hud } from "../game/hud/Hud";
import { MapPanel } from "../game/hud/MapPanel";
import { RoomPanel } from "../game/hud/RoomPanel";
import { AccountPanel } from "../game/menu/AccountPanel";
import { LobbyPanel } from "../game/menu/LobbyPanel";
import { useMultiplayer } from "../game/net/useMultiplayer";
import { BoatShop } from "../game/shop/BoatShop";
import { useWallet } from "../game/shop/useWallet";
import { yachtById } from "../game/sim/yachts";

type MenuTab = "sail" | "shop" | "multiplayer";

/** True when a key press is meant for a text box or button, not for the game. */
function isFormTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target instanceof HTMLButtonElement
  );
}

export function SailingPage() {
  const { user } = useAuth();
  const containerRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [telemetry, setTelemetry] = useState<Telemetry | null>(null);
  const [menuOpen, setMenuOpen] = useState(true);
  const [tab, setTab] = useState<MenuTab>("sail");
  const [showHelp, setShowHelp] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [game, setGame] = useState<Game | null>(null);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const wallet = useWallet(user);
  const mp = useMultiplayer(user !== null, game);
  const inRoom = mp.state.room !== null;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let game: Game | null = null;
    try {
      game = new Game(el, setTelemetry);
      gameRef.current = game;
      const created = game;
      queueMicrotask(() => setGame(created));
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not start 3D graphics.";
      // Report after the effect finishes, so React does not render twice in a row.
      queueMicrotask(() => setError(`Could not start 3D graphics: ${message}`));
    }
    return () => {
      game?.dispose();
      gameRef.current = null;
    };
  }, []);

  // Sail the boat chosen in the shop (in a room, switch boats from the menu before joining).
  const selected = wallet.wallet.selected;
  useEffect(() => {
    if (game && game.yachtId !== selected && !inRoom) game.setYacht(selected);
  }, [game, selected, inRoom]);

  // Paint the boat in the player's chosen colours (they are sent to the room with our boat too).
  const colors = wallet.colors;
  useEffect(() => {
    if (game) game.setColors(colors);
  }, [game, colors]);

  // Joining a room closes the menu so the player sees the water straight away.
  const roomCode = mp.state.room?.code ?? "";
  useEffect(() => {
    if (roomCode) queueMicrotask(() => setMenuOpen(false));
  }, [roomCode]);

  // Coins won in a multiplayer race arrive from the server.
  const reward = mp.state.reward;
  const setCoins = wallet.setCoins;
  useEffect(() => {
    if (reward) setCoins(reward.total);
  }, [reward, setCoins]);

  // Events from the game: race finishes pay coins; in a room the host's wind and race start are shared.
  const handlerRef = useRef<(e: GameEvent) => void>(() => {});
  useEffect(() => {
    handlerRef.current = (e: GameEvent) => {
      const client = mp.client.current;
      if (e.type === "finished") {
        if (e.multiplayer && client) client.finish(e.seconds);
        else if (!inRoom) {
          void wallet.rewardSoloRace(e.place, e.boats, e.seconds).then((coins) => {
            if (coins > 0) setNote(e.boats > 1 ? `${ordinal(e.place)} place: +${coins} coins!` : `Course sailed: +${coins} coins!`);
          });
        }
      }
      if (e.type === "wind" && client?.isHost) client.setWind(e.dirDeg, e.kn, e.mode);
      if (e.type === "raceRequest" && client?.isHost) client.startRace();
      if (e.type === "botFinished" && client?.isHost) client.botFinish(e.index, e.seconds);
    };
  });
  useEffect(() => {
    const g = gameRef.current;
    if (g) g.onEvent = (e) => handlerRef.current(e);
  }, [game]);

  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(""), 5000);
    return () => window.clearTimeout(t);
  }, [note]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isFormTarget(e.target)) return;
      if (e.code === "KeyH") setShowHelp((v) => !v);
      if (!menuOpen && (e.code === "KeyN" || e.code === "Tab")) setShowMap((v) => !v);
      if (menuOpen && tab === "sail" && e.code === "Enter") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen, tab]);

  const onAction = (a: string) => {
    const g = gameRef.current;
    if (!g) return;
    if (a === "autoTrim") g.toggleAutoTrim();
    if (a === "motor") g.toggleMotor();
    if (a === "camera") g.cycleCamera();
    if (a === "resetCourse") g.resetCourse();
    if (a === "startRace") {
      if (inRoom) mp.client.current?.startRace();
      else g.startRace();
    }
    if (a === "stopRace") g.stopRace();
    if (a === "map") setShowMap((v) => !v);
    if (a === "menu") setMenuOpen(true);
    if (a === "autopilot") g.toggleAutopilot();
    if (a === "main") g.cycleMain();
    if (a === "jib") g.cycleJib();
    if (a === "gennaker") g.toggleGennaker();
    if (a === "windMode") g.toggleWindMode();
    if (a.startsWith("autopilot:")) g.nudgeAutopilot(Number(a.slice("autopilot:".length)));
  };

  const tabs: [MenuTab, string][] = [
    ["sail", "Sail"],
    ["shop", "Boat shop"],
    ["multiplayer", "Multiplayer"],
  ];
  const sailing = !menuOpen;
  return (
    <div className="fixed inset-0 overflow-hidden bg-slate-900">
      <div ref={containerRef} className="absolute inset-0" data-testid="game-canvas" />
      {telemetry && sailing ? <Hud t={telemetry} showHelp={showHelp} onToggleHelp={() => setShowHelp((v) => !v)} onAction={onAction} /> : null}
      {game && sailing && showMap ? <MapPanel game={game} onClose={() => setShowMap(false)} /> : null}
      {sailing ? (
        <RoomPanel
          mp={mp.state}
          onStartRace={() => mp.client.current?.startRace()}
          onLeave={() => mp.client.current?.leaveRoom()}
          onReset={(id) => mp.client.current?.resetPlayer(id)}
          onBots={(bots) => mp.client.current?.setBots(bots)}
        />
      ) : null}
      {note && sailing ? (
        <div
          className="pointer-events-none absolute left-1/2 top-16 -translate-x-1/2 rounded-full bg-amber-400/90 px-4 py-1.5 text-sm font-semibold text-slate-950"
          data-testid="coin-note"
        >
          {note}
        </div>
      ) : null}
      {menuOpen ? (
        <div className="absolute inset-0 flex overflow-y-auto bg-gradient-to-b from-slate-950/60 via-slate-950/20 to-slate-950/60 p-4">
          <div className="m-auto w-full max-w-4xl rounded-3xl bg-slate-950/65 p-6 text-white shadow-2xl ring-1 ring-white/10 backdrop-blur-md sm:p-8">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h1 className="text-4xl font-semibold tracking-tight">Windward</h1>
                <p className="mt-1 text-sky-100/80">A sailing simulator. Real wind, real sail trim, open water.</p>
              </div>
              <p className="text-sm text-white/70">
                Boat: <b className="text-sky-200">{yachtById(selected).name}</b> · <span className="text-amber-200">{wallet.wallet.coins} coins</span>
              </p>
            </div>
            <div className="mt-4">
              <AccountPanel />
            </div>
            <div className="mt-4 flex gap-1" role="tablist">
              {tabs.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={tab === id}
                  onClick={() => setTab(id)}
                  className={`rounded-full px-4 py-1.5 text-sm ${tab === id ? "bg-white/20 text-white" : "bg-white/5 text-white/70 hover:bg-white/10"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="mt-4">
              {tab === "sail" ? (
                <>
                  <ul className="space-y-1.5 text-sm text-white/80">
                    <li>
                      <b className="text-sky-200">A / D</b> steer · <b className="text-sky-200">W / S</b> mainsheet · <b className="text-sky-200">↑ / ↓</b> jib
                      sheet
                    </li>
                    <li>
                      <b className="text-sky-200">T</b> auto-trim · <b className="text-sky-200">C</b> camera · <b className="text-sky-200">H</b> all controls
                    </li>
                    <li>
                      <b className="text-sky-200">1 / 2 / 3</b> main, jib, gennaker up / down · <b className="text-sky-200">K</b> autopilot ·{" "}
                      <b className="text-sky-200">N</b> map
                    </li>
                    <li>
                      Cross the start line, round the orange marks (flag colour shows the side), and finish back through the line. Press G to race three bots
                      and win coins.
                    </li>
                  </ul>
                  {inRoom ? <p className="mt-3 text-sm text-sky-200">You are in room {mp.state.room?.name}. Press Set sail to go back to it.</p> : null}
                </>
              ) : null}
              {tab === "shop" ? (
                <>
                  {inRoom ? <p className="mb-2 text-sm text-amber-200">Leave the room to switch boats.</p> : null}
                  <BoatShop
                    wallet={wallet.wallet}
                    error={wallet.error}
                    onBuy={(id) => void wallet.buy(id)}
                    onSelect={(id) => void wallet.select(id)}
                    colors={wallet.colors}
                    onColors={(c) => void wallet.setColors(c)}
                  />
                </>
              ) : null}
              {tab === "multiplayer" ? (
                <LobbyPanel
                  loggedIn={user !== null}
                  mp={mp.state}
                  onList={() => mp.client.current?.listRooms()}
                  onCreate={(name, kind) => mp.client.current?.createRoom(name, kind)}
                  onJoin={(code) => mp.client.current?.joinRoom(code)}
                  onLeave={() => mp.client.current?.leaveRoom()}
                />
              ) : null}
            </div>
            {error ? <p className="mt-4 rounded-xl bg-rose-500/20 px-3 py-2 text-sm text-rose-200">{error}</p> : null}
            <button className="mt-6 rounded-full bg-sky-400 px-6 py-2.5 font-semibold text-slate-950 hover:bg-sky-300" onClick={() => setMenuOpen(false)}>
              Set sail
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
