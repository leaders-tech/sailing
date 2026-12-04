/*
Unit tests for the guest wallet and race rewards: starter boat, buying, choosing, broken storage.
Edit this file when shop rules change. Copy a test here for another guest-only rule.
*/

import { describe, expect, it } from "vitest";
import { coinsForPlace } from "./rewards";
import { guestBuy, guestSelect, loadGuestWallet, saveGuestWallet, starterWallet } from "./wallet";

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, v),
  };
}

describe("guest wallet", () => {
  it("starts with the free boat and no coins", () => {
    expect(loadGuestWallet(memoryStorage())).toEqual(starterWallet());
  });

  it("sails any free boat without buying it, and keeps coins", () => {
    expect(guestSelect(starterWallet(), "cat20")).toEqual({ coins: 0, owned: ["cruiser25"], selected: "cat20" });
    expect(guestBuy({ ...starterWallet(), coins: 50 }, "sport20")).toEqual({ coins: 50, owned: ["cruiser25", "sport20"], selected: "sport20" });
    expect(guestSelect(starterWallet(), "spaceship")).toBe("Unknown boat.");
  });

  it("saves and loads, and repairs broken data", () => {
    const storage = memoryStorage();
    saveGuestWallet({ coins: 120, owned: ["cruiser25", "skiff18"], selected: "skiff18" }, storage);
    expect(loadGuestWallet(storage)).toEqual({ coins: 120, owned: ["cruiser25", "skiff18"], selected: "skiff18" });
    storage.setItem("windward.wallet.v1", JSON.stringify({ coins: -5, owned: ["spaceship"], selected: "spaceship" }));
    expect(loadGuestWallet(storage)).toEqual(starterWallet());
    storage.setItem("windward.wallet.v1", "not json");
    expect(loadGuestWallet(storage)).toEqual(starterWallet());
  });
});

describe("race rewards", () => {
  it("pays more for better places, and a bonus against real people", () => {
    expect(coinsForPlace(1, 4)).toBe(100);
    expect(coinsForPlace(3, 4)).toBe(40);
    expect(coinsForPlace(4, 4)).toBe(20);
    expect(coinsForPlace(1, 1)).toBe(15);
    expect(coinsForPlace(1, 2, true)).toBe(125);
  });
});
