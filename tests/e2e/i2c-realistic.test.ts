// Teletype as an i2c leader on a realistic bus (harness/avr32emu/I2C.md): the
// bus behaves like the wire, with real byte timing, NACKs, stuck lines and
// arbitration. Only the avr32 backend has a TWI peripheral to be realistic
// about, so everything but the first test is skipped on the native backend.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { teletypeScene as scene, useHarness, type TeletypeInstance } from "../../harness/src/index.ts";

const avr32 = process.env.AVR32_HARNESS_BACKEND === "avr32";

// teletype's ops for ansible (CV 5-8) and just friends
const ANSIBLE = 0x20;
const JF = 0x70;
const CV_SET = 0x06;
const CV_GET = 0x86;

// The firmware asks for 100 kHz but hands the driver the crystal's 12 MHz as
// the peripheral clock, which really runs at 60 MHz: CWGR = 0x3838 gives a
// 2 us bit, 500 kHz. A byte with its ACK is 9 bits.
const BIT_US = 2;
const BYTE_US = 9 * BIT_US;
// from the end of the START hold to the STOP, for a transfer of n data bytes
const transferUs = (n: number) => (9 * (n + 1) + 1) * BIT_US;

const near = (actual: number, expected: number, within: number, what: string) =>
  assert.ok(Math.abs(actual - expected) <= within, `${what}: ${actual} is not within ${within} of ${expected}`);

describe("a realistic i2c bus needs the avr32 backend", { skip: avr32 && "this is the native backend's refusal" }, () => {
  const { harness } = useHarness();
  test("a native build cannot join one, and the error says why", async () => {
    await assert.rejects(harness().teletype({ i2c: "realistic" }), /realistic i2c bus.*avr32 backend.*native build/s);
  });
});

