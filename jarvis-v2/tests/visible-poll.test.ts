import test from "node:test";
import assert from "node:assert/strict";
import { startVisiblePoll } from "../lib/visiblePoll";

test("visible poll runs immediately and cleans up", async () => {
  let pulls = 0;
  const ctl = startVisiblePoll({
    intervalMs: 60_000,
    pull: async () => {
      pulls += 1;
    },
  });
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(pulls >= 1);
  ctl.wake();
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(pulls >= 2);
  ctl.stop();
  const after = pulls;
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(pulls, after);
});
