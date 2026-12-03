/*
Top-down map of the sailing area: the boat, the track sailed so far, race marks and the start/finish
line, and wind arrows (direction and strength). Drag to pan, scroll to zoom. In "Place marks" mode a
click adds a mark, clicking a placed mark swaps its side (port/starboard), and right-click removes it.
Edit this file to change how the map looks or works. Copy it as a starting point for another
canvas-drawn panel (a chart plotter, a race replay).
*/

import { useEffect, useRef, useState } from "react";
import type { Game, MapData } from "../Game";

const SIDE_COLOR = { port: "#ef4444", starboard: "#22c55e" };

interface View {
  cx: number;
  cz: number;
  /** Pixels per metre. */
  scale: number;
  follow: boolean;
}

function windColor(kn: number) {
  if (kn < 8) return "rgba(125, 211, 252, 0.55)";
  if (kn < 16) return "rgba(56, 189, 248, 0.7)";
  if (kn < 25) return "rgba(250, 204, 21, 0.75)";
  if (kn < 34) return "rgba(251, 146, 60, 0.8)";
  return "rgba(244, 63, 94, 0.85)";
}

/** A tidy grid step (10, 20, 50, 100, ...) for the current zoom. */
function niceStep(metres: number) {
  const p = Math.pow(10, Math.floor(Math.log10(metres)));
  for (const k of [1, 2, 5, 10]) if (k * p >= metres) return k * p;
  return 10 * p;
}

