import { aqiApi, fireApi, hchoApi, transportApi } from '../services/api';
import { isPointInIndia } from '../utils/indiaMask';

/** Real values shown on the 3D pipeline. A part is null when its data is not available. */
export interface PipelineLive {
  air: {
    date: string;
    /** All stations with a reading that day, also those without an AQI */
    received: number;
    /** Stations with an AQI */
    stations: number;
    average: number;
    /** Stations with an AQI above 200 (Poor, Very Poor or Severe) */
    poorOrWorse: number;
    /** City averages for the screen on the ground station */
    cities: { name: string; aqi: number }[];
    /** The one reading that "Follow a reading" traces: the highest AQI of the day */
    example: { station: string; city: string; aqi: number; pm25: number | null };
  } | null;
  hcho: { date: string; readings: number; average: number } | null;
  hotspots: { date: string; points: { lat: number; lon: number; value: number }[] } | null;
  fires: { date: string; count: number } | null;
  windAt: string | null;
}

export const EMPTY_LIVE: PipelineLive = { air: null, hcho: null, hotspots: null, fires: null, windAt: null };

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

export function aqiCategory(value: number): string {
  const aqi = Math.floor(value); // the classes start at whole numbers (51, 101, ...)
  if (aqi <= 50) return 'Good';
  if (aqi <= 100) return 'Satisfactory';
  if (aqi <= 200) return 'Moderate';
  if (aqi <= 300) return 'Poor';
  if (aqi <= 400) return 'Very Poor';
  return 'Severe';
}

export function shortDate(date: string): string {
  return new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

function parseAir(data: any): PipelineLive['air'] {
  const rows = (data?.observations ?? []).filter((o: any) => o.aqi != null);
  if (!rows.length || !data.date) return null;

  const byCity = new Map<string, number[]>();
  for (const row of rows) {
    const city = row.cpcb_stations?.city;
    if (city) byCity.set(city, [...(byCity.get(city) ?? []), row.aqi]);
  }
  const bySize = [...byCity.keys()].sort((a, b) => byCity.get(b)!.length - byCity.get(a)!.length);
  const cities = [...new Set(['Delhi', 'Mumbai', 'Kolkata', ...bySize])]
    .filter((name) => byCity.has(name))
    .slice(0, 3)
    .map((name) => ({ name, aqi: Math.round(mean(byCity.get(name)!)) }));

  const top = rows.reduce((a: any, b: any) => (b.aqi > a.aqi ? b : a));
  return {
    date: data.date,
    received: data.observations.length,
    stations: rows.length,
    average: mean(rows.map((o: any) => o.aqi)),
    poorOrWorse: rows.filter((o: any) => o.aqi > 200).length,
    cities,
    example: {
      station: (top.cpcb_stations?.station_name ?? 'Station').split(',')[0],
      city: top.cpcb_stations?.city ?? '',
      aqi: top.aqi,
      pm25: top.pm25 ?? null,
    },
  };
}

export async function fetchPipelineLive(): Promise<PipelineLive> {
  const [aqi, readings, hotspots, fires, wind] = (
    await Promise.allSettled([
      aqiApi.getOverview(),
      hchoApi.getReadings(),
      hchoApi.getHotspots(),
      fireApi.getOverview(),
      transportApi.getLiveWind(),
    ])
  ).map((r) => (r.status === 'fulfilled' ? r.value.data : null)) as any[];

  const hchoRows = (Array.isArray(readings) ? readings : []).filter((r: any) => r.column_value != null);
  const spots = Array.isArray(hotspots) ? hotspots : [];
  const indiaFires = (fires?.fires ?? []).filter((f: any) => isPointInIndia(f.longitude, f.latitude));

  return {
    air: parseAir(aqi),
    hcho: hchoRows.length
      ? { date: hchoRows[0].observed_date, readings: hchoRows.length, average: mean(hchoRows.map((r: any) => r.column_value)) * 1e5 }
      : null,
    hotspots: spots.length
      ? {
          date: spots[0].hotspot_date,
          points: spots.map((s: any) => ({ lat: s.centroid_lat, lon: s.centroid_lon, value: s.mean_hcho * 1e5 })),
        }
      : null,
    fires: fires?.date && fires.fires?.length ? { date: fires.date, count: indiaFires.length } : null,
    windAt: wind?.observed_at ?? null,
  };
}
