"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const KEY = "west-orb-pos-v1";

export type OrbPos = { x: number; y: number };

function readPos(): OrbPos {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { x: 0, y: 0 };
    const p = JSON.parse(raw) as OrbPos;
    if (typeof p?.x === "number" && typeof p?.y === "number") return { x: p.x, y: p.y };
  } catch {
    /* ignore */
  }
  return { x: 0, y: 0 };
}

/** Touch/pointer drag for the Home orb shell; persists offset in localStorage. */
export function useOrbDrag(enabled: boolean) {
  const [pos, setPos] = useState<OrbPos>({ x: 0, y: 0 });
  const posRef = useRef(pos);
  const shellRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Cap→Mini stays always-on; a stale drag offset can park the orb above
    // the island. Re-clamp on load so Home layout recovers without fighting
    // reconnect.
    const raw = readPos();
    const maxX = Math.max(40, window.innerWidth * 0.35);
    const maxY = Math.max(40, window.innerHeight * 0.22);
    setPos({
      x: Math.max(-maxX, Math.min(maxX, raw.x)),
      y: Math.max(-maxY, Math.min(maxY, raw.y)),
    });
  }, []);

  useEffect(() => {
    posRef.current = pos;
  }, [pos]);

  const persist = useCallback((next: OrbPos) => {
    setPos(next);
    posRef.current = next;
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      /* private mode */
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const el = shellRef.current;
    if (!el) return;

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let origX = 0;
    let origY = 0;

    const clamp = (x: number, y: number) => {
      const parent = el.offsetParent as HTMLElement | null;
      const pw = parent?.clientWidth ?? window.innerWidth;
      const ph = parent?.clientHeight ?? window.innerHeight;
      const maxX = Math.max(40, pw * 0.35);
      const maxY = Math.max(40, ph * 0.28);
      return {
        x: Math.max(-maxX, Math.min(maxX, x)),
        y: Math.max(-maxY, Math.min(maxY, y)),
      };
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      dragging = true;
      el.classList.add("is-dragging");
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      startX = e.clientX;
      startY = e.clientY;
      origX = posRef.current.x;
      origY = posRef.current.y;
      e.preventDefault();
    };

    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const next = clamp(origX + (e.clientX - startX), origY + (e.clientY - startY));
      posRef.current = next;
      el.style.setProperty("--orb-x", `${next.x}px`);
      el.style.setProperty("--orb-y", `${next.y}px`);
    };

    const onUp = (e: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      el.classList.remove("is-dragging");
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      persist(posRef.current);
    };

    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onUp);
    };
  }, [enabled, persist]);

  return { shellRef, pos };
}
