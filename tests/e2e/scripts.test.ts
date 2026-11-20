import assert from "node:assert/strict";
import { test } from "node:test";
import { teletypeScene as scene, useHarness } from "../../harness/src/index.ts";

const { teletype: session } = useHarness();

const scripts = scene({
  "1": ["A ADD A 1"],
  "2": ["B ADD B 1"],
  M: ["D ADD D 1"],
});

test("trigger input runs its script on the rising edge", async () => {
  const tt = await session({ scene: scripts });
  await tt.trigger(1);
  await tt.trigger(1);
  await tt.trigger(2);
  const v = await tt.vars();
  assert.equal(v.a, 3); // init leaves A at 1
  assert.equal(v.b, 3);
});

test("SCRIPT.POL 2 runs the script on the falling edge only", async () => {
  const tt = await session({ scene: scripts });
  await tt.command("SCRIPT.POL 1 2");
  await tt.trIn(1, true);
  await tt.advance(5);
  assert.equal((await tt.vars()).a, 1);
  await tt.trIn(1, false);
  await tt.advance(5);
  assert.equal((await tt.vars()).a, 2);
});

test("metro script runs every M ms", async () => {
  // M only sets the reload value; without M.RESET the first tick comes after the
  // default 1000ms period
  const tt = await session({ scene: scene({ I: ["M 50", "M.RESET", "TR.TIME 1 5"], M: ["TR.P 1"] }) });
  const mark = (await tt.state()).logSeq;
  await tt.advance(1000);
  const rises = (await tt.log(mark, ["tr"])).filter((e) => e.type === "tr" && e.high);
  assert.ok(rises.length >= 19 && rises.length <= 21, `${rises.length} pulses`);
  for (let i = 1; i < rises.length; i++) assert.equal(rises[i].t - rises[i - 1].t, 50);
});

test("DEL delays a command", async () => {
  const tt = await session();
  await tt.type("DEL 200: CV 1 V 1");
  const mark = (await tt.state()).logSeq;
  const start = await tt.time();
  await tt.key("enter");
  await tt.advance(300);
  const [change] = await tt.log(mark, ["cv"]);
  assert.ok(change, "CV changed");
  // enter is seen at the next 47ms HID poll; delays are processed on a 10ms clock
  const delay = change.t - start;
  assert.ok(delay >= 200 && delay <= 200 + 47 + 10, `changed ${delay}ms after enter`);
});
