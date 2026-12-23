import React, { useEffect, useState } from 'react';
import { reportsApi } from '../services/api';

// The database does not keep the order of sections
const SECTION_ORDER = ['introduction', 'methodology', 'datasets', 'results', 'discussion', 'conclusion', 'references'];

const withBold = (text: string) =>
  text.split('**').map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part));

export const ReportsDashboard: React.FC = () => {
  const [reports, setReports] = useState<any[]>([]);
  const [title, setTitle] = useState('Surface AQI & HCHO Hotspot Analysis - India 2026');
  const [reportType, setReportType] = useState('research_paper');
  const [generating, setGenerating] = useState(false);
  const [loading, setLoading] = useState(false);
  
  // Interactive Checklist Sections
  const [sections, setSections] = useState({
    abstract: true,
    introduction: true,
    methodology: true,
    datasets: true,
    results: true,
    discussion: true,
    conclusion: true,
    references: true
  });

  // Advanced Filters
  const [filterSearch, setFilterSearch] = useState('');
  const [filterType, setFilterType] = useState('all');
  const [dateRange, setDateRange] = useState('all'); // 'all' | '7days' | '30days' | 'custom'
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [sortBy, setSortBy] = useState('date_desc'); // 'date_desc' | 'date_asc' | 'title_asc' | 'title_desc'

  // Selected Report for Interactive Document Reader
  const [viewingReport, setViewingReport] = useState<any | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);

  const fetchReports = async () => {
    setLoading(true);
    try {
      let start_date: string | undefined = undefined;
      let end_date: string | undefined = undefined;

      if (dateRange === '7days') {
        const d = new Date();
        d.setDate(d.getDate() - 7);
        start_date = d.toISOString().split('T')[0];
      } else if (dateRange === '30days') {
        const d = new Date();
        d.setDate(d.getDate() - 30);
        start_date = d.toISOString().split('T')[0];
      } else if (dateRange === 'custom') {
        if (startDate) start_date = startDate;
        if (endDate) end_date = endDate;
      }

      const res = await reportsApi.list({
        report_type: filterType === 'all' ? undefined : filterType,
        search: filterSearch || undefined,
        start_date,
        end_date,
      });
      setReports(res.data || []);
    } catch (err) {
      console.error("Error listing reports:", err);
      setReports([]);
    } finally {
      setLoading(false);
    }
  };

  const [formError, setFormError] = useState<string>('');

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!title.trim() || title.trim().length < 5) {
      setFormError('Document title must be at least 5 characters long.');
      return;
    }

    const includeSections = Object.entries(sections)
      .filter(([_, enabled]) => enabled)
      .map(([name]) => name);

    if (includeSections.length === 0) {
      setFormError('Please select at least one analytical section to include in the report.');
      return;
    }

    setGenerating(true);

    try {
      const res = await reportsApi.generate({
        title: title.trim(),
        report_type: reportType,
        include_sections: includeSections,
      });
      fetchReports();
      setViewingReport(res.data);
    } catch (err: any) {
      console.error("Error generating report:", err);
      const detail = err.response?.data?.detail;
      setFormError(typeof detail === 'string' ? detail : 'The report could not be created. Please try again in a minute.');
    } finally {
      setGenerating(false);
    }
  };

  // Real PDF document downloader
  const handleDownloadPDF = async (rep: any) => {
    if (!rep?.id) return;
    try {
      setDownloadingId(rep.id);
      const res = await reportsApi.download(rep.id);
      const blob = new Blob([res.data], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      const safeTitle = (rep.title || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '_');
      link.download = `${safeTitle}.pdf`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => window.URL.revokeObjectURL(url), 2000);
    } catch (err) {
      console.warn("Direct blob download failed, trying browser link fallback:", err);
      try {
        const fallbackUrl = reportsApi.getDownloadUrl(rep.id);
        const link = document.createElement("a");
        link.href = fallbackUrl;
        link.target = "_blank";
        link.download = `${(rep.title || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '_')}.pdf`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } catch (fallbackErr) {
        console.error("Download fallback failed:", fallbackErr);
      }
    } finally {
      setDownloadingId(null);
    }
  };

  // Debounced fetch on search or filter change
  useEffect(() => {
    const delayDebounce = setTimeout(() => {
      fetchReports();
    }, 300);

    return () => clearTimeout(delayDebounce);
  }, [filterSearch, filterType, dateRange, startDate, endDate]);

  // Client-side Sorting
  const sortedReports = [...reports].sort((a, b) => {
    const dateA = new Date(a.generated_at || a.created_at).getTime();
    const dateB = new Date(b.generated_at || b.created_at).getTime();
    const titleA = (a.title || '').toLowerCase();
    const titleB = (b.title || '').toLowerCase();

    if (sortBy === 'date_desc') return dateB - dateA;
    if (sortBy === 'date_asc') return dateA - dateB;
    if (sortBy === 'title_asc') return titleA.localeCompare(titleB);
    if (sortBy === 'title_desc') return titleB.localeCompare(titleA);
    return 0;
  });

  return (
    <div className="flex-1 p-6 space-y-6">
      <div className="flex justify-between items-start">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 flex items-center gap-2">
            Research Reports & Scientific Papers
            {loading && <span className="inline-block animate-spin rounded-full h-4 w-4 border-2 border-sky-500 border-t-transparent"></span>}
          </h1>
          <p className="text-slate-600 text-sm">
            Automated compilation of remote sensing studies, model evaluations, and pollutant transport analysis.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Generator Panel */}
        <div className="glass-card p-6 rounded-2xl flex flex-col justify-between h-fit border border-slate-200">
          <form onSubmit={handleGenerate} className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-800">Compile Research Document</h3>

            {formError && (
              <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-700 text-xs flex items-center gap-2">
                <span>⚠️</span>
                <span>{formError}</span>
              </div>
            )}

            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-slate-600 font-bold uppercase tracking-wider">Document Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                maxLength={150}
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500 w-full"
                placeholder="Enter report title..."
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[11px] text-slate-600 font-bold uppercase tracking-wider">Document Type</label>
              <select
                value={reportType}
                onChange={(e) => setReportType(e.target.value)}
                className="bg-white border border-slate-300 rounded-xl px-3 py-2 text-sm text-slate-900 outline-none focus:border-sky-500 w-full cursor-pointer"
              >
                <option value="research_paper">Scientific Research Paper</option>
                <option value="technical_report">Comprehensive Regional Report</option>
                <option value="presentation">Policy Brief / Executive Summary</option>
              </select>
            </div>

            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
              <span className="text-[11px] text-slate-600 font-bold uppercase tracking-wider block">
                Select Sections to Include
              </span>
              <div className="grid grid-cols-2 gap-2 text-xs text-slate-700">
                {Object.entries(sections).map(([sec, enabled]) => (
                  <label key={sec} className="flex items-center gap-1.5 cursor-pointer capitalize hover:text-slate-950 transition">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => setSections({ ...sections, [sec]: e.target.checked })}
                      className="rounded border-slate-400 accent-sky-700 cursor-pointer"
                    />
                    {sec}
                  </label>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={generating}
              className="w-full bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-sm font-semibold rounded-xl py-3 flex items-center justify-center gap-2 transition duration-150 shadow-md cursor-pointer"
            >
              {generating ? '⚙️ Writing report (about 15 seconds)...' : '🚀 Compile Document'}
            </button>
          </form>
        </div>

        {/* Existing Reports List */}
        <div className="lg:col-span-2 glass-card p-6 rounded-2xl flex flex-col h-[520px] border border-slate-200">
          <div className="flex flex-col gap-4 mb-4 border-b border-slate-200 pb-3">
            <h3 className="text-sm font-semibold text-slate-800">Compiled Document Repository</h3>
            
            {/* Advanced Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5">
              {/* Search */}
              <div className="flex flex-col gap-1">
                <label className="text-[11px] text-slate-600 font-bold uppercase tracking-wider">Search Title</label>
                <input
                  type="text"
                  value={filterSearch}
                  onChange={(e) => setFilterSearch(e.target.value)}
                  className="bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-xs text-slate-800 outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500 w-full"
                  placeholder="Search..."
                />
              </div>

              {/* Type */}
              <div className="flex flex-col gap-1">
                <label className="text-[11px] text-slate-600 font-bold uppercase tracking-wider">Type</label>
                <select
                  value={filterType}
                  onChange={(e) => setFilterType(e.target.value)}
                  className="bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-xs text-slate-700 outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500 w-full cursor-pointer"
                >
                  <option value="all">All Types</option>
                  <option value="research_paper">Research Papers</option>
                  <option value="technical_report">Technical Reports</option>
                  <option value="presentation">Policy Briefs</option>
                </select>
              </div>

              {/* Date Created */}
              <div className="flex flex-col gap-1">
                <label className="text-[11px] text-slate-600 font-bold uppercase tracking-wider">Created</label>
                <select
                  value={dateRange}
                  onChange={(e) => setDateRange(e.target.value)}
                  className="bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-xs text-slate-700 outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500 w-full cursor-pointer"
                >
                  <option value="all">All Time</option>
                  <option value="7days">Last 7 Days</option>
                  <option value="30days">Last 30 Days</option>
                  <option value="custom">Custom Range</option>
                </select>
              </div>

              {/* Sort Order */}
              <div className="flex flex-col gap-1">
                <label className="text-[11px] text-slate-600 font-bold uppercase tracking-wider">Sort By</label>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="bg-white border border-slate-200 rounded-lg px-2.5 py-1 text-xs text-slate-700 outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500 w-full cursor-pointer"
                >
                  <option value="date_desc">Newest First</option>
                  <option value="date_asc">Oldest First</option>
                  <option value="title_asc">Title A-Z</option>
                  <option value="title_desc">Title Z-A</option>
                </select>
              </div>
            </div>

            {/* Custom Date Inputs */}
            {dateRange === 'custom' && (
              <div className="flex gap-4 items-center bg-slate-50 p-2 rounded-xl border border-slate-200 self-start animate-fadeIn">
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-slate-600 font-bold uppercase tracking-wider">From:</span>
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="bg-white border border-slate-200 rounded px-2 py-0.5 text-xs text-slate-700 outline-none focus:border-sky-500"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] text-slate-600 font-bold uppercase tracking-wider">To:</span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="bg-white border border-slate-200 rounded px-2 py-0.5 text-xs text-slate-700 outline-none focus:border-sky-500"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex-1 overflow-y-auto space-y-3 pr-2">
            {sortedReports.map((rep) => (
              <div
                key={rep.id}
                className="p-4 rounded-xl bg-slate-50/50 border border-slate-200 hover:border-sky-300 hover:bg-slate-50/80 flex items-center justify-between gap-4 transition duration-150 cursor-pointer"
                onClick={() => setViewingReport(rep)}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-lg">📄</span>
                    <h4 className="text-sm font-bold text-slate-800">{rep.title}</h4>
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-slate-600 font-medium ml-7">
                    <span className="uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-200 text-slate-600 font-semibold">
                      {rep.report_type.replace('_', ' ')}
                    </span>
                    <span>•</span>
                    <span>Created: {new Date(rep.created_at || rep.generated_at).toLocaleDateString()}</span>
                  </div>
                </div>
                <div className="flex gap-2" onClick={(e) => e.stopPropagation()}>
                  <button
                    onClick={() => setViewingReport(rep)}
                    className="bg-sky-50 hover:bg-sky-100 text-sky-600 text-xs font-semibold rounded-lg px-3 py-1.5 border border-sky-200 transition duration-150 flex items-center gap-1 cursor-pointer"
                  >
                    📖 Read
                  </button>
                  <button
                    onClick={() => handleDownloadPDF(rep)}
                    disabled={downloadingId === rep.id}
                    className="bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-xs font-semibold rounded-lg px-3 py-1.5 border border-sky-700 transition duration-150 flex items-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    {downloadingId === rep.id ? (
                      <>
                        <span className="inline-block animate-spin rounded-full h-3 w-3 border border-white border-t-transparent"></span>
                        <span>Downloading...</span>
                      </>
                    ) : (
                      <>
                        <span>📄</span>
                        <span>Download PDF</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ))}

            {sortedReports.length === 0 && (
              <div className="h-full flex flex-col items-center justify-center text-slate-600 gap-2">
                <span className="text-3xl">📭</span>
                <p className="text-xs">No matching research documents found.</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Interactive Document Reader Modal */}
      {viewingReport && (
        <div className="fixed inset-0 bg-[#030712]/90 backdrop-blur-sm z-[1000] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl w-full max-w-4xl h-[90vh] flex flex-col shadow-2xl overflow-hidden relative transition-all duration-300">
            {/* Viewer Header */}
            <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
              <div>
                <span className="text-[11px] uppercase font-extrabold tracking-wider px-2 py-0.5 rounded bg-sky-100 text-sky-700 border border-sky-200">
                  {viewingReport.report_type.replace('_', ' ')}
                </span>
                <h3 className="text-base font-bold text-slate-900 mt-1 leading-tight">{viewingReport.title}</h3>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => handleDownloadPDF(viewingReport)}
                  disabled={downloadingId === viewingReport.id}
                  className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white rounded-xl text-xs font-semibold flex items-center gap-1.5 transition shadow cursor-pointer"
                >
                  {downloadingId === viewingReport.id ? (
                    <>
                      <span className="inline-block animate-spin rounded-full h-3 w-3 border border-white border-t-transparent"></span>
                      <span>Downloading...</span>
                    </>
                  ) : (
                    <>
                      <span>📄</span>
                      <span>Download PDF</span>
                    </>
                  )}
                </button>
                <button
                  onClick={() => setViewingReport(null)}
                  className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-800 rounded-xl border border-slate-200 transition flex items-center justify-center cursor-pointer"
                >
                  ✕
                </button>
              </div>
            </div>
            
            {/* Viewer Content (Scrollable) */}
            <div className="flex-1 overflow-y-auto p-8 space-y-6 max-w-none text-slate-800 font-serif leading-relaxed text-sm select-text bg-[#fcfcfc]">
              <div className="text-center space-y-2 pb-6 border-b border-slate-200 font-sans">
                <h2 className="text-2xl font-extrabold text-slate-900 leading-tight">{viewingReport.title}</h2>
                <div className="text-xs text-slate-600 font-medium">
                  Compiled: {new Date(viewingReport.created_at || viewingReport.generated_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}
                </div>
                <div className="text-[11px] text-slate-600">
                  Automatic AeroVision report, text written with AI. Data: CPCB, Copernicus Sentinel-5P, NASA FIRMS, Open-Meteo, NOAA.
                  Not an official ISRO or CPCB publication.
                </div>
              </div>

              {/* Abstract */}
              {viewingReport.abstract && (
                <div className="bg-sky-50/50 border border-sky-100 p-5 rounded-2xl space-y-2">
                  <h4 className="text-[11px] font-bold text-sky-800 uppercase tracking-widest font-sans">Abstract</h4>
                  <p className="italic text-xs leading-relaxed text-slate-700">{withBold(viewingReport.abstract)}</p>
                </div>
              )}

              {/* Other sections */}
              {SECTION_ORDER.map((secKey) => {
                const secContent = viewingReport.content?.[secKey];
                if (!secContent) return null;
                const sectionName = secKey.charAt(0).toUpperCase() + secKey.slice(1);
                return (
                  <div key={secKey} className="space-y-2.5">
                    <h4 className="text-sm font-bold text-slate-950 border-b border-slate-100 pb-1 font-sans uppercase tracking-wider">{sectionName}</h4>
                    <div className="text-slate-700 text-xs md:text-sm font-serif space-y-2 break-words">
                      {String(secContent).split('\n').filter((line) => line.trim()).map((line, i) =>
                        line.startsWith('- ')
                          ? <p key={i} className="pl-4 relative before:content-['•'] before:absolute before:left-0">{withBold(line.slice(2))}</p>
                          : <p key={i}>{withBold(line)}</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ReportsDashboard;
