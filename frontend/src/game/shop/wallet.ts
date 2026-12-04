/*
Guest wallet: coins and owned boats kept in this browser (localStorage) for players without an
account. Logged-in players keep theirs on the server (see useWallet.ts and backend /api/shop/...).
Edit this file when guest shop rules change. Copy it for another small browser-only store.
*/

import type { Wallet } from "../../shared/types";
import { FIRST_25, yachtById, YACHTS } from "../sim/yachts";

const KEY = "windward.wallet.v1";

export function starterWallet(): Wallet {
  return { coins: 0, owned: [FIRST_25.id], selected: FIRST_25.id };
}

/** Read the guest wallet; anything broken or missing falls back to a fresh starter wallet. */
export function loadGuestWallet(storage: Storage | undefined = globalThis.localStorage): Wallet {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return starterWallet();
    const data = JSON.parse(raw) as Partial<Wallet>;
    const known = new Set(YACHTS.map((y) => y.id));
    const owned = Array.isArray(data.owned) ? data.owned.filter((id) => typeof id === "string" && known.has(id)) : [];
    if (!owned.includes(FIRST_25.id)) owned.unshift(FIRST_25.id);
    const coins = typeof data.coins === "number" && Number.isFinite(data.coins) && data.coins >= 0 ? Math.floor(data.coins) : 0;
    const free = (id: string) => yachtById(id).id === id && yachtById(id).price === 0;
    const selected = typeof data.selected === "string" && (owned.includes(data.selected) || free(data.selected)) ? data.selected : FIRST_25.id;
    return { coins, owned, selected };
  } catch {
    return starterWallet();
  }
}

export function saveGuestWallet(wallet: Wallet, storage: Storage | undefined = globalThis.localStorage) {
  try {
    storage?.setItem(KEY, JSON.stringify(wallet));
  } catch {
    // Private mode or full storage: the wallet just lasts for this visit.
  }
}

/** Buy a boat with guest coins. Returns the new wallet, or an error message. */
export function guestBuy(wallet: Wallet, boatId: string): Wallet | string {
  const spec = yachtById(boatId);
  if (spec.id !== boatId) return "Unknown boat.";
  if (wallet.owned.includes(boatId)) return { ...wallet, selected: boatId };
  if (wallet.coins < spec.price) return "Not enough coins for this boat yet.";
  return { coins: wallet.coins - spec.price, owned: [...wallet.owned, boatId], selected: boatId };
}

export function guestSelect(wallet: Wallet, boatId: string): Wallet | string {
  const spec = yachtById(boatId);
  if (spec.id !== boatId) return "Unknown boat.";
  // A free boat counts as owned without buying it.
  if (!wallet.owned.includes(boatId) && spec.price > 0) return "Buy this boat first.";
  return { ...wallet, selected: boatId };
}
