/*
In-game multiplayer panel: room name and code, who is sailing (the host has a star) and the race
bots, race results, coins won, and buttons. The host can start the race, send one player or everyone
back to the start, and (in a race room, between races) add bots and pick their boat and skill.
Edit this file to change what players see about their room while sailing. Copy it for another
small floating HUD panel.
*/

import type { MpState } from "../net/multiplayer";
import { BOT_SKILL_NAMES, MAX_BOTS, type BotEntry } from "../sim/bot";
import { YACHTS } from "../sim/yachts";

interface Props {
  mp: MpState;
  onStartRace: () => void;
  onLeave: () => void;
  onReset?: (id: number | "all") => void;
  onBots?: (bots: BotEntry[]) => void;
}

const time = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function RoomPanel({ mp, onStartRace, onLeave, onReset, onBots }: Props) {
  const room = mp.room;
  if (!room) return null;
  const host = room.host === mp.you;
  const racing = room.phase === "countdown" || room.phase === "racing";
  const canStart = host && room.kind === "race" && !racing;
  const canEditBots = host && room.kind === "race" && !racing && onBots;
  const bots: BotEntry[] = room.bots.map((b) => ({ yacht: b.yacht, skill: b.skill }));
  const changeBot = (i: number, patch: Partial<BotEntry>) => onBots?.(bots.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const small = "pointer-events-auto rounded bg-slate-900/80 px-1 py-0.5 text-[11px] ring-1 ring-white/15";
  return (
    <div
      className="pointer-events-auto absolute left-4 top-60 max-h-[60vh] w-72 overflow-y-auto rounded-2xl bg-slate-950/55 p-3 text-sm text-white shadow-xl ring-1 ring-white/10 backdrop-blur-md"
      data-testid="room-panel"
    >
      <div className="text-[10px] uppercase tracking-widest text-sky-200/70">{room.kind === "race" ? "Race room" : "Open world"}</div>
      <div className="flex items-baseline justify-between gap-2">
        <b className="truncate">{room.name}</b>
        <span className="font-mono text-xs text-white/70" title="Share this code (or the room name) with friends">
          {room.code}
        </span>
      </div>
      <ul className="mt-1.5 space-y-0.5 text-xs" data-testid="room-players">
        {room.players.map((p) => (
          <li key={p.id} className={`flex items-center justify-between gap-2 ${p.id === mp.you ? "font-semibold" : "text-white/80"}`}>
            <span className="flex items-center gap-1.5 truncate">
              <span className="inline-block h-2.5 w-2.5 rounded-full ring-1 ring-white/30" style={{ background: p.colors?.hull ?? "#eeeeea" }} />
              {p.id === room.host ? "★ " : ""}
              {p.name}
              {p.id === mp.you ? " (you)" : ""}
            </span>
            {host && onReset ? (
              <button type="button" className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] hover:bg-white/20" onClick={() => onReset(p.id)} aria-label={`Reset ${p.name} to the start`}>
                Reset
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {room.kind === "race" && (room.bots.length > 0 || canEditBots) ? (
        <div className="mt-2" data-testid="room-bots">
          <div className="text-[10px] uppercase tracking-widest text-sky-200/70">Bots</div>
          {room.bots.length === 0 ? <p className="text-xs text-white/50">No bots. Add some to race against.</p> : null}
          <ul className="space-y-1 text-xs">
            {room.bots.map((b, i) => (
              <li key={b.name} className="flex items-center gap-1">
                <span className="w-20 truncate">{b.name}</span>
                {canEditBots ? (
                  <>
                    <select className={small} aria-label={`${b.name} boat`} value={b.yacht} onChange={(e) => changeBot(i, { yacht: e.target.value })}>
                      {YACHTS.map((y) => (
                        <option key={y.id} value={y.id}>
                          {y.name}
                        </option>
                      ))}
                    </select>
                    <select className={small} aria-label={`${b.name} skill`} value={b.skill} onChange={(e) => changeBot(i, { skill: Number(e.target.value) })}>
                      {BOT_SKILL_NAMES.map((n, k) => (
                        <option key={n} value={k}>
                          {n}
                        </option>
                      ))}
                    </select>
                    <button type="button" className="ml-auto rounded-full px-1.5 text-white/60 hover:bg-white/10" aria-label={`Remove ${b.name}`} onClick={() => onBots?.(bots.filter((_, j) => j !== i))}>
                      ✕
                    </button>
                  </>
                ) : (
                  <span className="text-white/60">
                    {YACHTS.find((y) => y.id === b.yacht)?.name ?? b.yacht} · {BOT_SKILL_NAMES[b.skill] ?? ""}
                  </span>
                )}
              </li>
            ))}
          </ul>
          {canEditBots && room.bots.length < MAX_BOTS ? (
            <button
              type="button"
              className="mt-1 rounded-full bg-white/10 px-3 py-0.5 text-xs hover:bg-white/20"
              onClick={() => onBots?.([...bots, { yacht: bots.at(-1)?.yacht ?? "cruiser25", skill: 1 }])}
            >
              Add bot
            </button>
          ) : null}
        </div>
      ) : null}
      {room.results.length > 0 ? (
        <table className="mt-2 w-full font-mono text-xs tabular-nums" data-testid="room-results">
          <tbody>
            {room.results.map((r) => (
              <tr key={r.id}>
                <td className="pr-1 text-white/50">{r.place}</td>
                <td className="font-sans">
                  {r.name}
                  {r.bot ? <span className="text-white/40"> (bot)</span> : null}
                </td>
                <td className="text-right">{time(r.seconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {mp.error ? (
        <p role="alert" className="mt-2 rounded-lg bg-rose-500/25 px-2 py-1 text-xs text-rose-100">
          {mp.error}
        </p>
      ) : null}
      {mp.reward ? (
        <p className="mt-2 rounded-lg bg-amber-400/20 px-2 py-1 text-xs text-amber-100">
          You won {mp.reward.coins} coins! You have {mp.reward.total} now.
        </p>
      ) : null}
      {room.kind === "race" && !host && !racing ? <p className="mt-2 text-xs text-white/60">Waiting for the host to start the race.</p> : null}
      {host ? <p className="mt-2 text-xs text-white/60">You are the host: [ ] and - / = change everyone's wind, V the wind mode.</p> : null}
      <div className="mt-2 flex flex-wrap gap-2">
        {canStart ? (
          <button type="button" className="rounded-full bg-amber-500/70 px-3 py-1 text-xs hover:bg-amber-500/90" onClick={onStartRace}>
            Start race
          </button>
        ) : null}
        {host && onReset ? (
          <button type="button" className="rounded-full bg-white/10 px-3 py-1 text-xs hover:bg-white/20" onClick={() => onReset("all")}>
            Reset all to start
          </button>
        ) : null}
        <button type="button" className="rounded-full bg-white/10 px-3 py-1 text-xs hover:bg-white/20" onClick={onLeave}>
          Leave room
        </button>
      </div>
    </div>
  );
}
