// Multi-leg option strategies: payoff curves, breakevens, max profit and loss, probability of
// profit and net Greeks. A leg is
//   { kind: "call" | "put" | "stock", qty: signed (+ bought, - sold), strike, days, iv, premium? }
// iv is a decimal. premium is the per-share entry price; when missing it is the model price.

import { greeks, normCdf, price } from "./bs.js";

const YEAR = 365;

/** Per-share value of one leg at spot S with `elapsed` days gone. */
export function legValue(leg, S, elapsed, m) {
  if (leg.kind === "stock") return S;
  const T = Math.max(leg.days - elapsed, 0) / YEAR;
  return price(leg.kind, S, leg.strike, T, m.r, leg.iv, m.q);
}

/** Entry price per share: the quoted premium, or the model price today. */
export function entryPrice(leg, m) {
  if (leg.kind === "stock") return leg.premium ?? m.spot;
  return leg.premium ?? legValue(leg, m.spot, 0, m);
}

/** Strategy P/L in dollars at spot S, `elapsed` days from now. */
export function pnl(legs, S, elapsed, m) {
  let total = 0;
  for (const leg of legs) {
    total += leg.qty * m.multiplier * (legValue(leg, S, elapsed, m) - entryPrice(leg, m));
  }
  return total;
}

/** Net debit (positive, you pay) or credit (negative, you collect) to open, in dollars. */
export function netCost(legs, m) {
  return legs.reduce((sum, leg) => sum + leg.qty * m.multiplier * entryPrice(leg, m), 0);
}

/** Days until the first leg expires: the horizon the "at expiry" curve is drawn at. */
export function firstExpiry(legs) {
  const days = legs.filter((l) => l.kind !== "stock").map((l) => l.days);
  return days.length ? Math.min(...days) : 0;
}

/** Evenly spaced spot prices covering every strike with room on both sides. */
export function priceGrid(legs, m, points = 241) {
  const strikes = legs.filter((l) => l.kind !== "stock").map((l) => l.strike);
  const lo = Math.max(Math.min(m.spot, ...strikes) * 0.6, 0.01);
  const hi = Math.max(m.spot, ...strikes) * 1.4;
  return Array.from({ length: points }, (_, i) => lo + ((hi - lo) * i) / (points - 1));
}

/**
 * Prices worth looking at on a chart: every strike and the spot, plus 2.5 standard deviations
 * of the expected move to the first expiry, so a tight spread is not drawn as a thin spike.
 */
export function viewGrid(legs, m, points = 241) {
  const opts = legs.filter((l) => l.kind !== "stock");
  const lo0 = Math.min(m.spot, ...opts.map((l) => l.strike));
  const hi0 = Math.max(m.spot, ...opts.map((l) => l.strike));
  const weight = opts.reduce((s, l) => s + Math.abs(l.qty), 0);
  const iv = weight ? opts.reduce((s, l) => s + l.iv * Math.abs(l.qty), 0) / weight : 0.25;
  const days = firstExpiry(legs) || 30;
  const sd = m.spot * iv * Math.sqrt(days / YEAR);
  const pad = Math.max(2.5 * sd, 0.15 * (hi0 - lo0), 0.03 * m.spot);
  const lo = Math.max(lo0 - pad, 0.01);
  const hi = hi0 + pad;
  return Array.from({ length: points }, (_, i) => lo + ((hi - lo) * i) / (points - 1));
}

/** Spot prices where P/L crosses zero, refined by bisection between grid points. */
export function breakevens(legs, elapsed, m, grid = priceGrid(legs, m, 2001)) {
  const f = (s) => pnl(legs, s, elapsed, m);
  const out = [];
  let prevS = grid[0];
  let prev = f(prevS);
  for (let i = 1; i < grid.length; i++) {
    const s = grid[i];
    const cur = f(s);
    if (prev === 0) out.push(prevS);
    else if (prev * cur < 0) {
      let a = prevS;
      let b = s;
      let fa = prev;
      for (let k = 0; k < 60; k++) {
        const mid = 0.5 * (a + b);
        const fm = f(mid);
        if (fa * fm <= 0) b = mid;
        else {
          a = mid;
          fa = fm;
        }
      }
      out.push(0.5 * (a + b));
    }
    prevS = s;
    prev = cur;
  }
  return out;
}

/**
 * Best and worst P/L at the first expiry. A side is unlimited when the position still has net
 * long (profit) or net short (loss) exposure to the underlying far above every strike.
 */
export function extremes(legs, m) {
  const t = firstExpiry(legs);
  const grid = priceGrid(legs, m, 2001);
  const strikes = legs.filter((l) => l.kind !== "stock").map((l) => l.strike);
  const probes = [0.0001, ...grid, ...strikes];
  const values = probes.map((s) => pnl(legs, s, t, m));
  const far = Math.max(...grid) * 4;
  const slope = (pnl(legs, far * 1.01, t, m) - pnl(legs, far, t, m)) / (far * 0.01);
  const exposure = slope / m.multiplier;
  return {
    maxProfit: exposure > 1e-6 ? Infinity : Math.max(...values),
    maxLoss: exposure < -1e-6 ? -Infinity : Math.min(...values),
  };
}

