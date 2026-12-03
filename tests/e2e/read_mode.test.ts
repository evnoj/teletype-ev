import assert from "node:assert/strict";
import { test } from "node:test";
import { teletypeScene as scene, useHarness, type TeletypeInstance } from "../../harness/src/index.ts";

const { teletype } = useHarness();

// pattern 1 holds 10, 20, 30 in its first three rows
const patterns = [
  "#P",
  "3\t0\t0\t0",
  "1\t1\t1\t1",
  "0\t0\t0\t0",
  "2\t63\t63\t63",
  "",
  "10\t0\t0\t0",
  "20\t0\t0\t0",
  "30\t0\t0\t0",
  ...Array(61).fill("0\t0\t0\t0"),
  "",
].join("\n");

const scenes = {
  0: scene({ I: ["M 50", "M.RESET"], M: ["X ADD X 1"] }),
  3: scene({ "1": ["A 3", "B 4"], "2": ["C 5"] }, "THREE") + patterns,
};

// The harness reports read mode as "unknown", so read mode is recognized by its
// screen: the /N/ banner in the scripts view, the brightness 4 line at x=10 in
// the patterns view.
async function readView(tt: TeletypeInstance): Promise<"scripts" | "patterns" | undefined> {
  await tt.advance(70);
  const screen = await tt.screen();
  if (/^\S \/\d+\/+$/.test(screen.lines[7])) return "scripts";
  if (screen.pixel(10, 0) === 4) return "patterns";
  return undefined;
}

async function openRead(tt: TeletypeInstance, slot = 3) {
  await tt.key("esc");
  for (let i = 0; i < slot; i++) await tt.key("]");
  await tt.key("enter");
  await tt.advance(70);
}

async function bottomLine(tt: TeletypeInstance): Promise<string> {
  await tt.advance(70);
  return (await tt.screenText())[7];
}

test("enter in the scene picker shows the scene read-only while the live scene keeps running", async () => {
  const tt = await teletype({ scenes });
  await openRead(tt);
  assert.equal(await readView(tt), "scripts");
  const lines = await tt.screenText();
  assert.equal(lines[0], "A 3");
  assert.equal(lines[1], "B 4");
  assert.match(lines[7], /^1 \/3\/+$/);

  const x = (await tt.vars()).x;
  await tt.advance(500);
  const v = await tt.vars();
  assert.equal(v.scene, 0);
  assert.ok(v.x > x, "metro kept running");

  await tt.type("X 5\n");
  assert.match(await bottomLine(tt), /^1 \/3\/+$/);
  assert.equal((await tt.screenText())[0], "A 3");
});

test("ctrl-enter loads the scene and returns to the last live, edit or pattern mode", async () => {
  const tt = await teletype({ scenes });
  await tt.key("tab");
  await openRead(tt);
  await tt.key("esc");
  assert.equal(await tt.mode(), "preset_read");
  await tt.key("ctrl-enter");
  assert.equal(await tt.mode(), "edit");
  assert.equal((await tt.vars()).scene, 3);
});

test("esc goes from read mode to the picker and back", async () => {
  const tt = await teletype({ scenes });
  await openRead(tt);
  await tt.key("esc");
  assert.equal(await tt.mode(), "preset_read");
  await tt.key("esc");
  assert.equal(await readView(tt), "scripts");
});

test("[ and ] switch scripts in read mode", async () => {
  const tt = await teletype({ scenes });
  await openRead(tt);
  await tt.key("]");
  await tt.advance(70);
  const lines = await tt.screenText();
  assert.equal(lines[0], "C 5");
  assert.match(lines[7], /^2 \/3\/+$/);
});

test("lines copied in read mode paste into the live scene", async () => {
  const tt = await teletype({ scenes });
  await openRead(tt);
  await tt.key("shift-down", "ctrl-c", "shift-tab", "tab");
  assert.equal(await tt.mode(), "edit");
  await tt.key("ctrl-v");
  assert.match(await tt.sceneDump(), /#1\nA 3\nB 4\n/);
});

test("pattern values copied in read mode paste into pattern mode", async () => {
  const tt = await teletype({ scenes });
  await openRead(tt);
  await tt.key("tab", "down", "down", "alt-c", "shift-tab", "tab", "tab");
  assert.equal(await tt.mode(), "pattern");
  await tt.key("alt-v");
  assert.equal((await tt.vars()).patterns[0].val[0], 30);
});

test("tab switches read mode between scripts and patterns", async () => {
  const tt = await teletype({ scenes });
  await openRead(tt);
  await tt.key("tab");
  assert.equal(await readView(tt), "patterns");
  assert.match((await tt.screenText())[2], /30/);
  await tt.key("tab");
  assert.equal(await readView(tt), "scripts");
});

test("shift-tab does nothing until a scene has been viewed", async () => {
  const tt = await teletype({ scenes });
  await tt.key("shift-tab");
  assert.equal(await tt.mode(), "live");
});

test("shift-tab flips between read mode and the last live, edit or pattern mode, each keeping its view", async () => {
  const tt = await teletype({ scenes });
  await openRead(tt);
  await tt.key("shift-tab");
  assert.equal(await tt.mode(), "live");

  await tt.key("shift-tab");
  assert.equal(await readView(tt), "scripts");
  await tt.key("tab");
  assert.equal(await readView(tt), "patterns");
  await tt.key("shift-tab");
  assert.equal(await tt.mode(), "live");
  await tt.key("tab");
  assert.equal(await tt.mode(), "edit");
  await tt.key("shift-tab");
  assert.equal(await readView(tt), "patterns");
  await tt.key("tab");
  assert.equal(await readView(tt), "scripts");
  await tt.key("shift-tab");
  assert.equal(await tt.mode(), "edit");
});

test("edit mode keeps the selected line and typed text across mode switches", async () => {
  const tt = await teletype({ scene: scene({ "1": ["A 1"] }) });
  await tt.key("tab", "down");
  await tt.type("Y 2");
  await tt.key("tab", "tab", "tab");
  assert.equal(await tt.mode(), "edit");
  assert.equal(await bottomLine(tt), "1 Y 2");
  await tt.key("enter");
  assert.match(await tt.sceneDump(), /#1\nA 1\nY 2\n/);
});

test("edit mode discards typed text after a scene load or a switch to another script", async () => {
  const tt = await teletype({ scenes: { 0: scene({ "1": ["A 1"] }), 3: scenes[3] } });
  await tt.key("tab");
  await tt.type("Y 2");
  await tt.key("alt-f2", "alt-f1");
  assert.equal(await bottomLine(tt), "1 A 1");

  await tt.type(" 2");
  await tt.key("esc", "]", "]", "]", "ctrl-enter");
  assert.equal(await tt.mode(), "edit");
  assert.equal(await bottomLine(tt), "1 A 3");
});

test("live mode keeps typed text and the history position across mode switches", async () => {
  const tt = await teletype();
  await tt.type("X 9");
  await tt.key("tab", "tab", "tab");
  assert.equal(await bottomLine(tt), "> X 9");
  await tt.key("enter");
  assert.equal((await tt.vars()).x, 9);

  await tt.command("X 1");
  await tt.command("X 2");
  await tt.key("up", "up");
  assert.equal(await bottomLine(tt), "> X 1");
  await tt.key("tab", "tab", "tab", "down");
  assert.equal(await bottomLine(tt), "> X 2");
});
