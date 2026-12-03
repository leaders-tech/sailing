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
    remote: { setPlayer: vi.fn(), receive: vi.fn(), remove: vi.fn() },
    enterRoom: vi.fn(),
    leaveRoom: vi.fn(),
    setRoomHost: vi.fn(),
    applyRoomWind: vi.fn(),
    startRoomRace: vi.fn(),
    setRoomResults: vi.fn(),
    netState: vi.fn(() => S(5)),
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
    { id: 2, name: "bob", yacht: "sport20" },
  ],
  results: [],
  clock: 42,
  countdown: 0,
  wind: { dir: 30, kn: 14, seed: 9 },
};

describe("MultiplayerClient", () => {
  it("joins a room, shows other boats, follows wind and race, and sends our boat", () => {
    const sent: object[] = [];
    const game = fakeGame();
    const client = new MultiplayerClient((m) => (sent.push(m), true), () => {});
    client.attach(game);
    client.handle({ type: "room.joined", you: 1, room: view });
    expect(game.enterRoom).toHaveBeenCalledWith("race", true, 42, view.wind, 0);
    expect(game.remote.setPlayer).toHaveBeenCalledWith(2, "bob", "sport20");
    expect(client.isHost).toBe(true);

    client.handle({ type: "boat.state", id: 2, yacht: "sport20", s: S(3) });
    expect(game.remote.receive).toHaveBeenCalledWith(2, "bob", "sport20", S(3));
    client.handle({ type: "room.wind", wind: { dir: 90, kn: 20 } });
    expect(game.applyRoomWind).toHaveBeenCalledWith(90, 20);
    client.handle({ type: "race.countdown", room: { ...view, phase: "countdown", countdown: 30 } });
    expect(game.startRoomRace).toHaveBeenCalledWith(30);

    client.tick();
    expect(sent.at(-1)).toEqual({ type: "boat.state", s: S(5), yacht: "cat20" });

    client.handle({ type: "room.player_left", id: 2 });
    expect(game.remote.remove).toHaveBeenCalledWith(2);
    expect(client.state.room?.players.map((p) => p.name)).toEqual(["ann"]);
    client.handle({ type: "error", message: "That room is full." });
    expect(client.state.error).toBe("That room is full.");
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
