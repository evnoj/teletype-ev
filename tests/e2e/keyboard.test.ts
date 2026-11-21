import assert from "node:assert/strict";
import { test } from "node:test";
import { teletypeScene as scene, useHarness } from "../../harness/src/index.ts";

const { teletype: session } = useHarness();

test("tab cycles live, edit and pattern modes", async () => {
  const tt = await session();
  assert.equal(await tt.mode(), "live");
  await tt.key("tab");
  assert.equal(await tt.mode(), "edit");
  await tt.key("tab");
  assert.equal(await tt.mode(), "pattern");
  await tt.key("tab");
  assert.equal(await tt.mode(), "live");
});

test("alt-F1 opens script 1 in the editor", async () => {
  const tt = await session();
  await tt.key("alt-f1");
  assert.equal(await tt.mode(), "edit");
  await tt.type("CV 1 V 2\n");
  await tt.advance(70);
  const lines = await tt.screenText();
  assert.equal(lines[0], "CV 1 V 2");
  assert.equal(lines[7], "1");
  assert.match(await tt.sceneDump(), /#1\nCV 1 V 2\n/);
});

test("ctrl-F1 toggles the mute for script 1", async () => {
  const tt = await session({ scene: scene({ "1": ["A ADD A 1"] }) });
  await tt.key("ctrl-f1");
  assert.equal((await tt.vars()).mutes[0], 1);
  await tt.trigger(1);
  assert.equal((await tt.vars()).a, 1, "muted script did not run");
  await tt.key("ctrl-f1");
  assert.equal((await tt.vars()).mutes[0], 0);
});

test("shifted characters are typed", async () => {
  const tt = await session();
  await tt.command("X 3; Y 4");
  await tt.command("Z + X Y");
  assert.equal((await tt.vars()).z, 7);
});

test("backspace edits the input line", async () => {
  const tt = await session();
  await tt.type("X 12");
  await tt.key("backspace");
  await tt.type("3\n");
  assert.equal((await tt.vars()).x, 13);
});
