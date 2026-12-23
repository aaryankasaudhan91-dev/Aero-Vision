'use client'

import React, { useState, useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import {
  Satellite,
  Layers,
  Cpu,
  Flame,
  Activity,
  Maximize2,
  Minimize2,
  ZoomIn,
  ZoomOut,
  Play,
  Pause,
  RotateCcw,
  ExternalLink,
  Radio,
  Download,
  ShieldCheck,
  Bot,
  ArrowRight,
  Workflow,
  X,
  Database,
} from 'lucide-react'
import { INDIA_GEOJSON } from '../../utils/indiaMask'
import { getMapScale, colorForValue } from '../../lib/mapColors'
import { EMPTY_LIVE, aqiCategory, fetchPipelineLive, shortDate, type PipelineLive } from '../../lib/pipelineLive'

export type MachineMode = 'assembled' | 'cutaway' | 'stations' | 'order'
export type MachineCamera = 'overview' | 'side' | 'top' | 'station' | 'flight'
export type StationId = 'ground' | 'satellite' | 'collect' | 'check' | 'save' | 'process' | 'ai' | 'dashboard'

export type MachineApi = {
  setMode: (name: string) => boolean
  focusStation: (id: string) => boolean
  setCamera: (name: string) => boolean
  play: () => boolean
  pause: () => boolean
  zoomIn: () => boolean
  zoomOut: () => boolean
  resetZoom: () => boolean
}

declare global {
  interface Window {
    __aeroPipeline?: MachineApi
    __machine?: MachineApi
    __aeroPipelineDebug?: { getState: () => Record<string, unknown> }
  }
}

export type AeroVisionPipelineCanvasProps = {
  /** Height of the scene box, e.g. 720 or '100%'. Default '100%'. */
  height?: number | string
  className?: string
  /** Clean hero mode: no panels, the machine on the right of a wide frame. */
  embed?: boolean
  /** A station was clicked. */
  onStation?: (id: StationId) => void
  /** The first real frame is drawn. */
  onReady?: () => void
  /** Real values painted on the screens of the stations. */
  live?: PipelineLive
}

export type AeroVisionPipeline3DProps = {
  /** Height of the canvas container or dashboard view */
  height?: number | string
  className?: string
  /** Clean hero mode: no panels, canvas only */
  embed?: boolean
  /** A station was clicked */
  onStation?: (id: StationId) => void
  /** The first real frame is drawn */
  onReady?: () => void
  /** Navigate to another dashboard tab */
  onNavigateTab?: (tab: string) => void
}

export function AeroVisionPipelineCanvas({
  height = '100%',
  className,
  embed = false,
  onStation,
  onReady,
  live = EMPTY_LIVE,
}: AeroVisionPipelineCanvasProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const liveRef = useRef(live)
  const showLive = useRef<((live: PipelineLive) => void) | null>(null)
  useEffect(() => {
    liveRef.current = live
    showLive.current?.(live)
  }, [live])
  const handlers = useRef({ onStation, onReady })
  useEffect(() => {
    handlers.current = { onStation, onReady }
  }, [onStation, onReady])

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    let dispose: (() => void) | undefined
    let cancelled = false
    // The in-scene screens are painted on canvases: wait for fonts first.
    document.fonts.ready.then(() => {
      if (cancelled) return
      dispose = initPipelineScene(root, getComputedStyle(root).fontFamily, {
        embedded: embed,
        onStation: (id) => handlers.current.onStation?.(id),
        onReady: () => handlers.current.onReady?.(),
        bindLive: (show) => {
          showLive.current = show
          show(liveRef.current)
        },
      })
    })
    return () => {
      cancelled = true
      showLive.current = null
      dispose?.()
    }
  }, [embed])

  return (
    <div
      ref={rootRef}
      className={['aero-pipeline-3d', embed && 'embed', className].filter(Boolean).join(' ')}
      style={{ height }}
    >
      <style dangerouslySetInnerHTML={{ __html: STYLES }} />
      <div
        id="scene"
        role="img"
        aria-label="Interactive 3D model of the AeroVision pipeline with eight steps: Air Stations, Satellites and Weather, Collect, Check, Save, Retrieve and Calculate, AI Writes, Website. Drag to rotate, scroll or pinch to zoom. Hover or tap a station to take a closer look."
      />
      <div className="vignette" />

      <header className="topbar debug-ui">
        <div className="status" id="status">
          <i />
          <span id="status-text">Animation playing</span>
          <span>Version 2</span>
        </div>
      </header>

      <div id="journey" className="debug-ui">
        <div className="journey-icon">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none">
            <path d="M8 1.5v13M1.5 8h13M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeLinecap="round" />
          </svg>
        </div>
        <div>
          <strong id="journey-title">New reading</strong>
          <small id="journey-detail">A CPCB station measures the air</small>
        </div>
        <div className="track">
          <i id="journey-progress" />
        </div>
      </div>

      <div id="labels" />
      <div id="tooltip" role="tooltip" aria-hidden="true">
        <strong />
        <p />
      </div>

      <div className="controls debug-ui">
        <nav className="mode-bar" aria-label="Pipeline mode">
          <button data-mode="assembled" aria-pressed="true">
            <svg viewBox="0 0 16 16" fill="none">
              <path
                d="M8 1.5l6 3.3v6.4l-6 3.3-6-3.3V4.8L8 1.5zM2 4.8l6 3.4 6-3.4M8 8.2v6.3"
                stroke="currentColor"
                strokeLinejoin="round"
              />
            </svg>
            Assembled
          </button>
          <button data-mode="cutaway" aria-pressed="false">
            <svg viewBox="0 0 16 16" fill="none">
              <path
                d="M3 2h10v12H3zM8 2v12M10.5 4l2.5 2.5m-2.5 0L13 9m-2.5 0 2.5 2.5"
                stroke="currentColor"
                strokeLinejoin="round"
              />
            </svg>
            Cutaway
          </button>
          <button data-mode="stations" aria-pressed="false">
            <svg viewBox="0 0 16 16" fill="none">
              <path
                d="M8 1.5l6 3-6 3-6-3 6-3zM2 8l6 3 6-3M2 11.5l6 3 6-3"
                stroke="currentColor"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Stations
          </button>
          <button data-mode="order" aria-pressed="false">
            <svg viewBox="0 0 16 16" fill="none">
              <path d="M5 2.5l8 5.5-8 5.5v-11z" stroke="currentColor" strokeLinejoin="round" />
            </svg>
            Follow a reading
          </button>
        </nav>
        <nav className="camera-row" aria-label="Camera">
          <span className="caption">View</span>
          <button data-camera="overview" aria-pressed="true">
            Overview
          </button>
          <button data-camera="side" aria-pressed="false">
            Side
          </button>
          <button data-camera="top" aria-pressed="false">
            Top
          </button>
          <button data-camera="station" aria-pressed="false">
            Station
          </button>
          <button data-camera="flight" aria-pressed="false">
            Flight
          </button>
          <span className="divider" />
          <button id="play" aria-label="Pause the animation" aria-pressed="false">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
              <rect x="2" y="1" width="2.5" height="10" rx=".5" />
              <rect x="7.5" y="1" width="2.5" height="10" rx=".5" />
            </svg>
          </button>
        </nav>
      </div>

      <footer className="footer">
        <a
          className="wordmark"
          href="https://aero-vision.vercel.app/"
          target="_blank"
          rel="noopener noreferrer"
        >
          AeroVision · <span>academic open-science project</span>
        </a>
        <span className="hint debug-ui">
          <svg width="13" height="16" viewBox="0 0 13 16" fill="none">
            <rect x="2" y="1" width="9" height="14" rx="4.5" stroke="currentColor" />
            <path d="M6.5 4v3" stroke="currentColor" strokeLinecap="round" />
          </svg>
          Rotate. Zoom. Explore.
        </span>
      </footer>

      <div id="loading">
        <i />
        <span>Loading the 3D model</span>
      </div>
      <div id="error" role="alert">
        <strong>Could not start the 3D scene</strong>
        <p>Check that WebGL is turned on in your browser.</p>
        <button onClick={() => location.reload()}>Try again</button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// The scene: plate, five stations, conveyor, data packets, camera, labels and
// the embed API. All geometry and textures are procedural.
// initPipelineScene() returns a dispose function for React unmounts.
// ---------------------------------------------------------------------------

export interface StationInfo {
  id: StationId
  step: number
  name: string
  output: string
  icon: React.ReactNode
  category: string
  description: string
  actions: string[]
  method: string
  metrics: (live: PipelineLive) => { label: string; value: string }[]
  targetTab: string
  buttonLabel: string
}

const NOT_AVAILABLE = 'Not available'

export const STATIONS: StationInfo[] = [
  {
    id: 'ground',
    step: 1,
    name: 'Air Stations',
    output: 'Air readings',
    icon: <Radio className="w-5 h-5 text-sky-700" />,
    category: 'Where the data starts',
    description:
      'Air quality stations across India measure the air. The Central Pollution Control Board (CPCB) publishes all readings in one official public feed.',
    actions: ['Stations measure PM2.5, PM10, NO2, SO2, CO, O3 and NH3', 'CPCB publishes the readings of all stations in one feed'],
    method: 'The AQI is a 24-hour average, so it changes slowly.',
    metrics: ({ air }) => [
      { label: 'Stations with an AQI', value: air ? String(air.stations) : NOT_AVAILABLE },
      { label: 'Highest AQI', value: air ? `${air.example.aqi}, ${air.example.station}` : NOT_AVAILABLE },
      { label: 'Date of the data', value: air ? shortDate(air.date) : NOT_AVAILABLE },
    ],
    targetTab: 'pollutants',
    buttonLabel: 'Explore Pollutant Maps',
  },
  {
    id: 'satellite',
    step: 2,
    name: 'Satellites & Weather',
    output: 'HCHO, fires, wind',
    icon: <Satellite className="w-5 h-5 text-indigo-700" />,
    category: 'Where the data starts',
    description:
      'Satellites see what ground stations cannot: formaldehyde gas (HCHO) and active fires. A weather service adds wind, temperature and humidity.',
    actions: [
      'Sentinel-5P (TROPOMI) measures formaldehyde',
      'NASA FIRMS reports active fires',
      'Open-Meteo gives live wind and a 7-day forecast, with NOAA as backup for the wind',
    ],
    method: 'Satellite data arrives less often than air readings, so its date can be older.',
    metrics: ({ hcho, fires, windAt }) => [
      { label: hcho ? `HCHO readings, ${shortDate(hcho.date)}` : 'HCHO readings', value: hcho ? hcho.readings.toLocaleString('en-IN') : NOT_AVAILABLE },
      { label: fires ? `Fires in India, ${shortDate(fires.date)}` : 'Fires in India', value: fires ? String(fires.count) : NOT_AVAILABLE },
      { label: 'Wind data from', value: windAt ? shortDate(windAt) : NOT_AVAILABLE },
    ],
    targetTab: 'hcho',
    buttonLabel: 'Open HCHO Hotspots',
  },
  {
    id: 'collect',
    step: 3,
    name: 'Collect',
    output: 'Raw data',
    icon: <Download className="w-5 h-5 text-sky-700" />,
    category: 'Backend: collecting',
    description:
      'While the backend is running, a timer wakes up every 30 minutes and checks if our air and weather data has become old. If so, it downloads new data. Satellite and fire data is requested when someone opens a page that needs it.',
    actions: [
      'Air readings over 3 hours old: download the CPCB feed',
      'Weather over 6 hours old: download the new forecast',
      'Satellite or fire data over 1 day old: ask for newer data when a page needs it',
    ],
    method: 'If an air or weather download fails, the backend tries again at the next check.',
    metrics: ({ air, windAt }) => [
      { label: 'Air and weather check', value: 'Every 30 minutes' },
      { label: 'Newest air data', value: air ? shortDate(air.date) : NOT_AVAILABLE },
      { label: 'Newest wind data', value: windAt ? shortDate(windAt) : NOT_AVAILABLE },
    ],
    targetTab: 'weather',
    buttonLabel: 'Open Weather',
  },
  {
    id: 'check',
    step: 4,
    name: 'Check',
    output: 'Clean data',
    icon: <ShieldCheck className="w-5 h-5 text-emerald-700" />,
    category: 'Backend: collecting',
    description:
      'Raw data can have gaps and mistakes. The backend checks every station reading before it is saved, and skips what it cannot use.',
    actions: [
      'Does the reading have a place and a time?',
      'Are the values real numbers?',
      'Turn CPCB index values into real amounts (µg/m³)',
      'Match it to the right station',
    ],
    method: 'Some stations report too little for an AQI. Their AQI stays empty. The backend never fills it with a guess.',
    metrics: ({ air }) => [
      { label: 'Stations on the newest day', value: air ? String(air.received) : NOT_AVAILABLE },
      { label: 'With an AQI', value: air ? String(air.stations) : NOT_AVAILABLE },
      { label: 'Without an AQI', value: air ? String(air.received - air.stations) : NOT_AVAILABLE },
    ],
    targetTab: 'pollutants',
    buttonLabel: 'Explore Pollutant Maps',
  },
  {
    id: 'save',
    step: 5,
    name: 'Save',
    output: 'Saved rows',
    icon: <Database className="w-5 h-5 text-indigo-700" />,
    category: 'Backend: database (Supabase)',
    description:
      'Clean data goes into the Supabase database, in one table for each kind of data. It stays there, so the website can also show earlier days.',
    actions: [
      'cpcb_observations: air readings',
      'tropomi_products: satellite formaldehyde',
      'fire_records: fires',
      'meteorological_data: wind and weather',
    ],
    method: 'Every air reading is saved with its station and time, so the same reading is never stored twice.',
    metrics: ({ air, hcho, fires }) => [
      { label: air ? `Air readings, ${shortDate(air.date)}` : 'Air readings', value: air ? String(air.received) : NOT_AVAILABLE },
      { label: hcho ? `HCHO readings, ${shortDate(hcho.date)}` : 'HCHO readings', value: hcho ? hcho.readings.toLocaleString('en-IN') : NOT_AVAILABLE },
      { label: fires ? `Fires in India, ${shortDate(fires.date)}` : 'Fires in India', value: fires ? String(fires.count) : NOT_AVAILABLE },
    ],
    targetTab: 'fire',
    buttonLabel: 'Open Fires',
  },
  {
    id: 'process',
    step: 6,
    name: 'Retrieve & Calculate',
    output: 'Results',
    icon: <Cpu className="w-5 h-5 text-sky-700" />,
    category: 'Backend: answering (FastAPI)',
    description:
      'When someone opens a page, the page sends a request to the backend. The backend reads the saved rows from the database, does the calculations, and sends the answer back.',
    actions: [
      'Receive the request, for example "What is the AQI today?"',
      'Read the matching rows from the database',
      'Calculate averages, hotspots and wind paths',
      'Send the answer back with the date of the data',
    ],
    method: 'Hotspots are found with DBSCAN, Getis-Ord Gi*, Local Moran’s I and high percentiles. If the database cannot be reached, the last real answer is sent with its date.',
    metrics: ({ air, hotspots, hcho }) => [
      { label: 'Average AQI', value: air ? air.average.toFixed(1) : NOT_AVAILABLE },
      { label: 'HCHO hotspots', value: hotspots ? String(hotspots.points.length) : NOT_AVAILABLE },
      { label: 'Average HCHO (10⁻⁵ mol/m²)', value: hcho ? hcho.average.toFixed(2) : NOT_AVAILABLE },
    ],
    targetTab: 'transport',
    buttonLabel: 'Open Transport Analysis',
  },
  {
    id: 'ai',
    step: 7,
    name: 'AI Writes',
    output: 'Text and reports',
    icon: <Bot className="w-5 h-5 text-amber-700" />,
    category: 'Backend: explaining',
    description:
      'For insights and reports, the backend gives the calculated results to an AI, which explains them in words. Maps and charts do not need this step.',
    actions: [
      'Send the real results to Google Gemini',
      'If Gemini is busy, ask NVIDIA instead',
      'Check every number in the text against the data',
      'Remove sentences with wrong numbers',
    ],
    method: 'The AI only writes the words. The numbers come from the database.',
    metrics: () => [
      { label: 'Main AI', value: 'Google Gemini' },
      { label: 'Backup AI', value: 'NVIDIA' },
      { label: 'Numbers in the text', value: 'Checked' },
    ],
    targetTab: 'reports',
    buttonLabel: 'Open Reports',
  },
  {
    id: 'dashboard',
    step: 8,
    name: 'Website',
    output: 'Maps, charts, advice',
    icon: <Layers className="w-5 h-5 text-emerald-700" />,
    category: 'What visitors see (React)',
    description:
      'The website receives the answer and draws it: maps, charts, live wind, health advice and PDF reports. If data is older or missing, a notice says so.',
    actions: ['Draw the 2D and 3D maps and the charts', 'Work out a health risk score from 0 to 100', 'Show advice, reports and alert sign-up'],
    method: 'Between two stations, the map colours are estimated from the nearest stations.',
    metrics: ({ air }) => [
      { label: 'Average AQI in India', value: air ? `${air.average.toFixed(1)} (${aqiCategory(air.average)})` : NOT_AVAILABLE },
      { label: 'Stations rated Poor or worse', value: air ? `${air.poorOrWorse} of ${air.stations}` : NOT_AVAILABLE },
      { label: 'Date of the data', value: air ? shortDate(air.date) : NOT_AVAILABLE },
    ],
    targetTab: 'aqi',
    buttonLabel: 'Open AQI Overview',
  },
]

export default function AeroVisionPipeline3D({
  height,
  className,
  embed = false,
  onStation,
  onReady,
  onNavigateTab,
}: AeroVisionPipeline3DProps) {
  const [activeStationId, setActiveStationId] = useState<StationId>('ground')
  const [isPlaying, setIsPlaying] = useState(true)
  const [activeMode, setActiveMode] = useState<MachineMode>('assembled')
  const [activeCamera, setActiveCamera] = useState<MachineCamera>('overview')
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [showWorkflowModal, setShowWorkflowModal] = useState(false)
  const [live, setLive] = useState<PipelineLive>(EMPTY_LIVE)
  const [liveLoaded, setLiveLoaded] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      const values = await fetchPipelineLive()
      if (cancelled) return
      setLive(values)
      setLiveLoaded(true)
    }
    load()
    window.addEventListener('refresh-active-dashboard', load)
    return () => {
      cancelled = true
      window.removeEventListener('refresh-active-dashboard', load)
    }
  }, [])

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && !(document as any).webkitFullscreenElement) {
        if (containerRef.current?.requestFullscreen) {
          await containerRef.current.requestFullscreen()
        } else if ((containerRef.current as any)?.webkitRequestFullscreen) {
          await (containerRef.current as any).webkitRequestFullscreen()
        }
        setIsFullscreen(true)
      } else {
        if (document.exitFullscreen) {
          await document.exitFullscreen()
        } else if ((document as any).webkitExitFullscreen) {
          await (document as any).webkitExitFullscreen()
        }
        setIsFullscreen(false)
      }
    } catch {
      setIsFullscreen((prev) => !prev)
    }
    setTimeout(() => {
      window.dispatchEvent(new Event('resize'))
    }, 50)
  }

  useEffect(() => {
    const handleFullscreenChange = () => {
      const isFull = !!(document.fullscreenElement || (document as any).webkitFullscreenElement)
      setIsFullscreen(isFull)
      setTimeout(() => {
        window.dispatchEvent(new Event('resize'))
      }, 50)
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName)) return
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault()
        toggleFullscreen()
      } else if (e.key === '+' || e.key === '=') {
        window.__aeroPipeline?.zoomIn()
      } else if (e.key === '-' || e.key === '_') {
        window.__aeroPipeline?.zoomOut()
      } else if (e.key === 'r' || e.key === 'R') {
        window.__aeroPipeline?.resetZoom()
      }
    }

    document.addEventListener('fullscreenchange', handleFullscreenChange)
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange)
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  if (embed) {
    return (
      <AeroVisionPipelineCanvas
        height={height || '100vh'}
        className={className}
        embed={true}
        live={live}
        onStation={onStation}
        onReady={onReady}
      />
    )
  }

  const handleStationClick = (id: StationId) => {
    setActiveStationId(id)
    setActiveCamera('station')
    setActiveMode((mode) => (mode === 'order' ? 'assembled' : mode))
    onStation?.(id)
    const m = window.__aeroPipeline || window.__machine
    m?.focusStation(id)
  }

  const handleModeChange = (mode: MachineMode) => {
    setActiveMode(mode)
    if (mode === 'order' || activeCamera === 'station') setActiveCamera('overview')
    if (mode === 'order') setIsPlaying(true)
    const m = window.__aeroPipeline || window.__machine
    m?.setMode(mode)
  }

  const handleCameraChange = (cam: MachineCamera) => {
    setActiveCamera(cam)
    if (activeMode === 'order') setActiveMode('assembled')
    const m = window.__aeroPipeline || window.__machine
    m?.setCamera(cam)
  }

  const togglePlay = () => {
    const m = window.__aeroPipeline || window.__machine
    if (isPlaying) {
      m?.pause()
      setIsPlaying(false)
    } else {
      m?.play()
      setIsPlaying(true)
    }
  }

  const missing = liveLoaded ? NOT_AVAILABLE : 'Loading...'
  const activeStation = STATIONS.find((s) => s.id === activeStationId) || STATIONS[0]

  const navigateTo = (tab: string) => {
    if (onNavigateTab) {
      onNavigateTab(tab)
    } else {
      window.location.hash = tab
    }
  }

  return (
    <div className={`flex-1 p-4 md:p-6 lg:p-8 space-y-6 max-w-[1700px] mx-auto animate-fade-in font-sans ${className || ''}`}>
      {/* 1. Header & Live Indicator */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-slate-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="w-2.5 h-2.5 rounded-full bg-sky-500 animate-pulse" />
            <h2 className="text-2xl md:text-3xl font-heading font-extrabold tracking-tight text-slate-900">
              How AeroVision Works
            </h2>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-sky-50 text-sky-700 border border-sky-200/80">
              3D model
            </span>
          </div>
          <p className="text-slate-600 text-sm mt-1 max-w-3xl">
            See what the backend really does. It collects data, checks it and saves it. When you open a page, it
            retrieves the saved data, calculates the results and sends them back. The numbers are real.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowWorkflowModal(true)}
            className="glass-panel px-3 py-1.5 rounded-xl text-xs font-semibold text-sky-700 bg-sky-50/90 hover:bg-sky-100 border border-sky-200/90 transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs hover:shadow-xs"
          >
            <Workflow className="w-3.5 h-3.5 text-sky-700" />
            Read all 8 steps
          </button>
          {live.air && (
            <span className="glass-panel px-3 py-1.5 rounded-xl text-xs font-mono text-slate-600 border border-slate-200 shadow-2xs">
              Newest air data: {shortDate(live.air.date)}
            </span>
          )}
        </div>
      </div>

      {/* 2. Real values from each source */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="glass-card p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between text-slate-600 text-xs font-medium">
            <span>Stations</span>
            <Database className="w-4 h-4 text-sky-700" />
          </div>
          <p className="text-xl font-extrabold text-slate-900 mt-1 font-heading">{live.air ? live.air.stations : missing}</p>
          <span className="text-[11px] text-slate-600 block mt-0.5">{live.air ? `CPCB, ${shortDate(live.air.date)}` : 'CPCB'}</span>
        </div>

        <div className="glass-card p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between text-slate-600 text-xs font-medium">
            <span>HCHO hotspots</span>
            <Satellite className="w-4 h-4 text-indigo-700" />
          </div>
          <p className="text-xl font-extrabold text-slate-900 mt-1 font-heading">{live.hotspots ? live.hotspots.points.length : missing}</p>
          <span className="text-[11px] text-slate-600 block mt-0.5">{live.hotspots ? `Sentinel-5P, ${shortDate(live.hotspots.date)}` : 'Sentinel-5P'}</span>
        </div>

        <div className="glass-card p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between text-slate-600 text-xs font-medium">
            <span>Fires in India</span>
            <Flame className="w-4 h-4 text-rose-700" />
          </div>
          <p className="text-xl font-extrabold text-slate-900 mt-1 font-heading">{live.fires ? live.fires.count : missing}</p>
          <span className="text-[11px] text-slate-600 block mt-0.5">{live.fires ? `NASA FIRMS, ${shortDate(live.fires.date)}` : 'NASA FIRMS'}</span>
        </div>

        <div className="glass-card p-3.5 rounded-2xl border border-slate-200/80 shadow-2xs">
          <div className="flex items-center justify-between text-slate-600 text-xs font-medium">
            <span>Average AQI</span>
            <Activity className="w-4 h-4 text-amber-700" />
          </div>
          <p className="text-xl font-extrabold text-slate-900 mt-1 font-heading">{live.air ? live.air.average.toFixed(1) : missing}</p>
          <span className="text-[11px] text-slate-600 block mt-0.5">{live.air ? aqiCategory(live.air.average) : 'All of India'}</span>
        </div>
      </div>

      {/* 3. Stage Selector Ribbon */}
      <div className="space-y-2">
        <div className="flex justify-between items-center px-1">
          <span className="text-xs font-bold font-heading uppercase tracking-wider text-slate-600">
            Choose a step
          </span>
          <span className="text-[11px] text-slate-600 font-mono">
            Active: <strong className="text-sky-700">{activeStation.name}</strong> (Step {activeStation.step} of {STATIONS.length})
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
          {STATIONS.map((station) => {
            const isActive = station.id === activeStationId
            return (
              <button
                key={station.id}
                onClick={() => handleStationClick(station.id)}
                className={`relative flex items-center gap-3 p-3 rounded-xl border text-left transition-all duration-200 cursor-pointer ${
                  isActive
                    ? 'bg-sky-50/90 border-sky-500/80 shadow-xs ring-2 ring-sky-500/20'
                    : 'bg-white hover:bg-slate-50 border-slate-200/90 hover:border-slate-300'
                }`}
              >
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                    isActive ? 'bg-sky-600 [&_svg]:text-white shadow-xs' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {station.icon}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-mono font-bold text-sky-700">0{station.step}</span>
                    <h4 className="text-xs font-heading font-bold text-slate-900 truncate">{station.name}</h4>
                  </div>
                  <span className="text-[11px] text-slate-600 block truncate">{station.output}</span>
                </div>
                {isActive && (
                  <span className="w-2 h-2 rounded-full bg-sky-500 absolute right-2.5 top-2.5 animate-ping" />
                )}
              </button>
            )
          })}
        </div>
      </div>

      {/* 4. Centerpiece 3D Canvas Viewport in Studio Housing */}
      <div
        ref={containerRef}
        style={!isFullscreen && height ? { height } : undefined}
        className={`flex flex-col overflow-hidden bg-slate-950 relative transition-all duration-300 ${
          isFullscreen
            ? 'fixed inset-0 z-[999999] w-screen h-screen rounded-none m-0 p-0 border-none'
            : 'h-[760px] md:h-[720px] w-full min-h-[580px] rounded-3xl border border-slate-200/90 shadow-2xl'
        }`}
      >
        {/* Controls, in their own strip so they never cover the scene's words */}
        <div className="shrink-0 z-20 p-3 border-b border-slate-700/60 flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          {/* Left HUD: Mode Switcher */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-900/80 backdrop-blur-md border border-slate-700/60 rounded-xl shadow-lg">
            {(['assembled', 'stations', 'order'] as const).map((m) => (
              <button
                key={m}
                onClick={() => handleModeChange(m)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all first-letter:uppercase cursor-pointer ${
                  activeMode === m
                    ? 'bg-sky-600 text-white font-semibold shadow-xs'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
                }`}
              >
                {m === 'order' ? 'Follow a reading' : m}
              </button>
            ))}
          </div>

          {/* Right HUD: Camera Presets, Zoom Controls & Fullscreen */}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-900/80 backdrop-blur-md border border-slate-700/60 rounded-xl shadow-lg">
            {(['overview', 'side', 'top', 'station', 'flight'] as const).map((c) => (
              <button
                key={c}
                onClick={() => handleCameraChange(c)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-all capitalize cursor-pointer ${
                  activeCamera === c
                    ? 'bg-sky-600 text-white font-semibold shadow-2xs'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {c}
              </button>
            ))}

            <div className="w-px h-4 bg-slate-700 mx-1" />

            {/* Interactive Zoom Controls */}
            <button
              onClick={() => {
                const m = window.__aeroPipeline || window.__machine
                m?.zoomIn()
              }}
              className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              title="Zoom In (+)"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => {
                const m = window.__aeroPipeline || window.__machine
                m?.zoomOut()
              }}
              className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              title="Zoom Out (-)"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => {
                const m = window.__aeroPipeline || window.__machine
                m?.resetZoom()
              }}
              className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              title="Fit View / Reset Zoom (R)"
              aria-label="Reset zoom"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            <div className="w-px h-4 bg-slate-700 mx-1" />

            {/* Simulation Play / Pause */}
            <button
              onClick={togglePlay}
              className="p-1.5 text-slate-300 hover:text-white hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
              title={isPlaying ? 'Pause Simulation' : 'Resume Simulation'}
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            </button>

            <div className="w-px h-4 bg-slate-700 mx-1" />

            {/* Make Full Screen Button */}
            <button
              onClick={toggleFullscreen}
              className={`px-2.5 py-1.5 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 text-xs font-semibold ${
                isFullscreen
                  ? 'bg-sky-600 text-white font-bold shadow-xs'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800'
              }`}
              title={isFullscreen ? 'Exit Full Screen (Esc or F)' : 'Make Full Screen (F)'}
              aria-label={isFullscreen ? 'Exit full screen' : 'Make full screen'}
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Exit Full</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Full Screen</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* 3D Scene Viewport */}
        <AeroVisionPipelineCanvas
          height="auto"
          className="w-full flex-1"
          onStation={(id) => {
            setActiveStationId(id)
            setActiveCamera('station')
            setActiveMode((mode) => (mode === 'order' ? 'assembled' : mode))
            onStation?.(id)
          }}
          onReady={onReady}
          live={live}
        />
      </div>

      {/* 5. Detailed Station Workflow Inspector Card */}
      <div className="glass-panel p-6 rounded-3xl border border-slate-200 shadow-md">
        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-sky-50 border border-sky-200/80 flex items-center justify-center text-sky-700 shadow-xs">
              {activeStation.icon}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-bold text-sky-700">STEP {activeStation.step}</span>
                <span className="text-xs px-2 py-0.5 rounded-full font-semibold bg-slate-100 text-slate-700">
                  {activeStation.category}
                </span>
              </div>
              <h3 className="text-xl font-heading font-extrabold text-slate-900 mt-0.5">
                {activeStation.name}
              </h3>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => {
                handleModeChange('order')
                containerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
              }}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Follow a reading
            </button>
            <button
              onClick={() => navigateTo(activeStation.targetTab)}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              {activeStation.buttonLabel}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Station Scientific Breakdown */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-5">
          <div className="space-y-3">
            <h4 className="text-xs font-heading font-bold uppercase tracking-wider text-slate-600">
              What this step is
            </h4>
            <p className="text-xs text-slate-600 leading-relaxed">{activeStation.description}</p>
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-100 space-y-1">
              <span className="text-[11px] font-mono uppercase text-slate-600 font-bold block">It hands on</span>
              <p className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-500" />
                {activeStation.output}
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <h4 className="text-xs font-heading font-bold uppercase tracking-wider text-slate-600">
              What happens here
            </h4>
            <ul className="space-y-2">
              {activeStation.actions.map((action, idx) => (
                <li key={idx} className="flex items-start gap-2 text-xs text-slate-700">
                  <span className="w-4 h-4 rounded-full bg-sky-100 text-sky-700 flex items-center justify-center text-[11px] font-bold shrink-0 mt-0.5">
                    {idx + 1}
                  </span>
                  <span>{action}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-3">
            <h4 className="text-xs font-heading font-bold uppercase tracking-wider text-slate-600">
              Real numbers
            </h4>
            <div className="grid grid-cols-1 gap-2.5">
              {activeStation.metrics(live).map((m, idx) => (
                <div key={idx} className="flex items-center justify-between gap-3 p-2.5 bg-slate-50 rounded-xl border border-slate-100">
                  <span className="text-xs text-slate-600">{m.label}</span>
                  <span className="text-xs font-bold font-mono text-slate-900 text-right">
                    {m.value === NOT_AVAILABLE ? missing : m.value}
                  </span>
                </div>
              ))}
            </div>
            <div className="pt-2">
              <span className="text-[11px] font-mono uppercase text-slate-600 font-bold block mb-1">
                Good to know
              </span>
              <p className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-100 leading-snug">
                {activeStation.method}
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* 6. Interactive Workflow Guide Modal */}
      {showWorkflowModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 md:p-8 space-y-6">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-500/10 text-sky-700 flex items-center justify-center">
                  <Workflow className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-heading font-bold text-slate-900">
                    How AeroVision works, step by step
                  </h3>
                  <p className="text-xs text-slate-600">
                    The 8 steps shown in the 3D model.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowWorkflowModal(false)}
                className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              {STATIONS.map((station) => (
                <div key={station.id} className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-sky-500 text-white font-mono text-xs font-bold flex items-center justify-center">
                        0{station.step}
                      </span>
                      <h4 className="text-sm font-bold text-slate-900">{station.name}</h4>
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-200/70 text-slate-700 font-medium">
                        {station.output}
                      </span>
                    </div>
                    <button
                      onClick={() => {
                        setShowWorkflowModal(false)
                        navigateTo(station.targetTab)
                      }}
                      className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white transition-colors flex items-center gap-1 cursor-pointer"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Open page
                    </button>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{station.description}</p>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-2 border-t border-slate-100">
              <button
                onClick={() => setShowWorkflowModal(false)}
                className="px-5 py-2 rounded-xl text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white transition-colors cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export { AeroVisionPipeline3D as AgenticFactory3DDemo }

export type PipelineSceneOptions = {
  /** Clean hero: panels hidden, wheel and touch scroll the page. */
  embedded: boolean
  onStation?: (id: StationId) => void
  onReady?: () => void
  /** Hands out a function that repaints the screens with new real values. */
  bindLive?: (show: (live: PipelineLive) => void) => void
}

// AeroVision "Atmospheric Intelligence" palette
const ACCENT = '#4cd7f6' // cyan: safe air / primary signal
const WARN = '#ffb95f' // amber: moderate risk
const CRIT = '#ef4444' // red: hazardous
const INK = '#0b1326' // base navy
const PANEL = '#14213d'
const PAPER = '#eef3fb'

// India's real outline, scaled into a w × h box. `project` places a latitude and longitude in it.
const INDIA_RINGS = INDIA_GEOJSON.features[0].geometry.coordinates as number[][][][]
function indiaMap(x: number, y: number, w: number, h: number) {
  const project = (lon: number, lat: number): [number, number] => [x + ((lon - 68) / 29.5) * w, y + ((37.2 - lat) / 30.6) * h]
  const outline = new Path2D()
  for (const [ring] of INDIA_RINGS) {
    ring.forEach(([lon, lat], i) => {
      const [px, py] = project(lon, lat)
      if (i) outline.lineTo(px, py)
      else outline.moveTo(px, py)
    })
    outline.closePath()
  }
  return { project, outline }
}

function initPipelineScene(
  root: HTMLElement,
  fontFamily: string,
  options: PipelineSceneOptions
): () => void {
  const cleanups: Array<() => void> = []
  const frameWidth = () => root.clientWidth || window.innerWidth || 800
  const frameHeight = () => root.clientHeight || root.parentElement?.clientHeight || 640

  // Every listener goes through here, so dispose() can take it off again.
  const listen = (target: EventTarget, type: string, handler: (event: never) => void) => {
    const fn = handler as unknown as EventListener
    target.addEventListener(type, fn)
    cleanups.push(() => target.removeEventListener(type, fn))
  }

  function $<T extends HTMLElement = HTMLElement>(id: string): T {
    const el = root.querySelector<T>(`#${id}`)
    if (!el) throw new Error(`Scene markup is missing #${id}`)
    return el
  }

  function showError(message?: string) {
    $('loading').classList.add('done')
    $('error').style.display = 'block'
    if (message) $('error').querySelector('p')!.textContent = message
  }

  const dispose = () => {
    for (const fn of cleanups.reverse()) fn()
    cleanups.length = 0
  }

  try {
    const TAU = Math.PI * 2
    const embedded = options.embedded
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
    const palette = { accent: 0x4cd7f6, white: 0xeef3fb, dark: 0x0e1526, steel: 0x59616b }

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(33, frameWidth() / frameHeight(), 0.1, 150)
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      })
    } catch (e) {
      showError(
        'WebGL is not available. Turn on hardware acceleration in your browser settings and reload the page.'
      )
      throw e
    }
    renderer.setClearColor(0x000000, 0)
    renderer.setPixelRatio(Math.min(devicePixelRatio, frameWidth() < 900 ? 1.5 : 1.75))
    renderer.setSize(frameWidth(), frameHeight())
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.toneMapping = THREE.ACESFilmicToneMapping
    renderer.toneMappingExposure = 1.12
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFShadowMap
    renderer.localClippingEnabled = true
    $('scene').appendChild(renderer.domElement)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.065
    controls.enablePan = false
    controls.minDistance = 7
    controls.maxDistance = 55
    controls.minPolarAngle = 0.09
    controls.maxPolarAngle = Math.PI * 0.475
    controls.rotateSpeed = 0.48
    controls.zoomSpeed = 0.7
    // Embedded in a landing page: the wheel and the finger scroll the page, not the scene.
    if (embedded) {
      controls.enableZoom = false
      if (matchMedia('(pointer:coarse)').matches) controls.enableRotate = false
    }

    const pmrem = new THREE.PMREMGenerator(renderer)
    const room = new RoomEnvironment()
    const env = pmrem.fromScene(room, 0.04)
    scene.environment = env.texture
    scene.environmentIntensity = 0.62
    room.dispose()
    pmrem.dispose()

    scene.add(new THREE.HemisphereLight(0xd4e4f7, 0x1a2233, 2))
    const key = new THREE.DirectionalLight(0xf2f7ff, 4.2)
    key.position.set(-4, 12, 7)
    key.castShadow = true
    key.shadow.mapSize.set(2048, 2048)
    Object.assign(key.shadow.camera, { left: -10, right: 10, top: 9, bottom: -9, near: 0.5, far: 35 })
    key.shadow.normalBias = 0.035
    key.shadow.bias = -0.0002
    key.shadow.radius = 4
    scene.add(key)
    const rim = new THREE.DirectionalLight(0x9fdcf0, 3.1)
    rim.position.set(3, 7, -8)
    scene.add(rim)
    const warm = new THREE.PointLight(0xffc27a, 22, 20, 2)
    warm.position.set(-4, 5, 3)
    scene.add(warm)
    const front = new THREE.DirectionalLight(0xffffff, 1)
    front.position.set(5, 3, 10)
    scene.add(front)

    const mat = (
      color: number,
      metalness = 0.1,
      roughness = 0.4,
      extra: THREE.MeshStandardMaterialParameters = {}
    ) => new THREE.MeshStandardMaterial({ color, metalness, roughness, ...extra })

    const M = {
      body: mat(0x2a3140, 0.75, 0.29),
      base: mat(0x232a38, 0.85, 0.32),
      edge: mat(0x6b7686, 0.85, 0.24),
      chrome: mat(0xc3cad0, 0.92, 0.18),
      dark: mat(0x0e1420, 0.45, 0.38),
      rubber: mat(0x080d16, 0.1, 0.6),
      accent: mat(palette.accent, 0.52, 0.28),
      ivory: mat(0xdde5ee, 0.48, 0.26),
      copper: mat(0xd39a4a, 0.85, 0.3),
      black: mat(0x050909, 0, 0.6),
      light: mat(0x4cd7f6, 0.2, 0.25, { emissive: 0x4cd7f6, emissiveIntensity: 1.5 }),
      whiteLight: mat(0xeaf7ff, 0.1, 0.3, { emissive: 0xdff4ff, emissiveIntensity: 1.8 }),
      green: mat(0x9fe3c9, 0.1, 0.3, { emissive: 0x4fbf9a, emissiveIntensity: 0.7 }),
      glass: mat(0x81949e, 0.45, 0.16, { transparent: true, opacity: 0.19, depthWrite: false }),
      paper: mat(0xeef3fb, 0, 0.85),
      grass: mat(0x2f6b40, 0, 0.9),
      leaf: mat(0x2f8a4a, 0, 0.8),
      wood: mat(0x54361f, 0, 0.8),
      roof: mat(0xc44f2a, 0, 0.7, { flatShading: true }),
      brick: mat(0x9c3f2b, 0, 0.8),
      solar: mat(0x2456b0, 0.3, 0.3),
      gold: mat(0xe0ac4a, 0.6, 0.35),
      blue: mat(0x1860a8, 0.2, 0.4),
      skin: mat(0xb87850, 0, 0.7),
      shirt1: mat(0x1d5fa8, 0, 0.8),
      shirt2: mat(0xc9622a, 0, 0.8),
      shirt3: mat(0xe0a526, 0, 0.8),
      smoke: mat(0x9aa3ad, 0, 1, { transparent: true, opacity: 0.55, depthWrite: false }),
    }

    type Vec3 = [number, number, number]
    type Material = THREE.Material
    const geometries = new Map<string, THREE.BufferGeometry>()

    function boxGeo(w: number, h: number, d: number, r = 0.04) {
      const k = `b${w},${h},${d},${r}`
      if (!geometries.has(k))
        geometries.set(
          k,
          r
            ? new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 3, h / 3, d / 3))
            : new THREE.BoxGeometry(w, h, d)
        )
      return geometries.get(k)!
    }
    function box(
      parent: THREE.Object3D,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      m: Material = M.body,
      r = 0.04
    ) {
      const o = new THREE.Mesh(boxGeo(w, h, d, r), m)
      o.position.set(x, y, z)
      o.castShadow = true
      o.receiveShadow = true
      parent.add(o)
      return o
    }
    function cyl(
      parent: THREE.Object3D,
      r: number,
      h: number,
      x: number,
      y: number,
      z: number,
      m: Material = M.chrome,
      r2: number = r,
      segments = 24
    ) {
      const k = `c${r},${r2},${h},${segments}`
      if (!geometries.has(k)) geometries.set(k, new THREE.CylinderGeometry(r, r2, h, segments))
      const o = new THREE.Mesh(geometries.get(k)!, m)
      o.position.set(x, y, z)
      o.castShadow = true
      o.receiveShadow = true
      parent.add(o)
      return o
    }
    function ball(parent: THREE.Object3D, r: number, x: number, y: number, z: number, m: Material = M.chrome) {
      const k = `s${r}`
      if (!geometries.has(k)) geometries.set(k, new THREE.SphereGeometry(r, 12, 8))
      const o = new THREE.Mesh(geometries.get(k)!, m)
      o.position.set(x, y, z)
      parent.add(o)
      return o
    }
    function screw(parent: THREE.Object3D, x: number, y: number, z: number) {
      cyl(parent, 0.055, 0.026, x, y, z, M.chrome, undefined, 12)
      box(parent, 0.068, 0.005, 0.009, x, y + 0.014, z, M.dark, 0)
    }

    // Real values for the screens; they arrive after the scene has started.
    let live: PipelineLive = EMPTY_LIVE
    const aqiScale = getMapScale('aqi', '')
    const repaints: Array<() => void> = []
    type Draw = (ctx: CanvasRenderingContext2D, w: number, h: number) => void
    function canvasTexture(w: number, h: number, draw: Draw) {
      const c = document.createElement('canvas')
      c.width = w
      c.height = h
      const ctx = c.getContext('2d')!
      draw(ctx, w, h)
      const t = new THREE.CanvasTexture(c)
      t.colorSpace = THREE.SRGBColorSpace
      t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy())
      repaints.push(() => {
        ctx.save()
        draw(ctx, w, h)
        ctx.restore()
        t.needsUpdate = true
      })
      return { texture: t, canvas: c, ctx }
    }
    function print(
      ctx: CanvasRenderingContext2D,
      txt: string,
      x: number,
      y: number,
      size = 20,
      color = PAPER,
      weight = 500,
      maxWidth?: number
    ) {
      ctx.fillStyle = color
      ctx.font = `${weight} ${size}px ${fontFamily}`
      ctx.fillText(txt, x, y, maxWidth)
    }
    function screenMaterial(texture: THREE.Texture) {
      return new THREE.MeshBasicMaterial({ map: texture, toneMapped: false })
    }
    type Painted = THREE.Texture | { texture: THREE.Texture }
    function screen(parent: THREE.Object3D, w: number, h: number, x: number, y: number, z: number, tex: Painted) {
      const map = 'texture' in tex ? tex.texture : tex
      const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), screenMaterial(map))
      o.position.set(x, y, z)
      parent.add(o)
      return o
    }

    const machine = new THREE.Group()
    scene.add(machine)

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(70, 70), new THREE.ShadowMaterial({ opacity: 0.23 }))
    floor.rotation.x = -Math.PI / 2
    floor.position.y = -0.43
    floor.receiveShadow = true
    scene.add(floor)
    const shadow = canvasTexture(128, 128, (c, w, h) => {
      const g = c.createRadialGradient(64, 64, 12, 64, 64, 64)
      g.addColorStop(0, 'rgba(0,0,0,.8)')
      g.addColorStop(0.55, 'rgba(0,0,0,.45)')
      g.addColorStop(1, 'rgba(0,0,0,0)')
      c.fillStyle = g
      c.fillRect(0, 0, w, h)
    })
    const contact = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 13),
      new THREE.MeshBasicMaterial({ map: shadow.texture, transparent: true, depthWrite: false, opacity: 0.65 })
    )
    contact.rotation.x = -Math.PI / 2
    contact.position.y = -0.415
    scene.add(contact)

    // A chamfered, layered platform with engraved nomenclature and captive screws.
    box(machine, 12.8, 0.38, 8.25, 0, -0.09, 0, M.base, 0.17)
    box(machine, 12.6, 0.055, 8.08, 0, 0.13, 0, M.edge, 0.11)
    box(machine, 12.49, 0.09, 7.96, 0, 0.19, 0, M.body, 0.1)
    box(machine, 12.55, 0.027, 8.02, 0, -0.19, 0, M.dark, 0.06)
    box(machine, 11.9, 0.026, 0.032, 0, -0.17, 4.115, M.light, 0.01)
    for (const x of [-5.6, 5.6])
      for (const z of [-3.35, 3.35]) {
        cyl(machine, 0.39, 0.25, x, -0.31, z, M.rubber)
        cyl(machine, 0.29, 0.09, x, -0.4, z, M.dark)
        screw(machine, x, 0.253, z)
      }
    for (const x of [-6.02, 6.02]) for (const z of [-3.73, 3.73]) screw(machine, x, 0.255, z)

    const engraving = canvasTexture(1536, 176, (c, w, h) => {
      c.fillStyle = '#1b2333'
      c.fillRect(0, 0, w, h)
      c.strokeStyle = '#3d4a63'
      c.lineWidth = 2
      c.strokeRect(2, 2, w - 4, h - 4)
      print(c, 'AEROVISION', 45, 79, 40, '#dbe6f5', 650)
      print(c, '·  collect  ·  check  ·  save  ·  retrieve  ·  calculate  ·  show', 345, 79, 34, '#a9b6cb', 450)
      print(c, 'Cards carry the data. The amber light is a visitor asking the backend for it.', 47, 133, 27, '#a9b6cb', 500)
      print(c, 'Version 2', 1390, 130, 23, ACCENT)
    })
    const plate = screen(machine, 7.35, 0.84, -0.4, 0.25, 3.51, engraving)
    plate.rotation.x = -Math.PI / 2
    for (let i = 0; i < 16; i++) box(machine, 0.015, 0.009, 0.11 + (i % 4) * 0.035, -5.6 + i * 0.09, 0.249, 3.5, M.edge, 0)

    // Faint drafting marks (like latitude rings) stay local to the machine.
    const drafting = new THREE.Group()
    scene.add(drafting)
    const lineMat = new THREE.LineBasicMaterial({ color: 0x4c6f86, transparent: true, opacity: 0.16 })
    const draftingPoints: THREE.Vector3[] = []
    for (const r of [7.5, 8.1])
      for (let i = 0; i < 120; i++)
        for (const j of [i, i + 1]) {
          const a = (j / 120) * TAU
          draftingPoints.push(new THREE.Vector3(Math.cos(a) * r, -0.4, Math.sin(a) * r * 0.72))
        }
    for (let i = 0; i < 52; i++) {
      const a = (i / 52) * TAU
      const r = 8.1
      draftingPoints.push(
        new THREE.Vector3(Math.cos(a) * r, -0.395, Math.sin(a) * r * 0.72),
        new THREE.Vector3(
          Math.cos(a) * (r + (i % 4 === 0 ? 0.16 : 0.07)),
          -0.395,
          Math.sin(a) * (r + (i % 4 === 0 ? 0.16 : 0.07)) * 0.72
        )
      )
    }
    drafting.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(draftingPoints), lineMat))

    // The five stations, left to right along the belt. `step` is the station's place in the
    // data flow; `output` is what it hands on.
    type StationDef = {
      id: StationId
      name: string
      step: number
      output: string
      pos: Vec3
      desc: string
    }
    type Station = StationDef & {
      group: THREE.Group
      base: THREE.Vector3
      glowMat: THREE.MeshStandardMaterial
      label: HTMLDivElement
      index: number
      anchor: THREE.Vector3
    }
    // Back row, left to right: collecting. Front row, right to left: answering.
    const BACK = -2.9
    const FRONT = 1.75
    const definitions: StationDef[] = [
      { id: 'ground', name: 'Air Stations', step: 1, output: 'air readings', pos: [-4.65, 0.29, BACK], desc: 'CPCB stations across India measure the air.' },
      { id: 'satellite', name: 'Satellites & Weather', step: 2, output: 'HCHO, fires, wind', pos: [-1.55, 0.29, BACK], desc: 'Satellites see formaldehyde and fires. Open-Meteo gives wind and weather.' },
      { id: 'collect', name: 'Collect', step: 3, output: 'raw data', pos: [1.55, 0.29, BACK], desc: 'Every 30 minutes the backend checks if its air and weather data is old, and downloads new data.' },
      { id: 'check', name: 'Check', step: 4, output: 'clean data', pos: [4.65, 0.29, BACK], desc: 'Every station reading is checked. Unusable ones are skipped, never guessed.' },
      { id: 'save', name: 'Save', step: 5, output: 'saved rows', pos: [4.65, 0.29, FRONT], desc: 'Clean data is stored in the Supabase database.' },
      { id: 'process', name: 'Retrieve & Calculate', step: 6, output: 'results', pos: [1.55, 0.29, FRONT], desc: 'When a page asks, the backend reads the saved data, calculates, and answers.' },
      { id: 'ai', name: 'AI Writes', step: 7, output: 'text, reports', pos: [-1.55, 0.29, FRONT], desc: 'An AI explains the results in words. Its numbers are checked.' },
      { id: 'dashboard', name: 'Website', step: 8, output: 'maps, charts, advice', pos: [-4.65, 0.29, FRONT], desc: 'The website draws the answer as maps, charts, advice and reports.' },
    ]
    // Names stand above the back row, and in front of the front row so they never cover the belt.
    const NAME_HEIGHT: Partial<Record<StationId, number>> = { ground: 2.7, satellite: 2.95, collect: 1.9, check: 1.9 }
    const stations: Station[] = []
    const cutPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 10)
    const shellMaterials: THREE.Material[] = []
    function shell<T extends THREE.Material>(m: T): T {
      const s = m.clone() as T
      s.clippingPlanes = [cutPlane]
      s.clipShadows = true
      s.side = THREE.DoubleSide
      shellMaterials.push(s)
      return s
    }
    const S = { body: shell(M.body), ivory: shell(M.ivory), accent: shell(M.accent), edge: shell(M.edge) }

    definitions.forEach((d, i) => {
      const group = new THREE.Group()
      group.position.fromArray(d.pos)
      machine.add(group)
      const glowMat = M.light.clone()
      glowMat.emissiveIntensity = 0.5
      box(group, 2.05, 0.12, 1.78, 0, 0.03, 0, M.dark, 0.1)
      box(group, 1.97, 0.03, 1.7, 0, 0.12, 0, glowMat, 0.09)
      box(group, 2.03, 0.17, 1.75, 0, 0.215, 0, M.body, 0.1)
      for (const x of [-0.85, 0.85]) for (const z of [-0.7, 0.7]) screw(group, x, 0.311, z)
      const plaque = canvasTexture(512, 116, (c, w, h) => {
        c.fillStyle = '#0e1524'
        c.fillRect(0, 0, w, h)
        print(c, String(d.step).padStart(2, '0'), 24, 76, 42, ACCENT, 550)
        print(c, d.name.toUpperCase(), 105, 74, 31, '#d7e0ee', 550, 390)
      })
      screen(group, 1.54, 0.345, 0, 0.27, 0.891, plaque)

      const label = document.createElement('div')
      label.className = 'station-label'
      label.innerHTML = `<div class="stem"></div><div class="label-card"><div class="label-title"><span>${String(d.step).padStart(2, '0')}</span><b>${d.name}</b></div><div class="label-meta">${d.output[0].toUpperCase()}${d.output.slice(1)}</div></div>`
      $('labels').appendChild(label)
      cleanups.push(() => label.remove())
      stations.push({
        ...d,
        group,
        base: new THREE.Vector3(...d.pos),
        glowMat,
        label,
        index: i,
        anchor: d.id in NAME_HEIGHT ? new THREE.Vector3(0, NAME_HEIGHT[d.id], 0) : new THREE.Vector3(0, -0.35, 1.05),
      })
    })

    function tree(parent: THREE.Object3D, x: number, z: number, s = 1) {
      cyl(parent, 0.035 * s, 0.3 * s, x, 0.3 + 0.15 * s, z, M.wood)
      cyl(parent, 0, 0.4 * s, x, 0.3 + 0.45 * s, z, M.leaf, 0.22 * s, 10)
      cyl(parent, 0, 0.34 * s, x, 0.3 + 0.67 * s, z, M.leaf, 0.17 * s, 10)
    }

    const place = (id: StationId) => stations.find((s) => s.id === id)!.group

    // A board that lists what a step does; the highlighted row moves down the list.
    const boards: Array<(t: number) => void> = []
    function board(parent: THREE.Object3D, at: Vec3, w: number, title: string, rows: () => Array<[string, string]>) {
      let active = 0
      const tex = canvasTexture(640, 340, (c) => {
        c.fillStyle = '#0d1729'
        c.fillRect(0, 0, 640, 340)
        print(c, title, 25, 45, 29, '#dbe6f5', 650)
        rows().forEach(([name, detail], i) => {
          const y = 66 + i * 66
          c.fillStyle = i === active ? '#1f4a72' : '#18253f'
          c.fillRect(21, y, 598, 58)
          c.fillStyle = i === active ? ACCENT : '#4a5b7c'
          c.fillRect(21, y, 9, 58)
          print(c, name, 46, y + 39, 27, '#eef3fb', 650, 190)
          print(c, detail, 246, y + 38, 26, '#c4d2e6', 500, 362)
        })
      })
      const repaint = repaints[repaints.length - 1]
      boards.push((t) => {
        const next = Math.floor(t / 1.6) % rows().length
        if (next === active) return
        active = next
        repaint()
      })
      const g = new THREE.Group()
      g.position.set(...at)
      g.rotation.x = -0.3
      parent.add(g)
      const h = w * 0.531
      box(g, w + 0.07, h + 0.07, 0.05, 0, h / 2 + 0.05, 0, M.dark, 0.03)
      screen(g, w, h, 0, h / 2 + 0.05, 0.028, tex)
    }

    // ---- Step 2: a satellite scans India from above; a dish receives the data. ----
    const satellite = place('satellite')
    const indiaTile = indiaMap(56, 30, 400, 452)
    const indiaTex = canvasTexture(512, 512, (c, w, h) => {
      c.fillStyle = '#1c5f9e'
      c.fillRect(0, 0, w, h)
      c.fillStyle = '#5fae6e'
      c.fill(indiaTile.outline)
      c.strokeStyle = '#e8f3ea'
      c.lineWidth = 3
      c.stroke(indiaTile.outline)
      for (const p of live.hotspots?.points ?? []) {
        const [x, y] = indiaTile.project(p.lon, p.lat)
        c.fillStyle = CRIT
        c.beginPath()
        c.arc(x, y, 7, 0, TAU)
        c.fill()
      }
    })
    const ground2d = screen(satellite, 1.36, 1.36, -0.28, 0.312, 0.02, indiaTex)
    ground2d.rotation.x = -Math.PI / 2
    const scanHead = new THREE.Group()
    satellite.add(scanHead)
    scanHead.position.set(-0.28, 2.5, 0)
    scanHead.userData.moving = true
    const craft = new THREE.Group()
    craft.rotation.set(0.12, 0.35, 0.1)
    scanHead.add(craft)
    box(craft, 0.44, 0.44, 0.44, 0, 0, 0, M.gold, 0.03)
    cyl(craft, 0.03, 0.12, 0, 0.27, 0, M.chrome)
    ball(craft, 0.05, 0, 0.35, 0, M.light)
    cyl(craft, 0.05, 0.12, 0, -0.27, 0, M.chrome, 0.15)
    for (const side of [-1, 1]) {
      cyl(craft, 0.022, 0.24, side * 0.3, 0, 0, M.chrome).rotation.z = Math.PI / 2
      box(craft, 0.72, 0.025, 0.42, side * 0.72, 0, 0, M.solar, 0.01)
      for (let i = 0; i < 4; i++) box(craft, 0.012, 0.032, 0.42, side * (0.45 + i * 0.18), 0, 0, M.ivory, 0)
      box(craft, 0.72, 0.032, 0.012, side * 0.72, 0, 0, M.ivory, 0)
    }
    const beam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.42, 1.85, 28, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x4cd7f6, transparent: true, opacity: 0.2, side: THREE.DoubleSide, depthWrite: false })
    )
    beam.position.y = -1.25
    scanHead.add(beam)
    // Receiving dish
    cyl(satellite, 0.05, 0.42, 0.7, 0.5, -0.5, M.chrome, 0.1)
    const dish = new THREE.Mesh(new THREE.SphereGeometry(0.4, 24, 10, 0, TAU, 0, 0.95), M.ivory.clone())
    dish.material.side = THREE.DoubleSide
    const dishGroup = new THREE.Group()
    dishGroup.position.set(0.7, 0.82, -0.5)
    dishGroup.rotation.set(0.25, 0, 0.55)
    satellite.add(dishGroup)
    dish.rotation.x = Math.PI
    dish.position.y = 0.32
    dishGroup.add(dish)
    cyl(dishGroup, 0.012, 0.36, 0, 0.14, 0, M.chrome)
    ball(dishGroup, 0.045, 0, 0.33, 0, M.roof)

    // The HCHO map painted on the satellite's output screen (reused on the dashboard and packets).
    const hchoTexture = canvasTexture(384, 640, () => {})
    const hchoMap = indiaMap(36, 112, 312, 346)
    // The map itself only changes with the data, so it is painted once per update.
    const hchoBase = canvasTexture(384, 640, (c, w, h) => {
      c.fillStyle = INK
      c.fillRect(0, 0, w, h)
      print(c, 'Formaldehyde hotspots', 28, 52, 25, ACCENT, 650)
      print(c, live.hotspots ? `Sentinel-5P · ${shortDate(live.hotspots.date)}` : 'Sentinel-5P', 28, 84, 19, '#a9b6cb', 500)
      c.fillStyle = PANEL
      c.fill(hchoMap.outline)
      c.strokeStyle = ACCENT
      c.lineWidth = 2
      c.stroke(hchoMap.outline)
      const points = live.hotspots?.points ?? []
      const values = points.map((p) => p.value)
      const low = Math.min(...values)
      const range = Math.max(...values) - low || 1
      for (const p of points) {
        const [x, y] = hchoMap.project(p.lon, p.lat)
        c.fillStyle = (p.value - low) / range > 0.5 ? CRIT : WARN
        c.globalAlpha = 0.85
        c.beginPath()
        c.arc(x, y, 5.5, 0, TAU)
        c.fill()
      }
      c.globalAlpha = 1
      if (points.length) {
        c.fillStyle = WARN
        c.fillRect(28, 480, 16, 16)
        print(c, 'high', 52, 495, 18, '#a9b6cb')
        c.fillStyle = CRIT
        c.fillRect(120, 480, 16, 16)
        print(c, 'highest', 144, 495, 18, '#a9b6cb')
      }
    })
    function drawHcho(t: number) {
      const c = hchoTexture.ctx
      c.drawImage(hchoBase.canvas, 0, 0)
      // rotating ticker
      c.fillStyle = '#0f1a30'
      c.beginPath()
      c.roundRect(25, 516, 334, 82, 12)
      c.fill()
      c.strokeStyle = 'rgba(76,215,246,.28)'
      c.lineWidth = 1.5
      c.stroke()
      const texts = [
        live.hotspots ? `${live.hotspots.points.length} hotspots` : 'Hotspots: not available',
        live.hcho ? `${live.hcho.readings.toLocaleString('en-IN')} satellite readings` : 'HCHO: not available',
        live.fires ? `${live.fires.count} fires · ${shortDate(live.fires.date)}` : 'Fires: not available',
        live.windAt ? `Wind · ${shortDate(live.windAt)}` : 'Wind: not available',
      ]
      const n = Math.floor(t * 0.5) % 4
      print(c, texts[n], 43, 552, 23, PAPER, 550, 300)
      print(c, texts[(n + 1) % 4], 43, 584, 23, '#a9b6cb', 500, 300)
      c.fillStyle = ACCENT
      c.fillRect(27, 619, Math.max(10, ((t * 0.13) % 1) * 330), 5)
      hchoTexture.texture.needsUpdate = true
    }
    drawHcho(0)
    // The results on a tablet beside the map
    const tablet = new THREE.Group()
    tablet.position.set(0.72, 0.3, 0.42)
    tablet.rotation.set(-0.16, 0.12, 0)
    satellite.add(tablet)
    box(tablet, 0.54, 0.88, 0.05, 0, 0.45, 0, M.dark, 0.03)
    screen(tablet, 0.49, 0.81, 0, 0.45, 0.028, hchoTexture)

    // ---- Steps 3 to 7: the backend. ----
    const collect = place('collect')
    const check = place('check')
    const save = place('save')
    const process = place('process')
    const ai = place('ai')
    const rackTex = canvasTexture(128, 344, () => {})
    function drawRack(t: number) {
      const c = rackTex.ctx
      c.fillStyle = '#111a2b'
      c.fillRect(0, 0, 128, 344)
      for (let i = 0; i < 9; i++) {
        c.fillStyle = '#2a3850'
        c.fillRect(8, 10 + i * 37, 112, 29)
        for (let j = 0; j < 3; j++) {
          c.fillStyle = Math.sin(t * 5 + i * 2.3 + j * 1.7) > -0.2 ? ['#5ee08a', ACCENT, WARN][j] : '#17233a'
          c.fillRect(16 + j * 16, 20 + i * 37, 9, 9)
        }
        c.fillStyle = '#4a5b7c'
        c.fillRect(72, 22 + i * 37, 40, 5)
      }
      rackTex.texture.needsUpdate = true
    }
    drawRack(0)
    function rack(parent: THREE.Object3D, x: number) {
      box(parent, 0.52, 1.38, 0.62, x, 0.99, -0.42, S.edge, 0.03)
      screen(parent, 0.46, 1.28, x, 0.99, -0.104, rackTex)
    }

    // Collect: a server and a clock that wakes it up
    rack(collect, -0.55)
    cyl(collect, 0.035, 0.8, 0.42, 0.7, -0.45, M.chrome)
    const clockFace = canvasTexture(256, 256, (c) => {
      c.fillStyle = PAPER
      c.fillRect(0, 0, 256, 256)
      c.fillStyle = '#184890'
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU
        c.beginPath()
        c.arc(128 + Math.cos(a) * 100, 128 + Math.sin(a) * 100, i % 3 ? 5 : 10, 0, TAU)
        c.fill()
      }
    })
    const clock = new THREE.Group()
    clock.position.set(0.42, 1.38, -0.4)
    collect.add(clock)
    cyl(clock, 0.42, 0.1, 0, 0, 0, M.blue, undefined, 36).rotation.x = Math.PI / 2
    const dial = new THREE.Mesh(new THREE.CircleGeometry(0.37, 36), screenMaterial(clockFace.texture))
    dial.position.z = 0.053
    clock.add(dial)
    const hands = [0.3, 0.2].map((length, i) => {
      const hand = new THREE.Group()
      hand.position.z = 0.066 + i * 0.012
      hand.userData.moving = true
      clock.add(hand)
      box(hand, 0.03 + i * 0.012, length, 0.01, 0, length / 2, 0, M.dark, 0)
      return hand
    })
    board(collect, [0.05, 0.3, 0.45], 1.25, 'Collect', () => [
      ['Every 30 min', 'is our data old?'],
      ['Air', 'new after 3 hours'],
      ['Weather', 'new after 6 hours'],
      ['HCHO, fires', 'when a page needs it'],
    ])

    // Check: a magnifying glass over a reading
    box(check, 0.62, 0.8, 0.04, -0.4, 0.8, -0.5, M.paper, 0.01).rotation.x = -0.1
    for (let i = 0; i < 4; i++) box(check, 0.4, 0.05, 0.02, -0.4, 1.06 - i * 0.15, -0.455 + i * 0.015, M.blue, 0)
    const lens = new THREE.Group()
    lens.userData.moving = true
    check.add(lens)
    lens.add(new THREE.Mesh(new THREE.TorusGeometry(0.33, 0.045, 10, 36), M.gold))
    const lensGlass = new THREE.Mesh(new THREE.CircleGeometry(0.32, 32), M.glass)
    lens.add(lensGlass)
    const handle = cyl(lens, 0.05, 0.46, 0.4, -0.4, 0, M.wood)
    handle.rotation.z = Math.PI / 4
    const tickTex = canvasTexture(128, 128, (c, w, h) => {
      c.fillStyle = '#1f8a4c'
      c.fillRect(0, 0, w, h)
      print(c, '✓', 22, 102, 104, '#ffffff', 700)
    })
    box(check, 0.46, 0.46, 0.06, 0.6, 1.25, -0.5, M.ivory, 0.03)
    screen(check, 0.4, 0.4, 0.6, 1.25, -0.466, tickTex)
    cyl(check, 0.03, 0.75, 0.6, 0.66, -0.5, M.chrome)
    board(check, [0, 0.3, 0.45], 1.25, 'Check every reading', () => [
      ['Place, time', 'must be there'],
      ['Values', 'must be numbers'],
      ['Units', 'index to µg/m³'],
      ['Gaps', 'left empty, no guess'],
    ])

    // Save: the database
    for (let i = 0; i < 4; i++) {
      cyl(save, 0.52, 0.24, -0.3, 0.43 + i * 0.31, -0.25, M.blue, undefined, 40)
      cyl(save, 0.5, 0.07, -0.3, 0.585 + i * 0.31, -0.25, i === 3 ? M.ivory : M.light, undefined, 40)
    }
    board(save, [0.12, 0.3, 0.48], 1.25, 'Database tables', () => [
      ['Air', 'cpcb_observations'],
      ['HCHO', 'tropomi_products'],
      ['Fires', 'fire_records'],
      ['Weather', 'meteorological_data'],
    ])

    // Retrieve and calculate
    rack(process, -0.6)
    rack(process, -0.04)
    rack(process, 0.52)
    board(process, [0, 0.3, 0.45], 1.35, 'Answer a request', () => [
      ['Retrieve', live.air ? `${live.air.received} saved readings` : 'saved rows'],
      ['Average', live.air ? `AQI ${live.air.average.toFixed(1)}` : 'not available'],
      ['Hotspots', live.hotspots ? `${live.hotspots.points.length} found` : 'not available'],
      ['Send', 'the answer and its date'],
    ])

    // The AI
    const robot = new THREE.Group()
    robot.position.set(-0.45, 0.3, -0.3)
    robot.rotation.y = 0.2
    robot.scale.setScalar(1.6)
    robot.userData.moving = true
    ai.add(robot)
    for (const x of [-0.09, 0.09]) box(robot, 0.1, 0.12, 0.14, x, 0.06, 0, M.dark, 0.02)
    box(robot, 0.36, 0.32, 0.26, 0, 0.28, 0, M.ivory, 0.06)
    box(robot, 0.16, 0.1, 0.02, 0, 0.3, 0.135, M.light, 0.01)
    for (const x of [-0.23, 0.23]) box(robot, 0.08, 0.26, 0.1, x, 0.28, 0.02, M.blue, 0.03)
    const robotHead = new THREE.Group()
    robotHead.position.y = 0.6
    robotHead.userData.moving = true
    robot.add(robotHead)
    box(robotHead, 0.44, 0.32, 0.32, 0, 0, 0, M.ivory, 0.07)
    box(robotHead, 0.35, 0.2, 0.02, 0, 0, 0.16, M.dark, 0.01)
    for (const x of [-0.08, 0.08]) ball(robotHead, 0.038, x, 0.01, 0.175, M.light)
    cyl(robotHead, 0.012, 0.13, 0, 0.22, 0, M.chrome)
    ball(robotHead, 0.04, 0, 0.3, 0, M.roof)
    board(ai, [0, 0.3, 0.5], 1.2, 'AI explains', () => [
      ['Gemini', 'writes the text'],
      ['NVIDIA', 'is the backup'],
      ['Numbers', 'checked with the data'],
      ['Reports', 'ready as PDF'],
    ])

    // ---- Step 8: the website on a laptop and a phone, and the person using it. ----
    const website = place('dashboard')
    const dashboard = new THREE.Group()
    dashboard.scale.setScalar(0.84)
    dashboard.position.set(-0.18, 0.05, 0)
    website.add(dashboard)
    box(dashboard, 1.84, 0.07, 0.92, -0.04, 0.345, 0.2, M.edge, 0.03)
    for (let row = 0; row < 4; row++)
      for (let i = 0; i < 12; i++) box(dashboard, 0.11, 0.016, 0.085, -0.74 + i * 0.127, 0.386, -0.06 + row * 0.108, M.dark, 0)
    box(dashboard, 0.5, 0.008, 0.2, -0.04, 0.384, 0.5, M.body, 0)
    const lid = new THREE.Group()
    lid.position.set(-0.04, 0.37, -0.28)
    lid.rotation.x = -0.2
    dashboard.add(lid)
    box(lid, 1.86, 1.26, 0.06, 0, 0.63, 0, M.edge, 0.03)
    const webTexture = canvasTexture(896, 592, (c, w) => {
      c.fillStyle = '#0f1a30'
      c.fillRect(0, 0, w, 592)
      c.fillStyle = '#16233f'
      c.fillRect(0, 0, w, 56)
      c.fillStyle = '#3b4a6b'
      for (let i = 0; i < 3; i++) {
        c.beginPath()
        c.arc(26 + i * 19, 27, 4, 0, TAU)
        c.fill()
      }
      print(c, 'AeroVision', 33, 100, 22, ACCENT, 650)
      print(c, 'AQI    Pollutants    Health    HCHO', 520, 98, 18, '#a9b6cb')
      c.fillStyle = PANEL
      c.beginPath()
      c.roundRect(32, 131, 287, 401, 10)
      c.fill()
      print(c, 'Air quality in India', 359, 190, 38, '#e8eefc', 600)
      if (live.air) {
        const color = colorForValue(aqiScale, live.air.average)
        print(c, live.air.average.toFixed(0), 356, 330, 132, '#f2f6fc', 650)
        c.fillStyle = color
        c.fillRect(620, 262, 26, 26)
        print(c, aqiCategory(live.air.average), 660, 285, 28, '#e8eefc', 600)
        print(c, 'average AQI', 620, 325, 24, '#a9b6cb')
        print(c, `Highest: ${live.air.example.aqi}, ${live.air.example.station}, ${live.air.example.city}`, 362, 400, 26, '#dbe6f5', 500, 500)
        print(c, `${live.air.stations} stations · ${shortDate(live.air.date)}`, 362, 445, 26, '#a9b6cb', 500, 500)
      } else {
        print(c, 'Data not available', 362, 290, 34, '#a9b6cb', 550)
      }
      print(c, 'Maps · charts · live wind', 362, 515, 26, ACCENT, 550)
      print(c, 'AeroVision · Version 2', 33, 571, 18, '#8fa2bf')
    })
    screen(lid, 1.76, 1.163, 0, 0.63, 0.032, webTexture)
    screen(lid, 0.558, 0.782, -0.534, 0.557, 0.036, hchoTexture)
    const flyAlert = new THREE.Group()
    flyAlert.userData.moving = true
    dashboard.add(flyAlert)
    flyAlert.rotation.set(-0.12, 0.2, 0)
    flyAlert.position.set(0.8, 0.31, 0.66)
    box(flyAlert, 0.43, 0.74, 0.05, 0, 0.37, 0, M.dark, 0.04)
    const alertTex = canvasTexture(220, 290, (c, w, h) => {
      c.fillStyle = PAPER
      c.fillRect(0, 0, w, h)
      c.fillStyle = INK
      c.fillRect(15, 16, 190, 168)
      c.fillStyle = WARN
      c.beginPath()
      c.moveTo(110, 50)
      c.lineTo(160, 142)
      c.lineTo(60, 142)
      c.closePath()
      c.fill()
      print(c, '!', 100, 132, 62, INK, 700)
      print(c, live.air ? `${live.air.poorOrWorse} stations` : 'Air quality', 17, 226, 30, '#1d2a44', 650, 186)
      print(c, live.air ? 'Poor or worse' : 'not available', 17, 262, 25, '#3b4a66', 550, 186)
    })
    screen(flyAlert, 0.385, 0.66, 0, 0.37, 0.028, alertTex)

    // ---- Step 1: an air monitoring station, next to what it measures. ----
    const ground = place('ground')
    box(ground, 1.96, 0.04, 1.68, 0, 0.31, 0, M.grass, 0.02)
    box(ground, 1.24, 1.2, 0.8, 0.28, 0.92, -0.12, S.ivory, 0.03)
    box(ground, 1.38, 0.08, 0.96, 0.28, 1.56, -0.12, S.accent, 0.03)
    for (const x of [0, 0.3]) {
      cyl(ground, 0.03, 0.36, x, 1.76, -0.2, M.chrome)
      cyl(ground, 0.03, 0.09, x, 1.98, -0.2, M.ivory, 0.11)
    }
    // Wind meter
    cyl(ground, 0.022, 0.9, 0.74, 2.05, -0.3, M.chrome)
    const cups = new THREE.Group()
    cups.position.set(0.74, 2.52, -0.3)
    cups.userData.moving = true
    ground.add(cups)
    for (let i = 0; i < 3; i++) {
      const arm = new THREE.Group()
      arm.rotation.y = (i / 3) * TAU
      cups.add(arm)
      box(arm, 0.24, 0.016, 0.016, 0.12, 0, 0, M.chrome, 0)
      ball(arm, 0.065, 0.26, 0, 0, M.roof)
    }
    // A factory chimney and its smoke
    box(ground, 0.42, 0.42, 0.44, -0.72, 0.52, -0.5, M.brick, 0.02)
    cyl(ground, 0.085, 0.95, -0.78, 1.15, -0.5, M.brick, 0.13)
    cyl(ground, 0.092, 0.1, -0.78, 1.5, -0.5, M.ivory, 0.096)
    const puffs = Array.from({ length: 5 }, () => {
      const puff = ball(ground, 0.17, -0.78, 1.7, -0.5, M.smoke)
      puff.userData.moving = true
      return puff
    })
    tree(ground, -0.72, 0.1)
    tree(ground, -0.6, 0.55, 0.8)
    const stationsTex = canvasTexture(480, 460, (c) => {
      c.fillStyle = '#0d1a2b'
      c.fillRect(0, 0, 480, 460)
      print(c, 'CPCB stations', 30, 51, 31, '#e4ecf8', 600)
      print(c, live.air ? `${live.air.stations} with an AQI · ${shortDate(live.air.date)}` : 'Data not available', 30, 85, 21, '#a9b6cb', 500, 420)
      const rows = (live.air?.cities ?? []).map((city): [string, string, string] => [
        city.name,
        `AQI ${city.aqi} · ${aqiCategory(city.aqi)}`,
        colorForValue(aqiScale, city.aqi),
      ])
      rows.forEach(([n, meta, col], i) => {
        const y = 110 + i * 100
        c.fillStyle = '#182840'
        c.beginPath()
        c.roundRect(22, y, 436, 83, 8)
        c.fill()
        c.fillStyle = col
        c.beginPath()
        c.arc(58, y + 40, 19, 0, TAU)
        c.fill()
        print(c, n, 93, y + 35, 26, '#e6ecf6', 600)
        print(c, meta, 93, y + 66, 23, '#b7c5da', 500, 350)
      })
    })
    screen(ground, 1.12, 1.073, 0.28, 0.91, 0.285, stationsTex)
    const incoming = new THREE.Group()
    incoming.userData.moving = true
    ground.add(incoming)
    box(incoming, 0.86, 0.42, 0.043, 0, 0, 0, M.light, 0.035)
    const readingTex = canvasTexture(432, 204, (c, w, h) => {
      c.fillStyle = ACCENT
      c.fillRect(0, 0, w, h)
      c.fillStyle = INK
      c.beginPath()
      c.arc(58, 98, 32, 0, TAU)
      c.fill()
      print(c, live.air ? live.air.example.station : 'New reading', 108, 91, 38, '#06222b', 650, 305)
      print(c, live.air ? `AQI ${live.air.example.aqi}` : 'CPCB station', 108, 142, 32, '#0b3a48', 600, 305)
    })
    screen(incoming, 0.82, 0.39, 0, 0, 0.026, readingTex)

    function person(parent: THREE.Object3D, x: number, z: number, s: number, shirt: Material) {
      const y = 0.31
      for (const side of [-1, 1]) cyl(parent, 0.04 * s, 0.22 * s, x + side * 0.055 * s, y + 0.11 * s, z, M.dark)
      cyl(parent, 0.085 * s, 0.32 * s, x, y + 0.37 * s, z, shirt, 0.125 * s, 16)
      for (const side of [-1, 1]) {
        const arm = cyl(parent, 0.028 * s, 0.27 * s, x + side * 0.135 * s, y + 0.38 * s, z, shirt)
        arm.rotation.z = side * 0.28
      }
      ball(parent, 0.115 * s, x, y + 0.64 * s, z, M.skin)
      ball(parent, 0.112 * s, x, y + 0.675 * s, z - 0.022 * s, M.wood)
    }
    person(website, 0.82, -0.3, 1.45, M.shirt2)

    const receipt = new THREE.Group()
    receipt.position.set(0.5, 0.32, -0.3)
    receipt.scale.setScalar(1.25)
    receipt.userData.moving = true
    ai.add(receipt)
    const advisoryTex = canvasTexture(280, 540, (c, w, h) => {
      c.fillStyle = PAPER
      c.fillRect(0, 0, w, h)
      print(c, 'AeroVision', 25, 52, 24, '#1d2a44', 650)
      print(c, 'Report (PDF)', 26, 89, 24, '#3b4a66', 550)
      c.strokeStyle = '#8a97ad'
      c.setLineDash([5, 6])
      c.beginPath()
      c.moveTo(22, 115)
      c.lineTo(258, 115)
      c.stroke()
      if (live.air) {
        print(c, 'Average AQI', 25, 156, 25, '#1d2a44')
        print(c, live.air.average.toFixed(1), 25, 205, 44, '#1d2a44', 700)
        print(c, aqiCategory(live.air.average), 25, 245, 27, '#1d2a44', 600)
        print(c, `${live.air.stations} stations`, 25, 300, 25, '#3b4a66')
        print(c, shortDate(live.air.date), 25, 336, 25, '#3b4a66')
      } else {
        print(c, 'Not available', 25, 160, 27, '#1d2a44')
      }
      for (let i = 0; i < 44; i++) {
        c.fillStyle = '#1d2a44'
        c.fillRect(25 + i * 5, 370, 1 + (i % 3), 83)
      }
      print(c, 'Written with AI', 45, 496, 24, '#3b4a66', 550)
    })
    const rp = screen(receipt, 0.41, 0.83, 0, 0.415, 0.01, advisoryTex)
    rp.material.side = THREE.DoubleSide
    receipt.rotation.x = -0.16

    // Conveyor: a closed spline, instanced treads, continuous rails and phase-locked cargo.
    const path = new THREE.CatmullRomCurve3(
      [
        [-4.6, 0.84, -1.3],
        [-1.6, 0.84, -1.3],
        [1.6, 0.84, -1.3],
        [4.4, 0.84, -1.3],
        [5.1, 0.84, -0.575],
        [4.4, 0.84, 0.15],
        [1.6, 0.84, 0.15],
        [-1.6, 0.84, 0.15],
        [-4.6, 0.84, 0.15],
        [-5.3, 0.84, -0.575],
      ].map((p) => new THREE.Vector3(...p)),
      true,
      'catmullrom',
      0.25
    )
    const belt = new THREE.Group()
    machine.add(belt)
    const frameMesh = new THREE.Mesh(new THREE.TubeGeometry(path, 150, 0.35, 8, true), M.dark)
    frameMesh.scale.y = 0.3
    frameMesh.position.y = 0.51
    belt.add(frameMesh)
    const beltCount = 148
    const beltSlats = new THREE.InstancedMesh(boxGeo(0.135, 0.065, 0.63, 0.012), M.body, beltCount)
    beltSlats.receiveShadow = true
    beltSlats.castShadow = false
    belt.add(beltSlats)
    beltSlats.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    const dummy = new THREE.Object3D()
    const pVec = new THREE.Vector3()
    const tVec = new THREE.Vector3()
    function updateBelt(t: number) {
      for (let i = 0; i < beltCount; i++) {
        const u = (i / beltCount + t * 0.012) % 1
        path.getPointAt(u, pVec)
        path.getTangentAt(u, tVec)
        dummy.position.copy(pVec)
        dummy.rotation.set(0, -Math.atan2(tVec.z, tVec.x), 0)
        dummy.updateMatrix()
        beltSlats.setMatrixAt(i, dummy.matrix)
      }
      beltSlats.instanceMatrix.needsUpdate = true
    }
    updateBelt(0)
    for (const side of [-1, 1]) {
      const pts: THREE.Vector3[] = []
      for (let i = 0; i <= 160; i++) {
        path.getPointAt(i / 160, pVec)
        path.getTangentAt(i / 160, tVec)
        pts.push(pVec.clone().add(new THREE.Vector3(-tVec.z * 0.36 * side, 0.09, tVec.x * 0.36 * side)))
      }
      const railPath = new THREE.CatmullRomCurve3(pts)
      belt.add(new THREE.Mesh(new THREE.TubeGeometry(railPath, 160, 0.028, 6, false), M.chrome))
    }
    for (let i = 0; i < 16; i++) {
      const p = path.getPointAt(i / 16)
      cyl(belt, 0.045, 0.43, p.x, 0.53, p.z, M.chrome)
    }

    // The request line: a visitor's page asks the backend, which looks in the database.
    const pipes = new THREE.Group()
    machine.add(pipes)
    const requestPath = new THREE.CatmullRomCurve3(
      [[-4.65, 0.36, 2.55], [-4.4, 0.36, 2.86], [-1.5, 0.36, 2.86], [1.5, 0.36, 2.86], [4.4, 0.36, 2.86], [4.65, 0.36, 2.55]].map((p) => new THREE.Vector3(...p)),
      false,
      'catmullrom',
      0.1
    )
    pipes.add(new THREE.Mesh(new THREE.TubeGeometry(requestPath, 90, 0.04, 8, false), M.copper))
    const request = new THREE.Group()
    request.userData.moving = true
    pipes.add(request)
    const requestMaterial = new THREE.MeshBasicMaterial({ color: 0xffb020, toneMapped: false })
    request.add(new THREE.Mesh(new THREE.SphereGeometry(0.13, 18, 12), requestMaterial))
    const requestGlow = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 18, 12),
      new THREE.MeshBasicMaterial({ color: 0xffb020, transparent: true, opacity: 0.3, depthWrite: false })
    )
    request.add(requestGlow)

    // Data packets travelling the belt. Each face is one stage of the signal's life.
    const gridTex = canvasTexture(256, 352, (c, w, h) => {
      c.fillStyle = '#e3ecf7'
      c.fillRect(0, 0, w, h)
      print(c, 'Satellite', 22, 54, 34, '#1d2a44', 650)
      print(c, 'data', 22, 92, 34, '#1d2a44', 650)
      print(c, 'HCHO', 22, 180, 32, '#1d2a44', 600)
      print(c, 'Fires', 22, 235, 32, '#1d2a44', 600)
      print(c, 'Wind', 22, 290, 32, '#1d2a44', 600)
    })
    const readingCardTex = canvasTexture(256, 352, (c, w, h) => {
      c.fillStyle = ACCENT
      c.fillRect(0, 0, w, h)
      print(c, 'New', 21, 54, 34, '#06222b', 650)
      print(c, 'reading', 21, 92, 34, '#06222b', 650)
      print(c, live.air?.example.city ?? 'CPCB', 21, 190, 40, '#06222b', 650, 214)
      print(c, live.air ? `AQI ${live.air.example.aqi}` : 'station', 21, 245, 40, '#06222b', 650, 214)
    })
    const stampTex = (word: string, color: string, lines: () => string[]) =>
      canvasTexture(256, 352, (c, w, h) => {
        c.fillStyle = PAPER
        c.fillRect(0, 0, w, h)
        c.fillStyle = color
        c.fillRect(0, 0, w, 84)
        print(c, word, 20, 57, 42, '#ffffff', 700, 218)
        lines().forEach((line, i) => print(c, line, 20, 140 + i * 56, 36, '#1d2a44', 600, 218))
      })
    const exampleLines = () => (live.air ? [live.air.example.station, live.air.example.city, `AQI ${live.air.example.aqi}`] : ['Reading'])
    const checkedTex = stampTex('✓ Checked', '#1f8a4c', exampleLines)
    const savedTex = stampTex('Saved', '#184890', exampleLines)
    const resultTex = stampTex('Result', '#217a8c', () => (live.air ? ['Average', `AQI ${live.air.average.toFixed(1)}`, `${live.air.stations} stations`] : ['Not available']))
    const packetTextures = [readingCardTex, gridTex, checkedTex, savedTex, resultTex, advisoryTex]
    const packets: Array<{
      group: THREE.Group
      faces: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[]
      halo: THREE.Mesh
      stage: number
      phase: number
    }> = []
    for (let i = 0; i < 4; i++) {
      const g = new THREE.Group()
      g.userData.moving = true
      machine.add(g)
      box(g, 0.47, 0.71, 0.04, 0, 0, 0, M.ivory, 0.022)
      const faces = packetTextures.map((tex) => {
        const s = screen(g, 0.43, 0.665, 0, 0, 0.024, tex)
        s.material.side = THREE.DoubleSide
        s.visible = false
        return s
      })
      const halo = new THREE.Mesh(
        new THREE.RingGeometry(0.4, 0.414, 40),
        new THREE.MeshBasicMaterial({
          color: 0x4cd7f6,
          transparent: true,
          opacity: 0.8,
          side: THREE.DoubleSide,
          depthWrite: false,
        })
      )
      halo.rotation.x = -Math.PI / 2
      halo.position.y = -0.37
      g.add(halo)
      halo.visible = false
      packets.push({ group: g, faces, halo, stage: -1, phase: 0 })
    }
    // Find ports by arc length, so the travelling reading arrives at the actual station.
    function nearestPort(x: number, z: number) {
      let best = 0
      let dist = Infinity
      for (let i = 0; i < 300; i++) {
        const p = path.getPointAt(i / 300)
        const d = (p.x - x) ** 2 + (p.z - z) ** 2
        if (d < dist) {
          dist = d
          best = i / 300
        }
      }
      return best
    }
    // When a card reaches each step, and how long it waits there, as [share of the trip, place on the belt].
    const STOP_Z = { back: -1.3, front: 0.15 }
    const stops: Array<[number, number]> = []
    ;(
      [
        [0, 0.08, -4.65, STOP_Z.back],
        [0.22, 0.29, 1.55, STOP_Z.back],
        [0.34, 0.42, 4.4, STOP_Z.back],
        [0.48, 0.66, 4.4, STOP_Z.front],
        [0.71, 0.79, 1.55, STOP_Z.front],
        [0.83, 0.9, -1.55, STOP_Z.front],
        [0.94, 1, -4.65, STOP_Z.front],
      ] as const
    ).forEach(([from, to, x, z], i) => {
      const u = i ? nearestPort(x, z) : 0
      stops.push([from, u], [to, u])
    })
    function beltPosition(phase: number): number {
      const next = stops.findIndex(([at]) => at >= phase)
      if (next <= 0) return stops[Math.max(0, next)][1]
      const [a, ua] = stops[next - 1]
      const [b, ub] = stops[next]
      return THREE.MathUtils.lerp(ua, ub, THREE.MathUtils.smoothstep(phase, a, b))
    }
    const satelliteU = nearestPort(-1.55, STOP_Z.back)
    // The visitor's request travels while the saved card waits at the database.
    const REQUEST = { from: 0.52, to: 0.645 }

    // Merge static geometry per parent/material. Moving assemblies remain separate.
    function compact(group: THREE.Object3D) {
      for (const child of [...group.children]) if ((child as THREE.Group).isGroup) compact(child)
      const buckets = new Map<string, THREE.Mesh<THREE.BufferGeometry, THREE.Material>[]>()
      for (const object of group.children) {
        const child = object as THREE.Mesh<THREE.BufferGeometry, THREE.Material> & { isInstancedMesh?: boolean }
        if (!child.isMesh || child.isInstancedMesh || child.userData.moving || Array.isArray(child.material)) continue
        const key = child.material.uuid
        if (!buckets.has(key)) buckets.set(key, [])
        buckets.get(key)!.push(child)
      }
      for (const list of buckets.values()) {
        if (list.length < 2) continue
        const geos = list.map((m) => {
          m.updateMatrix()
          const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()
          return g.applyMatrix4(m.matrix)
        })
        const merged = mergeGeometries(geos, false)
        for (const geo of geos) geo.dispose()
        if (!merged) continue
        const mesh = new THREE.Mesh(merged, list[0].material)
        mesh.castShadow = list.some((x) => x.castShadow)
        mesh.receiveShadow = list.some((x) => x.receiveShadow)
        for (const m of list) group.remove(m)
        group.add(mesh)
      }
    }
    // These references are animated individually and must not be merged into their parent.
    ;[incoming, receipt, flyAlert, scanHead].forEach((g) => (g.userData.moving = true))
    compact(machine)
    stations.forEach((s) =>
      s.group.traverse((o) => {
        o.userData.station = s.id
      })
    )
    const pickables = stations.map((s) => s.group)

    let mode: MachineMode = 'assembled'
    let cameraMode: MachineCamera = 'overview'
    let playing = !reduceMotion
    let simTime = 0
    let spread = 0
    let selected: string = 'ground'
    let hovered: string | null = null
    let width = frameWidth()
    let height = frameHeight()
    let mobile = width <= 900
    let lastInteraction = performance.now()
    let dragging = false
    let wasDragged = false
    let downX = 0
    let downY = 0
    let cameraAnimating = true
    let flightTime = 0
    let lastDraw = -1
    let visible = true
    let contextLost = false
    const desiredPosition = new THREE.Vector3()
    const desiredTarget = new THREE.Vector3(0, 1, 0)
    const viewDirection = new THREE.Vector3(7.5, 12.5, 17).normalize()
    let baseDistance = 25
    let sized = false
    let readySent = false

    // A zero-size embed (an iframe inside a collapsed panel) must not send the camera to infinity:
    // wait for a real size; the first real size places the camera at once, without a fly-in.
    function layoutCamera() {
      if (!frameWidth() || !frameHeight()) return
      const first = !sized
      sized = true
      width = frameWidth()
      height = frameHeight()
      mobile = width <= 900
      renderer.setSize(width, height)
      camera.aspect = width / height
      // Embedded in a wide landing hero, a shifted frustum centers the object in the right 58%
      // (the host page's headline goes on the left), without moving the orbit target.
      camera.setViewOffset(
        width,
        height,
        mobile || !embedded ? 0 : -width * 0.21,
        mobile || embedded ? 0 : height * 0.025,
        width,
        height
      )
      const aspect = width / height
      const availableWidth = embedded
        ? (mobile ? 0.91 : Math.min(0.55, aspect > 2 ? 0.54 : 0.57))
        : (mobile ? 0.94 : 0.88)
      const horizontalFit =
        17.3 / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * aspect * availableWidth)
      const verticalFit =
        11.5 / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * (embedded ? 0.85 : 0.78))
      baseDistance = embedded
        ? (Math.max(horizontalFit, verticalFit) * (mobile ? 0.97 : 1)) / (mobile ? 1.15 : 1.45)
        : Math.max(horizontalFit, verticalFit) * (mobile ? 0.92 : 0.74)
      controls.minDistance = 2.5
      controls.maxDistance = Math.max(65, baseDistance * 1.8)
      camera.updateProjectionMatrix()
      setCameraGoal()
      cameraAnimating = true
      if (first) {
        camera.position.copy(desiredPosition)
        controls.target.copy(desiredTarget)
        controls.update()
        cameraAnimating = false
      }
    }
    function setCameraGoal() {
      const expand = mode === 'stations' ? 1.2 : 1
      if (cameraMode === 'station') {
        const s = stations.find((s) => s.id === selected)!
        desiredTarget.copy(s.group.position).add(new THREE.Vector3(0, 1.25, 0))
        desiredPosition.copy(desiredTarget).addScaledVector(viewDirection, mobile ? 6.5 : 8)
      } else {
        desiredTarget.set(0, 1, 0)
        const distance = baseDistance * expand
        if (cameraMode === 'side')
          desiredPosition.set(13, 5, 20).normalize().multiplyScalar(distance).add(desiredTarget)
        else if (cameraMode === 'top') desiredPosition.set(0.01, distance, 0.8).add(desiredTarget)
        else desiredPosition.copy(viewDirection).multiplyScalar(distance).add(desiredTarget)
      }
    }
    function syncButtons() {
      root
        .querySelectorAll<HTMLElement>('[data-mode]')
        .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)))
      root
        .querySelectorAll<HTMLElement>('[data-camera]')
        .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.camera === cameraMode)))
      $('journey').classList.toggle('visible', mode === 'order')
    }

    const modeAliases: Record<string, MachineMode> = {
      Assembled: 'assembled',
      Cutaway: 'cutaway',
      Stations: 'stations',
      'Follow a reading': 'order',
      assembled: 'assembled',
      cutaway: 'cutaway',
      stations: 'stations',
      order: 'order',
    }
    const cameraAliases: Record<string, MachineCamera> = {
      Overview: 'overview',
      Side: 'side',
      Top: 'top',
      Station: 'station',
      Flight: 'flight',
      overview: 'overview',
      side: 'side',
      top: 'top',
      station: 'station',
      flight: 'flight',
    }
    function setMode(name: string) {
      if (!Object.hasOwn(modeAliases, name)) return false
      mode = modeAliases[name]
      lastInteraction = performance.now()
      if (mode === 'order') {
        simTime = 0
        lastDraw = -1
        play()
        cameraMode = 'overview'
      } else if (cameraMode === 'station') cameraMode = 'overview'
      setCameraGoal()
      cameraAnimating = true
      syncButtons()
      return true
    }
    function focusStation(id: string) {
      const s = stations.find((s) => s.id === id)
      if (!s) return false
      selected = id
      if (mode === 'order') mode = 'assembled'
      cameraMode = 'station'
      lastInteraction = performance.now()
      setCameraGoal()
      cameraAnimating = true
      syncButtons()
      return true
    }
    function setCamera(name: string) {
      if (!Object.hasOwn(cameraAliases, name)) return false
      cameraMode = cameraAliases[name]
      if (mode === 'order') mode = 'assembled'
      lastInteraction = performance.now()
      flightTime = 0
      setCameraGoal()
      cameraAnimating = true
      syncButtons()
      return true
    }
    function syncPlayback() {
      const b = $('play')
      b.setAttribute('aria-label', playing ? 'Pause the animation' : 'Resume the animation')
      b.setAttribute('aria-pressed', String(!playing))
      b.innerHTML = playing
        ? '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><rect x="2" y="1" width="2.5" height="10" rx=".5"/><rect x="7.5" y="1" width="2.5" height="10" rx=".5"/></svg>'
        : '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><path d="M3 1l8 5-8 5z"/></svg>'
      $('status').classList.toggle('paused', !playing)
      $('status-text').textContent = playing ? 'Animation playing' : 'Animation paused'
    }
    function play() {
      playing = true
      syncPlayback()
      return true
    }
    function pause() {
      playing = false
      syncPlayback()
      return true
    }
    function zoomIn() {
      lastInteraction = performance.now()
      cameraAnimating = false
      const dir = new THREE.Vector3().subVectors(camera.position, controls.target)
      const dist = dir.length()
      if (dist > controls.minDistance + 0.5) {
        camera.position.addScaledVector(dir.normalize(), -Math.max(1.5, dist * 0.22))
        controls.update()
      }
      return true
    }

    function zoomOut() {
      lastInteraction = performance.now()
      cameraAnimating = false
      const dir = new THREE.Vector3().subVectors(camera.position, controls.target)
      const dist = dir.length()
      if (dist < controls.maxDistance - 1) {
        camera.position.addScaledVector(dir.normalize(), Math.max(1.5, dist * 0.25))
        controls.update()
      }
      return true
    }

    function resetZoom() {
      lastInteraction = performance.now()
      setCameraGoal()
      cameraAnimating = true
      return true
    }

    const api: MachineApi = { setMode, focusStation, setCamera, play, pause, zoomIn, zoomOut, resetZoom }
    window.__aeroPipeline = api
    window.__machine = api
    cleanups.push(() => {
      if (window.__aeroPipeline === api) delete window.__aeroPipeline
      if (window.__machine === api) delete window.__machine
    })

    root
      .querySelectorAll<HTMLElement>('[data-mode]')
      .forEach((b) => listen(b, 'click', () => setMode(b.dataset.mode ?? '')))
    root
      .querySelectorAll<HTMLElement>('[data-camera]')
      .forEach((b) => listen(b, 'click', () => setCamera(b.dataset.camera ?? '')))
    root
      .querySelectorAll<HTMLElement>('[data-zoom]')
      .forEach((b) =>
        listen(b, 'click', () => {
          if (b.dataset.zoom === 'in') zoomIn()
          else if (b.dataset.zoom === 'out') zoomOut()
          else resetZoom()
        })
      )
    listen($('play'), 'click', () => (playing ? pause() : play()))
    syncPlayback()

    layoutCamera()
    camera.position.copy(desiredPosition)
    controls.target.copy(desiredTarget)
    controls.update()
    cameraAnimating = false
    listen(window, 'resize', layoutCamera)
    const resizeObserver = new ResizeObserver(() => layoutCamera())
    resizeObserver.observe(root)
    cleanups.push(() => resizeObserver.disconnect())

    controls.addEventListener('start', () => {
      dragging = true
      cameraAnimating = false
      lastInteraction = performance.now()
    })
    controls.addEventListener('end', () => {
      dragging = false
      lastInteraction = performance.now()
    })
    controls.addEventListener('change', () => {
      if (dragging) lastInteraction = performance.now()
    })

    const raycaster = new THREE.Raycaster()
    const pointer = new THREE.Vector2()
    const tooltip = $('tooltip')
    function hitStation(x: number, y: number) {
      pointer.set((x / width) * 2 - 1, (-y / height) * 2 + 1)
      raycaster.setFromCamera(pointer, camera)
      const hits = raycaster.intersectObjects(pickables, true)
      return hits.length ? stations.find((s) => s.id === hits[0].object.userData.station) : null
    }
    const local = (e: PointerEvent) => {
      const r = root.getBoundingClientRect()
      return { x: e.clientX - r.left, y: e.clientY - r.top }
    }
    listen(renderer.domElement, 'pointermove', (e: PointerEvent) => {
      const p = local(e)
      if (Math.hypot(p.x - downX, p.y - downY) > 5) wasDragged = true
      if (dragging) return
      const s = hitStation(p.x, p.y)
      hovered = s ? s.id : null
      renderer.domElement.style.cursor = s ? 'pointer' : 'grab'
      tooltip.classList.toggle('visible', !!s)
      if (s) {
        tooltip.querySelector('strong')!.innerHTML = `<span>${String(s.step).padStart(2, '0')}</span>${s.name}`
        tooltip.querySelector('p')!.textContent = s.desc
        tooltip.style.left = Math.min(width - 255, Math.max(10, p.x + 16)) + 'px'
        tooltip.style.top = Math.max(10, Math.min(height - 95, p.y - 65)) + 'px'
      }
    })
    listen(renderer.domElement, 'pointerleave', () => {
      hovered = null
      tooltip.classList.remove('visible')
    })
    listen(renderer.domElement, 'pointerdown', (e: PointerEvent) => {
      const p = local(e)
      downX = p.x
      downY = p.y
      wasDragged = false
      tooltip.classList.remove('visible')
    })
    listen(renderer.domElement, 'pointerup', (e: PointerEvent) => {
      if (wasDragged) return
      const p = local(e)
      const s = hitStation(p.x, p.y)
      if (!s) return
      focusStation(s.id)
      options.onStation?.(s.id)
    })
    listen(document, 'visibilitychange', () => {
      visible = !document.hidden
      lastFrame = performance.now()
    })
    const observer = new IntersectionObserver(
      (entries) => {
        visible = entries[0].isIntersecting && !document.hidden
        lastFrame = performance.now()
      },
      { threshold: 0.01 }
    )
    observer.observe(renderer.domElement)
    cleanups.push(() => observer.disconnect())
    listen(renderer.domElement, 'webglcontextlost', (e: Event) => {
      e.preventDefault()
      contextLost = true
      showError('The graphics context was interrupted. The scene comes back on its own once WebGL is available again.')
    })
    listen(renderer.domElement, 'webglcontextrestored', () => {
      contextLost = false
      $('error').style.display = 'none'
      lastFrame = performance.now()
    })

    const anchor = new THREE.Vector3()
    // [share of the trip at which it starts, title, explanation]
    function journey(): Array<[number, string, string]> {
      const { air } = live
      return [
        [0, '1. A station measures the air', air ? `${air.example.station}, ${air.example.city}: AQI ${air.example.aqi}` : 'A CPCB station in India'],
        [0.1, '3. The backend collects it', 'It checks for new air data every 30 minutes'],
        [0.31, '4. The backend checks it', 'Place, time and values must be right'],
        [0.44, '5. It is saved in the database', 'Table cpcb_observations, in Supabase'],
        [REQUEST.from, 'A visitor opens the website', 'The amber light is the page asking for data'],
        [REQUEST.to, '6. The backend retrieves and calculates', air ? `${air.received} saved readings become an average AQI of ${air.average.toFixed(1)}` : 'Saved readings become results'],
        [0.8, '7. AI explains the result', 'For insights and reports, with checked numbers'],
        [0.91, '8. The website shows it', 'Maps, charts, advice and reports'],
      ]
    }
    let prevJourney = -1
    let lastFrame = performance.now()
    let frameCount = 0
    let measureTime = 0
    let pixelRatio = renderer.getPixelRatio()
    let rafId = 0

    function animate(now: number) {
      rafId = requestAnimationFrame(animate)
      const dt = Math.max(0, Math.min((now - lastFrame) / 1000, 0.12))
      lastFrame = now
      if (!visible || contextLost) return
      if (playing) {
        simTime += dt
        flightTime += dt
      }
      const t = simTime
      const beat = (t / 4) % 1
      const tact = (t * TAU) / 4
      const smooth = 1 - Math.exp(-dt * 5)
      spread = THREE.MathUtils.lerp(spread, mode === 'stations' ? 1 : 0, smooth)
      cutPlane.constant = THREE.MathUtils.lerp(cutPlane.constant, mode === 'cutaway' ? 0.99 : 10, smooth)
      stations.forEach((s, i) => {
        s.group.position.copy(s.base)
        s.group.position.x *= 1 + spread * 0.29
        s.group.position.z *= 1 + spread * 0.37
        s.group.position.y += spread * (i % 2 ? 0.32 : 0.55)
        const pulse = Math.pow(Math.max(0, Math.sin(tact - i * 0.9)), 7)
        s.glowMat.emissiveIntensity = THREE.MathUtils.lerp(
          s.glowMat.emissiveIntensity,
          hovered === s.id || (cameraMode === 'station' && selected === s.id) ? 3.5 : 0.55 + pulse * 0.65,
          smooth
        )
      })
      belt.scale.set(1 + spread * 0.12, 1, 1 + spread * 0.15)
      pipes.scale.set(1 + spread * 0.25, 1, 1 + spread * 0.3)
      // Following one reading runs slower, so every step can be read.
      const period = mode === 'order' ? 60 : 36
      const orderPhase = (t / period) % 1
      scanHead.position.x = -0.28 + Math.sin(tact / 2) * 0.24
      scanHead.position.y = 2.5 + Math.sin(tact) * 0.04
      cups.rotation.y = t * 4
      hands[0].rotation.z = -t * 0.9
      hands[1].rotation.z = -t * 0.075
      lens.position.set(-0.36 + Math.sin(t * 0.9) * 0.14, 0.95 + Math.cos(t * 0.7) * 0.12, -0.2)
      const asking = mode === 'order' ? (orderPhase - REQUEST.from) / (REQUEST.to - REQUEST.from) : (t % 7) / 5
      request.visible = asking > 0 && asking < 1
      if (request.visible) requestPath.getPointAt(asking, request.position)
      requestGlow.scale.setScalar(1 + Math.sin(t * 9) * 0.2)
      robotHead.rotation.y = Math.sin(t * 1.3) * 0.35
      puffs.forEach((puff, i) => {
        const f = (t / 5 + i / puffs.length) % 1
        puff.position.set(-0.78 + f * 0.75, 1.66 + f * 0.85, -0.5 + Math.sin(f * 5 + i) * 0.08)
        puff.scale.setScalar((0.4 + f * 1.1) * Math.min(1, (1 - f) * 4))
      })

      receipt.visible = mode !== 'order' || orderPhase > 0.83
      const incomingBeat = mode === 'order' ? Math.min(1, orderPhase / 0.08) : beat
      incoming.visible = mode !== 'order' || orderPhase < 0.08
      incoming.position.set(
        0.15,
        1.75 + incomingBeat * 0.65,
        0.2
      )
      incoming.rotation.z = Math.sin(incomingBeat * Math.PI) * -0.14
      incoming.scale.setScalar(Math.min(1, incomingBeat * 8 + 0.15, (1 - incomingBeat) * 7 + 0.1))

      if (t - lastDraw > 1 / 18 || lastDraw < 0) {
        drawHcho(t)
        boards.forEach((draw) => draw(t))
        drawRack(t)
        updateBelt(t)
        lastDraw = t
      }

      packets.forEach((packet, i) => {
        const phase = (t / period + i / 4) % 1
        packet.phase = phase
        const fromGround = i % 2 === 0
        const u = beltPosition(phase)
        path.getPointAt(fromGround ? u : Math.max(u, satelliteU), packet.group.position)
        packet.group.position.x *= 1 + spread * 0.12
        packet.group.position.z *= 1 + spread * 0.15
        packet.group.position.y += 0.43
        packet.group.rotation.set(0, 0.18, 0)
        const stage = phase < 0.38 ? (fromGround ? 0 : 1) : phase < 0.48 ? 2 : phase < 0.75 ? 3 : phase < 0.87 ? 4 : 5
        if (packet.stage !== stage) {
          packet.faces.forEach((f, j) => (f.visible = j === stage))
          packet.stage = stage
        }
        // A satellite card appears when the others pass its stop.
        packet.group.visible = mode === 'order' ? i === 0 : fromGround || u >= satelliteU
        packet.halo.visible = mode === 'order' && i === 0
        packet.group.scale.setScalar(mode === 'order' ? 1.35 : 1)
        packet.group.scale.multiplyScalar(Math.max(0.05, Math.min(1, phase / 0.03, (1 - phase) / 0.03)))
      })

      if (mode === 'order') {
        const packet = packets[0]
        const steps = journey()
        const step = steps.findLastIndex(([from]) => packet.phase >= from)
        if (step !== prevJourney) {
          const [, title, detail] = steps[step]
          $('journey-title').textContent = title
          $('journey-detail').textContent = detail
          prevJourney = step
        }
        $('journey-progress').style.width = packet.phase * 100 + '%'
        if (!dragging && playing) {
          desiredTarget.copy(request.visible ? request.position : packet.group.position)
          desiredPosition.copy(desiredTarget).addScaledVector(viewDirection, mobile ? 10 : 11)
          cameraAnimating = true
        }
      } else if (cameraMode === 'flight' && playing && !dragging) {
        const a = flightTime * 0.12
        const d = baseDistance * (mode === 'stations' ? 1.2 : 1)
        desiredTarget.set(0, 1, 0)
        desiredPosition
          .set(Math.sin(a + 0.55) * d * 0.83, d * (0.5 + Math.sin(a * 0.7) * 0.09), Math.cos(a + 0.55) * d * 0.83)
          .add(desiredTarget)
        cameraAnimating = true
      } else if (cameraMode === 'station' && cameraAnimating) setCameraGoal()

      if (cameraAnimating && !dragging) {
        const speed = 1 - Math.exp(-dt * (mode === 'order' ? 2.2 : 3))
        camera.position.lerp(desiredPosition, speed)
        controls.target.lerp(desiredTarget, speed)
        if (
          cameraMode !== 'flight' &&
          mode !== 'order' &&
          camera.position.distanceTo(desiredPosition) < 0.015 &&
          controls.target.distanceTo(desiredTarget) < 0.015
        )
          cameraAnimating = false
      }
      controls.autoRotate =
        playing &&
        !reduceMotion &&
        !dragging &&
        !cameraAnimating &&
        mode !== 'order' &&
        cameraMode === 'overview' &&
        now - lastInteraction > 6500
      controls.autoRotateSpeed = 0.24
      controls.update(dt)

      // Project station callouts after the camera update, clamping them inside the frame.
      const placed: Array<{ x: number; y: number; w: number; h: number }> = []
      stations.forEach((s) => {
        let show = !embedded && cameraMode !== 'station'
        if (show) {
          anchor.copy(s.group.position).add(s.anchor).project(camera)
          // While following a reading, a name whose station is out of view would point at the wrong thing.
          if (mode === 'order' && (Math.abs(anchor.x) > 0.97 || Math.abs(anchor.y) > 0.97)) show = false
        }
        s.label.classList.toggle('visible', show)
        s.label.classList.toggle('compact', mobile || mode !== 'stations')
        if (!show) return
        // A phone has no room for eight names over the whole model, so it shows the step numbers.
        s.label.classList.toggle('number-only', mobile && mode !== 'order')
        const w = s.label.offsetWidth
        const h = s.label.offsetHeight
        let x = (anchor.x * 0.5 + 0.5) * width - w / 2
        let y = Math.max(10, (-anchor.y * 0.5 + 0.5) * height - (s.id in NAME_HEIGHT ? h : 34))
        // Keep clear of the status text in the top right corner.
        if (x + w > width - 200) y = Math.max(50, y)
        // Move aside so no name hides another.
        for (const p of placed) {
          if (x < p.x + p.w + 6 && p.x < x + w + 6 && y < p.y + p.h && p.y < y + h) {
            x = x + w / 2 >= p.x + p.w / 2 ? p.x + p.w + 6 : p.x - w - 6
          }
        }
        x = THREE.MathUtils.clamp(x, 6, width - w - 6)
        placed.push({ x, y, w, h })
        s.label.style.transform = `translate(${x}px,${y}px)`
      })
      renderer.render(scene, camera)

      // The first real frame is ready: the host page can fade the scene in or drop its poster.
      if (!readySent && sized) {
        readySent = true
        options.onReady?.()
      }
      // Reduce only raster resolution on sustained slow devices; geometry and timing stay identical.
      if (playing) {
        frameCount++
        measureTime += dt
        if (measureTime > 4) {
          if (frameCount / measureTime < 43 && pixelRatio > 1) {
            pixelRatio = Math.max(1, pixelRatio - 0.25)
            renderer.setPixelRatio(pixelRatio)
          }
          frameCount = 0
          measureTime = 0
        }
      }
    }
    rafId = requestAnimationFrame(animate)
    options.bindLive?.((values) => {
      live = values
      repaints.forEach((repaint) => repaint())
      lastDraw = -1
      prevJourney = -1
    })
    cleanups.push(() => {
      cancelAnimationFrame(rafId)
      controls.dispose()
      // Free every GPU resource the scene created, then the context itself.
      const textures = new Set<THREE.Texture>()
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh
        if (mesh.geometry) mesh.geometry.dispose()
        const list = mesh.material ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : []
        for (const material of list) {
          for (const value of Object.values(material)) if (value instanceof THREE.Texture) textures.add(value)
          material.dispose()
        }
      })
      geometries.forEach((g) => g.dispose())
      textures.forEach((t) => t.dispose())
      env.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
    })

    renderer.compile(scene, camera)
    $('loading').classList.add('done')
    $('error').style.display = 'none'

    // Lightweight inspection for integration and automated browser checks; no production UI.
    Object.defineProperty(window, '__aeroPipelineDebug', {
      value: {
        getState: () => ({
          mode,
          camera: cameraMode,
          playing,
          time: simTime,
          spread,
          cutHeight: cutPlane.constant,
          width,
          height,
          embedded,
          drawCalls: renderer.info.render.calls,
          triangles: renderer.info.render.triangles,
          pixelRatio: renderer.getPixelRatio(),
          stations: stations.map((s) => {
            const p = s.group.position.clone().add(new THREE.Vector3(0, 1, 0)).project(camera)
            return { id: s.id, x: (p.x * 0.5 + 0.5) * width, y: (-0.5 * p.y + 0.5) * height }
          }),
        }),
      },
      configurable: true,
    })
    cleanups.push(() => {
      delete window.__aeroPipelineDebug
    })
  } catch (error) {
    console.error('AeroVision pipeline: failed to start', error)
    showError()
  }
  return dispose
}

