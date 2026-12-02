import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  parseTodayPrioritiesForTest,
  resetTodayPrioritiesCache,
  writeWestTop5ToDaily,
  type TodayPriority,
} from "../lib/todayPriorities";

test("parseTodayPrioritiesForTest requires exactly 5 items", () => {
  const raw =
    '<think>x</think>[{"rank":1,"title":"A","why":"w","source":"s"},{"rank":2,"title":"B","why":"w","source":"s"},{"rank":3,"title":"C","why":"w","source":"s"},{"rank":4,"title":"D","why":"w","source":"s"},{"rank":5,"title":"E","why":"w","source":"s"}]';
  const out = parseTodayPrioritiesForTest(raw);
  assert.ok(out);
  assert.equal(out!.length, 5);
  assert.equal(out![0].title, "A");
});

test("writeWestTop5ToDaily upserts section without secrets dump", () => {
  resetTodayPrioritiesCache();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "west-top5-"));
  const notes = path.join(dir, "daily-notes");
  fs.mkdirSync(notes);
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Chicago",
  }).format(new Date());
  const file = path.join(notes, `${today}.md`);
  fs.writeFileSync(
    file,
    `# ${today}\n\n## Top 3 Priorities\n1. [ ] One\n\n## Notes\nok\n`,
    "utf8"
  );
  const items: TodayPriority[] = [
    { rank: 1, title: "Submit Fraud Sim", why: "due today", source: "canvas" },
    { rank: 2, title: "Cost Quiz prep", why: "finals", source: "daily-note" },
    { rank: 3, title: "Card min due", why: "money", source: "banks" },
    { rank: 4, title: "BG check", why: "T1D", source: "health-live" },
    { rank: 5, title: "Weak-spot drill", why: "school", source: "west-says" },
  ];
  const w = writeWestTop5ToDaily(dir, items);
  assert.equal(w.ok, true);
  const raw = fs.readFileSync(file, "utf8");
  assert.match(raw, /## West Top 5/);
  assert.match(raw, /Submit Fraud Sim/);
  assert.match(raw, /_HUD sync/);
  // second write replaces, does not duplicate heading
  writeWestTop5ToDaily(dir, items);
  const raw2 = fs.readFileSync(file, "utf8");
  assert.equal((raw2.match(/## West Top 5/g) || []).length, 1);
});
