/*
Unit tests for the multiplayer client and remote boat smoothing: server messages drive the game
(join, other boats, wind, race) and remote boats glide between network updates.
Edit this file when room messages change. Copy a test here for another message type.
*/

import { describe, expect, it, vi } from "vitest";
import { sampleSnapshots, type RemoteState } from "../remoteFleet";
import { MultiplayerClient, type GameLink } from "./multiplayer";

const S = (x: number, h = 0): RemoteState => ({ x, z: 0, h, heel: 0, u: 2, sails: [0, 0, 0], hoist: [1, 1, 0], flog: [0, 0, 0], leg: -1 });

function fakeGame() {
  return {
    yachtId: "cat20",
    colors: { hull: "#c23b3b", sail: null },
    remote: { setPlayer: vi.fn(), receive: vi.fn(), remove: vi.fn(), clearBots: vi.fn() },
    enterRoom: vi.fn(),
    leaveRoom: vi.fn(),
    setRoomHost: vi.fn(),
    applyRoomWind: vi.fn(),
    startRoomRace: vi.fn(),
    setRoomResults: vi.fn(),
    resetToStart: vi.fn(),
    netState: vi.fn(() => S(5)),
    botStates: vi.fn(() => [S(7)]),
  } satisfies GameLink;
}

const view = {
  code: "ABCDE",
  name: "Bay",
  kind: "race" as const,
  host: 1,
  phase: "waiting",
  players: [
    { id: 1, name: "ann", yacht: "cat20" },
    { id: 2, name: "bob", yacht: "sport20", colors: { hull: "#1e3a6e", sail: null } },
  ],
  results: [],
  bots: [{ name: "Albatross", yacht: "cruiser25", skill: 1 }],
  clock: 42,
  countdown: 0,
  wind: { dir: 30, kn: 14, seed: 9, mode: "natural" as const },
};

describe("MultiplayerClient", () => {
  it("joins a room, shows other boats, follows wind and race, and sends our boat", () => {
    const sent: object[] = [];
    const game = fakeGame();
    const client = new MultiplayerClient((m) => (sent.push(m), true), () => {});
    client.attach(game);
    client.handle({ type: "room.joined", you: 1, room: view });
    expect(game.enterRoom).toHaveBeenCalledWith("race", true, 42, view.wind, 0);
    expect(game.remote.setPlayer).toHaveBeenCalledWith(2, "bob", "sport20", { hull: "#1e3a6e", sail: null });
    expect(client.isHost).toBe(true);
    expect(client.state.room?.windMode).toBe("natural");

    client.handle({ type: "boat.state", id: 2, yacht: "sport20", s: S(3), colors: { hull: "#2e7d4f", sail: null } });
    expect(game.remote.receive).toHaveBeenCalledWith(2, "bob", "sport20", S(3), { hull: "#2e7d4f", sail: null });
    expect(client.state.room?.players[1].colors?.hull).toBe("#2e7d4f");
    client.handle({ type: "room.wind", wind: { dir: 90, kn: 20, seed: 9, mode: "steady" } });
    expect(game.applyRoomWind).toHaveBeenCalledWith(90, 20, "steady");
    expect(client.state.room?.windMode).toBe("steady");
    // The host sails the bots in the race.
    client.handle({ type: "race.countdown", room: { ...view, phase: "countdown", countdown: 30 } });
    expect(game.startRoomRace).toHaveBeenCalledWith(30, view.bots);

    client.tick();
    expect(sent.at(-1)).toEqual({ type: "boat.state", s: S(5), yacht: "cat20", colors: game.colors, bots: [S(7)] });

    client.handle({ type: "room.reset", slot: 0, all: true });
    expect(game.resetToStart).toHaveBeenCalledWith(0, true);
    client.resetPlayer(2);
    expect(sent.at(-1)).toEqual({ type: "room.reset", id: 2 });
    client.setBots([{ yacht: "cat20", skill: 0 }]);
    expect(sent.at(-1)).toEqual({ type: "room.bots", bots: [{ yacht: "cat20", skill: 0 }] });
    client.joinRoom(" Sunday race ");
    expect(sent.at(-1)).toMatchObject({ type: "room.join", code: "Sunday race", colors: game.colors });

    client.handle({ type: "room.player_left", id: 2 });
    expect(game.remote.remove).toHaveBeenCalledWith(2);
    expect(client.state.room?.players.map((p) => p.name)).toEqual(["ann"]);
    client.handle({ type: "error", message: "That room is full." });
    expect(client.state.error).toBe("That room is full.");
  });

  it("shows the host's bots to the other players and does not sail them itself", () => {
    const sent: object[] = [];
    const game = fakeGame();
    const client = new MultiplayerClient((m) => (sent.push(m), true), () => {});
    client.attach(game);
    client.handle({ type: "room.joined", you: 2, room: view });
    client.handle({ type: "race.countdown", room: { ...view, phase: "countdown", countdown: 30 } });
    expect(game.startRoomRace).toHaveBeenCalledWith(30, []);
    client.handle({ type: "bots.state", s: [S(9)] });
    expect(game.remote.receive).toHaveBeenCalledWith(-1, "Albatross", "cruiser25", S(9));
    client.tick();
    expect(sent.at(-1)).not.toHaveProperty("bots");
    // A new host means the bots are gone.
    client.handle({ type: "room.host", id: 2 });
    expect(game.remote.clearBots).toHaveBeenCalled();
  });

  it("leaves the room in the game when the connection drops", () => {
    const game = fakeGame();
    const client = new MultiplayerClient(() => true, () => {});
    client.attach(game);
    client.handle({ type: "room.joined", you: 2, room: view });
    expect(client.isHost).toBe(false);
    client.setStatus("disconnected");
    expect(game.leaveRoom).toHaveBeenCalled();
    expect(client.state.room).toBeNull();
  });
});

describe("remote boat smoothing", () => {
  it("interpolates between updates and extrapolates a little past the last one", () => {
    const snaps = [
      { t: 0, s: S(0, 3.1) },
      { t: 0.1, s: S(1, -3.1) },
    ];
    const mid = sampleSnapshots(snaps, 0.05)!;
    expect(mid.x).toBeCloseTo(0.5);
    // The heading takes the short way round through south, not the long way through north.
    expect(Math.abs(mid.h)).toBeGreaterThan(3.1);
    const later = sampleSnapshots(snaps, 2)!;
    // Pushed forward at most half a second at 2 m/s.
    expect(later.x).toBeCloseTo(1 + Math.sin(-3.1) * 2 * 0.5);
    expect(sampleSnapshots([], 1)).toBeNull();
  });
});
