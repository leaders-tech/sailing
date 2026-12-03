/*
Coins for finishing a race. Must match backend/game/rewards.py (the server pays logged-in players).
Edit both files together when the rewards change. Copy this file for another small game rule.
*/

/** Coins by finishing place: 1st, 2nd, 3rd; everyone else who finishes gets FINISHER_COINS. */
export const PLACE_COINS = [100, 60, 40];
export const FINISHER_COINS = 20;
/** Sailing a course alone still earns a little. */
export const SOLO_COINS = 15;
/** Racing real people is worth a bit more. */
export const MULTIPLAYER_BONUS = 25;

/** `place` starts at 1; `boats` counts every boat in the race, the player included. */
export function coinsForPlace(place: number, boats: number, multiplayer = false): number {
  if (boats <= 1) return SOLO_COINS;
  const coins = place >= 1 && place <= PLACE_COINS.length ? PLACE_COINS[place - 1] : FINISHER_COINS;
  return coins + (multiplayer ? MULTIPLAYER_BONUS : 0);
}
