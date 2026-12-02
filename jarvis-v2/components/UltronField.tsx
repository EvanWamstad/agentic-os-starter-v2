"use client";

import { useEffect, useRef } from "react";
import { visibleFrames } from "../../obsidian-v2/shared/visible-frames";

type Dot = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  crimson: boolean;
};

/**
 * Home backdrop: pure black + soft bouncing/drifting dots.
 * Sparse Ultron crimson accents. No gradients, no graph edges.
 */
export default function UltronField({ active = true }: { active?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = canvas.current;
    if (!el || !active) return;
    const ctx = el.getContext("2d");
    if (!ctx) return;

    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let w = 0;
    let h = 0;
    let dots: Dot[] = [];
    let seed = 4242;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const rebuild = () => {
      const parent = el.parentElement;
      const box = parent?.getBoundingClientRect() || el.getBoundingClientRect();
      w = Math.max(box.width, parent?.clientWidth || 0, window.innerWidth || 0);
      h = Math.max(box.height, parent?.clientHeight || 0, window.innerHeight || 0);
      if (!w || !h) return;
      el.style.width = "100%";
      el.style.height = "100%";
      const dpr = Math.min(devicePixelRatio, 1.75);
      el.width = Math.round(w * dpr);
      el.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = Math.min(55, Math.max(28, Math.round((w * h) / 18000)));
      dots = Array.from({ length: count }, () => {
        const speed = 0.18 + rnd() * 0.28;
        const angle = rnd() * Math.PI * 2;
        return {
          x: rnd() * w,
          y: rnd() * h,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          r: 1.1 + rnd() * 1.8,
          crimson: rnd() > 0.88,
        };
      });
    };

    const frames = visibleFrames(el);
    let frame = 0;

    const paint = (move: boolean) => {
      if (!w || !h) return;
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, w, h);

      if (move) {
        for (const d of dots) {
          d.x += d.vx;
          d.y += d.vy;
          // Soft bounce off edges
          if (d.x < d.r) {
            d.x = d.r;
            d.vx = Math.abs(d.vx);
          } else if (d.x > w - d.r) {
            d.x = w - d.r;
            d.vx = -Math.abs(d.vx);
          }
          if (d.y < d.r) {
            d.y = d.r;
            d.vy = Math.abs(d.vy);
          } else if (d.y > h - d.r) {
            d.y = h - d.r;
            d.vy = -Math.abs(d.vy);
          }
        }
      }

      for (const d of dots) {
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        if (d.crimson) {
          ctx.fillStyle = "rgba(196,30,58,0.55)";
        } else {
          ctx.fillStyle = "rgba(210,216,228,0.38)";
        }
        ctx.fill();
      }
    };

    const tick = () => {
      frame = frames.request(tick);
      if (document.hidden || !w || !h) return;
      paint(!reduced.matches);
    };

    const observer = new ResizeObserver(rebuild);
    observer.observe(parentObserve(el));
    rebuild();
    paint(false);
    frame = frames.request(tick);

    return () => {
      frames.dispose();
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [active]);

  if (!active) return null;
  return <canvas ref={canvas} className="ultron-field" aria-hidden="true" />;
}

function parentObserve(el: HTMLCanvasElement): Element {
  return el.parentElement || el;
}
