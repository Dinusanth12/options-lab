// Payoff chart: one price axis, one dollar axis, a line per series, crosshair tooltip on hover.
// Plain SVG, no library. Series colours come from CSS variables so dark mode is its own palette.

const NS = "http://www.w3.org/2000/svg";

function el(name, attrs = {}, parent) {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (parent) parent.appendChild(node);
  return node;
}

/** Round tick values: 1, 2 or 5 times a power of ten. */
export function niceTicks(lo, hi, count = 5) {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((f) => f * mag).find((s) => s >= raw);
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) {
    out.push(Math.abs(v) < step * 1e-9 ? 0 : v);
  }
  return out;
}

export const money = (v, digits = 0) =>
  (v < 0 ? "-$" : "$") +
  Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/**
 * Draw into `host` (a positioned element). spec = { xs, series: [{ name, ys, cls, dash }],
 * spot, marks: [x...] }. Returns nothing; call again to redraw.
 */
export function drawPayoff(host, spec) {
  host.textContent = "";
  const width = Math.max(host.clientWidth, 320);
  const height = Math.round(Math.min(Math.max(width * 0.5, 260), 420));
  const pad = { top: 16, right: 92, bottom: 34, left: 64 };
  const w = width - pad.left - pad.right;
  const h = height - pad.top - pad.bottom;
  const { xs, series } = spec;

  const allY = series.flatMap((s) => s.ys);
  let yLo = Math.min(0, ...allY);
  let yHi = Math.max(0, ...allY);
  const span = yHi - yLo || 1;
  yLo -= span * 0.08;
  yHi += span * 0.08;
  const xLo = xs[0];
  const xHi = xs[xs.length - 1];
  const X = (x) => pad.left + ((x - xLo) / (xHi - xLo)) * w;
  const Y = (y) => pad.top + (1 - (y - yLo) / (yHi - yLo)) * h;

  const svg = el("svg", {
    viewBox: `0 0 ${width} ${height}`,
    width: "100%",
    height,
    role: "img",
    "aria-label": "Profit and loss by underlying price",
  }, host);

  const grid = el("g", { class: "grid" }, svg);
  for (const t of niceTicks(yLo, yHi, 6)) {
    el("line", { x1: pad.left, x2: pad.left + w, y1: Y(t), y2: Y(t), class: t === 0 ? "zero" : "" }, grid);
    el("text", { x: pad.left - 8, y: Y(t) + 4, "text-anchor": "end", class: "tick" }, grid).textContent =
      money(t);
  }
  for (const t of niceTicks(xLo, xHi, Math.max(Math.floor(w / 90), 3))) {
    el("text", { x: X(t), y: pad.top + h + 22, "text-anchor": "middle", class: "tick" }, grid).textContent =
      t.toLocaleString("en-US", { maximumFractionDigits: 2 });
  }

  if (spec.spot >= xLo && spec.spot <= xHi) {
    el("line", { x1: X(spec.spot), x2: X(spec.spot), y1: pad.top, y2: pad.top + h, class: "spot" }, svg);
    el("text", { x: X(spec.spot) + 4, y: pad.top + 12, class: "tick" }, svg).textContent = "spot";
  }
  for (const b of spec.marks || []) {
    if (b >= xLo && b <= xHi) el("circle", { cx: X(b), cy: Y(0), r: 4, class: "mark" }, svg);
  }

  // Lines, then direct labels at the right edge, nudged apart if they would overlap.
  const ends = [];
  for (const s of series) {
    const d = s.ys.map((y, i) => `${i ? "L" : "M"}${X(xs[i]).toFixed(1)},${Y(y).toFixed(1)}`).join("");
    el("path", { d, class: `line ${s.cls}`, ...(s.dash ? { "stroke-dasharray": "6 4" } : {}) }, svg);
    ends.push({ y: Y(s.ys[s.ys.length - 1]), s });
  }
  ends.sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 14);
  for (const e of ends) {
    el("text", { x: pad.left + w + 8, y: e.y + 4, class: "direct" }, svg).textContent = e.s.name;
  }

  // Hover layer: a hit area the size of the plot, so the crosshair follows anywhere inside it.
  const cross = el("line", { y1: pad.top, y2: pad.top + h, class: "cross", visibility: "hidden" }, svg);
  const dots = series.map((s) => el("circle", { r: 4, class: `dot ${s.cls}`, visibility: "hidden" }, svg));
  const tip = document.createElement("div");
  tip.className = "tip";
  tip.hidden = true;
  host.appendChild(tip);
  const hit = el("rect", { x: pad.left, y: pad.top, width: w, height: h, class: "hit" }, svg);

  const show = (ev) => {
    const box = svg.getBoundingClientRect();
    const px = ((ev.clientX - box.left) / box.width) * width;
    const i = Math.round(((px - pad.left) / w) * (xs.length - 1));
    if (i < 0 || i >= xs.length) return hide();
    const x = X(xs[i]);
    cross.setAttribute("x1", x);
    cross.setAttribute("x2", x);
    cross.setAttribute("visibility", "visible");
    series.forEach((s, k) => {
      dots[k].setAttribute("cx", x);
      dots[k].setAttribute("cy", Y(s.ys[i]));
      dots[k].setAttribute("visibility", "visible");
    });
    tip.innerHTML =
      `<b>Price ${xs[i].toFixed(2)}</b>` +
      series
        .map((s) => `<span><i class="swatch ${s.cls}${s.dash ? " dash" : ""}"></i>${s.name} ${money(s.ys[i])}</span>`)
        .join("");
    tip.hidden = false;
    const left = (x / width) * box.width;
    tip.style.left = `${Math.min(Math.max(left - tip.offsetWidth / 2, 0), box.width - tip.offsetWidth)}px`;
  };
  const hide = () => {
    cross.setAttribute("visibility", "hidden");
    dots.forEach((d) => d.setAttribute("visibility", "hidden"));
    tip.hidden = true;
  };
  hit.addEventListener("pointermove", show);
  hit.addEventListener("pointerdown", show);
  hit.addEventListener("pointerleave", hide);
}
