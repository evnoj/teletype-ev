// Teletype with Just Friends and W/, the Whimsical Raps modules it controls
// over i2c. Their firmware runs too: the vendor images on a model of their
// STM32 boards (harness/armemu). The artifacts are not built here: pack the
// images with harness/tools/pack-arm-image.mjs (see the harness README) into
// build/harness/justfriends.elf and wslash.elf, or these tests are skipped.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import {
  JF_OUT,
  WSLASH_ADDR,
  teletypeScene as scene,
  useHarness,
  type JustFriendsInstance,
  type TeletypeInstance,
  type WslashInstance,
} from "../../harness/src/index.ts";

const avr32 = process.env.AVR32_HARNESS_BACKEND === "avr32";
const artifacts = process.env.AVR32_HARNESS_ARTIFACTS ?? "build/harness";
const missing = ["justfriends.elf", "wslash.elf"].filter((a) => !existsSync(join(artifacts, a)));
const skip = missing.length ? `no ${missing.join(", ")} in ${artifacts}` : false;

const JF = 0x70;
const BIT_US = 2; // teletype's bus clock: 500 kHz (see i2c-realistic.test.ts)

describe("teletype with the Whimsical Raps modules", { skip }, () => {
  const { rack } = useHarness();
  const healthy = async (...is: { exec(...c: string[]): Promise<any[]>; id: string }[]) => {
    for (const i of is) assert.equal((await i.exec("probes"))[0].counts.exception, 0, `${i.id} crashed`);
  };

  // on either backend: the routed bus on native, where teletype is fast
  describe("on the default bus", () => {
    test("JF.TR starts a slope on Just Friends", async () => {
      const r = await rack([{ module: "teletype" }, { module: "justfriends" }]);
      const [tt, jf] = r.instances as [TeletypeInstance, JustFriendsInstance];
      await jf.knobs({ time: 0.9 });
      await tt.command("JF.TR 1 1");
      await r.advance(50);
      const sent = (await tt.log(0, ["ii_tx"])).pop()!;
      assert.deepEqual(sent.type === "ii_tx" && [sent.addr, [...sent.data]], [JF, [1, 1, 1]]);
      const identity = await jf.audioStats(JF_OUT.identity, 1300);
      assert.ok(identity.max > 0.99, `IDENTITY peaked at ${identity.max}`);
      assert.equal((await jf.audioStats(JF_OUT.n2, 1300)).max, 0, "2N was not triggered");
      await healthy(jf);
    });

    test("teletype reads Just Friends' switch", async () => {
      const r = await rack([{ module: "teletype" }, { module: "justfriends" }]);
      const [tt, jf] = r.instances as [TeletypeInstance, JustFriendsInstance];
      for (const [mode, value] of [["sustain", 2], ["cycle", 3]] as const) {
        await jf.switches({ mode });
        await r.advance(5);
        await tt.command("X JF.TSC");
        assert.equal((await tt.vars()).x, value, mode);
      }
    });

    test("W/S.NOTE plays a note on W/ in synth mode", async () => {
      const r = await rack([{ module: "teletype" }, { module: "wslash", mode: "synth" }]);
      const [tt, w] = r.instances as [TeletypeInstance, WslashInstance];
      assert.equal((await w.state()).iiAddr, WSLASH_ADDR.synth);
      await r.advance(20);
      const quiet = await w.audioStats(0, 20);
      assert.equal(Math.max(Math.abs(quiet.min), Math.abs(quiet.max)), 0, "silent before the note");
      await tt.command("W/S.NOTE 0 V 5");
      await r.advance(20);
      assert.ok((await w.audioStats(0, 1300)).max > 0.05, "the note sounds");
      await healthy(w);
    });
  });

  describe("on a realistic bus", { skip: !avr32 && "avr32 backend only: run mise run test:avr32" }, () => {
    test("Just Friends holds the clock after its address, and teletype waits", async () => {
      const r = await rack([{ module: "teletype" }, { module: "justfriends" }], { i2c: "realistic" });
      const [tt, jf] = r.instances as [TeletypeInstance, JustFriendsInstance];
      await jf.knobs({ time: 0.9 });
      await tt.command("JF.TR 1 1");
      const [t] = await r.i2cTransfers();
      assert.deepEqual([t.leaders, t.addr, t.by, t.data, t.acks], [[tt.id], JF, [jf.id], [1, 1, 1], [true, true, true]]);
      // Just Friends' handler runs on ADDR and on a full shifter only, so it
      // stretches once here: until it has cleared ADDR
      const stretches = t.entries.filter((e) => e.type === "stretch");
      assert.equal(stretches.length, 1);
      assert.ok(t.stretchUs > 0 && t.stretchUs < 5, `${t.stretchUs} us`);
      const expected = (9 * 4 + 1) * BIT_US + t.stretchUs + BIT_US / 2;
      assert.ok(Math.abs(t.end! - t.start - expected) < 0.02, `took ${t.end! - t.start} us, expected ${expected}`);
      assert.ok((await jf.audioStats(JF_OUT.identity, 1300)).max > 0.99);
      await healthy(tt, jf);
    });

    test("teletype reads W/'s delay settings byte by byte", async () => {
      const r = await rack([{ module: "teletype" }, { module: "wslash", mode: "delay" }], { i2c: "realistic" });
      const [tt, w] = r.instances as [TeletypeInstance, WslashInstance];
      await tt.command("W/D.FBK V 2");
      const mark = await r.i2cMark();
      await tt.command("X W/D.FBK");
      const [ask, reply] = await r.i2cTransfers(mark);
      assert.deepEqual([ask.addr, ask.by, ask.read], [WSLASH_ADDR.delay, [w.id], false]);
      assert.deepEqual([reply.read, reply.by, reply.acks], [true, [w.id], [true, false]]);
      assert.ok(reply.stretchUs > 0, "W/ holds the clock while its handler loads each byte");
      assert.equal((await tt.vars()).x, (reply.data[0] << 8) | reply.data[1]);
      assert.ok(Math.abs((await tt.vars()).x - 2 * 1638) <= 2, "what was set comes back");
      await healthy(tt, w);
    });

    // FINDING (just-friends-re notes/v4.6.0/BUGS.md): an ii address change makes
    // Just Friends erase a flash sector from inside its audio interrupt, which
    // halts it for a quarter of a second. Its I2C peripheral still acknowledges
    // its address meanwhile and then holds the clock; teletype's driver gives up
    // after 3 ms (harness/avr32emu/BUGS.md, i2c 2).
    test("JF.ADDR freezes the bus for the length of a flash erase (finding)", async () => {
      const r = await rack(
        [{ module: "teletype", scene: scene({ "1": ["JF.ADDR 2", "JF.TR 1 1", "TR 1 1"] }) }, { module: "justfriends" }],
        { i2c: "realistic" },
      );
      const [tt, jf] = r.instances as [TeletypeInstance, JustFriendsInstance];
      await tt.trigger(1);
      await r.advance(100);
      let [change, next] = await r.i2cTransfers();
      assert.deepEqual(change.data, [14, 2]);
      assert.equal(next.addrAck, true, "the peripheral answers while the CPU is halted");
      assert.equal(next.end, undefined, "100 ms later the transfer is still held");
      await r.advance(300);
      [change, next] = await r.i2cTransfers();
      assert.ok(next.stretchUs > 200_000 && next.stretchUs < 260_000, `held for ${next.stretchUs} us`);
      assert.equal((await jf.state()).iiAddr, 0x75);
      assert.equal((await jf.state()).flashErases, 2);
      await healthy(tt, jf);
    });

    // FINDING (wslash-re notes/v2.0.1/BUGS.md): a read that W/ has no reply for
    // leaves it holding the clock low for good. Teletype has no op that asks
    // for one, so the harness's own leader does; any other leader on the bus
    // could.
    test("W/ hanging the bus cuts teletype off from Just Friends (finding)", async () => {
      const r = await rack([{ module: "teletype" }, { module: "justfriends" }, { module: "wslash", mode: "delay" }], { i2c: "realistic" });
      const [tt, jf, w] = r.instances as [TeletypeInstance, JustFriendsInstance, WslashInstance];
      await w.iiWrite(WSLASH_ADDR.delay, [0x80 | 8]);
      await assert.rejects(w.iiRead(WSLASH_ADDR.delay, 2), /no follower/, "the read never finishes");
      const mark = await r.i2cMark();
      await tt.command("JF.TR 1 1");
      await r.advance(50);
      assert.deepEqual(await r.i2cTransfers(mark), [], "teletype cannot start a transfer");
      assert.equal((await jf.audioStats(JF_OUT.identity, 1300)).max, 0, "Just Friends never hears the trigger");
      await healthy(tt, jf, w);
    });
  });
});
