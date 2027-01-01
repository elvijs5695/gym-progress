export const WEIGHT_CHART_STEP_KG = 0.5;

/** Build a smooth, time-proportional SVG path without sharp joins or overshoot. */
export function smoothWeightPath(points) {
  if (!Array.isArray(points) || !points.length) return '';
  const n = value => Number(value).toFixed(2);
  let path = `M ${n(points[0].x)} ${n(points[0].y)}`;
  for (let i = 0; i < points.length - 1; i++) {
    const previous = points[Math.max(0, i - 1)];
    const start = points[i];
    const end = points[i + 1];
    const next = points[Math.min(points.length - 1, i + 2)];
    const clampY = value => Math.max(Math.min(start.y, end.y), Math.min(Math.max(start.y, end.y), value));
    const c1x = start.x + (end.x - previous.x) / 6;
    const c2x = end.x - (next.x - start.x) / 6;
    const c1y = clampY(start.y + (end.y - previous.y) / 6);
    const c2y = clampY(end.y - (next.y - start.y) / 6);
    path += ` C ${n(c1x)} ${n(c1y)} ${n(c2x)} ${n(c2y)} ${n(end.x)} ${n(end.y)}`;
  }
  return path;
}

const timestampFor = row => {
  const numeric = Number(row?.time);
  if (Number.isFinite(numeric) && numeric > 0) return numeric;
  const parsed = Date.parse(row?.measured_at || '');
  return Number.isFinite(parsed) ? parsed : NaN;
};

/** Prepare weight-history points with elapsed-time X positions and half-kilogram Y ticks. */
export function weightChartModel(entries, {
  maxPoints = 30,
  width = 360,
  left = 42,
  right = 6,
  top = 8,
  bottom = 28,
  pixelsPerHalfKg = 14
} = {}) {
  const rows = (Array.isArray(entries) ? entries : [])
    .map(row => ({ ...row, time: timestampFor(row), weightKg: Number(row?.weight_kg) }))
    .filter(row => Number.isFinite(row.time) && row.time > 0 && Number.isFinite(row.weightKg) && row.weightKg >= 25 && row.weightKg <= 150)
    .sort((a, b) => a.time - b.time)
    .slice(-Math.max(1, Math.floor(maxPoints)));
  if (!rows.length) return { rows: [], ticks: [], width, height: 132, left, right, top, bottom, plotHeight: 96, minTime: null, maxTime: null };

  const step = WEIGHT_CHART_STEP_KG;
  const minWeight = Math.min(...rows.map(row => row.weightKg));
  const maxWeight = Math.max(...rows.map(row => row.weightKg));
  const minKg = Math.floor((minWeight - step) / step) * step;
  const maxKg = Math.ceil((maxWeight + step) / step) * step;
  const tickCount = Math.max(2, Math.round((maxKg - minKg) / step) + 1);
  const plotHeight = Math.max(96, (tickCount - 1) * pixelsPerHalfKg);
  const height = top + plotHeight + bottom;
  const minTime = rows[0].time;
  const maxTime = rows.at(-1).time;
  const timeRange = maxTime - minTime;
  const weightRange = Math.max(step, maxKg - minKg);
  const plotWidth = width - left - right;
  const points = rows.map(row => ({
    ...row,
    x: timeRange === 0 ? left + plotWidth / 2 : left + ((row.time - minTime) / timeRange) * plotWidth,
    y: top + ((maxKg - row.weightKg) / weightRange) * plotHeight
  }));
  const ticks = Array.from({ length: tickCount }, (_, index) => {
    const value = Number((minKg + index * step).toFixed(1));
    return { value, y: top + ((maxKg - value) / weightRange) * plotHeight };
  });
  return { rows: points, ticks, width, height, left, right, top, bottom, plotHeight, minTime, maxTime, minKg, maxKg };
}
