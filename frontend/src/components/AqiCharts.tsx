import React from 'react';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
} from 'recharts';
import { classIndex, getMapScale } from '../lib/mapColors';

const AQI_SCALE = getMapScale('aqi', 'AQI');
const SHORT_NAMES = ['Good', 'Satis.', 'Mod.', 'Poor', 'V. Poor', 'Severe'];

interface AqiChartsProps {
  trends: any[];
  stations: any[];
}

export const AqiCharts: React.FC<AqiChartsProps> = ({ trends, stations }) => {
  return (
    <div className="glass-card p-4 sm:p-5 rounded-2xl flex flex-col justify-between h-auto lg:h-[560px] border border-slate-200/90 shadow-xs">
      {/* Top: 7-Day Trend Chart */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs font-heading font-bold text-slate-800 uppercase tracking-wider">
            7-Day Historical Trend
          </h3>
          <span className="text-[11px] font-mono text-slate-600">µg/m³ & AQI</span>
        </div>
        <div className="h-[200px] min-w-0">
          {trends && trends.length > 0 ? (
            <ResponsiveContainer width="100%" height={200} minWidth={100} minHeight={150}>
              <AreaChart data={trends} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="aqiLightGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#1860a8" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#1860a8" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="date" stroke="#475569" fontSize={11} tickLine={false} />
                <YAxis stroke="#475569" fontSize={11} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#e2e8f0',
                    borderRadius: 0,
                    boxShadow: '0 10px 25px -5px rgba(0,0,0,0.08)',
                    fontSize: '11px',
                    fontFamily: 'Inter',
                  }}
                  labelStyle={{ color: '#0f172a', fontWeight: 'bold' }}
                />
                <Area
                  type="monotone"
                  dataKey="aqi"
                  stroke="#1860a8"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#aqiLightGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex flex-col items-center justify-center h-full text-slate-600 text-center p-4 border border-dashed border-slate-200 rounded-xl">
              <span className="text-2xl mb-1">📈</span>
              <span className="text-xs font-medium text-slate-600">No Trend Telemetry Available</span>
            </div>
          )}
        </div>
      </div>

      {/* Bottom: Distribution Histogram */}
      <div className="border-t border-slate-100 pt-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs font-heading font-bold text-slate-800 uppercase tracking-wider">
            Category Distribution
          </h3>
          <span className="text-[11px] font-mono text-slate-600">Station Breakdown</span>
        </div>
        <div className="h-[200px] min-w-0">
          {stations && stations.length > 0 ? (
            <ResponsiveContainer width="100%" height={200} minWidth={100} minHeight={150}>
              <BarChart
                data={AQI_SCALE.classes.map((_, i) => ({
                  name: SHORT_NAMES[i],
                  count: stations.filter((s) => s.aqi != null && classIndex(AQI_SCALE, s.aqi) === i).length,
                }))}
                margin={{ top: 10, right: 10, left: -20, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" stroke="#475569" fontSize={11} tickLine={false} />
                <YAxis stroke="#475569" fontSize={11} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#e2e8f0',
                    borderRadius: 0,
                    boxShadow: '0 10px 25px -5px rgba(0,0,0,0.08)',
                    fontSize: '11px',
                  }}
                />
                <Bar dataKey="count" radius={0}>
                  {AQI_SCALE.classes.map((c) => <Cell key={c.color} fill={c.color} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          ) : (
            <div className="flex flex-col items-center justify-center h-full text-slate-600 text-center p-4 border border-dashed border-slate-200 rounded-xl">
              <span className="text-2xl mb-1">📊</span>
              <span className="text-xs font-medium text-slate-600">No Station Distribution</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default AqiCharts;
