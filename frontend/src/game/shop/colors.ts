/*
Boat colours: the palettes the player picks from (hull and sails), checks for "#rrggbb" strings,
and the guest's choice kept in this browser (localStorage). Logged-in players save theirs on the
server (/api/shop/colors, backend/game/colors.py). In multiplayer every player sends their colours,
so the others see the same paint.
Edit this file to change the palettes. Copy it for another small per-player look setting.
*/

import type { BoatColors } from "../../shared/types";
import type { BoatLook } from "../render/yachtModel";

export const HULL_COLORS: { name: string; hex: string }[] = [
  { name: "White", hex: "#eeeeea" },
  { name: "Navy", hex: "#1e3a6e" },
  { name: "Red", hex: "#c23b3b" },
  { name: "Orange", hex: "#e0782b" },
  { name: "Yellow", hex: "#e3c234" },
  { name: "Green", hex: "#2e7d4f" },
  { name: "Teal", hex: "#1e9e8c" },
  { name: "Purple", hex: "#6d4fc2" },
  { name: "Pink", hex: "#d9467a" },
  { name: "Black", hex: "#22252b" },
];

export const SAIL_COLORS: { name: string; hex: string }[] = [
  { name: "White", hex: "#f1eee4" },
  { name: "Cream", hex: "#e8d9b0" },
  { name: "Grey", hex: "#8a9099" },
  { name: "Black", hex: "#2b2b2e" },
  { name: "Red", hex: "#b8423a" },
  { name: "Blue", hex: "#3f6fb8" },
];

const KEY = "windward.colors.v1";

export function noColors(): BoatColors {
  return { hull: null, sail: null };
}

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

/** Keep only good "#rrggbb" values (lower case); anything else means "the yacht's own colour". */
export function cleanColors(raw: unknown): BoatColors {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const pick = (v: unknown) => (isHexColor(v) ? v.toLowerCase() : null);
  return { hull: pick(data.hull), sail: pick(data.sail) };
}

/** Colours as numbers for the 3D model. */
export function toLook(colors: BoatColors | null | undefined): BoatLook {
  const num = (v: string | null | undefined) => (isHexColor(v) ? parseInt(v.slice(1), 16) : undefined);
  return { hull: num(colors?.hull), sail: num(colors?.sail) };
}

export function loadGuestColors(storage: Storage | undefined = globalThis.localStorage): BoatColors {
  try {
    const raw = storage?.getItem(KEY);
    return raw ? cleanColors(JSON.parse(raw)) : noColors();
  } catch {
    return noColors();
  }
}

export function saveGuestColors(colors: BoatColors, storage: Storage | undefined = globalThis.localStorage) {
  try {
    storage?.setItem(KEY, JSON.stringify(cleanColors(colors)));
  } catch {
    // Private mode or full storage: the colours just last for this visit.
  }
}
