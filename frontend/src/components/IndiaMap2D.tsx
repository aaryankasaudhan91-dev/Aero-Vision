import React, { useState, useMemo } from 'react';
import { MapContainer, TileLayer, CircleMarker, Tooltip, ImageOverlay, GeoJSON, AttributionControl } from 'react-leaflet';
import WindStreamlinesOverlay from './WindStreamlinesOverlay';
import { INDIA_GEOJSON, INDIA_MAP_BOUNDS, clipCanvasToIndia, isPointInIndia } from '../utils/indiaMask';
import { SURFACE_BOUNDS, colorForValue, drawSurface, getMapScale, legendLabel, surfaceRow } from '../lib/mapColors';
import type { MapDataType } from '../lib/mapColors';

interface MapPoint {
  latitude: number;
  longitude: number;
  value: number;
  label: string;
  state?: string;
  color?: string;
  wind_direction?: number;
  wind_speed?: number;
}

interface IndiaMap2DProps {
  points: MapPoint[];
  /** Readings used to colour the map, when they differ from the markers */
  surfacePoints?: { latitude: number; longitude: number; value: number }[];
  dataType?: MapDataType;
  variableName: string;
  unit: string;
}

const LegendRow = ({ color, label }: { color: string; label: string }) => (
  <div className="flex items-center gap-2">
    <span className="w-3.5 h-3 inline-block" style={{ backgroundColor: color }}></span>
    <span>{label}</span>
  </div>
);

