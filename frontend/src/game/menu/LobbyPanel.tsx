/*
Multiplayer lobby on the start screen: the list of current rooms (refreshed every few seconds), a
form to create a room (open world or race), and join by room name or code. Needs a logged-in player.
Talks through net/multiplayer.ts.
Edit this file to change the lobby. Copy it for another list-and-join screen.
*/

import { useEffect, useRef, useState } from "react";
import type { MpState, RoomKind } from "../net/multiplayer";

interface Props {
  loggedIn: boolean;
  mp: MpState;
  onList: () => void;
  onCreate: (name: string, kind: RoomKind) => void;
  onJoin: (code: string) => void;
  onLeave: () => void;
}

/** How often the room list refreshes while the lobby is open, ms. */
const REFRESH_MS = 4000;

export function LobbyPanel({ loggedIn, mp, onList, onCreate, onJoin, onLeave }: Props) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<RoomKind>("race");
  const [code, setCode] = useState("");
  const connected = loggedIn && mp.status === "connected";
  // The page passes a new onList on every render; the timer below always calls the latest one.
  const listRef = useRef(onList);
  useEffect(() => {
    listRef.current = onList;
  });

  // Keep the list of rooms fresh while this panel is open.
  useEffect(() => {
    if (!connected) return;
    listRef.current();
    const timer = window.setInterval(() => listRef.current(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [connected]);

  if (!loggedIn) {
    return <p className="rounded-2xl bg-white/5 px-3 py-3 text-sm text-white/75 ring-1 ring-white/10">Log in or sign up above to sail with other people.</p>;
  }
  const input = "rounded-xl bg-slate-900/70 px-3 py-2 text-sm text-white ring-1 ring-white/15 placeholder:text-white/40 focus:outline-none focus:ring-sky-300";
  const btn = "rounded-xl bg-white/10 px-3 py-2 text-sm hover:bg-white/20";
  return (
    <section aria-label="Multiplayer" className="space-y-3" data-testid="lobby">
      <p className="text-xs text-white/50">
        Server: {mp.status === "connected" ? "connected" : mp.status === "connecting" ? "connecting..." : "not connected"}
      </p>
      {mp.room ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-sky-400/15 px-3 py-2 ring-1 ring-sky-300/40">
          <p className="text-sm">
            In room <b>{mp.room.name}</b> · code <span className="font-mono">{mp.room.code}</span>
          </p>
          <button type="button" className={btn} onClick={onLeave}>
            Leave room
          </button>
        </div>
      ) : null}
      {mp.error ? (
        <p role="alert" className="rounded-xl bg-rose-500/20 px-3 py-2 text-sm text-rose-200">
          {mp.error}
        </p>
      ) : null}
      <div>
        <div className="flex items-center justify-between">
          <p className="text-xs font-semibold uppercase tracking-wider text-sky-200/80">Rooms</p>
          <button type="button" className="text-xs text-sky-200 hover:underline" onClick={onList}>
            Refresh
          </button>
        </div>
        {mp.lobby.length === 0 ? <p className="mt-1 text-sm text-white/60">No rooms yet. Create one!</p> : null}
        <ul className="mt-1 space-y-1">
          {mp.lobby.map((r) => (
            <li key={r.code} className="flex items-center justify-between gap-2 rounded-xl bg-white/5 px-3 py-2 text-sm">
              <span>
                <b>{r.name}</b>{" "}
                <span className="text-white/50">
                  · {r.kind === "race" ? "Race" : "Open world"} · {r.players}/{r.max}
                  {r.bots ? ` + ${r.bots} bots` : ""} · {r.phase}
                </span>
              </span>
              <button type="button" className={btn} disabled={r.players >= r.max || mp.room?.code === r.code} onClick={() => onJoin(r.code)}>
                {mp.room?.code === r.code ? "Joined" : "Join"}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          onCreate(name, kind);
        }}
      >
        <input
          className={`${input} min-w-0 flex-1`}
          placeholder="Room name"
          aria-label="Room name"
          maxLength={30}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <select className={input} aria-label="Room type" value={kind} onChange={(e) => setKind(e.target.value as RoomKind)}>
          <option value="race">Race</option>
          <option value="open">Open world</option>
        </select>
        <button type="submit" className="rounded-xl bg-sky-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-sky-300">
          Create room
        </button>
      </form>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) onJoin(code);
        }}
      >
        <input
          className={`${input} min-w-0 flex-1`}
          placeholder="Room name or code"
          aria-label="Room name or code"
          maxLength={30}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <button type="submit" className={btn}>
          Join room
        </button>
      </form>
    </section>
  );
}