/**
 * Probability the position is profitable at the first expiry, with the underlying lognormal
 * at volatility `sigma` and risk-neutral drift. This is a model number, not a forecast.
 */
export function probabilityOfProfit(legs, m, sigma) {
  const t = firstExpiry(legs);
  const T = t / YEAR;
  if (!(T > 0) || !(sigma > 0)) return NaN;
  const below = (x) =>
    x <= 0
      ? 0
      : normCdf((Math.log(x / m.spot) - (m.r - m.q - 0.5 * sigma * sigma) * T) / (sigma * Math.sqrt(T)));
  const cuts = [0, ...breakevens(legs, t, m), Infinity];
  let p = 0;
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i];
    const b = cuts[i + 1];
    const mid = Number.isFinite(b) ? 0.5 * (a + b) : Math.max(a * 1.5, m.spot * 3);
    if (pnl(legs, mid || 1e-4, t, m) > 0) p += (Number.isFinite(b) ? below(b) : 1) - below(a);
  }
  return p;
}

/** Position Greeks in dollars per move, summed over legs (stock has delta 1). */
export function netGreeks(legs, m, elapsed = 0) {
  const net = { delta: 0, gamma: 0, vega: 0, theta: 0, rho: 0 };
  for (const leg of legs) {
    const scale = leg.qty * m.multiplier;
    if (leg.kind === "stock") {
      net.delta += scale;
      continue;
    }
    const T = Math.max(leg.days - elapsed, 0) / YEAR;
    const g = greeks(leg.kind, m.spot, leg.strike, T, m.r, leg.iv, m.q);
    for (const k of Object.keys(net)) net[k] += scale * g[k];
  }
  return net;
}

/** Strike nearest to x on the usual listing increments. */
export function roundStrike(x) {
  const step = x < 25 ? 0.5 : x < 200 ? 1 : x < 1000 ? 5 : 10;
  return Math.round(x / step) * step;
}

/** Common strategies around the current spot. Each returns a fresh leg list. */
export const PRESETS = {
  "Long call": (s, d, v) => [{ kind: "call", qty: 1, strike: roundStrike(s), days: d, iv: v }],
  "Long put": (s, d, v) => [{ kind: "put", qty: 1, strike: roundStrike(s), days: d, iv: v }],
  "Covered call": (s, d, v) => [
    { kind: "stock", qty: 1, strike: 0, days: 0, iv: 0 },
    { kind: "call", qty: -1, strike: roundStrike(s * 1.05), days: d, iv: v },
  ],
  "Protective put": (s, d, v) => [
    { kind: "stock", qty: 1, strike: 0, days: 0, iv: 0 },
    { kind: "put", qty: 1, strike: roundStrike(s * 0.95), days: d, iv: v },
  ],
  Collar: (s, d, v) => [
    { kind: "stock", qty: 1, strike: 0, days: 0, iv: 0 },
    { kind: "put", qty: 1, strike: roundStrike(s * 0.95), days: d, iv: v },
    { kind: "call", qty: -1, strike: roundStrike(s * 1.05), days: d, iv: v },
  ],
  "Bull call spread": (s, d, v) => [
    { kind: "call", qty: 1, strike: roundStrike(s), days: d, iv: v },
    { kind: "call", qty: -1, strike: roundStrike(s * 1.05), days: d, iv: v },
  ],
  "Bear put spread": (s, d, v) => [
    { kind: "put", qty: 1, strike: roundStrike(s), days: d, iv: v },
    { kind: "put", qty: -1, strike: roundStrike(s * 0.95), days: d, iv: v },
  ],
  Straddle: (s, d, v) => [
    { kind: "call", qty: 1, strike: roundStrike(s), days: d, iv: v },
    { kind: "put", qty: 1, strike: roundStrike(s), days: d, iv: v },
  ],
  Strangle: (s, d, v) => [
    { kind: "call", qty: 1, strike: roundStrike(s * 1.05), days: d, iv: v },
    { kind: "put", qty: 1, strike: roundStrike(s * 0.95), days: d, iv: v },
  ],
  "Iron condor": (s, d, v) => [
    { kind: "put", qty: 1, strike: roundStrike(s * 0.9), days: d, iv: v },
    { kind: "put", qty: -1, strike: roundStrike(s * 0.95), days: d, iv: v },
    { kind: "call", qty: -1, strike: roundStrike(s * 1.05), days: d, iv: v },
    { kind: "call", qty: 1, strike: roundStrike(s * 1.1), days: d, iv: v },
  ],
  "Call butterfly": (s, d, v) => [
    { kind: "call", qty: 1, strike: roundStrike(s * 0.95), days: d, iv: v },
    { kind: "call", qty: -2, strike: roundStrike(s), days: d, iv: v },
    { kind: "call", qty: 1, strike: roundStrike(s * 1.05), days: d, iv: v },
  ],
  "Calendar spread": (s, d, v) => [
    { kind: "call", qty: -1, strike: roundStrike(s), days: d, iv: v },
    { kind: "call", qty: 1, strike: roundStrike(s), days: d * 2, iv: v },
  ],
};
