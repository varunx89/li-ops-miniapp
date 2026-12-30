const SVG_NS = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

/**
 * Circular progress ring for submitted / target_n.
 */
export function buildProgressRing(value, total, size = 84) {
  const safeTotal = Math.max(1, Number(total) || 1);
  const safeVal = Math.max(0, Math.min(safeTotal, Number(value) || 0));
  const pct = safeVal / safeTotal;
  const stroke = 8;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - pct);

  const svg = svgEl("svg", {
    width: size,
    height: size,
    viewBox: `0 0 ${size} ${size}`,
    role: "img",
    "aria-label": `${safeVal} of ${safeTotal} submitted`,
  });

  svg.appendChild(svgEl("circle", {
    cx: size / 2,
    cy: size / 2,
    r,
    fill: "none",
    stroke: "var(--sep)",
    "stroke-width": stroke,
  }));

  svg.appendChild(svgEl("circle", {
    cx: size / 2,
    cy: size / 2,
    r,
    fill: "none",
    stroke: pct >= 1 ? "var(--ok)" : "var(--btn)",
    "stroke-width": stroke,
    "stroke-linecap": "round",
    "stroke-dasharray": c.toFixed(2),
    "stroke-dashoffset": offset.toFixed(2),
    transform: `rotate(-90 ${size / 2} ${size / 2})`,
  }));

  const label = svgEl("text", {
    x: size / 2,
    y: size / 2 + 1,
    "text-anchor": "middle",
    "dominant-baseline": "middle",
    fill: "var(--text)",
    "font-size": 18,
    "font-weight": 700,
  });
  label.textContent = `${safeVal}/${Number(total) || 0}`;
  svg.appendChild(label);
  return svg;
}

/**
 * Compact split donut ring for MASTER vs TAILORED resume usage.
 */
export function buildSplitRing(masterCount, tailoredCount, size = 76) {
  const m = Math.max(0, Number(masterCount) || 0);
  const t = Math.max(0, Number(tailoredCount) || 0);
  const total = m + t;
  const stroke = 10;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;

  const svg = svgEl("svg", {
    width: size,
    height: size,
    viewBox: `0 0 ${size} ${size}`,
    role: "img",
    "aria-label": `Master ${m}, Tailored ${t}`,
  });

  svg.appendChild(svgEl("circle", {
    cx: size / 2,
    cy: size / 2,
    r,
    fill: "none",
    stroke: total === 0 ? "var(--sep)" : "var(--btn)",
    "stroke-width": stroke,
  }));

  if (total > 0 && t > 0) {
    const tDash = (t / total) * c;
    svg.appendChild(svgEl("circle", {
      cx: size / 2,
      cy: size / 2,
      r,
      fill: "none",
      stroke: "var(--ok)",
      "stroke-width": stroke,
      "stroke-dasharray": `${tDash.toFixed(2)} ${c.toFixed(2)}`,
      transform: `rotate(-90 ${size / 2} ${size / 2})`,
    }));
  }

  const label = svgEl("text", {
    x: size / 2,
    y: size / 2 + 1,
    "text-anchor": "middle",
    "dominant-baseline": "middle",
    fill: "var(--text)",
    "font-size": 14,
    "font-weight": 700,
  });
  label.textContent = String(total);
  svg.appendChild(label);
  return svg;
}

/**
 * Daily trend inline SVG sparkline with area fill.
 */
export function buildSparkline(points, width = 280, height = 64) {
  const safe = Array.isArray(points) && points.length ? points : [{ label: "Today", count: 0 }];
  const maxVal = Math.max(1, ...safe.map((p) => Number(p.count) || 0));
  const padX = 8;
  const padY = 8;
  const w = width - padX * 2;
  const h = height - padY * 2;

  const coords = safe.map((p, idx) => {
    const x = safe.length === 1 ? width / 2 : padX + (idx / (safe.length - 1)) * w;
    const y = padY + h - ((Number(p.count) || 0) / maxVal) * h;
    return [x, y, Number(p.count) || 0];
  });

  const svg = svgEl("svg", {
    width: "100%",
    height,
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: "none",
    role: "img",
    "aria-label": "Daily confirmed applications trend",
  });

  if (coords.length > 1) {
    const linePath = coords.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
    const areaPath = `${linePath} L${coords[coords.length - 1][0].toFixed(1)},${(height - padY).toFixed(1)} L${coords[0][0].toFixed(1)},${(height - padY).toFixed(1)} Z`;
    svg.appendChild(svgEl("path", {
      d: areaPath,
      fill: "var(--btn)",
      "fill-opacity": "0.14",
    }));
    svg.appendChild(svgEl("path", {
      d: linePath,
      fill: "none",
      stroke: "var(--btn)",
      "stroke-width": 2.2,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
    }));
  }

  for (const [x, y] of coords) {
    svg.appendChild(svgEl("circle", {
      cx: x.toFixed(1),
      cy: y.toFixed(1),
      r: 3,
      fill: "var(--btn)",
    }));
  }

  return svg;
}
