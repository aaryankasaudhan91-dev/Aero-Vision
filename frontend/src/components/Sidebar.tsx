import React from 'react';
import { Bell, Box, BrainCircuit, CloudSun, FileText, Flame, FlaskConical, Gauge, HeartPulse, Satellite, Wind, ScrollText, ShieldCheck } from 'lucide-react';
import appLogo from '../assets/app-logo-large.webp';

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  isOpen: boolean;
  onClose?: () => void;
  onOpenAlertModal?: () => void;
}

const tabs = [
  { id: 'aqi', name: 'AQI Overview', icon: Gauge },
  { id: 'pollutants', name: 'Pollutant Maps', icon: FlaskConical },
  { id: 'health', name: 'Health Impact', icon: HeartPulse },
  { id: 'hcho', name: 'HCHO Hotspots', icon: Satellite },
  { id: 'fire', name: 'Fire Correlation', icon: Flame },
  { id: 'transport', name: 'Transport Analysis', icon: Wind },
  { id: 'weather', name: 'Weather Dynamics', icon: CloudSun },
  { id: 'insights', name: 'AI Insights', icon: BrainCircuit },
  { id: 'reports', name: 'Research Reports', icon: FileText },
  { id: 'pipeline', name: '3D Pipeline Twin', icon: Box, badge: '3D' },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  isOpen,
  onClose,
  onOpenAlertModal,
}) => {
  const handleNavClick = (tabId: string) => {
    setActiveTab(tabId);
    if (window.innerWidth < 1024 && onClose) {
      onClose();
    }
  };

  return (
    <>
      {/* Mobile Backdrop Overlay */}
      {isOpen && (
        <div
          onClick={onClose}
          className="fixed inset-0 bg-slate-900/30 backdrop-blur-xs z-30 lg:hidden transition-opacity duration-300"
          aria-hidden="true"
        />
      )}

      <aside
        id="primary-sidebar"
        className={`w-64 bg-white/95 backdrop-blur-md border-r border-slate-200/90 flex flex-col h-screen fixed left-0 top-0 z-40 transition-transform duration-300 transform shadow-xs ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-label="Primary Navigation"
      >
        {/* Brand Header */}
        <div className="p-4 border-b border-slate-100 flex items-center justify-between">
          <img
            src={appLogo}
            alt="AeroVision: Precision Aerial Intelligence"
            width="336"
            height="270"
            loading="eager"
            decoding="async"
            className="h-24 w-auto mx-auto"
          />
        </div>

        {/* Primary Dashboards Nav */}
        <nav className="flex-1 px-3 py-3 space-y-1 overflow-y-auto" aria-label="Main analytical modules">
          <div className="px-3 pb-1.5 text-[11px] font-bold text-slate-600 uppercase tracking-wider font-heading">
            Analytical Modules
          </div>
          {tabs.map((tab) => {
            const isPipeline = tab.id === 'pipeline';
            const isActive =
              activeTab === tab.id ||
              (isPipeline &&
                (activeTab === 'factory' ||
                  activeTab === 'demo' ||
                  activeTab === '3d' ||
                  activeTab === 'aero-pipeline'));
            return (
              <button
                key={tab.id}
                onClick={() => handleNavClick(tab.id)}
                className="logo-tab w-full min-h-[42px] flex items-center gap-2.5 px-5 py-1.5 text-[13px] font-semibold"
                aria-current={isActive ? 'page' : undefined}
              >
                <span className="logo-tab-icon" aria-hidden="true"><tab.icon size={16} /></span>
                <span className="truncate">{tab.name}</span>
                {tab.badge && (
                  <span className="ml-auto text-[11px] px-1.5 py-0.5 bg-white text-sky-900 font-mono font-bold tracking-wider">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}

          {/* Quick CTA inside Sidebar */}
          {onOpenAlertModal && (
            <div className="pt-3 px-1">
              <button
                onClick={onOpenAlertModal}
                className="w-full min-h-[40px] py-2 px-3 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-semibold shadow-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
              >
                <Bell size={15} aria-hidden="true" />
                <span>Subscribe to Alerts</span>
              </button>
            </div>
          )}

          {/* Secondary Legal & System Nav */}
          <div className="pt-4 px-3 text-[11px] font-bold text-slate-600 uppercase tracking-wider font-heading">
            Platform & Governance
          </div>
          <button
            onClick={() => handleNavClick('privacy')}
            className="logo-tab w-full min-h-[40px] flex items-center gap-2.5 px-5 py-1.5 text-[13px] font-semibold"
            aria-current={activeTab === 'privacy' ? 'page' : undefined}
          >
            <span className="logo-tab-icon" aria-hidden="true"><ShieldCheck size={16} /></span>
            <span>Privacy Policy</span>
          </button>
          <button
            onClick={() => handleNavClick('terms')}
            className="logo-tab w-full min-h-[40px] flex items-center gap-2.5 px-5 py-1.5 text-[13px] font-semibold"
            aria-current={activeTab === 'terms' ? 'page' : undefined}
          >
            <span className="logo-tab-icon" aria-hidden="true"><ScrollText size={16} /></span>
            <span>Terms of Service</span>
          </button>
        </nav>

        {/* User / Partner Status Footer */}
        <div className="p-3.5 border-t border-slate-100 bg-slate-50/70">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-sky-100 border border-sky-200/80 flex items-center justify-center text-xs font-bold text-sky-800">
              IN
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-slate-800 truncate leading-tight">ISRO SAC & CPCB Grid</p>
              <span className="text-[11px] text-teal-700 flex items-center gap-1 font-medium mt-0.5">
                <span className="w-1.5 h-1.5 rounded-full bg-teal-500 animate-pulse"></span>
                Telemetry Online
              </span>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
};

export default Sidebar;