export const IndiaMap2D: React.FC<IndiaMap2DProps> = ({ points, surfacePoints, dataType, variableName, unit }) => {
  const isWeatherMode = dataType === 'weather' || variableName.toLowerCase().includes('temp') || variableName.toLowerCase().includes('forecast');
  const [displayMode, setDisplayMode] = useState<'smooth' | 'hybrid' | 'grid'>(
    isWeatherMode ? 'smooth' : 'hybrid'
  );
  const [showWind, setShowWind] = useState(true);

  // Filter point markers strictly to India territory (prevents markers over Pakistan, Nepal, Bangladesh, China, or oceans)
  const indianPoints = useMemo(() => {
    return dataType === 'trace' ? points : points.filter(pt => isPointInIndia(pt.longitude, pt.latitude));
  }, [points, dataType]);

  const scale = useMemo(() => getMapScale(dataType, variableName), [dataType, variableName]);
  const getPointColor = (pt: MapPoint) =>
    scale.classes.length > 0 ? colorForValue(scale, pt.value) : pt.color || '#1e8fc4';

  const imageUrl = useMemo(() => {
    const canvas = drawSurface(surfacePoints ?? points, scale, true);
    if (!canvas) return '';
    const { minLat, maxLat, minLon, maxLon } = SURFACE_BOUNDS;
    return clipCanvasToIndia(canvas, minLat, maxLat, minLon, maxLon, (lat) => surfaceRow(lat, true)).toDataURL();
  }, [points, surfacePoints, scale]);

  return (
    <div className="w-full h-full relative flex flex-col overflow-hidden border border-slate-200/80 bg-slate-50 isolate z-0">
      {/* Floating Display Mode & Wind Flow Toggles (Positioned under 2D/3D selector) */}
      <div className="absolute top-12 sm:top-16 right-2 sm:right-4 z-10 glass-card p-1 sm:p-1.5 rounded-xl border border-slate-200/90 flex items-center gap-1.5 sm:gap-2 shadow-sm pointer-events-auto">
        <div className="flex gap-0.5 sm:gap-1 border-r border-slate-200 pr-1.5 sm:pr-2">
          {(['smooth', 'hybrid', 'grid'] as const).map(mode => (
            <button
              key={mode}
              onClick={() => setDisplayMode(mode)}
              className={`px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-md text-[11px] sm:text-[11px] font-heading font-bold uppercase tracking-wider transition-all duration-150 ${
                displayMode === mode
                  ? 'bg-sky-600 text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
        <button
          onClick={() => setShowWind(!showWind)}
          className={`px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-md text-[11px] sm:text-[11px] font-heading font-semibold transition-all duration-150 flex items-center gap-1 sm:gap-1.5 ${
            showWind
              ? 'bg-sky-600 text-white shadow-xs'
              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
          }`}
          title="Toggle Real-Time Animated Wind Streamlines Overlay"
        >
          <span className={showWind ? "animate-pulse" : ""}>🌬️</span>
          <span>Wind {showWind ? 'ON' : 'OFF'}</span>
        </button>
      </div>

      <MapContainer
        bounds={INDIA_MAP_BOUNDS}
        // On phones the controls cover the top and the wind label the bottom
        boundsOptions={window.innerWidth < 640 ? { paddingTopLeft: [0, 84], paddingBottomRight: [0, 40] } : undefined}
        zoomSnap={0.1}
        minZoom={2}
        maxBounds={[[-70, -180], [80, 180]]}
        maxBoundsViscosity={0.9}
        className="w-full flex-1 min-h-0 z-0"
        attributionControl={false}
      >
        {/* High-fidelity basemap tiles - 100% free, no API key required, zero watermarks */}
        <TileLayer
          url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"
          maxZoom={19}
          attribution="Map &copy; Esri"
        />
        <AttributionControl prefix={false} position="topleft" />

        {/* Smooth Raster Layer clipped to India boundary */}
        {imageUrl && displayMode !== 'grid' && (
          <ImageOverlay
            url={imageUrl}
            bounds={[[SURFACE_BOUNDS.minLat, SURFACE_BOUNDS.minLon], [SURFACE_BOUNDS.maxLat, SURFACE_BOUNDS.maxLon]]}
            opacity={0.68}
            zIndex={200}
          />
        )}

        {/* National Boundary Outline of India for precision cartography */}
        <GeoJSON
          data={INDIA_GEOJSON as any}
          interactive={false}
          style={{
            color: '#123a7a',
            weight: 2,
            opacity: 0.9,
            fillColor: 'transparent',
            fillOpacity: 0,
          }}
        />

        {/* Real-Time Animated Wind Flow Streamlines Canvas Overlay (Clipped to India) */}
        <WindStreamlinesOverlay visible={showWind} />

        {/* Render grid cell point markers ONLY in hybrid or grid mode, and strictly inside India */}
        {displayMode !== 'smooth' && indianPoints.map((pt, idx) => {
          const color = getPointColor(pt);
          const markerRadius = dataType === 'fire' ? Math.min(11, 3.5 + Math.sqrt(pt.value)) : dataType === 'hcho' ? 5 : 4.5;

          return (
            <CircleMarker
              key={`${pt.latitude}-${pt.longitude}-${idx}`}
              center={[pt.latitude, pt.longitude]}
              radius={markerRadius}
              pathOptions={{
                // A wide, faint ring in the same colour makes the point glow
                color,
                opacity: 0.35,
                weight: 7,
                fillColor: color,
                fillOpacity: 1,
              }}
            >
              <Tooltip direction="top" offset={[0, -5]} opacity={1}>
                <div className="text-xs p-1">
                  <div className="font-bold text-slate-900 border-b border-slate-100 pb-1 mb-1">
                    {pt.state ? `${pt.state} — ` : ''}{pt.label ? pt.label.split('(')[0] : 'Node'}
                  </div>
                  <div className="flex justify-between gap-4 text-slate-700">
                    <span>{variableName}:</span>
                    <span className="font-mono font-bold" >
                      {typeof pt.value === 'number' ? pt.value.toFixed(1) : pt.value} {unit}
                    </span>
                  </div>
                  {pt.wind_speed !== undefined && (
                    <div className="flex justify-between gap-4 text-slate-600 text-[11px] mt-0.5">
                      <span>Wind:</span>
                      <span className="font-mono">{pt.wind_speed.toFixed(1)} m/s ({pt.wind_direction?.toFixed(0)}°)</span>
                    </div>
                  )}
                  {pt.label && pt.label.includes('(') && (
                    <div className="text-[11px] text-slate-600 mt-1 border-t border-slate-200 pt-1">
                      {pt.label.substring(pt.label.indexOf('('))}
                    </div>
                  )}
                </div>
              </Tooltip>
            </CircleMarker>
          );
        })}
      </MapContainer>
      
      {/* Sleek Floating Custom Legend */}
      <div className="p-2 bg-white border-t border-slate-200 text-[11px] text-slate-800 sm:absolute sm:bottom-4 sm:right-4 sm:z-10 sm:p-3 sm:border sm:shadow-lg">
        <div className="font-bold text-slate-900 uppercase tracking-wider text-[11px] sm:text-[11px] border-b border-slate-100 pb-0.5 sm:pb-1 mb-0.5 sm:mb-1">
          {dataType === 'trace' ? 'Air path' : variableName}{scale.unit && `, ${scale.unit}`}
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 sm:flex sm:flex-col sm:gap-1.5">
          {dataType === 'trace' ? (
            <>
              <LegendRow color="#123a7a" label="Delhi" />
              <LegendRow color="#d92b3a" label="Path the air took to get here" />
            </>
          ) : (
            scale.classes.map((c, i) => <LegendRow key={c.from} color={c.color} label={legendLabel(scale, i)} />)
          )}
        </div>
      </div>
    </div>
  );
};

export default IndiaMap2D;
