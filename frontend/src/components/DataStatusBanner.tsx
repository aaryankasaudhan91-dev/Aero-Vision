import { useEffect, useState } from 'react';

interface DataStatus {
  path: string;
  status: 'live' | 'previous' | 'saved' | 'empty' | 'unavailable';
  dataDate?: string;
  savedAt?: string;
}

const LABELS: Record<string, string> = {
  aqi: 'Air quality',
  hcho: 'Formaldehyde (HCHO)',
  fire: 'Fires',
  transport: 'Wind',
  weather: 'Weather forecast',
  insights: 'AI insights',
  reports: 'Reports',
  alerts: 'Alerts',
};

// These load even when there are no readings
const NOT_READINGS = ['aqi/stations', 'weather/forecast/commentary'];

const SEVERITY = { live: 0, empty: 1, previous: 2, saved: 3, unavailable: 4 };

const describe = ({ path, status, dataDate, savedAt }: DataStatus) => {
  if (path === 'transport/wind-live' && status === 'unavailable') return '🚧 live wind is under construction.';
  if (status === 'previous') return `latest data is not available. Showing previous data from ${dataDate}.`;
  if (status === 'saved') {
    const saved = savedAt ? new Date(savedAt).toLocaleString() : 'earlier';
    return `live data is not available. Showing previous data${dataDate ? ` from ${dataDate}` : ''}, saved ${saved}.`;
  }
  return 'data is not available, and there is no previous data to show.';
};

/** Tells people when a page is missing data or showing older data. */
export default function DataStatusBanner() {
  const [statuses, setStatuses] = useState<Record<string, DataStatus>>({});

  useEffect(() => {
    const onStatus = (e: Event) => {
      const detail = (e as CustomEvent<DataStatus>).detail;
      setStatuses((prev) => ({ ...prev, [detail.path]: detail }));
    };
    window.addEventListener('data-status', onStatus);
    return () => window.removeEventListener('data-status', onStatus);
  }, []);

  // One line per dataset. "Empty" only matters if nothing else loaded for it.
  const byDataset: Record<string, DataStatus> = {};
  const loaded = new Set<string>();
  Object.values(statuses).forEach((s) => {
    const key = s.path.split('/')[0];
    if ((s.status === 'live' || s.status === 'previous') && !NOT_READINGS.includes(s.path)) loaded.add(key);
    if (!byDataset[key] || SEVERITY[s.status] > SEVERITY[byDataset[key].status]) byDataset[key] = s;
  });
  const issues = Object.entries(byDataset).filter(
    ([key, s]) => s.status !== 'live' && !(s.status === 'empty' && (loaded.has(key) || key === 'reports'))
  );
  if (issues.length === 0) return null;

  return (
    <div role="status" className="mx-6 md:mx-8 mt-6 p-4 rounded-2xl border border-amber-300 bg-amber-50 text-amber-900 text-sm">
      <p className="font-bold">⚠️ Some data is not available right now</p>
      <ul className="mt-1 space-y-0.5">
        {issues.map(([key, s]) => (
          <li key={key}>
            <strong>{LABELS[key] || key}:</strong> {describe(s)}
          </li>
        ))}
      </ul>
    </div>
  );
}
