/** 12-hour clock helpers — West HUD default (not military). */

/** Wall clock from a Date: `1:39 PM` or `1:39:42 PM`. */
export function fmtClock12(d: Date, withSeconds = false): string {
  let h = d.getHours();
  const m = d.getMinutes();
  const s = d.getSeconds();
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  const hm = `${h}:${String(m).padStart(2, "0")}`;
  return withSeconds ? `${hm}:${String(s).padStart(2, "0")} ${ap}` : `${hm} ${ap}`;
}

/** Schedule `HH:MM` (24h source) → `9:00 AM`. Pass-through if not a clock. */
export function fmtHHMM12(t: string): string {
  const m = t.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return t;
  let h = Number(m[1]);
  if (h > 23) return t;
  const min = m[2];
  const ap = h >= 12 ? "PM" : "AM";
  h = h % 12 || 12;
  return `${h}:${min} ${ap}`;
}
