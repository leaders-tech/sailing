/*
Boat shop: a colour picker (hull and sails) and one card per yacht with a drawing, stat bars, price,
and a Buy or Sail-this-boat button. Prices come from sim/yachts.ts. Used on the start screen.
Edit this file to change the shop layout. Copy a card for another shop (sails, crew...).
*/

import type { BoatColors, Wallet } from "../../shared/types";
import { YACHTS, type YachtStats } from "../sim/yachts";
import { BoatPicture } from "./BoatPicture";
import { HULL_COLORS, SAIL_COLORS } from "./colors";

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
  colors?: BoatColors;
  onColors?: (colors: BoatColors) => void;
}

/** A row of round colour buttons; the first one ("Own") means the yacht's own colour. */
function Swatches({ label, value, options, onPick }: { label: string; value: string | null; options: { name: string; hex: string }[]; onPick: (hex: string | null) => void }) {
  const base = "h-6 w-6 rounded-full ring-2 transition";
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`${label} colour`}>
      <span className="w-12 text-xs text-white/70">{label}</span>
      <button
        type="button"
        aria-label={`${label} own colour`}
        aria-pressed={value === null}
        onClick={() => onPick(null)}
        className={`${base} bg-gradient-to-br from-white/60 to-slate-500 text-[9px] ${value === null ? "ring-sky-300" : "ring-white/10"}`}
      >
        ✕
      </button>
      {options.map((c) => (
        <button
          key={c.hex}
          type="button"
          aria-label={`${label} ${c.name}`}
          aria-pressed={value === c.hex}
          title={c.name}
          onClick={() => onPick(c.hex)}
          className={`${base} ${value === c.hex ? "ring-sky-300" : "ring-white/10 hover:ring-white/40"}`}
          style={{ background: c.hex }}
        />
      ))}
    </div>
  );
}

export function BoatShop({ wallet, error, onBuy, onSelect, colors, onColors }: Props) {
  return (
    <section aria-label="Boat shop">
      <div className="flex items-baseline justify-between">
        <p className="text-xs font-semibold uppercase tracking-wider text-sky-200/80">Boat shop</p>
        <p className="text-sm text-amber-200" data-testid="coins">
          {wallet.coins} coins
        </p>
      </div>
      {error ? <p className="mt-2 rounded-xl bg-rose-500/20 px-3 py-2 text-sm text-rose-200">{error}</p> : null}
      {colors && onColors ? (
        <div className="mt-2 space-y-1.5 rounded-2xl bg-white/5 p-3 ring-1 ring-white/10" data-testid="boat-colors">
          <p className="text-xs text-white/70">Your colours (other players see them too)</p>
          <Swatches label="Hull" value={colors.hull} options={HULL_COLORS} onPick={(hull) => onColors({ ...colors, hull })} />
          <Swatches label="Sails" value={colors.sail} options={SAIL_COLORS} onPick={(sail) => onColors({ ...colors, sail })} />
        </div>
      ) : null}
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
                <BoatPicture spec={y} colors={colors} />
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
