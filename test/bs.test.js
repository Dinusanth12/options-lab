import { test } from "node:test";
import assert from "node:assert/strict";
import { greeks, impliedVol, normCdf, price, priceBounds } from "../src/bs.js";
import { americanPrice, binomial } from "../src/binomial.js";

const near = (actual, expected, tol, label = "") =>
  assert.ok(Math.abs(actual - expected) <= tol, `${label} expected ${expected}, got ${actual}`);

test("normal CDF matches reference values to 1e-12", () => {
  near(normCdf(0), 0.5, 1e-15);
  near(normCdf(1), 0.8413447460685429, 1e-12);
  near(normCdf(-1.5), 0.0668072012688581, 1e-12);
  near(normCdf(1.96), 0.9750021048517795, 1e-12);
  near(normCdf(-8), 6.22096057427178e-16, 1e-20);
  near(normCdf(40), 1, 0);
});

test("Hull example: S=42 K=40 r=10% vol=20% T=0.5", () => {
  near(price("call", 42, 40, 0.5, 0.1, 0.2), 4.7594, 1e-4, "call");
  near(price("put", 42, 40, 0.5, 0.1, 0.2), 0.8086, 1e-4, "put");
});

test("put-call parity holds with a dividend yield", () => {
  const [S, K, T, r, v, q] = [100, 105, 0.75, 0.04, 0.3, 0.02];
  const lhs = price("call", S, K, T, r, v, q) - price("put", S, K, T, r, v, q);
  near(lhs, S * Math.exp(-q * T) - K * Math.exp(-r * T), 1e-10);
});

test("Hull Greeks example: S=49 K=50 r=5% vol=20% 20 weeks", () => {
  const g = greeks("call", 49, 50, 20 / 52, 0.05, 0.2);
  near(g.price, 2.4005, 1e-3, "price");
  near(g.delta, 0.522, 1e-3, "delta");
  near(g.gamma, 0.066, 1e-3, "gamma");
  near(g.vega * 100, 12.1, 0.05, "vega per 1.00");
  near(g.theta * 365, -4.31, 0.01, "theta per year");
  near(g.rho * 100, 8.91, 0.01, "rho per 1.00");
});

test("Greeks agree with finite differences of the price", () => {
  const [S, K, T, r, v, q] = [100, 95, 0.4, 0.03, 0.25, 0.01];
  for (const type of ["call", "put"]) {
    const g = greeks(type, S, K, T, r, v, q);
    const h = 1e-3;
    const p = (s = S, t = T, rr = r, vv = v) => price(type, s, K, t, rr, vv, q);
    near(g.delta, (p(S + h) - p(S - h)) / (2 * h), 1e-6, `${type} delta`);
    near(g.gamma, (p(S + h) - 2 * p() + p(S - h)) / (h * h), 1e-4, `${type} gamma`);
    near(g.vega, (p(S, T, r, v + h) - p(S, T, r, v - h)) / (2 * h) / 100, 1e-6, `${type} vega`);
    near(g.rho, (p(S, T, r + h) - p(S, T, r - h)) / (2 * h) / 100, 1e-6, `${type} rho`);
    near(g.theta, -(p(S, T + h) - p(S, T - h)) / (2 * h) / 365, 1e-6, `${type} theta`);
  }
});

test("expired or zero-vol options are worth intrinsic value", () => {
  assert.equal(price("call", 110, 100, 0, 0.05, 0.2), 10);
  assert.equal(price("put", 110, 100, 0, 0.05, 0.2), 0);
  assert.equal(greeks("put", 90, 100, 0, 0.05, 0.2).delta, -1);
});

test("implied vol recovers the input vol across moneyness and maturity", () => {
  for (const K of [60, 90, 100, 110, 160]) {
    for (const T of [7 / 365, 0.25, 2]) {
      for (const v of [0.08, 0.35, 1.2]) {
        for (const type of ["call", "put"]) {
          const px = price(type, 100, K, T, 0.04, v, 0.01);
          // Almost no time value left: the price carries no volatility information.
          if (px - priceBounds(type, 100, K, T, 0.04, 0.01)[0] < 1e-6) continue;
          near(impliedVol(type, px, 100, K, T, 0.04, 0.01), v, 1e-5, `${type} K=${K} T=${T}`);
        }
      }
    }
  }
});

test("implied vol rejects prices outside the no-arbitrage bounds", () => {
  assert.ok(Number.isNaN(impliedVol("call", 0.5, 110, 100, 0.5, 0.05)));
  assert.ok(Number.isNaN(impliedVol("call", 120, 110, 100, 0.5, 0.05)));
  assert.ok(Number.isNaN(impliedVol("put", 1, 100, 100, 0, 0.05)));
});

test("European binomial tree converges to Black-Scholes", () => {
  for (const type of ["call", "put"]) {
    const tree = binomial(type, 50, 52, 0.5, 0.05, 0.3, 0, { steps: 2000, american: false });
    near(tree, price(type, 50, 52, 0.5, 0.05, 0.3), 5e-3, type);
  }
});

test("American put: Hull's 5-step tree and early-exercise premium", () => {
  near(binomial("put", 50, 50, 5 / 12, 0.1, 0.4, 0, { steps: 5 }), 4.49, 0.01, "5 steps");
  const amer = binomial("put", 50, 50, 5 / 12, 0.1, 0.4, 0, { steps: 1000 });
  near(amer, 4.28, 0.02, "converged");
  assert.ok(amer > price("put", 50, 50, 5 / 12, 0.1, 0.4));
});

test("American call with no dividend is never exercised early", () => {
  const amer = binomial("call", 100, 100, 1, 0.05, 0.2, 0, { steps: 1000 });
  const euro = binomial("call", 100, 100, 1, 0.05, 0.2, 0, { steps: 1000, american: false });
  near(amer, euro, 1e-9);
});

test("control-variate American price: never below European, close to a fine tree", () => {
  for (const [type, q] of [["call", 0], ["put", 0], ["call", 0.05], ["put", 0.03]]) {
    const euro = price(type, 100, 100, 30 / 365, 0.04, 0.25, q);
    const amer = americanPrice(type, 100, 100, 30 / 365, 0.04, 0.25, q);
    assert.ok(amer >= euro, `${type} q=${q}: ${amer} < ${euro}`);
    const fine = binomial(type, 100, 100, 30 / 365, 0.04, 0.25, q, { steps: 4000 });
    near(amer, fine, 2e-3, `${type} q=${q}`);
  }
  // No dividend: an American call is exactly the European call.
  near(americanPrice("call", 100, 100, 1, 0.05, 0.2), price("call", 100, 100, 1, 0.05, 0.2), 1e-12);
});
