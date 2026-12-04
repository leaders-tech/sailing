/*
Unit tests for the multiplayer lobby: the room list, joining from the list or by room name, and
the list refreshing by itself.
Edit this file when the lobby changes. Copy it for another start-screen panel test.
*/

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyState, type MpState } from "../net/multiplayer";
import { LobbyPanel } from "./LobbyPanel";

const mp: MpState = {
  ...emptyState(),
  status: "connected",
  lobby: [{ code: "ABCDE", name: "Sunday race", kind: "race", players: 2, max: 8, phase: "waiting", bots: 3 }],
};

afterEach(() => vi.useRealTimers());

describe("LobbyPanel", () => {
  it("lists rooms and joins from the list or by name", () => {
    const onJoin = vi.fn();
    render(<LobbyPanel loggedIn mp={mp} onList={vi.fn()} onCreate={vi.fn()} onJoin={onJoin} onLeave={vi.fn()} />);
    expect(screen.getByText("Sunday race")).toBeInTheDocument();
    expect(screen.getByText(/2\/8 \+ 3 bots/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Join" }));
    expect(onJoin).toHaveBeenLastCalledWith("ABCDE");
    fireEvent.change(screen.getByLabelText("Room name or code"), { target: { value: "sunday race" } });
    fireEvent.submit(screen.getByLabelText("Room name or code"));
    expect(onJoin).toHaveBeenLastCalledWith("sunday race");
  });

  it("refreshes the room list every few seconds while connected", () => {
    vi.useFakeTimers();
    const onList = vi.fn();
    render(<LobbyPanel loggedIn mp={mp} onList={onList} onCreate={vi.fn()} onJoin={vi.fn()} onLeave={vi.fn()} />);
    expect(onList).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(8100));
    expect(onList).toHaveBeenCalledTimes(3);
  });

  it("asks guests to log in", () => {
    render(<LobbyPanel loggedIn={false} mp={emptyState()} onList={vi.fn()} onCreate={vi.fn()} onJoin={vi.fn()} onLeave={vi.fn()} />);
    expect(screen.getByText(/Log in or sign up/)).toBeInTheDocument();
  });
});