function draw(ctx: CanvasRenderingContext2D, w: number, h: number, view: View, d: MapData, game: Game) {
  const sx = (x: number) => (x - view.cx) * view.scale + w / 2;
  const sy = (z: number) => (z - view.cz) * view.scale + h / 2;
  ctx.fillStyle = "#0b2540";
  ctx.fillRect(0, 0, w, h);

  // Grid.
  const step = niceStep(90 / view.scale);
  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  const x0 = view.cx - w / 2 / view.scale;
  const z0 = view.cz - h / 2 / view.scale;
  for (let x = Math.floor(x0 / step) * step; x < x0 + w / view.scale; x += step) {
    ctx.moveTo(sx(x), 0);
    ctx.lineTo(sx(x), h);
  }
  for (let z = Math.floor(z0 / step) * step; z < z0 + h / view.scale; z += step) {
    ctx.moveTo(0, sy(z));
    ctx.lineTo(w, sy(z));
  }
  ctx.stroke();

  // Wind arrows: where the air goes, longer and warmer-coloured in stronger wind.
  const ws = 70;
  for (let py = ws / 2; py < h; py += ws) {
    for (let px = ws / 2; px < w; px += ws) {
      const x = view.cx + (px - w / 2) / view.scale;
      const z = view.cz + (py - h / 2) / view.scale;
      const s = game.windAt(x, z);
      const kn = s.speed / 0.514444;
      const len = 10 + Math.min(kn, 50) * 0.7;
      const dx = -Math.sin(s.fromDir);
      const dy = Math.cos(s.fromDir);
      ctx.strokeStyle = windColor(kn);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px - (dx * len) / 2, py - (dy * len) / 2);
      ctx.lineTo(px + (dx * len) / 2, py + (dy * len) / 2);
      const hx = px + (dx * len) / 2;
      const hy = py + (dy * len) / 2;
      ctx.lineTo(hx - dx * 5 + dy * 3.5, hy - dy * 5 - dx * 3.5);
      ctx.moveTo(hx, hy);
      ctx.lineTo(hx - dx * 5 - dy * 3.5, hy - dy * 5 + dx * 3.5);
      ctx.stroke();
    }
  }

  // Start / finish line.
  const line = (l: MapData["startLine"], color: string) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(sx(l.ax), sy(l.az));
    ctx.lineTo(sx(l.bx), sy(l.bz));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#facc15";
    for (const [x, z] of [
      [l.ax, l.az],
      [l.bx, l.bz],
    ]) {
      ctx.beginPath();
      ctx.arc(sx(x), sy(z), 4, 0, Math.PI * 2);
      ctx.fill();
    }
  };
  line(d.startLine, "rgba(250, 204, 21, 0.85)");
  if (d.finishLine !== d.startLine) line(d.finishLine, "rgba(250, 250, 250, 0.85)");

  // Course legs and marks.
  ctx.strokeStyle = "rgba(251, 146, 60, 0.35)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  d.marks.forEach((m, i) => (i === 0 ? ctx.moveTo(sx(m.x), sy(m.z)) : ctx.lineTo(sx(m.x), sy(m.z))));
  ctx.stroke();
  ctx.font = "bold 11px ui-sans-serif, system-ui";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const drawn = new Map<string, string[]>();
  d.marks.forEach((m, i) => {
    const key = `${Math.round(m.x)},${Math.round(m.z)}`;
    drawn.set(key, [...(drawn.get(key) ?? []), String(i + 1)]);
  });
  d.marks.forEach((m) => {
    const key = `${Math.round(m.x)},${Math.round(m.z)}`;
    const labels = drawn.get(key);
    if (!labels) return;
    drawn.delete(key);
    ctx.fillStyle = "#fb923c";
    ctx.strokeStyle = SIDE_COLOR[m.rounding];
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(sx(m.x), sy(m.z), 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "white";
    ctx.fillText(labels.join(","), sx(m.x), sy(m.z) - 16);
  });
  // Next target.
  const pulse = 12 + 3 * Math.sin(performance.now() / 200);
  ctx.strokeStyle = "#7cf0ff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(sx(d.target.x), sy(d.target.z), pulse, 0, Math.PI * 2);
  ctx.stroke();

  // Marks being placed for the player's own course.
  if (d.draft.length) {
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    d.draft.forEach((m, i) => (i === 0 ? ctx.moveTo(sx(m.x), sy(m.z)) : ctx.lineTo(sx(m.x), sy(m.z))));
    ctx.stroke();
    ctx.setLineDash([]);
    d.draft.forEach((m, i) => {
      ctx.fillStyle = SIDE_COLOR[m.rounding];
      ctx.beginPath();
      ctx.arc(sx(m.x), sy(m.z), 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "white";
      ctx.fillText(String(i + 1), sx(m.x), sy(m.z) + 0.5);
    });
  }

  // Track sailed so far.
  const tr = d.track;
  if (tr.length >= 4) {
    ctx.strokeStyle = "rgba(255, 255, 255, 0.75)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(sx(tr[0]), sy(tr[1]));
    for (let i = 2; i < tr.length; i += 2) ctx.lineTo(sx(tr[i]), sy(tr[i + 1]));
    ctx.lineTo(sx(d.boat.x), sy(d.boat.z));
    ctx.stroke();
  }

  // Bot yachts: coloured hulls with their names.
  for (const o of d.others) {
    const len = Math.max(12, 7.6 * view.scale);
    ctx.save();
    ctx.translate(sx(o.x), sy(o.z));
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.font = "11px ui-sans-serif, system-ui";
    ctx.textAlign = "left";
    ctx.fillText(o.name, len * 0.6, -len * 0.4);
    ctx.rotate(o.heading);
    ctx.fillStyle = o.color;
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -len / 2);
    ctx.quadraticCurveTo(len * 0.3, 0, len * 0.18, len / 2);
    ctx.lineTo(-len * 0.18, len / 2);
    ctx.quadraticCurveTo(-len * 0.3, 0, 0, -len / 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Boat: a small hull shape pointing along the heading, drawn at least 14 px long.
  const bx = sx(d.boat.x);
  const by = sy(d.boat.z);
  const len = Math.max(14, 7.6 * view.scale);
  ctx.save();
  ctx.translate(bx, by);
  ctx.rotate(d.boat.heading);
  ctx.fillStyle = "white";
  ctx.strokeStyle = "#0f172a";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, -len / 2);
  ctx.quadraticCurveTo(len * 0.3, 0, len * 0.18, len / 2);
  ctx.lineTo(-len * 0.18, len / 2);
  ctx.quadraticCurveTo(-len * 0.3, 0, 0, -len / 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  // Scale bar.
  const barM = niceStep(120 / view.scale);
  ctx.fillStyle = "rgba(255,255,255,0.8)";
  ctx.fillRect(16, h - 22, barM * view.scale, 3);
  ctx.textAlign = "left";
  ctx.font = "11px ui-sans-serif, system-ui";
  ctx.fillText(barM >= 1000 ? `${barM / 1000} km` : `${barM} m`, 16, h - 32);
}

export function MapPanel({ game, onClose }: { game: Game; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ cx: 0, cz: 0, scale: 0.6, follow: true });
  const [editing, setEditing] = useState(false);
  const [draftCount, setDraftCount] = useState(game.mapData().draft.length);
  const [info, setInfo] = useState({ windKn: 0, windFromDeg: 0 });
  const editingRef = useRef(editing);
  useEffect(() => {
    editingRef.current = editing;
  }, [editing]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    // Animation state lives in one object so the loop can update it.
    const anim = { raf: 0, count: 0 };
    const loop = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const d = game.mapData();
      if (view.current.follow) {
        view.current.cx = d.boat.x;
        view.current.cz = d.boat.z;
      }
      draw(ctx, w, h, view.current, d, game);
      if (anim.count++ % 15 === 0) setInfo({ windKn: d.windKn, windFromDeg: d.windFromDeg });
      anim.raf = requestAnimationFrame(loop);
    };
    anim.raf = requestAnimationFrame(loop);

    // Pan with drag, zoom with the wheel around the cursor, click to place marks.
    const drag: { down: { x: number; y: number; cx: number; cz: number; moved: boolean } | null } = { down: null };
    const toWorld = (e: MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      const v = view.current;
      return { x: v.cx + (e.clientX - r.left - r.width / 2) / v.scale, z: v.cz + (e.clientY - r.top - r.height / 2) / v.scale };
    };
    const hitDraft = (e: MouseEvent) => {
      const p = toWorld(e);
      const d = game.mapData();
      return d.draft.findIndex((m) => Math.hypot(m.x - p.x, m.z - p.z) * view.current.scale < 12);
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      drag.down = { x: e.clientX, y: e.clientY, cx: view.current.cx, cz: view.current.cz, moved: false };
      canvas.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (!drag.down) return;
      const dx = e.clientX - drag.down.x;
      const dy = e.clientY - drag.down.y;
      if (Math.hypot(dx, dy) > 4) drag.down.moved = true;
      if (drag.down.moved) {
        view.current.follow = false;
        view.current.cx = drag.down.cx - dx / view.current.scale;
        view.current.cz = drag.down.cz - dy / view.current.scale;
      }
    };
    const onUp = (e: PointerEvent) => {
      if (!drag.down) return;
      const click = !drag.down.moved;
      drag.down = null;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      if (!click || !editingRef.current) return;
      const hit = hitDraft(e);
      if (hit >= 0) game.toggleDraftSide(hit);
      else {
        const p = toWorld(e);
        game.addDraftMark(p.x, p.z);
      }
      setDraftCount(game.mapData().draft.length);
    };
    const onContext = (e: MouseEvent) => {
      e.preventDefault();
      const hit = hitDraft(e);
      if (hit >= 0) {
        game.removeDraftMark(hit);
        setDraftCount(game.mapData().draft.length);
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const before = toWorld(e);
      const v = view.current;
      v.scale = Math.min(8, Math.max(0.04, v.scale * Math.exp(-e.deltaY * 0.0015)));
      if (!v.follow) {
        const after = toWorld(e);
        v.cx += before.x - after.x;
        v.cz += before.z - after.z;
      }
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("contextmenu", onContext);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(anim.raf);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("contextmenu", onContext);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [game]);

  const btn = "rounded-full bg-white/10 px-3 py-1 text-xs hover:bg-white/20 disabled:opacity-40";
  return (
    <div className="pointer-events-auto absolute inset-4 flex flex-col overflow-hidden rounded-2xl bg-slate-950/80 text-white shadow-2xl ring-1 ring-white/15 sm:inset-10" data-testid="map-panel">
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 px-4 py-2">
        <h2 className="mr-2 text-lg font-semibold">Map</h2>
        <span className="text-xs text-sky-200">
          Wind {info.windKn.toFixed(0)} kn from {info.windFromDeg.toFixed(0).padStart(3, "0")}°
        </span>
        <span className="flex-1" />
        <button className={`${btn} ${editing ? "bg-amber-500/80 hover:bg-amber-500/90" : ""}`} onClick={() => setEditing((v) => !v)}>
          {editing ? "Placing marks: on" : "Place marks"}
        </button>
        <button
          className={btn}
          disabled={draftCount === 0}
          onClick={() => {
            game.removeDraftMark(game.mapData().draft.length - 1);
            setDraftCount(game.mapData().draft.length);
          }}
        >
          Undo mark
        </button>
        <button
          className={btn}
          disabled={draftCount === 0}
          onClick={() => {
            game.clearDraft();
            setDraftCount(0);
          }}
        >
          Clear marks
        </button>
        <button
          className={`${btn} bg-emerald-500/70 hover:bg-emerald-500/90`}
          disabled={draftCount === 0}
          onClick={() => {
            if (game.useDraftCourse()) onClose();
          }}
        >
          Sail my course ({draftCount})
        </button>
        <button className={btn} onClick={() => (view.current.follow = true)}>
          Centre on boat
        </button>
        <button className={btn} onClick={onClose}>
          Close (N)
        </button>
      </div>
      <canvas ref={canvasRef} className={`min-h-0 flex-1 touch-none ${editing ? "cursor-crosshair" : "cursor-grab"}`} data-testid="map-canvas" />
      <div className="border-t border-white/10 px-4 py-1.5 text-[11px] text-white/60">
        Drag to move · scroll to zoom · {editing ? "click water to add a mark, click a mark to swap its side, right-click to remove" : "press Place marks to build your own course"} ·
        <span className="text-red-400"> red = leave to port</span> · <span className="text-green-400">green = leave to starboard</span> · white line = your track
      </div>
    </div>
  );
}
