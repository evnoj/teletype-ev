import assert from "node:assert/strict";
import { test } from "node:test";
import { teletypeScene as scene, useHarness } from "../../harness/src/index.ts";

const { teletype: session } = useHarness();

test("a trailing comment is kept in the editor and doesn't affect the command", async () => {
  const tt = await session();
  await tt.key("alt-f1");
  await tt.type("CV 1 V 2 // OUT\n");
  await tt.advance(70);
  assert.equal((await tt.screenText())[0], "CV 1 V 2 // OUT");
  assert.match(await tt.sceneDump(), /#1\nCV 1 V 2 \/\/ OUT\n/);
  await tt.trigger(1);
  const st = await tt.state();
  assert.ok(Math.abs(st.cv[0] - 2) < 0.01, `CV 1 = ${st.cv[0]}`);
});

test("comment-only lines are kept and skipped when the script runs", async () => {
  const tt = await session();
  await tt.key("alt-f1");
  await tt.type("// HEADER\n");
  await tt.type("A ADD A 1\n");
  await tt.type("//\n");
  await tt.type("A ADD A 1\n");
  await tt.advance(70);
  const lines = await tt.screenText();
  assert.deepEqual(lines.slice(0, 4), ["// HEADER", "A ADD A 1", "//", "A ADD A 1"]);
  await tt.trigger(1);
  assert.equal((await tt.vars()).a, 3); // init leaves A at 1
});

test("shift-enter inserts a comment-only line", async () => {
  const tt = await session({ scene: scene({ "1": ["A ADD A 1"] }) });
  await tt.key("alt-f1");
  await tt.key("ctrl-u"); // the input line starts with line 1's text
  await tt.type("// NOTE");
  await tt.key("shift-enter");
  await tt.advance(70);
  assert.deepEqual((await tt.screenText()).slice(0, 2), ["// NOTE", "A ADD A 1"]);
});

test("comments load from a scene file and round-trip through the dump", async () => {
  const tt = await session({
    scene: scene({ "1": ["// COUNT UP", "A ADD A 1 // STEP", "IF GT A 2: B 7 // CAP"] }),
  });
  await tt.trigger(1);
  await tt.trigger(1);
  const v = await tt.vars();
  assert.equal(v.a, 3);
  assert.equal(v.b, 7);
  assert.match(await tt.sceneDump(), /#1\n\/\/ COUNT UP\nA ADD A 1 \/\/ STEP\nIF GT A 2: B 7 \/\/ CAP\n/);
});

test("words after // aren't parsed as ops", async () => {
  const tt = await session();
  await tt.command("X 5 // NOT AN OP");
  assert.equal((await tt.vars()).x, 5);
});
