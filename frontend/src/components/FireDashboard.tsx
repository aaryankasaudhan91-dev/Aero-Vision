import React, { useEffect, useState, useMemo } from 'react';
import IndiaMap from './IndiaMap';
import {
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  LineChart,
  Line,
  Legend
} from 'recharts';
import { fireApi } from '../services/api';
import { formatValue } from '../lib/utils';
import FilterBar from './FilterBar';

export const FireDashboard: React.FC = () => {
  const [selectedState, setSelectedState] = useState('');
  const getYesterdayString = () => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return d.toISOString().split('T')[0];
  };
  const [selectedDate, setSelectedDate] = useState(getYesterdayString());
  const [loading, setLoading] = useState(false);

  const [metrics, setMetrics] = useState<{ fire_count: number | null; avg_frp: number | null; correlation_r: number | null }>({
    fire_count: null,
    avg_frp: null,
    correlation_r: null,
  });
  const [fires, setFires] = useState<any[]>([]);
  const [chartData, setChartData] = useState<any[]>([]);

  const mapPoints = useMemo(() => {
    return fires
      .map((fire: any) => {
        const lat = fire.latitude;
        const lon = fire.longitude;
        if (!lat || !lon) return null;
        return {
          latitude: lat,
          longitude: lon,
          value: fire.frp || 0,
          label: `Active Fire (${fire.source})`,
          state: fire.state || 'N/A',
        };
      })
      .filter(Boolean) as any[];
  }, [fires]);

  const fetchData = async () => {
    setLoading(true);
    try {
      // 1. Get Overview Metrics
      const overviewRes = await fireApi.getOverview({
        date: selectedDate,
        state: selectedState,
      });

      // 2. Get Fire Records
      const firesRes = await fireApi.getRecords({
        start_date: selectedDate,
        end_date: selectedDate,
        state: selectedState,
      });
      setFires(firesRes.data || []);

      // 3. Get Fire-HCHO Correlation Timeseries
      const start = new Date(selectedDate);
      start.setDate(start.getDate() - 7);
      const corrRes = await fireApi.getCorrelationTimeseries({
        region: selectedState || 'Indo-Gangetic Plain',
        start_date: start.toISOString().split('T')[0],
        end_date: selectedDate,
      });

      const tSeries = corrRes.data?.timeseries || corrRes.data || [];
      setChartData(tSeries);

      // Calculate Pearson correlation coefficient (r) dynamically
      // using only days that have both real fire and HCHO data
      let r: number | null = null;
      const paired = tSeries.filter((d: any) => d.mean_hcho != null && d.fire_count > 0);
      if (paired.length > 2) {
        const x = paired.map((d: any) => d.fire_count);
        const y = paired.map((d: any) => d.mean_hcho);
        const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
        const mx = mean(x);
        const my = mean(y);
        const sum = (fn: (i: number) => number) => x.reduce((a: number, _: number, i: number) => a + fn(i), 0);
        const den = Math.sqrt(sum((i) => (x[i] - mx) ** 2) * sum((i) => (y[i] - my) ** 2));
        if (den > 0) r = parseFloat((sum((i) => (x[i] - mx) * (y[i] - my)) / den).toFixed(2));
      }

      if (overviewRes.data) {
        setMetrics({
          fire_count: overviewRes.data.total_fires ?? null,
          avg_frp: overviewRes.data.avg_frp ?? null,
          correlation_r: r,
        });
      }

    } catch (err) {
      console.error("Error fetching Fire dashboard data:", err);
      setFires([]);
      setChartData([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, [selectedState, selectedDate]);

  useEffect(() => {
    const handleGlobalRefresh = () => {
      fetchData();
    };
    window.addEventListener('refresh-active-dashboard', handleGlobalRefresh);
    return () => {
      window.removeEventListener('refresh-active-dashboard', handleGlobalRefresh);
    };
  }, [selectedState, selectedDate]);

  return (
    <div className="flex-1 p-6 md:p-8 space-y-6 max-w-[1600px] mx-auto">
      <div>
        <h1 className="text-2xl md:text-3xl font-heading font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
          Active Fires & HCHO Correlation
          {loading && (
            <span className="inline-block animate-spin rounded-full h-4 w-4 border-2 border-sky-500 border-t-transparent"></span>
          )}
        </h1>
        <p className="text-slate-500 text-sm mt-1">
          NASA FIRMS active thermal anomalies overlaid with Sentinel-5P HCHO columns for biomass burning evaluation.
        </p>
      </div>

      <FilterBar
        selectedState={selectedState}
        setSelectedState={setSelectedState}
        selectedDate={selectedDate}
        setSelectedDate={setSelectedDate}
        onRefresh={fetchData}
      />

      {/* 4 Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 perspective-1000">
        <div className="glass-card card-3d p-6 rounded-2xl border border-slate-200/90 shadow-xs">
          <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500 font-heading">
            Thermal Fire Detections
          </span>
          <div className="mt-3">
            <span className="text-4xl font-extrabold text-slate-900 font-heading tracking-tight">
              {formatValue(metrics.fire_count)}
            </span>
            <span className="text-xs text-slate-500 block mt-1">MODIS + VIIRS Active Nodes</span>
          </div>
        </div>

        <div className="glass-card card-3d p-6 rounded-2xl border border-slate-200/90 shadow-xs">
          <span className="text-[10px] uppercase font-bold tracking-wider text-amber-700 font-heading">
            Average Radiative Power
          </span>
          <div className="mt-3 flex items-baseline gap-1.5">
            <span className="text-4xl font-extrabold text-amber-700 font-heading tracking-tight">
              {formatValue(metrics.avg_frp)}
            </span>
            <span className="text-xs font-mono text-slate-500 font-semibold">MW (FRP)</span>
          </div>
          <span className="text-xs text-slate-500 block mt-1">Thermal intensity per pixel</span>
        </div>

        <div className="glass-card card-3d p-6 rounded-2xl border border-slate-200/90 shadow-xs">
          <span className="text-[10px] uppercase font-bold tracking-wider text-sky-700 font-heading">
            Fire-HCHO Correlation (r)
          </span>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-4xl font-extrabold text-sky-700 font-heading tracking-tight">
              {formatValue(metrics.correlation_r)}
            </span>
            <span className="text-xs px-2 py-0.5 rounded-full font-semibold bg-sky-50 text-sky-700 border border-sky-200">
              {metrics.correlation_r === null ? 'Not enough data' : Math.abs(metrics.correlation_r) > 0.6 ? 'Strong' : Math.abs(metrics.correlation_r) > 0.3 ? 'Moderate' : 'Weak'}
            </span>
          </div>
          <span className="text-xs text-slate-500 block mt-1">Pearson statistical covariance</span>
        </div>

        <div className="glass-card card-3d p-6 rounded-2xl border border-slate-200/90 shadow-xs">
          <span className="text-[10px] uppercase font-bold tracking-wider text-teal-700 font-heading">
            Atmospheric Transport Lag
          </span>
          <div className="mt-3">
            <span className="text-4xl font-extrabold text-teal-700 font-heading tracking-tight">
              —
            </span>
            <span className="text-xs text-slate-500 block mt-1">Data unavailable: not measured yet</span>
          </div>
        </div>
      </div>

      {/* Maps and correlation chart */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Spatial 3D / 2D Map */}
        <div className="lg:col-span-2 glass-card p-3 sm:p-4 rounded-2xl h-[420px] sm:h-[480px] lg:h-[560px] flex flex-col border border-slate-200/90 shadow-xs">
          <div className="flex justify-between items-center mb-3">
            <h3 className="text-sm font-heading font-bold text-slate-900">
              Fire Radiative Power Spatial Grid
            </h3>
            <span className="text-xs font-mono text-slate-500">NASA FIRMS Near-Real-Time</span>
          </div>

          <div className="flex-1 rounded-xl overflow-hidden relative border border-slate-100">
            <IndiaMap
              points={mapPoints}
              dataType="fire"
            />
          </div>
        </div>

        {/* Dual Axis Correlation Chart */}
        <div className="glass-card p-4 sm:p-5 rounded-2xl h-auto lg:h-[560px] flex flex-col justify-between border border-slate-200/90 shadow-xs">
          <div className="h-full flex flex-col">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-xs font-heading font-bold text-slate-800 uppercase tracking-wider">
                Biomass Burning vs HCHO
              </h3>
              <span className="text-[10px] font-mono text-slate-500">Dual-Axis Covariance</span>
            </div>

            <div className="flex-1 h-[440px] min-h-[300px] min-w-0">
              {chartData && chartData.length > 0 ? (
                <ResponsiveContainer width="100%" height="100%" minWidth={100} minHeight={200}>
                  <LineChart data={chartData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" stroke="#94a3b8" fontSize={10} tickLine={false} />
                    <YAxis yAxisId="left" stroke="#dc2626" fontSize={10} tickLine={false} />
                    <YAxis yAxisId="right" orientation="right" stroke="#d97706" fontSize={10} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#ffffff',
                        borderColor: '#e2e8f0',
                        borderRadius: '0.75rem',
                        boxShadow: '0 10px 25px -5px rgba(0,0,0,0.08)',
                        fontSize: '11px',
                      }}
                      labelStyle={{ color: '#0f172a', fontWeight: 'bold' }}
                    />
                    <Legend verticalAlign="top" height={36} />
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey="fire_count"
                      name="Fires"
                      stroke="#dc2626"
                      strokeWidth={2.5}
                      dot={{ r: 3, fill: '#dc2626' }}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="mean_hcho"
                      name="HCHO (1e-5)"
                      stroke="#d97706"
                      strokeWidth={2.5}
                      dot={{ r: 3, fill: '#d97706' }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              ) : (
                <div className="flex flex-col items-center justify-center h-full text-slate-400 text-center p-6 border border-dashed border-slate-200 rounded-xl">
                  <span className="text-2xl mb-2">📊</span>
                  <span className="text-xs font-medium text-slate-600">No Correlation Data Available</span>
                  <p className="text-[10px] text-slate-400 mt-1 max-w-xs">
                    No aligned fire and HCHO timeseries could be constructed for this date range.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default FireDashboard;
