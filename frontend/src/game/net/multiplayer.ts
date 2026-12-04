/*
Multiplayer client: turns websocket messages from backend/ws/routes.py into game actions (other
boats and their colours, shared wind and wind mode, shared race with the host's bots, host resets)
and keeps a small state object for the React screens (lobby, room, players, bots, results).
The socket itself comes from shared/socket.ts.
Edit this file when the room messages change. Copy the handle() switch for another realtime feature.
*/

import type { SocketStatus } from "../../shared/socket";
import type { BoatColors } from "../../shared/types";
import type { BotEntry } from "../sim/bot";
import type { RemoteState } from "../remoteFleet";
import type { WindMode } from "../sim/wind";

export type RoomKind = "open" | "race";

/** The room's wind, shared by everyone (seed and mode make gusts and patches match). */
export interface RoomWind {
  dir: number;
  kn: number;
  seed: number;
  mode?: WindMode;
}

/** A bot the host added to the race room (named by the server). */
export interface RoomBot extends BotEntry {
  name: string;
}

export interface LobbyRoom {
  code: string;
  name: string;
  kind: RoomKind;
  players: number;
  max: number;
  phase: string;
  bots?: number;
}

export interface RoomPlayer {
  id: number;
  name: string;
  yacht: string;
  colors?: BoatColors;
}

export interface RaceResult {
  id: number;
  name: string;
  yacht: string;
  seconds: number;
  place: number;
  bot?: boolean;
}

export interface RoomInfo {
  code: string;
  name: string;
  kind: RoomKind;
  host: number;
  phase: string;
  players: RoomPlayer[];
  results: RaceResult[];
  bots: RoomBot[];
  windMode: WindMode;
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
  readonly colors: BoatColors;
  readonly remote: {
    setPlayer(id: number, name: string, yacht: string, colors?: BoatColors | null): void;
    receive(id: number, name: string, yacht: string, s: RemoteState, colors?: BoatColors | null): void;
    remove(id: number): void;
    clearBots(): void;
  };
  enterRoom(kind: RoomKind, host: boolean, clock: number, wind: RoomWind, slot: number): void;
  leaveRoom(): void;
  setRoomHost(host: boolean): void;
  applyRoomWind(dirDeg: number, kn: number, mode?: WindMode): void;
  startRoomRace(countdown: number, bots: BotEntry[]): void;
  setRoomResults(results: RaceResult[]): void;
  resetToStart(slot: number, all: boolean): void;
  netState(): RemoteState;
  /** The host's bots as boat states (empty for everyone else). */
  botStates(): RemoteState[];
}