// ---------------------------------------------------------------------------
// Styles, scoped to .aero-pipeline-3d. Follows the Atmospheric Intelligence
// design system: navy base, cyan primary, amber warning, red critical.
// ---------------------------------------------------------------------------
const STYLES = String.raw`
.aero-pipeline-3d { --bg: #0b1326; --white: #eef3fb; --accent: #4cd7f6; --warn: #ffb95f; --crit: #ef4444; --muted: #8b9ab5; --line: rgba(238, 243, 251, 0.11); color-scheme: dark; position: relative; width: 100%; height: 100%; min-height: 520px; margin: 0; overflow: hidden; contain: layout; background: var(--bg); color: var(--white); font-family: 'Geist', 'Inter', system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; font-size: 13px; -webkit-font-smoothing: antialiased; }
.aero-pipeline-3d, .aero-pipeline-3d * { box-sizing: border-box; }
.aero-pipeline-3d button, .aero-pipeline-3d a { -webkit-tap-highlight-color: transparent; }
.aero-pipeline-3d button { font: inherit; color: inherit; cursor: pointer; }
.aero-pipeline-3d button:focus-visible, .aero-pipeline-3d a:focus-visible { outline: 2px solid var(--accent); outline-offset: 5px; }
.aero-pipeline-3d #scene { position: absolute; inset: 0; touch-action: none; outline: none; }
.aero-pipeline-3d #scene canvas { display: block; width: 100%; height: 100%; }
.aero-pipeline-3d .vignette { position: absolute; inset: 0; pointer-events: none; background: radial-gradient(ellipse at 50% 48%, transparent 30%, rgba(11, 19, 38, 0.15) 64%, rgba(5, 9, 20, 0.7) 100%); }
.aero-pipeline-3d .topbar { position: absolute; inset: 28px 32px auto; display: flex; justify-content: flex-end; align-items: center; pointer-events: none; }
.aero-pipeline-3d .status { display: flex; align-items: center; gap: 8px; font-size: 11px; color: #a9b6cb; }
.aero-pipeline-3d .status i { width: 5px; height: 5px; border-radius: 50%; background: var(--accent); box-shadow: 0 0 10px #4cd7f680; }
.aero-pipeline-3d .status.paused i { background: #777; box-shadow: none; }
.aero-pipeline-3d .status span:last-child { font-variant-numeric: tabular-nums; color: #a9b6cb; margin-left: 12px; }
/* The page has its own toolbar above the scene. */
.aero-pipeline-3d .controls { display: none; }
.aero-pipeline-3d .mode-bar { display: flex; gap: 4px; align-items: center; padding: 6px; border: 1px solid rgba(255, 255, 255, 0.15); border-radius: 0; background: linear-gradient(180deg, rgba(26, 32, 48, 0.85) 0%, rgba(13, 17, 28, 0.95) 100%); box-shadow: 0 12px 35px rgba(0, 0, 0, 0.5), inset 0 1px 0 rgba(255, 255, 255, 0.1); backdrop-filter: blur(16px); }
.aero-pipeline-3d .mode-bar button { position: relative; overflow: hidden; border: 1px solid rgba(255, 255, 255, 0.12); background: linear-gradient(180deg, #1e2638 0%, #111724 50%, #0b0f19 100%); color: #cbd5e1; white-space: nowrap; padding: 10px 16px; display: flex; gap: 8px; align-items: center; font-size: 11px; font-weight: 600; letter-spacing: 0.02em; border-radius: 0; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.25), inset 0 -1px 0 rgba(0, 0, 0, 0.6), 0 2px 5px rgba(0, 0, 0, 0.35); text-shadow: 0 1px 2px rgba(0, 0, 0, 0.85); transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1); cursor: pointer; }
.aero-pipeline-3d .mode-bar button:hover { background: linear-gradient(180deg, #2b354d 0%, #182033 50%, #101524 100%); border-color: rgba(76, 215, 246, 0.5); color: #ffffff; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.4), 0 4px 14px rgba(0, 0, 0, 0.45), 0 0 14px rgba(76, 215, 246, 0.3); transform: translateY(-1px); }
.aero-pipeline-3d .mode-bar button[aria-pressed='true'] { background: linear-gradient(100deg, #184890, #1860a8 55%, #217a8c) !important; color: #ffffff !important; border-color: rgba(255, 255, 255, 0.4) !important; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.6), inset 0 -1px 0 rgba(0, 0, 0, 0.4), 0 4px 16px rgba(2, 132, 199, 0.5), 0 0 20px rgba(56, 189, 248, 0.4) !important; text-shadow: 0 1px 2px rgba(0, 0, 0, 0.4); }
.aero-pipeline-3d svg { flex-shrink: 0; display: block; }
.aero-pipeline-3d .mode-bar svg { width: 14px; height: 14px; }
.aero-pipeline-3d .camera-row { display: flex; align-items: center; justify-content: center; gap: 5px; }
.aero-pipeline-3d .camera-row .caption { font-size: 11px; color: #9aa9c4; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; margin-right: 9px; }
.aero-pipeline-3d .camera-row button { position: relative; overflow: hidden; border: 1px solid rgba(255, 255, 255, 0.12); background: linear-gradient(180deg, #1e2638 0%, #111724 50%, #0b0f19 100%); color: #cbd5e1; padding: 6px 12px; font-size: 11px; font-weight: 600; min-height: 32px; min-width: 32px; border-radius: 0; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.22), inset 0 -1px 0 rgba(0, 0, 0, 0.5), 0 2px 4px rgba(0, 0, 0, 0.25); text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8); display: inline-flex; align-items: center; justify-content: center; transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1); cursor: pointer; }
.aero-pipeline-3d .camera-row button:hover { background: linear-gradient(180deg, #28334a 0%, #151d2f 100%); border-color: rgba(76, 215, 246, 0.4); color: #ffffff; box-shadow: 0 0 12px rgba(76, 215, 246, 0.25); transform: translateY(-1px); }
.aero-pipeline-3d .camera-row button[aria-pressed='true'] { background: linear-gradient(100deg, #184890, #1860a8 55%, #217a8c) !important; color: #ffffff !important; border-color: rgba(255, 255, 255, 0.35) !important; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.4), 0 2px 8px rgba(2, 132, 199, 0.5) !important; }
.aero-pipeline-3d .camera-row button[aria-pressed='true']:after { display: none; }
.aero-pipeline-3d .camera-row .divider { width: 1px; height: 16px; background: rgba(255, 255, 255, 0.15); margin: 0 8px; }
.aero-pipeline-3d .camera-row #play { padding: 6px; width: 36px; height: 36px; min-width: 36px; min-height: 36px; border-radius: 50%; background: linear-gradient(180deg, #2b364e 0%, #131b2c 100%); border: 1px solid rgba(255, 255, 255, 0.22); box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35), 0 4px 10px rgba(0, 0, 0, 0.4); display: grid; place-items: center; cursor: pointer; transition: all 0.2s; }
.aero-pipeline-3d .camera-row #play:hover { background: linear-gradient(180deg, #384968 0%, #1a253e 100%); border-color: #38bdf8; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.5), 0 0 16px rgba(56, 189, 248, 0.45); }
/* The bar above the scene has the same controls */
@media (max-width: 639px) { .aero-pipeline-3d .controls { display: none; } }
.aero-pipeline-3d .footer { position: absolute; bottom: 25px; left: 32px; right: 32px; display: flex; align-items: center; justify-content: space-between; gap: 12px; pointer-events: none; }
.aero-pipeline-3d .wordmark { font-size: 11px; color: #9aa9c4; text-decoration: none; pointer-events: auto; }
.aero-pipeline-3d .wordmark span { color: #a3b1c7; }
.aero-pipeline-3d .hint { display: flex; align-items: center; gap: 7px; color: #9aa9c4; font-size: 11px; }
.aero-pipeline-3d .hint svg { color: #8c9bb5; }
.aero-pipeline-3d #labels { position: absolute; inset: 0; pointer-events: none; overflow: hidden; }
.aero-pipeline-3d .station-label { position: absolute; left: 0; top: 0; opacity: 0; transition: opacity 0.3s; will-change: transform; pointer-events: none; min-width: 138px; }
.aero-pipeline-3d .station-label.visible { opacity: 1; }
.aero-pipeline-3d .station-label b { font-weight: inherit; }
.aero-pipeline-3d .station-label.number-only b { display: none; }
.aero-pipeline-3d .station-label.number-only .label-title span { font-size: 13px; font-weight: 700; }
.aero-pipeline-3d #journey.visible ~ .footer { visibility: hidden; }
.aero-pipeline-3d .station-label.compact { min-width: 0; }
.aero-pipeline-3d .station-label.compact .stem, .aero-pipeline-3d .station-label.compact .label-meta { display: none; }
.aero-pipeline-3d .station-label.compact .label-card { padding: 6px 9px; }
.aero-pipeline-3d .station-label .stem { height: 26px; width: 1px; background: linear-gradient(#4cd7f600, #4cd7f680); margin: 0 0 0 10px; }
.aero-pipeline-3d .station-label .label-card { background: #0f172aee; backdrop-filter: blur(10px); border: 1px solid #4cd7f645; border-radius: 0; padding: 10px 13px; box-shadow: 0 4px 20px #0004; }
.aero-pipeline-3d .station-label .label-title { font-weight: 550; font-size: 12px; display: flex; gap: 10px; align-items: center; white-space: nowrap; }
.aero-pipeline-3d .station-label .label-title span { color: var(--accent); font: 11px ui-monospace, Menlo, monospace; }
.aero-pipeline-3d .station-label .label-meta { font-size: 11px; color: #b7c5da; margin: 6px 0 0 24px; white-space: nowrap; }
.aero-pipeline-3d #tooltip { position: absolute; pointer-events: none; z-index: 10; opacity: 0; transition: opacity 0.15s; padding: 11px 14px; border: 1px solid #ffffff1a; background: #0f172aed; backdrop-filter: blur(12px); box-shadow: 0 8px 32px #0006; border-radius: 7px; max-width: 240px; }
.aero-pipeline-3d #tooltip.visible { opacity: 1; }
.aero-pipeline-3d #tooltip strong { font-size: 12px; font-weight: 550; }
.aero-pipeline-3d #tooltip strong span { font-size: 11px; color: var(--accent); margin-right: 8px; }
.aero-pipeline-3d #tooltip p { font-size: 11px; color: #a3b1c7; margin: 6px 0 0; line-height: 1.5; }
.aero-pipeline-3d #journey { position: absolute; left: 50%; width: min(560px, calc(100% - 24px)); margin-left: max(-280px, calc(-50% + 12px)); bottom: 60px; padding: 11px 15px; background: #0f172aee; border: 1px solid #4cd7f645; z-index: 6; opacity: 0; transform: translateY(5px); transition: 0.4s; pointer-events: none; display: flex; align-items: center; gap: 13px; }
.aero-pipeline-3d #journey.visible { opacity: 1; transform: none; }
.aero-pipeline-3d .journey-icon { width: 28px; height: 28px; border: 1px solid #4cd7f645; border-radius: 50%; display: grid; place-items: center; color: var(--accent); }
.aero-pipeline-3d #journey strong { font-size: 15px; font-weight: 600; }
.aero-pipeline-3d #journey small { display: block; font-size: 13px; margin-top: 4px; color: #c4d2e6; }
.aero-pipeline-3d #journey .track { height: 2px; background: #ffffff0d; flex: 1; margin-left: 8px; }
.aero-pipeline-3d #journey .track i { display: block; height: 100%; background: var(--accent); width: 0; }
.aero-pipeline-3d #loading { position: absolute; left: 50%; top: 48%; transform: translate(-50%, -50%); display: flex; align-items: center; gap: 12px; color: #8c9bb5; font-size: 11px; transition: opacity 0.4s; z-index: 20; }
.aero-pipeline-3d #loading i { height: 18px; width: 18px; border-radius: 50%; border: 1px solid #4cd7f622; border-top-color: var(--accent); animation: aero-pipeline-3d-spin 1s linear infinite; }
@keyframes aero-pipeline-3d-spin { to { transform: rotate(360deg); } }
.aero-pipeline-3d #loading.done { opacity: 0; pointer-events: none; }
.aero-pipeline-3d #error { position: absolute; left: 27.5%; right: 27.5%; top: 40%; border: 1px solid #ef444440; background: #111a2e; padding: 24px; border-radius: 0; display: none; font-size: 13px; line-height: 1.7; }
.aero-pipeline-3d #error strong { color: var(--crit); font-weight: 500; }
.aero-pipeline-3d #error p { color: #a3b1c7; margin: 8px 0 0; }
.aero-pipeline-3d #error button { border: 1px solid #ffffff22; background: #1a2540; padding: 8px 14px; border-radius: 5px; margin-top: 14px; }
.aero-pipeline-3d.embed .debug-ui { display: none !important; }
.aero-pipeline-3d.embed .vignette { background: radial-gradient(ellipse at 71% 48%, transparent 30%, rgba(11, 19, 38, 0.1) 65%, rgba(5, 9, 20, 0.6)); }
.aero-pipeline-3d.embed .footer { justify-content: flex-end; }
.aero-pipeline-3d.embed .wordmark { opacity: 0.65; }
@media (min-width: 901px) {
  .aero-pipeline-3d.embed #loading { left: 71%; }
  .aero-pipeline-3d.embed #error { left: 48%; right: 7%; }
}
@media (min-width: 1600px) {
  .aero-pipeline-3d .topbar { inset: 38px 46px auto; }
  .aero-pipeline-3d .controls { bottom: 100px; gap: 20px; }
  .aero-pipeline-3d .mode-bar button { padding: 13px 20px; font-size: 12px; }
  .aero-pipeline-3d .camera-row button { font-size: 11px; padding: 5px 12px; }
  .aero-pipeline-3d .footer { bottom: 35px; left: 46px; right: 46px; }
}
@media (max-width: 900px) {
  .aero-pipeline-3d .topbar { inset: 24px 22px auto; }
  .aero-pipeline-3d .status { font-size: 11px; }
  .aero-pipeline-3d .status span:last-child { display: none; }
  .aero-pipeline-3d .controls { left: 12px; right: 12px; bottom: 84px; gap: 18px; }
  .aero-pipeline-3d .mode-bar { gap: 1px; padding: 4px; border-radius: 10px; }
  .aero-pipeline-3d .mode-bar button { padding: 11px 10px; font-size: 11px; gap: 6px; }
  .aero-pipeline-3d .mode-bar svg { width: 12px; height: 12px; }
  .aero-pipeline-3d .camera-row { gap: 0; }
  .aero-pipeline-3d .camera-row .caption { font-size: 11px; margin-right: 6px; }
  .aero-pipeline-3d .camera-row button { padding: 5px 8px; font-size: 11px; }
  .aero-pipeline-3d .camera-row .divider { margin: 0 5px; }
  .aero-pipeline-3d .footer { bottom: 25px; left: 22px; right: 22px; align-items: flex-end; }
  .aero-pipeline-3d .hint { font-size: 11px; max-width: 175px; line-height: 1.6; }
  .aero-pipeline-3d .vignette { background: radial-gradient(ellipse at 50% 47%, transparent 20%, #05091480 100%); }
  .aero-pipeline-3d #loading { left: 50%; }
  .aero-pipeline-3d #error { left: 7%; right: 7%; top: 35%; }
  .aero-pipeline-3d .station-label .label-card { padding: 7px 9px; }
  .aero-pipeline-3d .station-label .label-title { font-size: 11px; gap: 7px; }
  .aero-pipeline-3d .station-label .label-meta { font-size: 11px; margin-left: 0; }
  .aero-pipeline-3d .station-label .stem { height: 17px; }
  .aero-pipeline-3d.embed .vignette { background: radial-gradient(ellipse at center, transparent 30%, #05091460 100%); }
}
@media (max-width: 360px) {
  .aero-pipeline-3d .mode-bar button { padding: 10px 7px; }
  .aero-pipeline-3d .mode-bar svg { display: none; }
  .aero-pipeline-3d .camera-row .caption { display: none; }
  .aero-pipeline-3d .status { display: none; }
}
@media (max-height: 570px) {
  .aero-pipeline-3d .topbar { top: 16px; }
  .aero-pipeline-3d .controls { bottom: 50px; gap: 8px; }
  .aero-pipeline-3d .footer { bottom: 14px; }
  .aero-pipeline-3d .mode-bar button { padding-top: 8px; padding-bottom: 8px; }
}
@media (prefers-reduced-motion: reduce) {
  .aero-pipeline-3d, .aero-pipeline-3d * { transition: none !important; }
  .aero-pipeline-3d #loading i { animation: none; }
}
`
