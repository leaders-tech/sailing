/*
Multiplayer client: turns websocket messages from backend/ws/routes.py into game actions (other
boats, shared wind, shared race) and keeps a small state object for the React screens (lobby,
room, players, results). The socket itself comes from shared/socket.ts.
Edit this file when the room messages change. Copy the handle() switch for another realtime feature.
*/

import type { SocketStatus } from "../../shared/socket";
import type { RemoteState } from "../remoteFleet";

export type RoomKind = "open" | "race";

export interface LobbyRoom {
  code: string;
  name: string;
  kind: RoomKind;
  players: number;
  max: number;
  phase: string;
}

export interface RoomPlayer {
  id: number;
  name: string;
  yacht: string;
}

export interface RaceResult {
  id: number;
  name: string;
  yacht: string;
  seconds: number;
  place: number;
}

export interface RoomInfo {
  code: string;
  name: string;
  kind: RoomKind;
  host: number;
  phase: string;
  players: RoomPlayer[];
  results: RaceResult[];
}

export interface MpState {
  status: SocketStatus;
  /** Our player id in rooms (one per browser tab). */
  you: number | null;
  lobby: LobbyRoom[];
  room: RoomInfo | null;
  error: string;
  /** Coins from the last multiplayer race, to show once. */
  reward: { coins: number; place: number; total: number } | null;
}

/** The parts of Game that multiplayer drives. */
export interface GameLink {
  readonly yachtId: string;
  readonly remote: {
    setPlayer(id: number, name: string, yacht: string): void;
    receive(id: number, name: string, yacht: string, s: RemoteState): void;
    remove(id: number): void;
  };
  enterRoom(kind: RoomKind, host: boolean, clock: number, wind: { dir: number; kn: number; seed: number }, slot: number): void;
  leaveRoom(): void;
  setRoomHost(host: boolean): void;
  applyRoomWind(dirDeg: number, kn: number): void;
  startRoomRace(countdown: number): void;
  setRoomResults(results: RaceResult[]): void;
  netState(): RemoteState;
}

interface RoomView extends RoomInfo {
  clock: number;
  countdown: number;
  wind: { dir: number; kn: number; seed: number };
}

// Messages from the server; only the fields we use are listed.
type ServerMessage =
  | { type: "ws.ready"; player_id: number }
  | { type: "lobby.rooms"; rooms: LobbyRoom[] }
  | { type: "room.joined"; you: number; room: RoomView }
  | { type: "room.player_joined"; player: RoomPlayer }
  | { type: "room.player_left"; id: number }
  | { type: "room.host"; id: number }
  | { type: "room.left" }
  | { type: "boat.state"; id: number; yacht: string; s: RemoteState }
  | { type: "room.wind"; wind: { dir: number; kn: number } }
  | { type: "race.countdown"; room: RoomView }
  | { type: "race.go" }
  | { type: "race.results"; results: RaceResult[]; phase: string }
  | { type: "reward"; coins: number; total: number; place: number }
  | { type: "error"; message: string }
  | { type: "pong" };

export function emptyState(): MpState {
  return { status: "idle", you: null, lobby: [], room: null, error: "", reward: null };
}

export class MultiplayerClient {
  state: MpState = emptyState();
  private game: GameLink | null = null;
  private send: (message: object) => boolean;
  private onChange: (state: MpState) => void;

  constructor(send: (message: object) => boolean, onChange: (state: MpState) => void) {
    this.send = send;
    this.onChange = onChange;
  }

  attach(game: GameLink | null) {
    this.game = game;
  }

  private update(patch: Partial<MpState>) {
    this.state = { ...this.state, ...patch };
    this.onChange(this.state);
  }

  setStatus(status: SocketStatus) {
    // A dropped connection takes us out of the room on the server too.
    if (status === "disconnected" && this.state.room) {
      this.game?.leaveRoom();
      this.update({ status, room: null, error: "Connection lost. Rejoin the room from the list." });
      return;
    }
    this.update({ status });
    if (status === "connected") this.listRooms();
  }

  // ---- Player actions ----

  listRooms() {
    this.send({ type: "lobby.list" });
  }

  createRoom(name: string, kind: RoomKind) {
    this.update({ error: "" });
    this.send({ type: "room.create", name, kind, yacht: this.game?.yachtId });
  }