interface RoomView extends Omit<RoomInfo, "windMode" | "bots"> {
  clock: number;
  countdown: number;
  wind: RoomWind;
  bots?: RoomBot[];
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
  | { type: "boat.state"; id: number; yacht: string; s: RemoteState; colors?: BoatColors }
  | { type: "bots.state"; s: RemoteState[] }
  | { type: "room.wind"; wind: RoomWind }
  | { type: "room.bots"; bots: RoomBot[] }
  | { type: "room.reset"; slot: number; all: boolean }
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
    this.send({ type: "room.create", name, kind, yacht: this.game?.yachtId, colors: this.game?.colors });
  }

  /** Join by the room's code or by its name. */
  joinRoom(codeOrName: string) {
    this.update({ error: "" });
    this.send({ type: "room.join", code: codeOrName.trim(), yacht: this.game?.yachtId, colors: this.game?.colors });
  }

  leaveRoom() {
    this.send({ type: "room.leave" });
  }

  startRace() {
    this.send({ type: "race.start" });
  }

  setWind(dirDeg: number, kn: number, mode?: WindMode) {
    this.send(mode ? { type: "room.wind", dir: dirDeg, kn, mode } : { type: "room.wind", dir: dirDeg, kn });
  }

  /** Host: choose the bots for the next race. */
  setBots(bots: BotEntry[]) {
    this.send({ type: "room.bots", bots: bots.map((b) => ({ yacht: b.yacht, skill: b.skill })) });
  }

  /** Host: send one player (their id) or everyone ("all") back to the start line. */
  resetPlayer(id: number | "all") {
    this.send({ type: "room.reset", id });
  }

  finish(seconds: number) {
    this.send({ type: "race.finish", seconds });
  }

  /** Host: one of our bots crossed the finish line. */
  botFinish(index: number, seconds: number) {
    this.send({ type: "race.bot_finish", index, seconds });
  }

  /** Call about 10 times a second: sends our boat (and, for the host, the bots) to the room. */
  tick() {
    if (!this.state.room || !this.game) return;
    const message: Record<string, unknown> = { type: "boat.state", s: this.game.netState(), yacht: this.game.yachtId, colors: this.game.colors };
    if (this.isHost) {
      const bots = this.game.botStates();
      if (bots.length > 0) message.bots = bots;
    }
    this.send(message);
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
        const bots = r.bots ?? [];
        const room: RoomInfo = {
          code: r.code,
          name: r.name,
          kind: r.kind,
          host: r.host,
          phase: r.phase,
          players: r.players,
          results: r.results,
          bots,
          windMode: r.wind.mode ?? "steady",
        };
        this.update({ you: m.you, room, error: "", reward: null });
        const slot = Math.max(
          0,
          r.players.findIndex((p) => p.id === m.you),
        );
        game?.enterRoom(r.kind, r.host === m.you, r.clock, r.wind, slot);
        for (const p of r.players) if (p.id !== m.you) game?.remote.setPlayer(p.id, p.name, p.yacht, p.colors ?? null);
        // Joining during a countdown: we see the race, but the host's browser sails the bots.
        if (r.phase === "countdown" && r.countdown > 0) game?.startRoomRace(r.countdown, []);
        game?.setRoomResults(r.results);
        break;
      }
      case "room.player_joined": {
        const room = this.state.room;
        if (!room) break;
        this.update({ room: { ...room, players: [...room.players.filter((p) => p.id !== m.player.id), m.player] } });
        game?.remote.setPlayer(m.player.id, m.player.name, m.player.yacht, m.player.colors ?? null);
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
        // The old host's browser sailed the bots, so they are gone.
        game?.remote.clearBots();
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
        // Keep the player list's boat and colours up to date too.
        const colors = m.colors ?? null;
        const same = (p: RoomPlayer) => p.yacht === m.yacht && (p.colors?.hull ?? null) === (colors?.hull ?? null) && (p.colors?.sail ?? null) === (colors?.sail ?? null);
        if (room.players.some((p) => p.id === m.id && !same(p))) {
          this.update({ room: { ...room, players: room.players.map((p) => (p.id === m.id ? { ...p, yacht: m.yacht, colors: colors ?? undefined } : p)) } });
        }
        game?.remote.receive(m.id, this.nameOf(m.id), m.yacht, m.s, colors);
        break;
      }
      case "bots.state": {
        const room = this.state.room;
        if (!room) break;
        m.s.forEach((s, i) => {
          const bot = room.bots[i];
          if (bot) game?.remote.receive(-(i + 1), bot.name, bot.yacht, s);
        });
        break;
      }
      case "room.wind": {
        const room = this.state.room;
        if (room && m.wind.mode) this.update({ room: { ...room, windMode: m.wind.mode } });
        game?.applyRoomWind(m.wind.dir, m.wind.kn, m.wind.mode);
        break;
      }
      case "room.bots": {
        const room = this.state.room;
        if (room) this.update({ room: { ...room, bots: m.bots } });
        break;
      }
      case "room.reset":
        game?.resetToStart(m.slot, m.all);
        break;
      case "race.countdown": {
        const room = this.state.room;
        if (!room) break;
        const bots = m.room.bots ?? room.bots;
        this.update({ room: { ...room, phase: "countdown", results: [], bots }, reward: null });
        game?.remote.clearBots();
        // Only the host's browser sails the bots; the others see them through bots.state.
        game?.startRoomRace(m.room.countdown, this.isHost ? bots : []);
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
