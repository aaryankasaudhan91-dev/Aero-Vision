import { useEffect, useRef, useState } from 'react';
import { useMap } from 'react-leaflet';
import { transportApi } from '../services/api';

interface WindCell {
  lat: number;
  lon: number;
  u: number;
  v: number;
}

interface LiveWind {
  old?: boolean;
  observed_at: string;
  step: number;
  cells: WindCell[];
}

const REFRESH_MS = 10 * 60 * 1000;
// Older wind than this (backup data comes every 3 hours) is shown as the last known wind
const STILL_CURRENT_MS = 5 * 60 * 60 * 1000;
const AREA_PER_GUST = 6500;
const TRAIL = 13;

interface Gust {
  trail: { x: number; y: number }[];
  age: number;
  life: number;
}

/** Wind between grid points, or null outside the measured area. */
function windAt(field: Map<string, WindCell>, step: number, origin: WindCell, lat: number, lon: number) {
  const row = (lat - origin.lat) / step;
  const col = (lon - origin.lon) / step;
  const r = Math.floor(row);
  const c = Math.floor(col);
  let u = 0;
  let v = 0;
  for (const [dr, dc] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
    const cell = field.get(`${r + dr}_${c + dc}`);
    if (!cell) return null;
    const weight = (dr ? row - r : 1 - row + r) * (dc ? col - c : 1 - col + c);
    u += cell.u * weight;
    v += cell.v * weight;
  }
  return { u, v };
}

/** Small gusts blowing the way the wind blows now, inside and outside India. */
export default function WindStreamlinesOverlay({ visible }: { visible: boolean }) {
  const map = useMap();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [wind, setWind] = useState<LiveWind | 'loading' | null>('loading');

  useEffect(() => {
    if (!visible) return;
    let active = true;
    const load = () =>
      transportApi.getLiveWind()
        .then((res) => active && setWind(res.data?.cells?.length
          ? { ...res.data, old: Date.now() - Date.parse(res.data.observed_at) > STILL_CURRENT_MS }
          : null))
        .catch(() => active && setWind(null));
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [visible]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !visible || !wind || wind === 'loading') return;

    const origin = wind.cells.reduce((a, b) => (b.lat < a.lat || (b.lat === a.lat && b.lon < a.lon) ? b : a));
    const field = new Map(wind.cells.map((c) => [
      `${Math.round((c.lat - origin.lat) / wind.step)}_${Math.round((c.lon - origin.lon) / wind.step)}`, c,
    ]));
    let gusts: Gust[] = [];
    let width = 0;
    let height = 0;

    const start = (): Gust => ({
      trail: [{ x: Math.random() * width, y: Math.random() * height }],
      age: 0,
      life: 90 + Math.random() * 90,
    });

    /** Move a gust one step along the wind. False once it leaves the measured area. */
    const blow = (gust: Gust) => {
      const { x, y } = gust.trail[gust.trail.length - 1];
      const place = map.containerPointToLatLng([x, y]);
      const w = windAt(field, wind.step, origin, place.lat, place.lng);
      const speed = w ? Math.hypot(w.u, w.v) : 0;
      if (!w || speed < 0.05) return false;
      const pace = 0.5 + Math.min(speed, 14) * 0.16;
      // Screen y runs down, so northward wind (v) moves up
      gust.trail.push({ x: x + (w.u / speed) * pace, y: y - (w.v / speed) * pace });
      if (gust.trail.length > TRAIL) gust.trail.shift();
      gust.age += 1;
      return gust.age < gust.life;
    };

    // Thin at the tail and full at the front, so the direction shows even when still
    const drawGust = ({ trail, age, life }: Gust) => {
      const fade = Math.min(1, age / 15, (life - age) / 20);
      if (fade <= 0) return;
      // A soft shadow just below, then a see-through white that takes on the map's colour
      for (const [color, strength, drop] of [['15, 35, 65', 0.45, 1.5], ['255, 255, 255', 0.95, 0]] as const) {
        for (let i = 1; i < trail.length; i++) {
          const t = i / (trail.length - 1);
          ctx.beginPath();
          ctx.moveTo(trail[i - 1].x + drop, trail[i - 1].y + drop);
          ctx.lineTo(trail[i].x + drop, trail[i].y + drop);
          ctx.strokeStyle = `rgba(${color}, ${t * fade * strength})`;
          ctx.lineWidth = 0.4 + t * 1.6;
          ctx.stroke();
        }
      }
    };

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const paint = () => {
      ctx.clearRect(0, 0, width, height);
      ctx.lineCap = 'round';
      gusts.forEach(drawGust);
    };
    const reset = () => {
      ({ x: width, y: height } = map.getSize());
      const ratio = window.devicePixelRatio || 1;
      canvas.width = width * ratio;
      canvas.height = height * ratio;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      gusts = Array.from({ length: Math.max(30, Math.min(220, Math.round((width * height) / AREA_PER_GUST))) }, () => {
        const gust = start();
        const steps = still ? 13 : Math.random() * 60;
        for (let i = 0; i < steps && blow(gust); i++);
        return gust;
      });
      paint();
    };

    let frame = 0;
    let last = 0;
    const animate = (now: number) => {
      frame = requestAnimationFrame(animate);
      if (now - last < 15) return;
      last = now;
      gusts = gusts.map((gust) => (blow(gust) ? gust : start()));
      paint();
    };

    reset();
    if (!still) frame = requestAnimationFrame(animate);
    map.on('move zoomend resize', reset);
    return () => {
      cancelAnimationFrame(frame);
      map.off('move zoomend resize', reset);
      ctx.clearRect(0, 0, width, height);
    };
  }, [map, wind, visible]);

  const old = !!wind && wind !== 'loading' && wind.old;
  const time = wind && wind !== 'loading' && new Date(wind.observed_at).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  });

  return (
    <>
      <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" style={{ zIndex: 450 }} />
      {visible && (
        <div className="absolute left-2 bottom-2 px-2.5 py-1.5 bg-white text-slate-800 text-[11px] font-semibold border border-slate-300 pointer-events-none" style={{ zIndex: 460 }}>
          {time ? `${old ? 'Last known wind' : 'Wind blowing now'} (${time} IST)` : wind ? 'Loading live wind…' : '🚧 Live wind: under construction'}
        </div>
      )}
    </>
  );
}
