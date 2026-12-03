/*
In-game multiplayer panel: room name and code, who is sailing (the host has a star), race results,
coins won, and buttons for the host (start race) and everyone (leave room).
Edit this file to change what players see about their room while sailing. Copy it for another
small floating HUD panel.
*/

import type { MpState } from "../net/multiplayer";

interface Props {
  mp: MpState;
  onStartRace: () => void;
  onLeave: () => void;
}

const time = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export function RoomPanel({ mp, onStartRace, onLeave }: Props) {
  const room = mp.room;
  if (!room) return null;
  const host = room.host === mp.you;
  const canStart = host && room.kind === "race" && room.phase !== "countdown" && room.phase !== "racing";
  return (
    <div
      className="pointer-events-auto absolute left-4 top-60 w-72 rounded-2xl bg-slate-950/55 p-3 text-sm text-white shadow-xl ring-1 ring-white/10 backdrop-blur-md"
      data-testid="room-panel"
    >
      <div className="text-[10px] uppercase tracking-widest text-sky-200/70">{room.kind === "race" ? "Race room" : "Open world"}</div>
      <div className="flex items-baseline justify-between gap-2">
        <b className="truncate">{room.name}</b>
        <span className="font-mono text-xs text-white/70" title="Share this code with friends">
          {room.code}
        </span>
      </div>
      <ul className="mt-1.5 space-y-0.5 text-xs" data-testid="room-players">
        {room.players.map((p) => (
          <li key={p.id} className={p.id === mp.you ? "font-semibold" : "text-white/80"}>
            {p.id === room.host ? "★ " : ""}
            {p.name}
            {p.id === mp.you ? " (you)" : ""}
          </li>
        ))}
      </ul>
      {room.results.length > 0 ? (
        <table className="mt-2 w-full font-mono text-xs tabular-nums" data-testid="room-results">
          <tbody>
            {room.results.map((r) => (
              <tr key={r.id}>
                <td className="pr-1 text-white/50">{r.place}</td>
                <td className="font-sans">{r.name}</td>
                <td className="text-right">{time(r.seconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {mp.reward ? (
        <p className="mt-2 rounded-lg bg-amber-400/20 px-2 py-1 text-xs text-amber-100">
          You won {mp.reward.coins} coins! You have {mp.reward.total} now.
        </p>
      ) : null}
      {room.kind === "race" && !host && room.phase !== "racing" && room.phase !== "countdown" ? (
        <p className="mt-2 text-xs text-white/60">Waiting for the host to start the race.</p>
      ) : null}
      {host ? <p className="mt-2 text-xs text-white/60">You are the host: [ ] and - / = change everyone's wind.</p> : null}
      <div className="mt-2 flex gap-2">
        {canStart ? (
          <button type="button" className="rounded-full bg-amber-500/70 px-3 py-1 text-xs hover:bg-amber-500/90" onClick={onStartRace}>
            Start race
          </button>
        ) : null}
        <button type="button" className="rounded-full bg-white/10 px-3 py-1 text-xs hover:bg-white/20" onClick={onLeave}>
          Leave room
        </button>
      </div>
    </div>
  );
}
