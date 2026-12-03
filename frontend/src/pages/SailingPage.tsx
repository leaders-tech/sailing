/*
Full-screen sailing game page. Starts the 3D game in a container and draws the React HUD on top.
Edit this file to change the start screen or how the HUD talks to the game.
Copy this file as a starting point for another full-screen game mode page.
*/

import { useEffect, useRef, useState } from "react";
import { Game, type Telemetry } from "../game/Game";
import { Hud } from "../game/hud/Hud";
import { YACHTS } from "../game/sim/yachts";
import { MapPanel } from "../game/hud/MapPanel";

export function SailingPage() {
  const containerRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [telemetry, setTelemetry] = useState<Telemetry | null>(null);
  const [started, setStarted] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const [game, setGame] = useState<Game | null>(null);
  const [error, setError] = useState("");
  const [yachtId, setYachtId] = useState(YACHTS[0].id);

  const chooseYacht = (id: string) => {
    setYachtId(id);
    gameRef.current?.setYacht(id);
  };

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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "KeyH") setShowHelp((v) => !v);
      if (started && (e.code === "KeyN" || e.code === "Tab")) setShowMap((v) => !v);
      if (!started && (e.code === "Enter" || e.code === "Space")) setStarted(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [started]);

  const onAction = (a: string) => {
    const g = gameRef.current;
    if (!g) return;
    if (a === "autoTrim") g.toggleAutoTrim();
    if (a === "motor") g.toggleMotor();
    if (a === "camera") g.cycleCamera();
    if (a === "resetCourse") g.resetCourse();
    if (a === "startRace") g.startRace();
    if (a === "stopRace") g.stopRace();
    if (a === "map") setShowMap((v) => !v);
    if (a === "autopilot") g.toggleAutopilot();
    if (a === "main") g.cycleMain();
    if (a === "jib") g.cycleJib();
    if (a === "gennaker") g.toggleGennaker();
    if (a.startsWith("autopilot:")) g.nudgeAutopilot(Number(a.slice("autopilot:".length)));
  };

  return (
    <div className="fixed inset-0 overflow-hidden bg-slate-900">
      <div ref={containerRef} className="absolute inset-0" data-testid="game-canvas" />
      {telemetry && started ? <Hud t={telemetry} showHelp={showHelp} onToggleHelp={() => setShowHelp((v) => !v)} onAction={onAction} /> : null}
      {game && started && showMap ? <MapPanel game={game} onClose={() => setShowMap(false)} /> : null}
      {!started ? (
        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-b from-slate-950/60 via-slate-950/20 to-slate-950/60 p-4">
          <div className="max-w-2xl rounded-3xl bg-slate-950/60 p-8 text-white shadow-2xl ring-1 ring-white/10 backdrop-blur-md">
            <h1 className="text-4xl font-semibold tracking-tight">Windward</h1>
            <p className="mt-2 text-sky-100/80">A sailing simulator. Real wind, real sail trim, open water.</p>
            <ul className="mt-5 space-y-1.5 text-sm text-white/80">
              <li>
                <b className="text-sky-200">A / D</b> steer · <b className="text-sky-200">W / S</b> mainsheet · <b className="text-sky-200">↑ / ↓</b> jib sheet
              </li>
              <li>
                <b className="text-sky-200">T</b> auto-trim · <b className="text-sky-200">C</b> camera · <b className="text-sky-200">H</b> all controls
              </li>
              <li>
                <b className="text-sky-200">1 / 2 / 3</b> main, jib, gennaker up / down · <b className="text-sky-200">K</b> autopilot ·{" "}
                <b className="text-sky-200">N</b> map
              </li>
              <li>Cross the start line, round the orange marks (flag colour shows the side), and finish back through the line. Press G to race three bots.</li>
            </ul>
            <p className="mt-5 text-xs font-semibold uppercase tracking-wider text-sky-200/80">Choose your yacht</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-3">
              {YACHTS.map((y) => (
                <button
                  key={y.id}
                  type="button"
                  aria-pressed={y.id === yachtId}
                  onClick={() => chooseYacht(y.id)}
                  className={`rounded-2xl px-3 py-2.5 text-left ring-1 transition ${
                    y.id === yachtId ? "bg-sky-400/25 ring-sky-300" : "bg-white/5 ring-white/10 hover:bg-white/10"
                  }`}
                >
                  <span className="block font-semibold">{y.name}</span>
                  <span className="mt-0.5 block text-xs leading-snug text-white/70">{y.blurb}</span>
                </button>
              ))}
            </div>
            {error ? <p className="mt-4 rounded-xl bg-rose-500/20 px-3 py-2 text-sm text-rose-200">{error}</p> : null}
            <button className="mt-6 rounded-full bg-sky-400 px-6 py-2.5 font-semibold text-slate-950 hover:bg-sky-300" onClick={() => setStarted(true)}>
              Set sail
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