describe("teletype on a realistic i2c bus", { skip: !avr32 && "avr32 backend only: run mise run test:avr32" }, () => {
  const { teletype, rack, harness } = useHarness();

  const alone = async (opts: Parameters<typeof teletype>[0] = {}) => {
    const tt = await teletype({ ...opts, i2c: "realistic" });
    await tt.exec("probe 1");
    return { tt, bus: await harness().attachRack(tt.rack) };
  };
  // no CPU exception, no dropped event: the firmware survived what the bus did
  const assertHealthy = async (...tts: TeletypeInstance[]) => {
    for (const tt of tts) {
      const [p] = await tt.exec("probes");
      assert.deepEqual(p.counts, { exception: 0, null_access: 0, div_zero: 0, event_drop: 0 }, `probes of ${tt.id}`);
    }
  };

  test("on an empty bus the address goes unanswered after 9 bits, and the op ends", async () => {
    const { tt, bus } = await alone();
    await tt.command("JF.TR 1 1");
    const [t] = await bus.i2cTransfers();
    assert.deepEqual(t.leaders, [tt.id]);
    assert.equal(t.addr, JF);
    assert.equal(t.addrAck, false);
    assert.deepEqual(t.data, [], "no data follows an address nobody answered");
    near(t.end! - t.start, transferUs(0), 0.01, "address, then STOP");
    // the instance log holds what went onto the wire: the address alone
    const [sent] = await tt.log(0, ["ii_tx"]);
    assert.equal(sent.type === "ii_tx" && sent.addr, JF);
    assert.equal(sent.type === "ii_tx" && sent.data.length, 0);
    await tt.command("X 7");
    assert.equal((await tt.vars()).x, 7);
    await assertHealthy(tt);
  });

  test("a follower that answers: bytes take the time the bit rate says", async () => {
    const { tt, bus } = await alone();
    // a canned follower at ansible's address: reading CV 8 returns 0x1234
    await tt.iiResponse(ANSIBLE, CV_GET, [0x12, 0x34]);
    await tt.command("CV 5 V 3");
    await tt.command("X CV 8");
    const [set, ask, read] = await bus.i2cTransfers();
    assert.deepEqual(set.data, [CV_SET, 0, 0x13, 0x33]);
    assert.deepEqual(set.acks, [true, true, true, true]);
    for (let i = 1; i < set.byteTimes.length; i++) near(set.byteTimes[i] - set.byteTimes[i - 1], BYTE_US, 0.01, `byte ${i}`);
    near(set.end! - set.start, transferUs(4), 0.01, "START to STOP");
    assert.deepEqual(ask.data, [CV_GET, 3]);
    assert.equal(read.read, true);
    assert.deepEqual(read.data, [0x12, 0x34]);
    assert.deepEqual(read.acks, [true, false], "the leader acknowledges all but the last byte");
    assert.equal((await tt.vars()).x, 0x1234);
    await assertHealthy(tt);
  });

  // FINDING (harness/avr32emu/BUGS.md, "i2c"): with SCL or SDA stuck, every
  // i2c op blocks the main loop while the driver polls 10000 times for a bus
  // that never comes free, about 3 ms each, and then fails silently.
  for (const line of ["scl", "sda"] as const) {
    test(`${line.toUpperCase()} stuck low: each i2c op stalls the script about 3 ms (finding)`, async () => {
      const ops = 4;
      const { tt, bus } = await alone({
        scene: scene({ "1": ["TR 1 1", ...Array(ops).fill("JF.TR 1 1"), "TR 2 1"], "2": ["TR 1 0; TR 2 0"] }),
      });
      // TR 1 rises before the ops and TR 2 after them
      const stall = async () => {
        const mark = (await tt.state()).logSeq;
        await tt.trigger(1);
        await tt.advance(50);
        const rises = (await tt.log(mark, ["tr"])).filter((e) => e.type === "tr" && e.high);
        assert.equal(rises.length, 2);
        await tt.trigger(2);
        return rises[1].t - rises[0].t;
      };
      assert.ok((await stall()) <= 1, "on a working bus the ops take well under a millisecond");
      await bus.i2cFault(line);
      const mark = await bus.i2cMark();
      const stuck = await stall();
      assert.ok(stuck >= ops * 2 && stuck <= ops * 4, `${ops} ops on a stuck bus stalled the script ${stuck} ms`);
      assert.deepEqual(await bus.i2cTransfers(mark), [], "nothing can start on a stuck bus");
      // released: the byte the peripheral still holds goes out, and the bus works again
      await bus.i2cClear();
      await tt.advance(20);
      assert.ok((await stall()) <= 1, "back to normal once the line is released");
      await assertHealthy(tt);
    });
  }

  describe("two teletypes", () => {
    // Two teletypes powered on together run cycle for cycle alike, so their
    // metronomes (1 s by default) fire in the same instant and both drivers
    // issue a START together.
    const two = async (a: string, b: string) => {
      const r = await rack(
        [
          { module: "teletype", scene: scene({ M: [a] }) },
          { module: "teletype", scene: scene({ M: [b] }) },
        ],
        { i2c: "realistic" },
      );
      const [ta, tb] = r.instances as [TeletypeInstance, TeletypeInstance];
      await ta.exec("probe 1");
      await tb.exec("probe 1");
      // a canned follower at ansible's address, so that data bytes are sent
      await ta.iiResponse(ANSIBLE, CV_GET, [0, 0]);
      return { bus: r, ta, tb };
    };

    test("identical messages sent together pass as one", async () => {
      const { bus, ta, tb } = await two("CV 5 V 1", "CV 5 V 1");
      await bus.advance(1100);
      const [t, ...rest] = await bus.i2cTransfers();
      assert.deepEqual(rest, []);
      assert.deepEqual([...t.leaders].sort(), [ta.id, tb.id].sort());
      assert.deepEqual(t.data, [CV_SET, 0, 0x06, 0x66]);
      assert.deepEqual(t.lost, [], "neither sent a 1 against a 0");
      // and both believe they sent it
      assert.equal((await ta.log(0, ["ii_tx"])).length, 1);
      assert.equal((await tb.log(0, ["ii_tx"])).length, 1);
      await assertHealthy(ta, tb);
    });

    test("different messages sent together arbitrate: the one sending 1 against 0 backs off", async () => {
      const { bus, ta, tb } = await two("CV 5 V 1", "CV 5 V 2");
      await bus.advance(1100);
      const [t] = await bus.i2cTransfers();
      assert.deepEqual([...t.leaders].sort(), [ta.id, tb.id].sort());
      assert.deepEqual(t.data, [CV_SET, 0, 0x06, 0x66], "the winner's message is undisturbed");
      assert.deepEqual(t.lost, [tb.id]);
      const lost = t.entries.find((e) => e.type === "arblst")!;
      assert.equal(lost.type === "arblst" && lost.bit, 4, "0x06 and 0x0c first differ at bit 4");
      near(t.end! - t.start, transferUs(4), 0.01, "the winner is not slowed");
      await assertHealthy(ta, tb);
    });

    // FINDING (harness/avr32emu/BUGS.md, "i2c"): the ASF TWI driver ignores
    // ARBLST. After losing arbitration its twi_busy flag is never cleared, so
    // every later transfer fails with TWI_BUSY after a 3 ms wait: teletype's
    // i2c is dead until it is power cycled. This asserts what happens.
    test("the teletype that lost arbitration never sends again (finding)", async () => {
      const { bus, ta, tb } = await two("CV 5 V 1", "CV 5 V 2");
      await bus.advance(1100);
      const mark = await bus.i2cMark();
      await bus.advance(3000);
      const later = await bus.i2cTransfers(mark);
      assert.equal(later.length, 3, "three more ticks");
      for (const t of later) assert.deepEqual(t.leaders, [ta.id], "only the winner still leads");
      assert.equal((await tb.log(0, ["ii_tx"])).length, 1);
      await assertHealthy(ta, tb);
    });
    test.todo("a teletype that lost arbitration retries, or at least sends its next message");
  });
});