  joinRoom(code: string) {
    this.update({ error: "" });
    this.send({ type: "room.join", code: code.trim().toUpperCase(), yacht: this.game?.yachtId });
  }

  leaveRoom() {
    this.send({ type: "room.leave" });
  }

  startRace() {
    this.send({ type: "race.start" });
  }

  setWind(dirDeg: number, kn: number) {
    this.send({ type: "room.wind", dir: dirDeg, kn });
  }

  finish(seconds: number) {
    this.send({ type: "race.finish", seconds });
  }

  /** Call about 10 times a second: sends our boat to the room. */
  tick() {
    if (this.state.room && this.game) this.send({ type: "boat.state", s: this.game.netState(), yacht: this.game.yachtId });
  }

  get isHost() {
    return this.state.room !== null && this.state.room.host === this.state.you;
  }

  private nameOf(id: number) {
    return this.state.room?.players.find((p) => p.id === id)?.name ?? "Sailor";
  }

  // ---- Server messages ----

  handle(raw: unknown) {
    const m = raw as ServerMessage;
    const game = this.game;
    switch (m.type) {
      case "ws.ready":
        this.update({ you: m.player_id });
        break;
      case "lobby.rooms":
        this.update({ lobby: m.rooms });
        break;
      case "room.joined": {
        const r = m.room;
        const room: RoomInfo = { code: r.code, name: r.name, kind: r.kind, host: r.host, phase: r.phase, players: r.players, results: r.results };
        this.update({ you: m.you, room, error: "", reward: null });
        const slot = Math.max(
          0,
          r.players.findIndex((p) => p.id === m.you),
        );
        game?.enterRoom(r.kind, r.host === m.you, r.clock, r.wind, slot);
        for (const p of r.players) if (p.id !== m.you) game?.remote.setPlayer(p.id, p.name, p.yacht);
        if (r.phase === "countdown" && r.countdown > 0) game?.startRoomRace(r.countdown);
        game?.setRoomResults(r.results);
        break;
      }
      case "room.player_joined": {
        const room = this.state.room;
        if (!room) break;
        this.update({ room: { ...room, players: [...room.players.filter((p) => p.id !== m.player.id), m.player] } });
        game?.remote.setPlayer(m.player.id, m.player.name, m.player.yacht);
        break;
      }
      case "room.player_left": {
        const room = this.state.room;
        if (!room) break;
        this.update({ room: { ...room, players: room.players.filter((p) => p.id !== m.id) } });
        game?.remote.remove(m.id);
        break;
      }
      case "room.host": {
        const room = this.state.room;
        if (!room) break;
        this.update({ room: { ...room, host: m.id } });
        game?.setRoomHost(m.id === this.state.you);
        break;
      }
      case "room.left":
        this.update({ room: null });
        game?.leaveRoom();
        this.listRooms();
        break;
      case "boat.state": {
        const room = this.state.room;
        if (!room) break;
        // Keep the player list's boat up to date too.
        if (room.players.some((p) => p.id === m.id && p.yacht !== m.yacht)) {
          this.update({ room: { ...room, players: room.players.map((p) => (p.id === m.id ? { ...p, yacht: m.yacht } : p)) } });
        }
        game?.remote.receive(m.id, this.nameOf(m.id), m.yacht, m.s);
        break;
      }
      case "room.wind":
        game?.applyRoomWind(m.wind.dir, m.wind.kn);
        break;
      case "race.countdown": {
        const room = this.state.room;
        if (!room) break;
        this.update({ room: { ...room, phase: "countdown", results: [] }, reward: null });
        game?.startRoomRace(m.room.countdown);
        break;
      }
      case "race.go": {
        const room = this.state.room;
        if (room) this.update({ room: { ...room, phase: "racing" } });
        break;
      }
      case "race.results": {
        const room = this.state.room;
        if (!room) break;
        this.update({ room: { ...room, results: m.results, phase: m.phase } });
        game?.setRoomResults(m.results);
        break;
      }
      case "reward":
        this.update({ reward: { coins: m.coins, place: m.place, total: m.total } });
        break;
      case "error":
        this.update({ error: m.message });
        break;
    }
  }
}
