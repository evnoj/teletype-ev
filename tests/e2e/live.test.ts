import assert from "node:assert/strict";
import { test } from "node:test";
import { teletypeScene as scene, useHarness } from "../../harness/src/index.ts";

const { teletype } = useHarness();

test("boots into live mode with the version on screen", async () => {
  const tt = await teletype();
  await tt.advance(100);
  assert.equal(await tt.mode(), "live");
  const lines = await tt.screenText();
  assert.match(lines[6], /^TELETYPE /);
  assert.equal(lines[7], ">");
});

test("typed command is echoed on the input line", async () => {
  const tt = await teletype();
  await tt.type("CV 1 V 5");
  await tt.advance(70);
  assert.equal((await tt.screenText())[7], "> CV 1 V 5");
});

test("CV outputs in volts", async () => {
  const tt = await teletype();
  await tt.command("CV 1 V 5");
  await tt.command("CV 2 N 12");
  await tt.command("CV 4 VV 250");
  const st = await tt.state();
  assert.ok(Math.abs(st.cv[0] - 5) < 0.01, `CV 1 = ${st.cv[0]}`);
  assert.ok(Math.abs(st.cv[1] - 1) < 0.01, `CV 2 = ${st.cv[1]}`);
  assert.equal(st.cv[2], 0);
  assert.ok(Math.abs(st.cv[3] - 2.5) < 0.01, `CV 4 = ${st.cv[3]}`);
});

test("CV slew ramps over the slew time", async () => {
  const tt = await teletype();
  await tt.command("CV.SLEW 1 100");
  const mark = (await tt.state()).logSeq;
  await tt.command("CV 1 V 10");
  await tt.advance(200);
  const ramp = (await tt.log(mark, ["cv"])).filter((e) => e.type === "cv" && e.ch === 1);
  assert.ok(ramp.length > 10, `expected a ramp, got ${ramp.length} steps`);
  const volts = ramp.map((e) => (e.type === "cv" ? e.volts : 0));
  for (let i = 1; i < volts.length; i++) assert.ok(volts[i] >= volts[i - 1], "ramp is monotonic");
  const duration = ramp.at(-1)!.t - ramp[0].t;
  assert.ok(duration >= 85 && duration <= 110, `ramp took ${duration}ms`);
  assert.ok(volts.at(-1)! > 9.9);
});

test("TR.P pulses for TR.TIME ms", async () => {
  const tt = await teletype();
  await tt.command("TR.TIME 2 25");
  const mark = (await tt.state()).logSeq;
  await tt.command("TR.P 2");
  await tt.advance(100);
  const edges = await tt.log(mark, ["tr"]);
  assert.equal(edges.length, 2);
  const [rise, fall] = edges;
  assert.ok(rise.type === "tr" && rise.ch === 2 && rise.high);
  assert.ok(fall.type === "tr" && !fall.high);
  assert.ok(Math.abs(fall.t - rise.t - 25) <= 1, `pulse width ${fall.t - rise.t}`);
});

test("IN and PARAM are readable from scripts", async () => {
  const tt = await teletype();
  await tt.setIn(5);
  await tt.setParam(1);
  await tt.advance(70);
  await tt.command("A IN");
  await tt.command("B PARAM");
  const v = await tt.vars();
  assert.ok(Math.abs(v.a - 8192) < 20, `IN = ${v.a}`);
  assert.ok(v.b > 16300, `PARAM = ${v.b}`);
});

test("scene loaded into flash runs its init script at boot", async () => {
  const tt = await teletype({ scene: scene({ I: ["X 42", "CV 3 V 1"] }) });
  assert.equal((await tt.vars()).x, 42);
  await tt.advance(10);
  assert.ok(Math.abs((await tt.cv(3)) - 1) < 0.01);
});

test("boots into the selected scene slot", async () => {
  const tt = await teletype({
    scenes: { 0: scene({ I: ["X 1"] }), 3: scene({ I: ["X 3"] }) },
    sceneSelect: 3,
  });
  const v = await tt.vars();
  assert.equal(v.scene, 3);
  assert.equal(v.x, 3);
});

test("emulation is deterministic", async () => {
  const sc = scene({ I: ["M 20", "M.RESET"], M: ["CV 1 RAND 16383", "TR.P RRAND 1 4"] });
  const runs = await Promise.all(
    [0, 1].map(async () => {
      const tt = await teletype({ scene: sc });
      await tt.advance(500);
      return (await tt.log()).map((e) => JSON.stringify(e));
    }),
  );
  assert.ok(runs[0].length > 20);
  assert.deepEqual(runs[0], runs[1]);
});
