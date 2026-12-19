# options-lab

[![ci](https://github.com/Dinusanth12/options-lab/actions/workflows/ci.yml/badge.svg)](https://github.com/Dinusanth12/options-lab/actions/workflows/ci.yml)

Price options, read the Greeks, solve implied volatility and see what a strategy pays at any
price. It is one web page with plain JavaScript: no build step, no dependencies, nothing leaves
your browser.

**Open it:** https://dinusanth12.github.io/options-lab/

## What it does

**Strategy builder.** Pick one of 12 common strategies (spreads, straddles, iron condor,
butterfly, collar, calendar) or build your own from calls, puts and stock. For each one you get:

- the profit and loss at expiry, plus a dashed second curve you can slide to any day before it
- the cost to open, max profit and max loss (shown as unlimited when it really is)
- breakevens, found by bisection to the cent
- the chance of profit under a lognormal model at the legs' implied volatility
- net delta, gamma, theta and vega for the whole position

Type in what you actually paid for a leg, or leave it blank and the model price is used. The
whole setup lives in the page link, so a link reopens the exact strategy.

**One option.** European price and every Greek for a call and a put side by side, plus the
American price from a binomial tree.

**Implied vol.** Enter a market price and get the volatility that reproduces it. A price no
volatility can produce (below intrinsic value, above the ceiling) says so instead of returning a
number that looks plausible.

## The maths

| Piece | Method |
|---|---|
| European prices and Greeks | Black-Scholes-Merton with a continuous dividend yield |
| Normal CDF | Hart's double-precision algorithm (West, 2005), good to about 1e-15 |
| American prices | Cox-Ross-Rubinstein tree, 500 steps, with the control-variate correction |
| Implied volatility | Newton steps on vega inside a bisection bracket, so it always converges |
| Breakevens | Sign changes on a 2,001-point grid, refined by bisection |
| Chance of profit | Lognormal terminal price at the risk-neutral drift, summed over the profitable price ranges |

Units follow trading screens: theta per calendar day, vega per volatility point, rho per 1% rate.

## Tests

```
npm test
```

Node's built-in test runner, 23 tests. The pricer is checked against the worked examples in
Hull's *Options, Futures and Other Derivatives* (prices, all five Greeks, the 5-step American
put tree), every Greek against a finite difference of the price, put-call parity, implied
volatility round trips across strikes and maturities, and the strategy maths against spreads
whose answers can be worked out by hand.

## Run it locally

ES modules need a web server rather than a file path:

```
python -m http.server 8000
```

then open http://localhost:8000.

## Layout

```
index.html, style.css   the page
src/bs.js               Black-Scholes-Merton, Greeks, implied volatility
src/binomial.js         binomial tree and American pricing
src/strategy.js         multi-leg payoff, breakevens, extremes, chance of profit, net Greeks
src/chart.js            SVG payoff chart with a hover crosshair
src/app.js              page wiring only
test/                   node:test suites
```

Model numbers for learning and planning, not trading advice.

## License

MIT
