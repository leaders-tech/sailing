/*
Boat shop: one card per yacht with a drawing, stat bars, price, and a Buy or Sail-this-boat button.
The first boat is free; the rest cost coins earned in races. Used on the start screen.
Edit this file to change the shop layout. Copy a card for another shop (sails, crew...).
*/

import type { Wallet } from "../../shared/types";
import { YACHTS, type YachtStats } from "../sim/yachts";
import { BoatPicture } from "./BoatPicture";

const STAT_LABELS: [keyof YachtStats, string][] = [
  ["speed", "Speed"],
  ["upwind", "Upwind"],
  ["stability", "Stability"],
  ["handling", "Handling"],
];

interface Props {
  wallet: Wallet;
  error: string;
  onBuy: (boatId: string) => void;
  onSelect: (boatId: string) => void;
}

export function BoatShop({ wallet, error, onBuy, onSelect }: Props) {
  return (
    <section aria-label="Boat shop">
      <div className="flex items-baseline justify-between">
        <p className="text-xs font-semibold uppercase tracking-wider text-sky-200/80">Boat shop</p>
        <p className="text-sm text-amber-200" data-testid="coins">
          {wallet.coins} coins
        </p>
      </div>
      {error ? <p className="mt-2 rounded-xl bg-rose-500/20 px-3 py-2 text-sm text-rose-200">{error}</p> : null}
      <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {YACHTS.map((y) => {
          // Free boats need no buying: every player can sail them.
          const owned = y.price === 0 || wallet.owned.includes(y.id);
          const selected = wallet.selected === y.id;
          const affordable = wallet.coins >= y.price;
          return (
            <article
              key={y.id}
              data-testid={`boat-${y.id}`}
              className={`flex flex-col rounded-2xl p-3 ring-1 ${selected ? "bg-sky-400/20 ring-sky-300" : "bg-white/5 ring-white/10"}`}
            >
              <div className="flex items-start justify-between gap-2">
                <h3 className="font-semibold">{y.name}</h3>
                <span className="text-xs text-amber-200">{y.price === 0 ? "Free" : `${y.price} coins`}</span>
              </div>
              <div className="mt-1 h-24 overflow-hidden rounded-xl bg-gradient-to-b from-sky-300/30 to-sky-900/40">
                <BoatPicture spec={y} />
              </div>
              <p className="mt-1.5 text-xs leading-snug text-white/70">{y.blurb}</p>
              <dl className="mt-2 space-y-1">
                {STAT_LABELS.map(([key, label]) => (
                  <div key={key} className="flex items-center gap-2 text-[11px] text-white/70">
                    <dt className="w-16">{label}</dt>
                    <dd className="h-1.5 flex-1 rounded-full bg-white/10" aria-label={`${label} ${y.stats[key]} of 10`}>
                      <div className="h-1.5 rounded-full bg-sky-300" style={{ width: `${y.stats[key] * 10}%` }} />
                    </dd>
                  </div>
                ))}
              </dl>
              <div className="mt-auto pt-2.5">
                {selected ? (
                  <p className="rounded-full bg-sky-300/20 px-3 py-1.5 text-center text-sm text-sky-100">Your boat</p>
                ) : owned ? (
                  <button type="button" onClick={() => onSelect(y.id)} className="w-full rounded-full bg-white/10 px-3 py-1.5 text-sm hover:bg-white/20">
                    Sail this boat
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!affordable}
                    onClick={() => onBuy(y.id)}
                    className="w-full rounded-full bg-amber-300 px-3 py-1.5 text-sm font-semibold text-slate-950 hover:bg-amber-200 disabled:cursor-not-allowed disabled:bg-white/10 disabled:font-normal disabled:text-white/50"
                  >
                    {affordable ? `Buy for ${y.price}` : `Need ${y.price - wallet.coins} more coins`}
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-white/60">Earn coins by finishing races: 100 for a win, 60 for second, 40 for third, more against real players.</p>
    </section>
  );
}
