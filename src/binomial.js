// Cox-Ross-Rubinstein binomial tree. Prices American options (early exercise) and, with
// american=false, European ones, which is how the tests check it against Black-Scholes.

import { price } from "./bs.js";

export function binomial(type, S, K, T, r, sigma, q = 0, { steps = 500, american = true } = {}) {
  const payoff = (s) => (type === "call" ? Math.max(s - K, 0) : Math.max(K - s, 0));
  if (T <= 0 || sigma <= 0) return payoff(S);
  const dt = T / steps;
  const u = Math.exp(sigma * Math.sqrt(dt));
  const d = 1 / u;
  const p = (Math.exp((r - q) * dt) - d) / (u - d);
  if (!(p > 0 && p < 1)) throw new RangeError("too few steps for these inputs: raise steps");
  const disc = Math.exp(-r * dt);
  // Node values at expiry, lowest price first: S * u^j * d^(steps - j).
  const v = new Float64Array(steps + 1);
  for (let j = 0; j <= steps; j++) v[j] = payoff(S * u ** (2 * j - steps));
  for (let i = steps - 1; i >= 0; i--) {
    for (let j = 0; j <= i; j++) {
      const hold = disc * (p * v[j + 1] + (1 - p) * v[j]);
      v[j] = american ? Math.max(hold, payoff(S * u ** (2 * j - i))) : hold;
    }
  }
  return v[0];
}

/**
 * American price with the control-variate correction (Hull, "Options, Futures and Other
 * Derivatives"): the same tree prices the European option, and its known error against
 * Black-Scholes is removed from the American value. Cuts the tree error by an order of
 * magnitude, and an American option never shows below its European twin.
 */
export function americanPrice(type, S, K, T, r, sigma, q = 0, steps = 500) {
  const european = price(type, S, K, T, r, sigma, q);
  if (T <= 0 || sigma <= 0) return european;
  const amer = binomial(type, S, K, T, r, sigma, q, { steps });
  const euroTree = binomial(type, S, K, T, r, sigma, q, { steps, american: false });
  return Math.max(amer + (european - euroTree), european);
}
