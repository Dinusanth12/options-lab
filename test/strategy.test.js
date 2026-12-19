import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PRESETS,
  breakevens,
  extremes,
  netCost,
  netGreeks,
  pnl,
  probabilityOfProfit,
  roundStrike,
  viewGrid,
} from "../src/strategy.js";

const m = { spot: 100, r: 0.04, q: 0, multiplier: 100 };
const near = (a, e, tol, label = "") =>
  assert.ok(Math.abs(a - e) <= tol, `${label} expected ${e}, got ${a}`);

test("long call: breakeven is strike plus premium, loss capped at premium", () => {
  const legs = [{ kind: "call", qty: 1, strike: 100, days: 30, iv: 0.3, premium: 4 }];
  near(breakevens(legs, 30, m)[0], 104, 1e-6);
  const { maxProfit, maxLoss } = extremes(legs, m);
  assert.equal(maxProfit, Infinity);
  near(maxLoss, -400, 1e-6);
  near(netCost(legs, m), 400, 1e-9);
});

test("short call has unlimited loss", () => {
  const legs = [{ kind: "call", qty: -1, strike: 100, days: 30, iv: 0.3, premium: 4 }];
  const { maxProfit, maxLoss } = extremes(legs, m);
  near(maxProfit, 400, 1e-6);
  assert.equal(maxLoss, -Infinity);
});

test("bull call spread: capped both ways, width minus debit", () => {
  const legs = [
    { kind: "call", qty: 1, strike: 100, days: 30, iv: 0.3, premium: 5 },
    { kind: "call", qty: -1, strike: 110, days: 30, iv: 0.3, premium: 2 },
  ];
  const { maxProfit, maxLoss } = extremes(legs, m);
  near(maxProfit, 700, 1e-6);
  near(maxLoss, -300, 1e-6);
  near(breakevens(legs, 30, m)[0], 103, 1e-6);
});

test("iron condor: two breakevens, credit is the max profit", () => {
  const legs = [
    { kind: "put", qty: 1, strike: 90, days: 30, iv: 0.3, premium: 0.5 },
    { kind: "put", qty: -1, strike: 95, days: 30, iv: 0.3, premium: 1.5 },
    { kind: "call", qty: -1, strike: 105, days: 30, iv: 0.3, premium: 1.5 },
    { kind: "call", qty: 1, strike: 110, days: 30, iv: 0.3, premium: 0.5 },
  ];
  const be = breakevens(legs, 30, m);
  assert.equal(be.length, 2);
  near(be[0], 93, 1e-6);
  near(be[1], 107, 1e-6);
  const { maxProfit, maxLoss } = extremes(legs, m);
  near(maxProfit, 200, 1e-6);
  near(maxLoss, -300, 1e-6);
});

test("covered call: stock leg counts as 100 shares and caps the upside", () => {
  const legs = [
    { kind: "stock", qty: 1, strike: 0, days: 0, iv: 0, premium: 100 },
    { kind: "call", qty: -1, strike: 105, days: 30, iv: 0.3, premium: 2 },
  ];
  near(pnl(legs, 120, 30, m), 700, 1e-6);
  near(pnl(legs, 90, 30, m), -800, 1e-6);
  const { maxProfit, maxLoss } = extremes(legs, m);
  near(maxProfit, 700, 1e-6);
  near(maxLoss, -9800, 0.1); // stock to zero, less the call premium collected
});

test("unquoted legs are entered at model value, so P/L today at spot is zero", () => {
  for (const [name, build] of Object.entries(PRESETS)) {
    const legs = build(100, 30, 0.25);
    near(pnl(legs, 100, 0, m), 0, 1e-9, name);
  }
});

test("probability of profit: a long call needs the price above its breakeven", () => {
  const legs = [{ kind: "call", qty: 1, strike: 100, days: 30, iv: 0.3, premium: 4 }];
  const pop = probabilityOfProfit(legs, m, 0.3);
  // P(S_T > 104) under the lognormal model, computed independently.
  const T = 30 / 365;
  const d2 = (Math.log(100 / 104) + (0.04 - 0.045) * T) / (0.3 * Math.sqrt(T));
  const ref = 0.5 * (1 + erf(d2 / Math.SQRT2));
  near(pop, ref, 1e-6);
});

test("probability of profit for a short strangle sits between its breakevens", () => {
  const legs = PRESETS.Strangle(100, 45, 0.3).map((l) => ({ ...l, qty: -l.qty }));
  const pop = probabilityOfProfit(legs, m, 0.3);
  assert.ok(pop > 0.5 && pop < 0.95, `got ${pop}`);
});

test("net Greeks: a straddle is near delta-neutral, long gamma and vega, short theta", () => {
  const g = netGreeks(PRESETS.Straddle(100, 30, 0.25), m);
  assert.ok(Math.abs(g.delta) < 15, `delta ${g.delta}`);
  assert.ok(g.gamma > 0 && g.vega > 0 && g.theta < 0);
});

test("strikes round to listing increments", () => {
  assert.equal(roundStrike(12.3), 12.5);
  assert.equal(roundStrike(103.4), 103);
  assert.equal(roundStrike(512), 510);
  assert.equal(roundStrike(4012), 4010);
});

// Abramowitz-Stegun 7.1.26 is enough as an independent cross-check at 1e-6.
function erf(x) {
  const s = Math.sign(x);
  const t = 1 / (1 + 0.3275911 * Math.abs(x));
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-x * x);
  return s * y;
}

test("chart range covers every strike and the spot with room either side", () => {
  const legs = PRESETS["Iron condor"](100, 30, 0.25);
  const xs = viewGrid(legs, m);
  assert.ok(xs[0] < 90 && xs[0] > 60, `low end ${xs[0]}`);
  assert.ok(xs.at(-1) > 110 && xs.at(-1) < 140, `high end ${xs.at(-1)}`);
});
