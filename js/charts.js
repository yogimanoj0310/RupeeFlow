/**
 * Dashboard & Reports SVG/CSS charts and count-up animations.
 */
import { DAY, esc, getCategoryMeta, inr, reducedMotion } from './state.js';

/** Smooth cubic ease-out number counter honoring prefers-reduced-motion. */
export function count(el, to, fmt = inr, ms = 900) {
  if (!el) return;
  if (reducedMotion()) {
    el.textContent = fmt(to);
    return;
  }
  const t0 = performance.now();
  (function frame(t) {
    const p = Math.min(1, (t - t0) / ms);
    const eased = 1 - Math.pow(1 - p, 3);
    el.textContent = fmt(to * eased);
    if (p < 1) requestAnimationFrame(frame);
  })(t0);
}

function buildPath(values, W, H, maxVal) {
  if (values.length <= 1) {
    const y = H - 4 - ((values[0] || 0) / maxVal) * (H - 12);
    return [[0, y], [W, y]];
  }
  const step = W / (values.length - 1);
  return values.map((y, i) => [i * step, H - 4 - (y / maxVal) * (H - 12)]);
}

function smooth(points) {
  return points
    .map((q, i) =>
      i
        ? `C${(points[i - 1][0] + q[0]) / 2} ${points[i - 1][1]} ${(points[i - 1][0] + q[0]) / 2} ${q[1]} ${q[0]} ${q[1]}`
        : `M${q[0]} ${q[1]}`
    )
    .join('');
}

export function renderCategoryBars(barsEl, items, categories) {
  const byCat = {};
  items.forEach((x) => {
    byCat[x.cat] = (byCat[x.cat] || 0) + x.amt;
  });
  const mx = Math.max(1, ...Object.values(byCat));
  const list = categories.slice(0, 8);

  barsEl.innerHTML = list
    .map((c) => {
      const meta = getCategoryMeta(c.name);
      const val = byCat[c.name] || 0;
      const pct = (val / mx) * 100;
      return `<div data-h="${pct}" style="background:${meta.displayColor};--bar-color:${meta.displayColor}" title="${esc(c.name)} ${inr(val)}"><span>${esc(c.name.slice(0, 4))}</span></div>`;
    })
    .join('');

  requestAnimationFrame(() =>
    requestAnimationFrame(() =>
      barsEl.querySelectorAll('div').forEach((bar) => {
        bar.style.height = Math.max(4, Number(bar.dataset.h) * 1.3) + 'px';
      })
    )
  );
}

export function renderBudgetGauge(arcEl, pctEl, leftEl, budEl, total, budget, configuredBudget = budget) {
  const bud = Math.max(1, budget);
  const pc = Math.min(100, (total / bud) * 100);
  arcEl.style.stroke = total > bud ? 'var(--red)' : pc > 80 ? 'var(--amber-gauge)' : 'var(--blue)';
  setTimeout(() => {
    arcEl.style.strokeDashoffset = 100 - pc;
  }, reducedMotion() ? 0 : 50);

  count(pctEl, (total / bud) * 100, (v) => Math.round(v) + '%');
  leftEl.textContent = total > bud ? inr(total - bud) + ' over' : inr(bud - total) + ' left';
  budEl.value = configuredBudget;
}

/** Build daily spend array across the active range bounds (capped at 45 buckets for clean curve). */
export function renderDailyLine(svgEl, todayEl, peakEl, items, bounds) {
  const spanDays = Math.min(45, Math.max(2, bounds.days));
  const startDay = new Date(bounds.endMs);
  startDay.setHours(0, 0, 0, 0);
  const endMidnight = +startDay;
  const firstMidnight = endMidnight - (spanDays - 1) * DAY;

  const days = [...Array(spanDays)].map((_, i) =>
    items
      .filter((x) => x.t >= firstMidnight + i * DAY && x.t < firstMidnight + (i + 1) * DAY)
      .reduce((s, x) => s + x.amt, 0)
  );
  const dm = Math.max(1, ...days);
  const d = smooth(buildPath(days, 300, 90, dm));
  svgEl.innerHTML = `<path d="${d}L300 90L0 90Z" fill="var(--blue)" opacity=".14" class="fade"/><path d="${d}" fill="none" stroke="var(--blue)" stroke-width="2.5" stroke-linecap="round" vector-effect="non-scaling-stroke" class="draw" style="--l:900" pathLength="900"/>`;
  count(todayEl, days[days.length - 1] || 0);
  peakEl.textContent = `Latest day. Peak: ${inr(dm)}`;
  return days;
}

export function renderCumulativeArea(svgEl, remEl, rm2El, days, total, budget, savedMonth) {
  const bud = Math.max(1, budget);
  const cum = [];
  days.reduce((a, v, i) => (cum[i] = a + v), 0);
  const rem = Math.max(0, bud - total);
  count(remEl, rem);
  rm2El.textContent = `${Math.round((rem / bud) * 100)}% of ${inr(bud)} budget · Saved this month: ${inr(savedMonth)}`;
  const lastCum = cum[cum.length - 1] || 0;
  const e = smooth(buildPath(cum, 300, 80, Math.max(1, lastCum)));
  svgEl.innerHTML = `<defs><linearGradient id="spend-area-gradient" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--blue-card-area)" stop-opacity=".14"/><stop offset="100%" stop-color="var(--blue-card-area)" stop-opacity=".01"/></linearGradient></defs><path d="${e}L300 80L0 80Z" fill="url(#spend-area-gradient)" class="fade"/><path d="${e}" fill="none" stroke="var(--blue-card-area)" stroke-width="2.5" vector-effect="non-scaling-stroke" class="draw" style="--l:900" pathLength="900"/>`;
}

