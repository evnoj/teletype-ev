// A scene exercising scripts, metro, delays, patterns and slews, with live
// mode screen refreshes and typed commands.
// run with: harness/bin/avr32-harness.js perf tests/perf/busy-scene.ts [--baseline REF]
import type { PerfScenario, TeletypeSession } from "../../harness/src/index.ts";

const scene = `PERF BUSY

#1
CV 1 N P.NEXT
TR.P 1
DEL 25: TR.P 2

#2
L 1 4: CV I RRAND 0 V 10
CV.SLEW 2 RRAND 10 200

#M
$ 1
IF EZ % T 4: $ 2
T + T 1
X + X 1; Y * X 3; Z % Y 7

#I
M 25
M.RESET
P.N 0
L 0 15: P I * I 100
P.L 16
`;

export default {
  session: { scene },
  async run(tt: TeletypeSession) {
    await tt.advance(5000);
    await tt.type("X 0\n");
    await tt.type("L 1 4: TR.P I\n");
    for (let i = 1; i <= 8; i++) await tt.trigger(i);
    await tt.advance(5000);
  },
} satisfies PerfScenario;
