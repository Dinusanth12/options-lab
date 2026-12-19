// Page wiring. All maths lives in bs.js, binomial.js and strategy.js (tested); this file only
// reads inputs, calls them and writes results. State rides in the URL hash so a link reopens
// the exact strategy.

import { greeks, impliedVol, price } from "./bs.js";
import { americanPrice } from "./binomial.js";
import { drawPayoff, money } from "./chart.js";
import {
  PRESETS,
  breakevens,
  entryPrice,
  extremes,
  firstExpiry,
  netCost,
  netGreeks,
  pnl,
  probabilityOfProfit,
  viewGrid,
} from "./strategy.js";

const $ = (sel, root = document) => root.querySelector(sel);
const num = (input) => parseFloat(input.value);

const DEFAULT = {
  m: { spot: 100, r: 0.04, q: 0, multiplier: 100 },
  preset: "Iron condor",
  legs: PRESETS["Iron condor"](100, 30, 0.25),
  day: 0,
};

let state = load();

function load() {
  try {
    const raw = decodeURIComponent(location.hash.replace(/^#s=/, ""));
    if (raw) {
      const s = JSON.parse(raw);
      if (s.m && Array.isArray(s.legs)) return { ...DEFAULT, ...s };
    }
  } catch {
    /* a hand-edited or truncated link falls back to the default strategy */
  }
  return structuredClone(DEFAULT);
}

function save() {
  history.replaceState(null, "", `#s=${encodeURIComponent(JSON.stringify(state))}`);
}

// ---------- strategy tab ----------

function renderMarket() {
  $("#spot").value = state.m.spot;
  $("#rate").value = +(state.m.r * 100).toFixed(4);
  $("#div").value = +(state.m.q * 100).toFixed(4);
  $("#mult").value = state.m.multiplier;
  $("#preset").value = state.preset || "";
}

function legRow(leg, i) {
  const stock = leg.kind === "stock";
  const model = entryPrice({ ...leg, premium: undefined }, state.m);
  return `<tr data-i="${i}">
    <td><select data-f="side" aria-label="Buy or sell">
      <option value="1"${leg.qty > 0 ? " selected" : ""}>Buy</option>
      <option value="-1"${leg.qty < 0 ? " selected" : ""}>Sell</option></select></td>
    <td><input data-f="qty" type="number" min="1" step="1" value="${Math.abs(leg.qty)}" aria-label="Quantity"></td>
    <td><select data-f="kind" aria-label="Instrument">
      ${["call", "put", "stock"].map((k) => `<option${leg.kind === k ? " selected" : ""}>${k}</option>`).join("")}
      </select></td>
    <td><input data-f="strike" type="number" step="0.5" value="${stock ? "" : leg.strike}"${stock ? " disabled" : ""} aria-label="Strike"></td>
    <td><input data-f="days" type="number" min="0" step="1" value="${stock ? "" : leg.days}"${stock ? " disabled" : ""} aria-label="Days to expiry"></td>
    <td><input data-f="iv" type="number" min="0" step="0.5" value="${stock ? "" : +(leg.iv * 100).toFixed(2)}"${stock ? " disabled" : ""} aria-label="Implied volatility percent"></td>
    <td><input data-f="premium" type="number" min="0" step="0.01" value="${leg.premium ?? ""}" placeholder="${model.toFixed(2)}" aria-label="Entry price per share"></td>
    <td><button data-f="remove" class="icon" aria-label="Remove leg">&times;</button></td>
  </tr>`;
}

function renderLegs() {
  $("#legs tbody").innerHTML = state.legs.map(legRow).join("");
  refreshPlaceholders();
}

function refreshPlaceholders() {
  document.querySelectorAll("#legs tbody tr").forEach((row) => {
    const leg = state.legs[+row.dataset.i];
    if (!leg) return;
    const model = entryPrice({ ...leg, premium: undefined }, state.m);
    $('[data-f="premium"]', row).placeholder = Number.isFinite(model) ? model.toFixed(2) : "";
  });
}

function readLegInput(target) {
  const row = target.closest("tr");
  const leg = state.legs[+row.dataset.i];
  const f = target.dataset.f;
  const v = parseFloat(target.value);
  if (f === "side") leg.qty = Math.abs(leg.qty) * +target.value;
  else if (f === "qty" && v > 0) leg.qty = Math.sign(leg.qty || 1) * v;
  else if (f === "kind") {
    leg.kind = target.value;
    if (leg.kind !== "stock" && !(leg.strike > 0)) {
      Object.assign(leg, { strike: state.m.spot, days: 30, iv: 0.25 });
    }
    leg.premium = undefined;
    return true; // structure changed: rebuild the row
  } else if (f === "strike" && v > 0) leg.strike = v;
  else if (f === "days" && v >= 0) leg.days = v;
  else if (f === "iv" && v > 0) leg.iv = v / 100;
  else if (f === "premium") leg.premium = target.value === "" ? undefined : v;
  return false;
}

function avgIv(legs) {
  const opts = legs.filter((l) => l.kind !== "stock");
  const weight = opts.reduce((s, l) => s + Math.abs(l.qty), 0);
  return weight ? opts.reduce((s, l) => s + l.iv * Math.abs(l.qty), 0) / weight : NaN;
}

function fmtExtreme(v) {
  return Number.isFinite(v) ? money(v) : v > 0 ? "Unlimited" : "Unlimited loss";
}

function renderResults() {
  const { legs, m } = state;
  const valid = legs.length > 0 && legs.every((l) => l.kind === "stock" || (l.strike > 0 && l.iv > 0));
  $("#results").hidden = !valid;
  $("#empty").hidden = valid;
  if (!valid) return save();

  const expiry = firstExpiry(legs);
  const slider = $("#day");
  slider.max = Math.max(expiry, 0);
  state.day = Math.min(state.day, expiry);
  slider.value = state.day;
  const dayName = state.day === 0 ? "Today" : `Day ${state.day}`;
  $("#day-label").textContent = state.day === 0 ? "today" : `in ${state.day} days`;

  const cost = netCost(legs, m);
  const { maxProfit, maxLoss } = extremes(legs, m);
  const be = breakevens(legs, expiry, m);
  const pop = probabilityOfProfit(legs, m, avgIv(legs));
  const g = netGreeks(legs, m, state.day);

  $("#cost").textContent = `${money(Math.abs(cost), 2)} ${cost >= 0 ? "debit" : "credit"}`;
  $("#maxp").textContent = fmtExtreme(maxProfit);
  $("#maxl").textContent = fmtExtreme(maxLoss);
  $("#be").textContent = be.length ? be.map((b) => b.toFixed(2)).join(", ") : "none";
  $("#pop").textContent = Number.isFinite(pop) ? `${(pop * 100).toFixed(1)}%` : "n/a";
  $("#g-delta").textContent = g.delta.toFixed(1);
  $("#g-gamma").textContent = g.gamma.toFixed(2);
  $("#g-theta").textContent = money(g.theta, 2);
  $("#g-vega").textContent = money(g.vega, 2);

  const xs = viewGrid(legs, m);
  const series = [{ name: "At expiry", cls: "s1", ys: xs.map((s) => pnl(legs, s, expiry, m)) }];
  if (expiry > 0 && state.day < expiry) {
    series.push({ name: dayName, cls: "s2", dash: true, ys: xs.map((s) => pnl(legs, s, state.day, m)) });
  }
  drawPayoff($("#chart"), { xs, series, spot: m.spot, marks: be });
  $("#legend").innerHTML = series
    .map((s) => `<span><i class="swatch ${s.cls}${s.dash ? " dash" : ""}"></i>${s.name}</span>`)
    .join("");
  renderTable(series, xs);
  save();
}

function renderTable(series, xs) {
  const step = Math.max(Math.floor(xs.length / 20), 1);
  const rows = [];
  for (let i = 0; i < xs.length; i += step) {
    rows.push(`<tr><td>${xs[i].toFixed(2)}</td>${series.map((s) => `<td>${money(s.ys[i])}</td>`).join("")}</tr>`);
  }
  $("#table").innerHTML =
    `<table><thead><tr><th>Price</th>${series.map((s) => `<th>${s.name}</th>`).join("")}</tr></thead>` +
    `<tbody>${rows.join("")}</tbody></table>`;
}

function wireStrategy() {
  const preset = $("#preset");
  preset.innerHTML =
    `<option value="">Custom</option>` + Object.keys(PRESETS).map((p) => `<option>${p}</option>`).join("");
  preset.addEventListener("change", () => {
    if (!preset.value) return;
    state.preset = preset.value;
    const ivs = avgIv(state.legs);
    state.legs = PRESETS[preset.value](state.m.spot, firstExpiry(state.legs) || 30, ivs > 0 ? ivs : 0.25);
    state.day = 0;
    renderLegs();
    renderResults();
  });

  const market = () => {
    const spot = num($("#spot"));
    if (spot > 0) state.m.spot = spot;
    if (Number.isFinite(num($("#rate")))) state.m.r = num($("#rate")) / 100;
    if (Number.isFinite(num($("#div")))) state.m.q = num($("#div")) / 100;
    if (num($("#mult")) > 0) state.m.multiplier = num($("#mult"));
    refreshPlaceholders();
    renderResults();
  };
  for (const id of ["#spot", "#rate", "#div", "#mult"]) $(id).addEventListener("input", market);

  $("#legs").addEventListener("input", (ev) => {
    if (!ev.target.dataset.f) return;
    state.preset = "";
    $("#preset").value = "";
    if (readLegInput(ev.target)) renderLegs();
    else refreshPlaceholders();
    renderResults();
  });
  $("#legs").addEventListener("click", (ev) => {
    if (ev.target.dataset.f !== "remove") return;
    state.legs.splice(+ev.target.closest("tr").dataset.i, 1);
    state.preset = "";
    $("#preset").value = "";
    renderLegs();
    renderResults();
  });
  $("#add").addEventListener("click", () => {
    state.legs.push({ kind: "call", qty: 1, strike: state.m.spot, days: firstExpiry(state.legs) || 30, iv: 0.25 });
    state.preset = "";
    $("#preset").value = "";
    renderLegs();
    renderResults();
  });
  $("#day").addEventListener("input", (ev) => {
    state.day = +ev.target.value;
    renderResults();
  });
  $("#toggle-table").addEventListener("click", (ev) => {
    const table = $("#table");
    table.hidden = !table.hidden;
    ev.target.textContent = table.hidden ? "Show as table" : "Hide table";
  });
  let pending;
  window.addEventListener("resize", () => {
    clearTimeout(pending);
    pending = setTimeout(renderResults, 120);
  });
}

// ---------- single option tab ----------

function single() {
  const S = num($("#o-spot"));
  const K = num($("#o-strike"));
  const T = num($("#o-days")) / 365;
  const r = num($("#o-rate")) / 100;
  const q = num($("#o-div")) / 100;
  const v = num($("#o-vol")) / 100;
  const out = $("#o-out");
  if (!(S > 0 && K > 0 && T >= 0 && v > 0 && Number.isFinite(r) && Number.isFinite(q))) {
    out.innerHTML = `<p class="muted">Fill every field with a positive number.</p>`;
    return;
  }
  const rows = [
    ["Price (European)", (g) => g.price.toFixed(4)],
    ["Price (American)", (g, t) => americanPrice(t, S, K, T, r, v, q).toFixed(4)],
    ["Delta", (g) => g.delta.toFixed(4)],
    ["Gamma", (g) => g.gamma.toFixed(4)],
    ["Theta per day", (g) => g.theta.toFixed(4)],
    ["Vega per 1 vol point", (g) => g.vega.toFixed(4)],
    ["Rho per 1% rate", (g) => g.rho.toFixed(4)],
  ];
  const gc = greeks("call", S, K, T, r, v, q);
  const gp = greeks("put", S, K, T, r, v, q);
  out.innerHTML =
    `<table><thead><tr><th></th><th>Call</th><th>Put</th></tr></thead><tbody>` +
    rows.map(([name, f]) => `<tr><td>${name}</td><td>${f(gc, "call")}</td><td>${f(gp, "put")}</td></tr>`).join("") +
    `</tbody></table>`;
}

// ---------- implied vol tab ----------

function solveIv() {
  const type = $("#iv-type").value;
  const px = num($("#iv-price"));
  const S = num($("#iv-spot"));
  const K = num($("#iv-strike"));
  const T = num($("#iv-days")) / 365;
  const r = num($("#iv-rate")) / 100;
  const q = num($("#iv-div")) / 100;
  const out = $("#iv-out");
  const iv = impliedVol(type, px, S, K, T, r, q);
  if (!Number.isFinite(iv)) {
    out.innerHTML =
      `<p class="hero">No solution</p><p class="muted">The price is outside what any volatility ` +
      `can produce for these inputs: below intrinsic value, above the ceiling, or the option has expired.</p>`;
    return;
  }
  const check = price(type, S, K, T, r, iv, q);
  out.innerHTML =
    `<p class="hero">${(iv * 100).toFixed(2)}%</p>` +
    `<p class="muted">Repricing at that volatility gives ${check.toFixed(4)}, matching the ${px.toFixed(4)} entered.</p>`;
}

// ---------- tabs ----------

function wireTabs() {
  const tabs = document.querySelectorAll('[role="tab"]');
  const open = (tab) => {
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute("aria-selected", on);
      $(`#${t.getAttribute("aria-controls")}`).hidden = !on;
    });
    if (tab.id === "tab-strategy") renderResults();
  };
  tabs.forEach((t) => t.addEventListener("click", () => open(t)));
}

wireTabs();
wireStrategy();
renderMarket();
renderLegs();
renderResults();
for (const input of document.querySelectorAll("#single input")) input.addEventListener("input", single);
for (const input of document.querySelectorAll("#iv input, #iv select")) input.addEventListener("input", solveIv);
single();
solveIv();
