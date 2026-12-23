export type MapDataType = 'aqi' | 'hcho' | 'fire' | 'pollutant' | 'weather' | 'risk' | 'trace';

/** Where a class starts, its colour, and its name in the legend. */
interface MapClass {
  from: number;
  color: string;
  name?: string;
}

export interface MapScale {
  classes: MapClass[];
  unit: string;
  /** How far (in degrees) a reading colours the map around it. 0 means points only. */
  reach: number;
}

const make = (starts: number[], colors: string[], unit: string, reach: number, names?: string[]): MapScale => ({
  classes: starts.map((from, i) => ({ from, color: colors[i], name: names?.[i] })),
  unit,
  reach,
});

// CPCB's air quality colours and category names
const CPCB = ['#00a65a', '#8cc63f', '#f7d417', '#f7931e', '#e8262a', '#8e1b3a'];
const CPCB_NAMES = ['Good', 'Satisfactory', 'Moderate', 'Poor', 'Very Poor', 'Severe'];
const SPECTRUM = ['#2b4fa8', '#1e8fc4', '#1fb59b', '#7cc653', '#f5d327', '#f58a1f', '#d92b3a'];

// Concentrations where each CPCB category starts
const POLLUTANT_STARTS: Record<string, number[]> = {
  'PM2.5': [0, 31, 61, 91, 121, 251],
  PM10: [0, 51, 101, 251, 351, 431],
  NO2: [0, 41, 81, 181, 281, 401],
  SO2: [0, 41, 81, 381, 801, 1601],
  CO: [0, 1.1, 2.1, 10.1, 17.1, 34.1],
  O3: [0, 51, 101, 169, 209, 749],
};

export function getMapScale(dataType: MapDataType | undefined, variableName: string): MapScale {
  const name = variableName.toLowerCase();
  if (dataType === 'aqi') return make([0, 51, 101, 201, 301, 401], CPCB, '', 2.2, CPCB_NAMES);
  if (dataType === 'risk') return make([0, 20, 40, 60, 80], [CPCB[0], CPCB[1], CPCB[2], CPCB[3], CPCB[4]], '', 2.2);
  if (dataType === 'hcho') return make([0, 5, 10, 15, 20, 25, 30], SPECTRUM, '×10⁻⁵ mol/m²', 1.3);
  if (dataType === 'fire') return make([0, 2, 5, 10, 20], ['#f5d327', '#f9a825', '#f4681f', '#d92b3a', '#8e1b6b'], 'MW', 0);
  if (dataType === 'weather') {
    if (name.includes('wind')) return make([0, 1, 2, 3, 5, 8, 12], SPECTRUM, 'm/s', 3);
    if (name.includes('humid')) {
      return make([0, 30, 45, 60, 75, 90], ['#d92b3a', '#f58a1f', '#f5d327', '#7cc653', '#1e8fc4', '#2b4fa8'], '%', 3);
    }
    if (name.includes('bound')) {
      return make([0, 100, 200, 400, 800, 1500], ['#d92b3a', '#f58a1f', '#f5d327', '#7cc653', '#1fb59b', '#2b4fa8'], 'm', 3);
    }
    return make([-60, 5, 12, 18, 24, 30, 36], SPECTRUM, '°C', 3);
  }
  const starts = POLLUTANT_STARTS[variableName];
  if (starts) return make(starts, CPCB, variableName === 'CO' ? 'mg/m³' : 'µg/m³', 2.2, CPCB_NAMES);
  return { classes: [], unit: '', reach: 0 };
}

/** Index of the class a value falls in. */
export function classIndex(scale: MapScale, value: number): number {
  return Math.max(0, scale.classes.findLastIndex((c) => value >= c.from));
}

export function colorForValue(scale: MapScale, value: number): string {
  return scale.classes[classIndex(scale, value)]?.color ?? '#1e8fc4';
}

export function legendLabel(scale: MapScale, i: number): string {
  const { from, name } = scale.classes[i];
  const next = scale.classes[i + 1]?.from;
  if (name) {
    // Named classes are written the way CPCB prints them: 0–50, 51–100, ...
    const step = scale.classes.every((c) => Number.isInteger(c.from)) ? 1 : 0.1;
    return `${name} (${next === undefined ? `${from}+` : `${from}–${+(next - step).toFixed(1)}`})`;
  }
  return i === 0 ? `below ${next}` : next === undefined ? `${from} and over` : `${from} to ${next}`;
}

const toRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Blend between neighbouring class colours, so the surface has no hard steps. */
function smoothRgb(scale: MapScale, value: number): number[] {
  const { classes } = scale;
  const middle = (i: number) => {
    const from = i === 0 ? Math.max(classes[0].from, classes[1].from - 10) : classes[i].from;
    const to = classes[i + 1]?.from ?? classes[i].from + (classes[i].from - classes[i - 1].from);
    return (from + to) / 2;
  };
  for (let i = 0; i < classes.length - 1; i++) {
    const a = middle(i);
    const b = middle(i + 1);
    if (value <= b) {
      const t = Math.max(0, Math.min(1, (value - a) / (b - a)));
      const low = toRgb(classes[i].color);
      const high = toRgb(classes[i + 1].color);
      return low.map((c, k) => c + (high[k] - c) * t);
    }
  }
  return toRgb(classes[classes.length - 1].color);
}

export const SURFACE_BOUNDS = { minLat: 5, maxLat: 38.5, minLon: 67, maxLon: 99 };

const mercator = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));

/** Vertical position (0 at the top, 1 at the bottom) of a latitude on the drawn surface. */
export function surfaceRow(lat: number, webMercator: boolean): number {
  const { minLat, maxLat } = SURFACE_BOUNDS;
  if (!webMercator) return (maxLat - lat) / (maxLat - minLat);
  return (mercator(maxLat) - mercator(lat)) / (mercator(maxLat) - mercator(minLat));
}

/**
 * Colour the area around readings, blending nearby values. Places too far from
 * any reading stay transparent, so the map never suggests data that isn't there.
 */
export function drawSurface(
  points: { latitude: number; longitude: number; value: number }[],
  scale: MapScale,
  webMercator: boolean
): HTMLCanvasElement | null {
  if (points.length === 0 || scale.reach === 0) return null;
  const size = 128;
  const { minLat, maxLat, minLon, maxLon } = SURFACE_BOUNDS;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const image = ctx.createImageData(size, size);
  const top = mercator(maxLat);
  const bottom = mercator(minLat);

  for (let y = 0; y < size; y++) {
    const t = y / (size - 1);
    const lat = webMercator
      ? ((2 * Math.atan(Math.exp(top + (bottom - top) * t)) - Math.PI / 2) * 180) / Math.PI
      : maxLat - t * (maxLat - minLat);
    for (let x = 0; x < size; x++) {
      const lon = minLon + (x / (size - 1)) * (maxLon - minLon);
      let sum = 0;
      let weights = 0;
      let nearest = Infinity;
      for (const p of points) {
        const d2 = (p.latitude - lat) ** 2 + (p.longitude - lon) ** 2 + 0.01;
        if (d2 < nearest) nearest = d2;
        const w = 1 / (d2 * Math.sqrt(d2));
        sum += p.value * w;
        weights += w;
      }
      const distance = Math.sqrt(nearest);
      if (distance > scale.reach) continue;
      const [r, g, b] = smoothRgb(scale, sum / weights);
      const i = (y * size + x) * 4;
      image.data[i] = r;
      image.data[i + 1] = g;
      image.data[i + 2] = b;
      image.data[i + 3] = 255 * Math.min(1, ((scale.reach - distance) / scale.reach) * 3);
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
