/*
React hook that connects a logged-in player to the multiplayer server (/ws), feeds messages to
MultiplayerClient, and sends our boat 10 times a second while in a room.
Edit this file when the connection flow changes. Copy it for another hook around a websocket client.
*/

import { useEffect, useRef, useState } from "react";
import { createUserSocket } from "../../shared/socket";
import { emptyState, MultiplayerClient, type GameLink, type MpState } from "./multiplayer";

/** How often our boat is sent to the room, ms. */
const SEND_EVERY_MS = 100;

export function useMultiplayer(loggedIn: boolean, game: GameLink | null) {
  const [state, setState] = useState<MpState>(emptyState);
  const clientRef = useRef<MultiplayerClient | null>(null);
  const gameRef = useRef<GameLink | null>(game);

  useEffect(() => {
    gameRef.current = game;
    clientRef.current?.attach(game);
  }, [game]);

  useEffect(() => {
    if (!loggedIn) return;
    let socket: ReturnType<typeof createUserSocket> | null = null;
    const client = new MultiplayerClient((m) => socket?.send(m) ?? false, setState);
    client.attach(gameRef.current);
    clientRef.current = client;
    socket = createUserSocket({ onMessage: (m) => client.handle(m), onStatus: (s) => client.setStatus(s) });
    const timer = window.setInterval(() => client.tick(), SEND_EVERY_MS);
    return () => {
      window.clearInterval(timer);
      socket?.stop();
      if (client.state.room) gameRef.current?.leaveRoom();
      clientRef.current = null;
      // Logging out (or leaving the page) also leaves the room.
      queueMicrotask(() => setState(emptyState()));
    };
  }, [loggedIn]);

  return { state, client: clientRef };
}
