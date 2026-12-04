/*
Unit tests for boat colours: only "#rrggbb" values pass, the guest choice survives a reload, and
colours turn into numbers for the 3D model.
Edit this file when colours.ts changes. Copy it for another small browser-only setting.
*/

import { describe, expect, it } from "vitest";
import { cleanColors, HULL_COLORS, isHexColor, loadGuestColors, noColors, SAIL_COLORS, saveGuestColors, toLook } from "./colors";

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

describe("boat colours", () => {
  it("accepts only #rrggbb colours", () => {
    expect(isHexColor("#a1b2c3")).toBe(true);
    expect(isHexColor("red")).toBe(false);
    expect(isHexColor("#abc")).toBe(false);
    expect(cleanColors({ hull: "#AABBCC", sail: "javascript:1" })).toEqual({ hull: "#aabbcc", sail: null });
    expect(cleanColors("nonsense")).toEqual(noColors());
  });

  it("every palette colour is valid", () => {
    for (const c of [...HULL_COLORS, ...SAIL_COLORS]) expect(isHexColor(c.hex), c.name).toBe(true);
  });

  it("keeps the guest's colours in the browser", () => {
    const storage = memoryStorage();
    expect(loadGuestColors(storage)).toEqual(noColors());
    saveGuestColors({ hull: "#c23b3b", sail: null }, storage);
    expect(loadGuestColors(storage)).toEqual({ hull: "#c23b3b", sail: null });
    storage.setItem("windward.colors.v1", "{broken");
    expect(loadGuestColors(storage)).toEqual(noColors());
  });

  it("turns colours into numbers for the 3D model", () => {
    expect(toLook({ hull: "#ff0000", sail: null })).toEqual({ hull: 0xff0000, sail: undefined });
    expect(toLook(null)).toEqual({ hull: undefined, sail: undefined });
  });
});
