/*
In-game heads-up display: instruments, wind compass, sail trim, course progress, hints, and help,
plus the capsize banner (hold U), surfing / airborne badges, the wind mode button and the murky
tint shown while the camera is under the water.
Edit this file to change what the player sees on top of the 3D view.
Copy a panel pattern here when you add another instrument.
*/

import type { Telemetry } from "../Game";

function fmt(n: number, digits = 1) {
  return n.toFixed(digits);
}

function formatTime(seconds: number) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** Beaufort wind force and its name. */
function beaufort(kn: number) {
  const limits = [1, 4, 7, 11, 17, 22, 28, 34, 41, 48, 56, 64];
  const names = [
    "Calm",
    "Light air",
    "Light breeze",
    "Gentle breeze",
    "Moderate breeze",
    "Fresh breeze",
    "Strong breeze",
    "Near gale",
    "Gale",
    "Strong gale",
    "Storm",
    "Violent storm",
    "Hurricane",
  ];
  let f = 0;
  while (f < limits.length && kn >= limits[f]) f++;
  return `Force ${f}: ${names[f]}`;
}

function side(deg: number) {
  return deg >= 0 ? "S" : "P";
}

const panel = "rounded-2xl bg-slate-950/55 px-4 py-3 text-white shadow-lg ring-1 ring-white/10 backdrop-blur-md";

function Instrument({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="min-w-[4.5rem]">
      <div className="text-[10px] uppercase tracking-widest text-sky-200/70">{label}</div>
      <div className="font-mono text-xl leading-tight tabular-nums">
        {value}
        {unit ? <span className="ml-1 text-xs text-sky-100/60">{unit}</span> : null}
      </div>
    </div>
  );
}

const stateColor: Record<string, string> = {
  good: "bg-emerald-400",
  luffing: "bg-amber-300",
  eased: "bg-amber-300",
  stalled: "bg-rose-400",
};

const stateText: Record<string, string> = {
  good: "Drawing",
  luffing: "Flapping",
  eased: "Fully eased",
  stalled: "Stalled",
};

/** Words for how much of a sail is set. */
function hoistText(kind: "main" | "jib" | "gennaker", now: number, target: number) {
  if (Math.abs(now - target) > 0.02) {
    if (kind === "gennaker") return target > now ? "Setting…" : "Dousing…";
    if (kind === "jib") return target > now ? "Unrolling…" : "Furling…";
    return target > now ? "Hoisting…" : "Lowering…";
  }
  if (now < 0.02) return kind === "gennaker" ? "Stowed" : kind === "jib" ? "Furled" : "Down";
  if (now < 0.98) return kind === "jib" ? "Part furled" : "Reefed";
  return "";
}

function SailBar({
  name,
  sheet,
  state,
  aoa,
  keys,
  hoist,
  hoistTarget,
  kind,
  hoistKey,
  onHoist,
}: {
  name: string;
  sheet: number;
  state: string;
  aoa: number;
  keys: string;
  hoist: number;
  hoistTarget: number;
  kind: "main" | "jib" | "gennaker";
  hoistKey: string;
  onHoist: () => void;
}) {
  const status = hoistText(kind, hoist, hoistTarget);
  const down = hoist < 0.02 && hoistTarget < 0.02;
  return (
    <div className="w-60">
      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
        <button className="pointer-events-auto rounded-md bg-white/10 px-1.5 font-semibold hover:bg-white/20" onClick={onHoist} title={`Press ${hoistKey}`}>
          {name} <span className="font-mono text-white/50">{hoistKey}</span>
        </button>
        {down ? (
          <span className="text-white/50">{status}</span>
        ) : (
          <span className="flex items-center gap-1.5">
            {status ? <span className="text-sky-200">{status}</span> : null}
            <span className={`inline-block h-2 w-2 rounded-full ${stateColor[state]}`} />
            {stateText[state]} <span className="text-white/50">{fmt(aoa, 0)}°</span>
          </span>
        )}
      </div>
      <div className={`relative h-2 overflow-hidden rounded-full bg-white/15 ${down ? "opacity-30" : ""}`}>
        <div className="absolute inset-y-0 left-0 rounded-full bg-sky-300" style={{ width: `${(1 - sheet) * 100}%` }} />
      </div>
      <div className="mt-0.5 flex justify-between text-[10px] text-white/50">
        <span>eased</span>
        <span>{keys}</span>
        <span>trimmed</span>
      </div>
    </div>
  );
}