/** Reports: 6-month comparison (Spend vs Income). */
export function renderMonthlyComparison(svgEl, items, incomes) {
  const now = new Date();
  const months = [...Array(6)].map((_, idx) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (5 - idx), 1);
    const start = d.getTime();
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59, 999).getTime();
    const spent = items.filter((x) => x.t >= start && x.t <= end).reduce((s, x) => s + x.amt, 0);
    const inc = incomes.filter((x) => x.t >= start && x.t <= end).reduce((s, x) => s + x.amt, 0);
    return {
      label: d.toLocaleDateString('en-IN', { month: 'short' }),
      spent,
      inc
    };
  });

  const maxVal = Math.max(1, ...months.flatMap((m) => [m.spent, m.inc]));
  const W = 420;
  const H = 160;
  const padB = 24;
  const chartH = H - padB - 10;
  const groupW = W / months.length;

  svgEl.innerHTML = months
    .map((m, i) => {
      const x0 = i * groupW + groupW * 0.18;
      const barW = groupW * 0.28;
      const sH = Math.max(2, (m.spent / maxVal) * chartH);
      const iH = Math.max(2, (m.inc / maxVal) * chartH);
      const sY = H - padB - sH;
      const iY = H - padB - iH;
      return `
        <g>
          <rect x="${x0}" y="${sY}" width="${barW}" height="${sH}" rx="4" fill="var(--blue)"><title>${esc(m.label)} Spent: ${inr(m.spent)}</title></rect>
          <rect x="${x0 + barW + 4}" y="${iY}" width="${barW}" height="${iH}" rx="4" fill="var(--green)"><title>${esc(m.label)} Income: ${inr(m.inc)}</title></rect>
          <text x="${x0 + barW + 2}" y="${H - 6}" text-anchor="middle" fill="var(--mute)" font-size="11">${esc(m.label)}</text>
        </g>`;
    })
    .join('');
}

/** Reports: Category share donut SVG + accessible legend. */
export function renderCategoryDonut(svgEl, legendEl, items) {
  const byCat = {};
  let total = 0;
  items.forEach((x) => {
    byCat[x.cat] = (byCat[x.cat] || 0) + x.amt;
    total += x.amt;
  });

  const entries = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  if (!entries.length || total <= 0) {
    svgEl.innerHTML = `<circle cx="70" cy="70" r="50" fill="none" stroke="var(--line)" stroke-width="18"/><text x="70" y="74" text-anchor="middle" fill="var(--mute)" font-size="12">No data</text>`;
    legendEl.innerHTML = '<p class="mute">No expenses in this period.</p>';
    return;
  }

  const R = 50;
  const C = 2 * Math.PI * R;
  let offset = 0;

  const circles = entries
    .map(([name, val]) => {
      const meta = getCategoryMeta(name);
      const frac = val / total;
      const len = frac * C;
      const seg = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${meta.displayColor}" stroke-width="18" stroke-dasharray="${len} ${C}" stroke-dashoffset="${-offset}" transform="rotate(-90 70 70)"><title>${esc(name)}: ${inr(val)} (${Math.round(frac * 100)}%)</title></circle>`;
      offset += len;
      return seg;
    })
    .join('');

  svgEl.innerHTML = `
    <circle cx="70" cy="70" r="${R}" fill="none" stroke="var(--line)" stroke-width="18"/>
    ${circles}
    <text x="70" y="67" text-anchor="middle" fill="var(--ink)" font-size="13" font-weight="700">${inr(total)}</text>
    <text x="70" y="83" text-anchor="middle" fill="var(--mute)" font-size="10">Total</text>
  `;

  legendEl.innerHTML = entries
    .map(([name, val]) => {
      const meta = getCategoryMeta(name);
      const pct = Math.round((val / total) * 100);
      return `<div class="donut-row"><span class="swatch" style="background:${meta.displayColor}"></span><span>${esc(meta.emoji)} ${esc(name)}</span><span class="mute">${pct}%</span><b>${inr(val)}</b></div>`;
    })
    .join('');
}

/** Reports: Weekday spending pattern (Mon–Sun). */
export function renderWeekdayPattern(svgEl, items) {
  const labels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const sums = [0, 0, 0, 0, 0, 0, 0];
  items.forEach((x) => {
    const jsDay = new Date(x.t).getDay(); // 0=Sun..6=Sat
    const idx = jsDay === 0 ? 6 : jsDay - 1;
    sums[idx] += x.amt;
  });

  const maxVal = Math.max(1, ...sums);
  const W = 350;
  const H = 135;
  const padB = 22;
  const chartH = H - padB - 10;
  const colW = W / 7;

  svgEl.innerHTML = sums
    .map((val, i) => {
      const barW = colW * 0.56;
      const x = i * colW + (colW - barW) / 2;
      const h = Math.max(3, (val / maxVal) * chartH);
      const y = H - padB - h;
      const isMax = val > 0 && val === maxVal;
      return `
        <g>
          <rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="5" fill="${isMax ? 'var(--amber-gauge)' : 'var(--blue)'}"><title>${labels[i]}: ${inr(val)}</title></rect>
          <text x="${x + barW / 2}" y="${H - 5}" text-anchor="middle" fill="var(--mute)" font-size="11">${labels[i]}</text>
        </g>`;
    })
    .join('');
}
