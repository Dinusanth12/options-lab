// Black-Scholes-Merton pricing, Greeks and implied volatility for European options.
// Inputs everywhere: S spot, K strike, T years, r and q as decimals (0.05 = 5%), sigma decimal.

const SQRT_2PI = Math.sqrt(2 * Math.PI);

/** Standard normal density. */
export function normPdf(x) {
  return Math.exp(-0.5 * x * x) / SQRT_2PI;
}

/**
 * Standard normal CDF to double precision (Hart 1968, as given by West 2005,
 * "Better approximations to cumulative normal functions").
 */
export function normCdf(x) {
  const z = Math.abs(x);
  let c = 0;
  if (z <= 37) {
    const e = Math.exp(-0.5 * z * z);
    if (z < 7.07106781186547) {
      let n = 3.52624965998911e-2 * z + 0.700383064443688;
      n = n * z + 6.37396220353165;
      n = n * z + 33.912866078383;
      n = n * z + 112.079291497871;
      n = n * z + 221.213596169931;
      n = n * z + 220.206867912376;
      let d = 8.83883476483184e-2 * z + 1.75566716318264;
      d = d * z + 16.064177579207;
      d = d * z + 86.7807322029461;
      d = d * z + 296.564248779674;
      d = d * z + 637.333633378831;
      d = d * z + 793.826512519948;
      d = d * z + 440.413735824752;
      c = (e * n) / d;
    } else {
      let b = z + 0.65;
      b = z + 4 / b;
      b = z + 3 / b;
      b = z + 2 / b;
      b = z + 1 / b;
      c = e / b / 2.506628274631;
    }
  }
  return x > 0 ? 1 - c : c;
}

function d1d2(S, K, T, r, q, sigma) {
  const v = sigma * Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + 0.5 * sigma * sigma) * T) / v;
  return [d1, d1 - v];
}

/** Value with no time or no volatility left: discounted intrinsic value of the forward. */
function degenerate(type, S, K, T, r, q) {
  const fwd = S * Math.exp(-q * Math.max(T, 0));
  const pvK = K * Math.exp(-r * Math.max(T, 0));
  return type === "call" ? Math.max(fwd - pvK, 0) : Math.max(pvK - fwd, 0);
}

/** European option price. type is "call" or "put". */
export function price(type, S, K, T, r, sigma, q = 0) {
  if (T <= 0 || sigma <= 0) return degenerate(type, S, K, T, r, q);
  const [d1, d2] = d1d2(S, K, T, r, q, sigma);
  const dq = Math.exp(-q * T);
  const dr = Math.exp(-r * T);
  return type === "call"
    ? S * dq * normCdf(d1) - K * dr * normCdf(d2)
    : K * dr * normCdf(-d2) - S * dq * normCdf(-d1);
}

/**
 * All first-order Greeks plus gamma, in trader units:
 * vega and rho per 1 percentage point, theta per calendar day.
 */
export function greeks(type, S, K, T, r, sigma, q = 0) {
  const value = price(type, S, K, T, r, sigma, q);
  if (T <= 0 || sigma <= 0) {
    const itm = type === "call" ? S > K : S < K;
    const delta = itm ? (type === "call" ? 1 : -1) : 0;
    return { price: value, delta, gamma: 0, vega: 0, theta: 0, rho: 0 };
  }
  const [d1, d2] = d1d2(S, K, T, r, q, sigma);
  const dq = Math.exp(-q * T);
  const dr = Math.exp(-r * T);
  const sqT = Math.sqrt(T);
  const pdf = normPdf(d1);
  const gamma = (dq * pdf) / (S * sigma * sqT);
  const vega = S * dq * pdf * sqT;
  const decay = (-S * dq * pdf * sigma) / (2 * sqT);
  let delta, theta, rho;
  if (type === "call") {
    delta = dq * normCdf(d1);
    theta = decay - r * K * dr * normCdf(d2) + q * S * dq * normCdf(d1);
    rho = K * T * dr * normCdf(d2);
  } else {
    delta = -dq * normCdf(-d1);
    theta = decay + r * K * dr * normCdf(-d2) - q * S * dq * normCdf(-d1);
    rho = -K * T * dr * normCdf(-d2);
  }
  return { price: value, delta, gamma, vega: vega / 100, theta: theta / 365, rho: rho / 100 };
}

/** Lowest and highest arbitrage-free prices. */
export function priceBounds(type, S, K, T, r, q = 0) {
  const fwd = S * Math.exp(-q * T);
  const pvK = K * Math.exp(-r * T);
  return type === "call" ? [Math.max(fwd - pvK, 0), fwd] : [Math.max(pvK - fwd, 0), pvK];
}

/**
 * Implied volatility from a market price. Newton steps on vega, falling back to bisection
 * whenever a step leaves the bracket. Returns NaN when the price is outside the
 * no-arbitrage bounds, so a bad quote never shows up as a plausible number.
 */
export function impliedVol(type, marketPrice, S, K, T, r, q = 0, tol = 1e-8) {
  if (!(T > 0) || !(marketPrice > 0)) return NaN;
  const [lo, hi] = priceBounds(type, S, K, T, r, q);
  if (marketPrice <= lo || marketPrice >= hi) return NaN;
  let a = 1e-6;
  let b = 10;
  // Brenner-Subrahmanyam starting point, kept inside the bracket.
  let s = Math.min(Math.max(Math.sqrt((2 * Math.PI) / T) * (marketPrice / S), 0.05), 3);
  for (let i = 0; i < 100; i++) {
    const diff = price(type, S, K, T, r, s, q) - marketPrice;
    if (Math.abs(diff) < tol) return s;
    if (diff > 0) b = s;
    else a = s;
    const v = greeks(type, S, K, T, r, s, q).vega * 100;
    let next = v > 1e-12 ? s - diff / v : NaN;
    if (!(next > a && next < b)) next = 0.5 * (a + b);
    if (Math.abs(next - s) < 1e-12) return next;
    s = next;
  }
  return s;
}