const roundingColor: Record<string, string> = { port: "#f87171", starboard: "#4ade80", line: "#facc15" };

/** Compass rose that rotates so the bow is always up. Shows true wind, apparent wind, and the next mark. */
function WindCompass({ t }: { t: Telemetry }) {
  const rot = -t.headingDeg;
  const arrow = (angleDeg: number, color: string, len: number, width: number) => {
    const a = (angleDeg * Math.PI) / 180;
    const x = Math.sin(a);
    const y = -Math.cos(a);
    return (
      <g>
        <line x1={x * 92} y1={y * 92} x2={x * (92 - len)} y2={y * (92 - len)} stroke={color} strokeWidth={width} strokeLinecap="round" />
        <circle cx={x * 92} cy={y * 92} r={width * 1.2} fill={color} />
      </g>
    );
  };
  const markRel = t.course.bearingDeg - t.headingDeg;
  return (
    <svg viewBox="-110 -110 220 220" className="h-44 w-44 drop-shadow-lg">
      <circle r="104" fill="rgba(2,6,23,0.55)" stroke="rgba(255,255,255,0.15)" />
      <g transform={`rotate(${rot})`}>
        {Array.from({ length: 36 }, (_, i) => (
          <line
            key={i}
            x1="0"
            y1={-104}
            x2="0"
            y2={i % 9 === 0 ? -90 : -97}
            stroke="rgba(255,255,255,0.45)"
            strokeWidth={i % 9 === 0 ? 2 : 1}
            transform={`rotate(${i * 10})`}
          />
        ))}
        {["N", "E", "S", "W"].map((l, i) => (
          <text key={l} x="0" y="-74" fill={l === "N" ? "#fca5a5" : "white"} fontSize="13" textAnchor="middle" fontWeight="700" transform={`rotate(${i * 90})`}>
            {l}
          </text>
        ))}
      </g>
      {/* No-go zone: about 40° either side of the true wind. */}
      <path
        d={(() => {
          const a1 = ((t.twaDeg - 40) * Math.PI) / 180;
          const a2 = ((t.twaDeg + 40) * Math.PI) / 180;
          return `M0 0 L ${Math.sin(a1) * 88} ${-Math.cos(a1) * 88} A 88 88 0 0 1 ${Math.sin(a2) * 88} ${-Math.cos(a2) * 88} Z`;
        })()}
        fill="rgba(244,63,94,0.16)"
      />
      {t.autopilot.engaged ? (
        <g transform={`rotate(${t.autopilot.targetDeg - t.headingDeg})`}>
          <path d="M0 -104 L -7 -88 L 7 -88 Z" fill="#4ade80" />
          <line x1="0" y1="-86" x2="0" y2="-40" stroke="#4ade80" strokeWidth="1.5" strokeDasharray="3 4" opacity="0.8" />
        </g>
      ) : null}
      {/* Bearing to the next mark: a bug on the rim, coloured by the side to leave it on. */}
      <g transform={`rotate(${markRel})`}>
        <path d="M0 -92 L -8 -106 L 8 -106 Z" fill={roundingColor[t.course.rounding]} stroke="rgba(0,0,0,0.5)" strokeWidth="1" />
        <line x1="0" y1="-60" x2="0" y2="-88" stroke={roundingColor[t.course.rounding]} strokeWidth="3" strokeLinecap="round" />
      </g>
      <text y="62" textAnchor="middle" fontSize="11" fill="rgba(255,255,255,0.8)" fontFamily="ui-monospace, monospace">
        {t.course.finished ? "" : `${fmt(t.course.distance, 0)} m`}
      </text>
      {arrow(t.twaDeg, "#38bdf8", 34, 5)}
      {arrow(t.awaDeg, "#facc15", 24, 3.5)}
      {/* Boat */}
      <path d="M0 -34 C 12 -14, 12 18, 8 30 L -8 30 C -12 18, -12 -14, 0 -34 Z" fill="white" opacity="0.9" />
      <line x1="0" y1="-6" x2={Math.sin(((t.rudderDeg + 180) * Math.PI) / 180) * 14} y2={30 + 10} stroke="white" strokeWidth="2.5" opacity="0.8" />
    </svg>
  );
}

