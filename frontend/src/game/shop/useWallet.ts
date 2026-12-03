/*
React hook for the player's wallet (coins, owned boats, chosen boat). Logged-in players use the
server (/api/shop/...); guests use the browser wallet from wallet.ts.
Edit this file when the shop flow changes. Copy the pattern for another hook that has a guest
and an account version.
*/

import { useCallback, useEffect, useState } from "react";
import { ApiError, postJson } from "../../shared/api";
import type { User, Wallet } from "../../shared/types";
import { coinsForPlace } from "./rewards";
import { guestBuy, guestSelect, loadGuestWallet, saveGuestWallet } from "./wallet";

export interface WalletApi {
  wallet: Wallet;
  /** Last problem to show the player ("Not enough coins..."), empty when none. */
  error: string;
  buy: (boatId: string) => Promise<boolean>;
  select: (boatId: string) => Promise<boolean>;
  /** Pay for a finished solo race. Returns the coins earned (0 if refused). */
  rewardSoloRace: (place: number, boats: number, seconds: number) => Promise<number>;
  /** The server already paid a multiplayer race; just show the new total. */
  setCoins: (coins: number) => void;
}

const message = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : "Something went wrong.");

export function useWallet(user: User | null): WalletApi {
  const [wallet, setWallet] = useState<Wallet>(() => loadGuestWallet());
  const [error, setError] = useState("");
  const userId = user?.id ?? null;

  useEffect(() => {
    let cancelled = false;
    if (userId === null) {
      queueMicrotask(() => {
        if (!cancelled) setWallet(loadGuestWallet());
      });
    } else {
      postJson<{ wallet: Wallet }>("/shop/state")
        .then((d) => !cancelled && setWallet(d.wallet))
        .catch((e) => !cancelled && setError(message(e)));
    }
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const guestChange = useCallback((next: Wallet | string) => {
    if (typeof next === "string") {
      setError(next);
      return false;
    }
    setError("");
    saveGuestWallet(next);
    setWallet(next);
    return true;
  }, []);

  const buy = useCallback(
    async (boatId: string) => {
      if (userId === null) return guestChange(guestBuy(wallet, boatId));
      try {
        const d = await postJson<{ wallet: Wallet }>("/shop/buy", { boat_id: boatId });
        setWallet(d.wallet);
        setError("");
        return true;
      } catch (e) {
        setError(message(e));
        return false;
      }
    },
    [userId, wallet, guestChange],
  );

  const select = useCallback(
    async (boatId: string) => {
      if (userId === null) return guestChange(guestSelect(wallet, boatId));
      try {
        const d = await postJson<{ wallet: Wallet }>("/shop/select", { boat_id: boatId });
        setWallet(d.wallet);
        setError("");
        return true;
      } catch (e) {
        setError(message(e));
        return false;
      }
    },
    [userId, wallet, guestChange],
  );

  const rewardSoloRace = useCallback(
    async (place: number, boats: number, seconds: number) => {
      if (userId === null) {
        const coins = coinsForPlace(place, boats);
        setWallet((w) => {
          const next = { ...w, coins: w.coins + coins };
          saveGuestWallet(next);
          return next;
        });
        return coins;
      }
      try {
        const d = await postJson<{ coins: number; wallet: Wallet }>("/shop/race-reward", { place, boats, seconds: Math.round(seconds) });
        setWallet(d.wallet);
        return d.coins;
      } catch (e) {
        setError(message(e));
        return 0;
      }
    },
    [userId],
  );

  const setCoins = useCallback((coins: number) => setWallet((w) => ({ ...w, coins })), []);

  return { wallet, error, buy, select, rewardSoloRace, setCoins };
}