/** Race order against the bots. */
function Standings({ rows }: { rows: Telemetry["course"]["standings"] }) {
  return (
    <table className="mt-2 w-full text-xs tabular-nums" data-testid="standings">
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.name} className={r.isPlayer ? "font-semibold text-white" : "text-white/75"}>
            <td className="w-5 pr-1 font-mono text-white/50">{i + 1}</td>
            <td className="pr-2">
              <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: r.color }} />
              {r.name}
            </td>
            <td className="text-right font-mono text-white/60">
              {r.finished ? formatTime(r.time) : r.leg === "Start" ? "Start" : `${r.leg} · ${fmt(r.distance, 0)} m`}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CoursePanel({ t, onAction }: { t: Telemetry; onAction: (a: string) => void }) {
  const c = t.course;
  const title = c.raceMode ? "Race" : c.custom ? "My course · practice" : "Practice course";
  const btn = "pointer-events-auto rounded-full bg-white/10 px-3 py-1 text-xs hover:bg-white/20";
  const sideText = c.rounding === "port" ? "leave to port (on your left)" : c.rounding === "starboard" ? "leave to starboard (on your right)" : "";
  return (
    <div className={`${panel} absolute right-4 top-4 w-72`} data-testid="course-panel">
      <div className="text-[10px] uppercase tracking-widest text-sky-200/70">{title}</div>
      {c.phase === "countdown" ? (
        <div className="mt-1">
          <div className="text-sm text-white/70">Start gun in</div>
          <div className="font-mono text-4xl font-semibold tabular-nums text-amber-300">{formatTime(Math.ceil(c.countdown))}</div>
          <div className="text-xs text-white/60">Stay behind the start line between the yellow buoys.</div>
        </div>
      ) : c.finished ? (
        <div className="mt-1">
          <div className="text-lg font-semibold text-emerald-300">Finished in {formatTime(c.elapsed)}!</div>
          <table className="mt-1 w-full font-mono text-xs tabular-nums text-white/80">
            <tbody>
              {c.splits.map((time, i) => (
                <tr key={i}>
                  <td className="pr-2 font-sans">{c.markNames[i]}</td>
                  <td className="text-right">{formatTime(time)}</td>
                  <td className="pl-2 text-right text-white/50">+{formatTime(time - (i > 0 ? c.splits[i - 1] : 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          {c.overEarly ? (
            <div className="mt-1 rounded-lg bg-rose-500/30 px-2 py-1 text-sm font-semibold text-rose-100">Over early! Go back behind the line.</div>
          ) : null}
          <div className="mt-1 text-lg font-semibold">
            {c.nextName}{" "}
            {c.started && c.index < c.total ? (
              <span className="text-sm text-white/50">
                ({c.index + 1}/{c.total})
              </span>
            ) : null}
          </div>
          {sideText ? (
            <div className="text-xs" style={{ color: roundingColor[c.rounding] }}>
              {sideText}
            </div>
          ) : null}
          <div className="font-mono text-sm tabular-nums text-white/80">
            {fmt(c.distance, 0)} m · bearing {fmt(c.bearingDeg, 0).padStart(3, "0")}°
          </div>
          {c.phase === "waiting" ? <div className="text-xs text-white/60">Cross the start line to start the clock.</div> : null}
        </>
      )}
      <div className="mt-1 font-mono text-sm tabular-nums text-white/60">Time {formatTime(Math.max(0, c.elapsed))}</div>
      {c.standings.length > 0 ? <Standings rows={c.standings} /> : null}
      <div className="mt-2 flex flex-wrap gap-2">
        {t.room ? (
          // In a multiplayer room the host starts the shared race; nobody can stop it alone.
          t.room.kind === "race" && t.room.host && c.phase !== "countdown" && !(c.raceMode && c.phase === "racing") ? (
            <button className={`${btn} bg-amber-500/70 hover:bg-amber-500/90`} onClick={() => onAction("startRace")}>
              {c.finished ? "Start next race (G)" : "Start race for everyone (G)"}
            </button>
          ) : null
        ) : c.phase === "countdown" || (c.raceMode && c.phase === "racing") ? (
          <button className={btn} onClick={() => onAction("stopRace")}>
            Stop race (G)
          </button>
        ) : (
          <button className={`${btn} bg-amber-500/70 hover:bg-amber-500/90`} onClick={() => onAction("startRace")}>
            {c.finished ? "Race again (G)" : "Race the bots (G)"}
          </button>
        )}
        {t.room ? null : (
          <button className={btn} onClick={() => onAction("resetCourse")}>
            New course here (Shift+R)
          </button>
        )}
      </div>
    </div>
  );
}

export function Hud({ t, showHelp, onToggleHelp, onAction }: { t: Telemetry; showHelp: boolean; onToggleHelp: () => void; onAction: (a: string) => void }) {
  const pointOfSail = (() => {
    const a = Math.abs(t.twaDeg);
    if (a < 35) return "In irons";
    if (a < 55) return "Close-hauled";
    if (a < 75) return "Close reach";
    if (a < 110) return "Beam reach";
    if (a < 150) return "Broad reach";
    return "Running";
  })();
  const tack = t.twaDeg >= 0 ? "starboard tack" : "port tack";

  return (
    <div className="pointer-events-none absolute inset-0 select-none text-white">
      {t.underwater ? <UnderwaterTint /> : null}
      {/* Top-left instruments */}
      <div className={`${panel} absolute left-4 top-4 grid grid-cols-3 gap-x-5 gap-y-2`}>
        <Instrument label="Speed" value={fmt(t.speedKn)} unit="kn" />
        <Instrument label="Heading" value={fmt(t.headingDeg, 0).padStart(3, "0")} unit="°" />
        <Instrument label="VMG" value={fmt(t.vmgKn)} unit="kn" />
        <Instrument label="True wind" value={fmt(t.twsKn)} unit="kn" />
        <Instrument label="TWA" value={`${fmt(Math.abs(t.twaDeg), 0)}${side(t.twaDeg)}`} unit="°" />
        <Instrument label="Heel" value={fmt(Math.abs(t.heelDeg), 0)} unit="°" />
        <Instrument label="App. wind" value={fmt(t.awsKn)} unit="kn" />
        <Instrument label="AWA" value={`${fmt(Math.abs(t.awaDeg), 0)}${side(t.awaDeg)}`} unit="°" />
        <Instrument label="Leeway" value={fmt(Math.abs(t.leewayDeg), 1)} unit="°" />
        <div className="col-span-3 mt-1 text-xs text-sky-100/80">
          {pointOfSail}, {tack}
        </div>
        <div className={`col-span-3 text-xs ${t.twsKn >= 28 ? "font-semibold text-rose-300" : "text-sky-100/60"}`}>{beaufort(t.twsKn)}</div>
      </div>

      {/* Top-right course */}
      <CoursePanel t={t} onAction={onAction} />

      {t.message ? (
        <div
          className="absolute left-1/2 top-16 -translate-x-1/2 rounded-full bg-sky-500/80 px-5 py-2 text-center text-sm font-semibold shadow-lg"
          data-testid="game-message"
        >
          {t.message}
        </div>
      ) : null}

      {t.capsized ? (
        <div className="absolute left-1/2 top-1/3 w-80 -translate-x-1/2 rounded-2xl bg-rose-600/85 px-5 py-3 text-center shadow-xl" data-testid="capsized">
          <div className="text-lg font-semibold">Capsized!</div>
          <div className="text-sm">Hold U to right the boat.</div>
          <div className="mt-2 h-2 rounded-full bg-white/25">
            <div className="h-2 rounded-full bg-white" style={{ width: `${Math.round(t.rightingProgress * 100)}%` }} />
          </div>
        </div>
      ) : null}
      {!t.capsized && (t.surfing || t.airborne) ? (
        <div className="absolute left-1/2 top-40 -translate-x-1/2 rounded-full bg-cyan-400/85 px-4 py-1 text-sm font-semibold text-slate-950" data-testid="sea-badge">
          {t.airborne ? "Airborne!" : "Surfing!"}
        </div>
      ) : null}

      {/* Bottom-left sails */}
      <div className={`${panel} absolute bottom-4 left-4 space-y-3`}>
        <SailBar
          name="Mainsail"
          kind="main"
          sheet={t.mainSheet}
          state={t.mainState}
          aoa={t.mainAoaDeg}
          keys="W / S"
          hoist={t.sails.main}
          hoistTarget={t.sails.mainTarget}
          hoistKey="1"
          onHoist={() => onAction("main")}
        />
        {t.sailPlan.jib ? (
        <SailBar
          name="Jib"
          kind="jib"
          sheet={t.jibSheet}
          state={t.jibState}
          aoa={t.jibAoaDeg}
          keys="↑ / ↓"
          hoist={t.sails.jib}
          hoistTarget={t.sails.jibTarget}
          hoistKey="2"
          onHoist={() => onAction("jib")}
        />
        ) : null}
        {t.sailPlan.gennaker ? (
        <SailBar
          name="Gennaker"
          kind="gennaker"
          sheet={t.gennakerSheet}
          state={t.gennakerState}
          aoa={t.gennakerAoaDeg}
          keys="R / F"
          hoist={t.sails.gennaker}
          hoistTarget={t.sails.gennakerTarget}
          hoistKey="3"
          onHoist={() => onAction("gennaker")}
        />
        ) : null}
        <div className="flex flex-wrap gap-2 text-xs">
          <button
            className={`pointer-events-auto rounded-full px-3 py-1 ${t.autoTrim ? "bg-emerald-500/80" : "bg-white/10 hover:bg-white/20"}`}
            onClick={() => onAction("autoTrim")}
          >
            Auto-trim {t.autoTrim ? "on" : "off"} (T)
          </button>
          <button
            className={`pointer-events-auto rounded-full px-3 py-1 ${t.motorOn ? "bg-amber-500/80" : "bg-white/10 hover:bg-white/20"}`}
            onClick={() => onAction("motor")}
          >
            Motor {t.motorOn ? `${Math.round(t.throttle * 100)}%` : "off"} (M)
          </button>
          <button
            className={`pointer-events-auto rounded-full px-3 py-1 ${t.windMode === "natural" ? "bg-sky-500/80" : "bg-white/10 hover:bg-white/20"}`}
            onClick={() => onAction("windMode")}
            title="Steady: the same wind everywhere. Natural: it bends, gusts and swirls across the map."
          >
            Wind {t.windMode} (V)
          </button>
        </div>
        <div className="flex max-w-60 flex-wrap items-center gap-2 text-xs">
          <button
            className={`pointer-events-auto rounded-full px-3 py-1 ${t.autopilot.engaged ? "bg-green-500/80" : "bg-white/10 hover:bg-white/20"}`}
            onClick={() => onAction("autopilot")}
          >
            Autopilot {t.autopilot.engaged ? `${fmt(t.autopilot.targetDeg, 0).padStart(3, "0")}°` : "off"} (K)
          </button>
          {t.autopilot.engaged ? (
            <span className="flex gap-1">
              {[-10, -1, 1, 10].map((d) => (
                <button key={d} className="pointer-events-auto rounded-full bg-white/10 px-2 py-1 hover:bg-white/20" onClick={() => onAction(`autopilot:${d}`)}>
                  {d > 0 ? `+${d}` : d}
                </button>
              ))}
            </span>
          ) : null}
        </div>
        <div className="text-xs text-white/60">
          Rudder {fmt(Math.abs(t.rudderDeg), 0)}° {t.rudderDeg > 0.5 ? "→" : t.rudderDeg < -0.5 ? "←" : ""}
        </div>
      </div>

      {/* Bottom-right compass */}
      <div className="absolute bottom-4 right-4 flex flex-col items-end gap-2">
        <WindCompass t={t} />
        <div className={`${panel} flex gap-3 px-3 py-2 text-[11px]`}>
          <span className="text-sky-300">● true wind</span>
          <span className="text-yellow-300">● apparent</span>
          <span className="text-orange-400">▼ next mark</span>
          {t.autopilot.engaged ? <span className="text-green-400">▲ autopilot</span> : null}
        </div>
      </div>

      {/* Hint: at the bottom on wide screens, under the toolbar on narrow ones so it does not cover the panels. */}
      <div className="absolute left-1/2 top-28 max-w-xs -translate-x-1/2 rounded-2xl bg-slate-950/55 px-4 py-2 text-center text-xs shadow-lg backdrop-blur-md xl:bottom-6 xl:top-auto xl:max-w-xl xl:rounded-full xl:px-5 xl:text-sm">
        {t.hint}
      </div>

      {/* Small toolbar */}
      <div className="absolute left-1/2 top-4 flex -translate-x-1/2 gap-2 text-xs">
        <button
          className="pointer-events-auto rounded-full bg-slate-950/55 px-3 py-1.5 backdrop-blur-md hover:bg-slate-900/70"
          onClick={() => onAction("camera")}
        >
          Camera: {t.camera} (C)
        </button>
        <button className="pointer-events-auto rounded-full bg-slate-950/55 px-3 py-1.5 backdrop-blur-md hover:bg-slate-900/70" onClick={() => onAction("map")}>
          Map (N)
        </button>
        <button className="pointer-events-auto rounded-full bg-slate-950/55 px-3 py-1.5 backdrop-blur-md hover:bg-slate-900/70" onClick={onToggleHelp}>
          Controls (H)
        </button>
        <button
          className="pointer-events-auto rounded-full bg-slate-950/55 px-3 py-1.5 backdrop-blur-md hover:bg-slate-900/70"
          onClick={() => onAction("menu")}
        >
          Menu
        </button>
        <span className="rounded-full bg-slate-950/40 px-3 py-1.5 font-mono text-white/50">{Math.round(t.fps)} fps</span>
      </div>

      {t.paused ? (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-950/30">
          <div className={`${panel} text-center text-2xl font-semibold`}>Paused · press P to continue</div>
        </div>
      ) : null}

      {showHelp ? <HelpPanel onClose={onToggleHelp} /> : null}
    </div>
  );
}

export function HelpPanel({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ["A / D  or  ← / →", "Steer (hold). Releases back to centre. Space centres fast."],
    ["Shift + steer / trim", "Fine control"],
    ["W / S", "Mainsheet: trim in / ease out"],
    ["↑ / ↓", "Jib sheet: trim in / ease out"],
    ["R / F", "Gennaker sheet: trim in / ease out"],
    ["1", "Mainsail: full → reefed → lowered → full"],
    ["2", "Jib: out → half furled → furled → out"],
    ["3", "Gennaker: set from the bow / take down. Use it with the wind on the beam or behind"],
    ["T", "Auto-trim sails on / off"],
    ["K", "Autopilot: hold this heading / off (steering also turns it off)"],
    [",  /  .", "Autopilot course −1° / +1° (Shift: 10°)"],
    ["M", "Motor on / off · E / Q throttle · X idle"],
    ["C", "Camera: chase / orbit / helm (first person)"],
    ["Mouse drag · wheel", "Look around · zoom"],
    ["[  /  ]", "Rotate the wind 10°"],
    ["-  /  =", "Wind speed −2 / +2 knots (Shift: 10 knots, up to a 60 knot storm)"],
    ["Shift + R", "Lay a new windward-leeward course from where you are"],
    ["G", "Race three bots (30 s countdown) / stop racing. In a race room the host starts the shared race"],
    ["N  or  Tab", "Map: see your track, wind and marks; place your own marks"],
    ["V", "Wind mode: steady (same everywhere) / natural (bends, gusts and swirls across the map)"],
    ["U (hold)", "After a capsize or pitchpole: hold 3 seconds to right the boat"],
    ["Drag the camera up", "Dive under the water to see the hull, keel and rudder from below"],
    ["P / Esc", "Pause"],
  ];
  return (
    <div className="pointer-events-auto absolute inset-0 flex items-center justify-center bg-slate-950/40" onClick={onClose}>
      <div className={`${panel} max-w-lg`} onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-3 text-xl font-semibold">Controls</h2>
        <table className="w-full text-sm">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k} className="border-t border-white/10">
                <td className="whitespace-nowrap py-1.5 pr-4 font-mono text-sky-200">{k}</td>
                <td className="py-1.5 text-white/80">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-3 text-xs leading-relaxed text-white/60">
          Sailing tip: you cannot sail closer than about 40° to the wind (the red zone on the compass). To go upwind, zig-zag: tack by turning the bow through
          the wind. A sail works best when trimmed just past the point where its front edge stops flapping. Racing: go around each mark keeping it on the side
          its flag shows (red = mark on your left / port, green = on your right / starboard). Just touching a mark does not count. In strong wind, reef the main
          (1) and furl the jib (2) before the boat heels too far.
        </p>
        <button className="mt-4 rounded-full bg-sky-400 px-4 py-1.5 text-sm font-semibold text-slate-950" onClick={onClose}>
          Close (H)
        </button>
      </div>
    </div>
  );
}

/** Murky blue-green tint with faint light shafts, drawn over the 3D view while the camera is under water. */
function UnderwaterTint() {
  return (
    <div
      className="absolute inset-0"
      data-testid="underwater"
      style={{
        background:
          "repeating-linear-gradient(100deg, rgba(180,240,255,0.05) 0 3%, transparent 3% 9%), radial-gradient(ellipse at 50% -10%, rgba(120,210,220,0.25), rgba(4,40,52,0.35) 70%)",
      }}
    />
  );
}
