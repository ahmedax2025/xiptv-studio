import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarClock,
  Cpu,
  Film,
  Globe,
  Layers,
  LayoutGrid,
  LogOut,
  Moon,
  Radio,
  Server,
  Shield,
  Sliders,
  Sun,
  Wifi
} from 'lucide-react';
import { api, getAuthToken, setAuthToken } from './api';
import { LoginScreen } from './components/LoginScreen';
import type {
  AlertItem,
  AuditLog,
  AuthUser,
  Channel,
  ChannelPackage,
  ChannelRuntimeState,
  LogEntry,
  MediaItem,
  OverlayTemplate,
  SystemStatus
} from './types';
import { MasterControlView } from './views/MasterControlView';
import { TimeShiftStudioView } from './views/TimeShiftStudioView';
import { ChannelsBrandingView } from './views/ChannelsBrandingView';
import { ScheduleView } from './views/ScheduleView';
import { MediaLibraryView } from './views/MediaLibraryView';
import { IptvExportView } from './views/IptvExportView';
import { EnterpriseSuiteView } from './views/EnterpriseSuiteView';
import { MultiViewStudioView } from './views/MultiViewStudioView';
import { CinemaStudioView } from './views/CinemaStudioView';
import { ContentFilterView } from './views/ContentFilterView';

type TabKey = 'mcr' | 'cinema' | 'filter' | 'timeshift' | 'multiview' | 'branding' | 'schedule' | 'media' | 'enterprise' | 'export';

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [darkMode, setDarkMode] = useState(true);
  const [lang, setLang] = useState<'ar' | 'en'>('ar');

  const [activeTab, setActiveTab] = useState<TabKey>('mcr');
  const [channels, setChannels] = useState<Channel[]>([]);
  const [packages, setPackages] = useState<ChannelPackage[]>([]);
  const [overlays, setOverlays] = useState<OverlayTemplate[]>([]);
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [system, setSystem] = useState<SystemStatus | null>(null);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [clock, setClock] = useState(() => new Date().toLocaleTimeString('en-GB'));
  const [focusedTsChannelId, setFocusedTsChannelId] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: 'ok' | 'err' } | null>(null);

  const showToast = useCallback((msg: string, type: 'ok' | 'err' = 'ok') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3200);
  }, []);

  // Theme & RTL/LTR sync
  useEffect(() => {
    document.documentElement.classList.toggle('light', !darkMode);
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  useEffect(() => {
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
  }, [lang]);

  // Verify session on mount
  useEffect(() => {
    const onUnauth = () => setUser(null);
    window.addEventListener('xiptv:unauthorized', onUnauth);
    if (getAuthToken()) {
      api
        .getMe()
        .then((res) => setUser(res.user))
        .catch(() => setAuthToken(''))
        .finally(() => setAuthChecked(true));
    } else {
      setAuthChecked(true);
    }
    return () => window.removeEventListener('xiptv:unauthorized', onUnauth);
  }, []);

  const refreshAll = useCallback(async () => {
    if (!user) return;
    try {
      const [chList, pkgList, ovList, mediaList, sys, logList, alList, audList] = await Promise.all([
        api.getChannels(),
        api.getPackages(),
        api.getOverlays(),
        api.getMedia(),
        api.getSystemStatus(),
        api.getLogs(),
        api.getAlerts(),
        api.getAuditLogs()
      ]);
      setChannels(chList);
      setPackages(pkgList);
      setOverlays(ovList);
      setMedia(mediaList);
      setSystem(sys);
      setLogs(logList);
      setAlerts(alList);
      setAuditLogs(audList);
    } catch (err) {
      console.error(err);
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    refreshAll();
    const sysInterval = setInterval(() => {
      api.getSystemStatus().then(setSystem).catch(() => {});
    }, 6000);
    const clkInterval = setInterval(() => {
      setClock(new Date().toLocaleTimeString('en-GB'));
    }, 1000);
    return () => {
      clearInterval(sysInterval);
      clearInterval(clkInterval);
    };
  }, [user, refreshAll]);

  useEffect(() => {
    if (!user) return;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        reconnectTimer = setTimeout(connect, 2500);
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'state') {
            const st = msg.data as ChannelRuntimeState;
            setChannels((prev) => prev.map((c) => (c.id === st.channelId ? { ...c, runtime: st } : c)));
          } else if (msg.type === 'states') {
            const map = msg.data as Record<string, ChannelRuntimeState>;
            setChannels((prev) => prev.map((c) => ({ ...c, runtime: map[c.id] || c.runtime })));
          } else if (msg.type === 'log') {
            setLogs((prev) => [...prev.slice(-180), msg.data as LogEntry]);
          }
        } catch {
          // ignore
        }
      };
    };

    connect();
    return () => {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [user]);

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#080A0F] flex items-center justify-center text-indigo-400 font-bold">
        XIPTV STUDIO...
      </div>
    );
  }

  if (!user) {
    return <LoginScreen onSuccess={(u) => setUser(u)} />;
  }

  const liveCount = channels.filter(
    (c) => c.runtime?.status === 'live' || c.runtime?.status === 'starting'
  ).length;

  const navItems: { key: TabKey; labelAr: string; labelEn: string; badge?: string; icon: React.ReactNode }[] = [
    { key: 'mcr', labelAr: 'لوحة التحكم وغرفة البث', labelEn: 'Dashboard & Live MCR', badge: liveCount > 0 ? `${liveCount} LIVE` : undefined, icon: <LayoutGrid className="h-4 w-4" /> },
    { key: 'cinema', labelAr: 'XIPTV CINEMA STUDIO', labelEn: 'Cinema Studio 24/7', badge: 'NEW', icon: <Film className="h-4 w-4 text-red-400" /> },
    { key: 'filter', labelAr: 'فلترة الأفلام العائلية (AI)', labelEn: 'AI Family Filter', badge: 'AI', icon: <Shield className="h-4 w-4 text-emerald-400" /> },
    { key: 'timeshift', labelAr: 'Time-Shift والمعلق العربي', labelEn: '4K Time-Shift Sync', badge: 'OCR', icon: <Sliders className="h-4 w-4" /> },
    { key: 'multiview', labelAr: 'X SPORT MultiView (2/3/4)', labelEn: 'MultiView 2/3/4', badge: 'AUDIO', icon: <Radio className="h-4 w-4" /> },
    { key: 'branding', labelAr: 'القنوات والباقات والتايمر', labelEn: 'Channels, Logo & Timer', icon: <Layers className="h-4 w-4" /> },
    { key: 'schedule', labelAr: 'الجدولة الذكية والإعلانات', labelEn: 'Smart Schedule & Ads', icon: <CalendarClock className="h-4 w-4" /> },
    { key: 'media', labelAr: 'المكتبة و TMDB والمصادر', labelEn: 'Media Library & TMDB', icon: <Film className="h-4 w-4" /> },
    { key: 'enterprise', labelAr: 'التجهيز، السيرفرات والأمان', labelEn: 'Saved, Nodes & Security', icon: <Shield className="h-4 w-4" /> },
    { key: 'export', labelAr: 'تصدير IPTV و EPG والسجلات', labelEn: 'IPTV Export & Logs', icon: <Server className="h-4 w-4" /> }
  ];

  return (
    <div className={`min-h-screen flex flex-col lg:flex-row ${darkMode ? 'bg-[#080A0F] text-slate-100' : 'bg-slate-100 text-slate-900'}`}>
      {/* Sidebar */}
      <aside className={`lg:w-72 shrink-0 border-b lg:border-b-0 ${lang === 'ar' ? 'lg:border-l' : 'lg:border-r'} ${darkMode ? 'bg-[#0C1018] border-slate-800/80' : 'bg-white border-slate-200'} flex flex-col justify-between`}>
        <div>
          <div className={`p-5 border-b ${darkMode ? 'border-red-900/30' : 'border-slate-200'} flex items-center gap-3`}>
            <img
              src="/uploads/logos/xiptv-server-logo.png"
              alt="XIPTV"
              className="h-11 w-11 rounded-2xl object-contain shadow-lg shadow-red-950/60 border border-red-500/40"
              onError={(e) => ((e.currentTarget.style.display = 'none'))}
            />
            <div>
              <h1 className="text-xl font-black tracking-tight">
                XIPTV <span className="text-red-500">STUDIO</span>
              </h1>
              <p className="text-[11px] text-slate-400 font-semibold">Cinema & Sports • Port {system?.port || 8444}</p>
            </div>
          </div>

          <nav className="p-3 space-y-1">
            {navItems.map((item) => {
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => setActiveTab(item.key)}
                  className={`w-full flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs font-extrabold transition-all ${
                    active
                      ? 'bg-gradient-to-l from-red-600 to-rose-700 text-white shadow-lg shadow-red-950/50'
                      : darkMode
                      ? 'text-slate-400 hover:text-white hover:bg-slate-900/70'
                      : 'text-slate-600 hover:text-slate-950 hover:bg-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    {item.icon}
                    {lang === 'ar' ? item.labelAr : item.labelEn}
                  </span>
                  {item.badge && (
                    <span className="rounded px-1.5 py-0.5 text-[10px] font-mono bg-black/25 text-white">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className={`p-4 border-t ${darkMode ? 'border-slate-800/80' : 'border-slate-200'} space-y-2 text-xs`}>
          <div className="flex items-center justify-between">
            <span className="text-slate-400 flex items-center gap-1.5">
              <Cpu className="h-3.5 w-3.5 text-emerald-400" /> FFmpeg
            </span>
            <span className={`font-mono font-bold ${system?.ffmpeg.ffmpeg ? 'text-emerald-400' : 'text-red-400'}`}>
              {system?.ffmpeg.ffmpeg ? 'ONLINE' : 'MISSING'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-slate-400 flex items-center gap-1.5">
              <Wifi className="h-3.5 w-3.5 text-indigo-400" /> Telemetry
            </span>
            <span className={`font-mono font-bold ${wsConnected ? 'text-emerald-400' : 'text-amber-400'}`}>
              {wsConnected ? 'LIVE' : 'SYNC...'}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className={`sticky top-0 z-30 backdrop-blur-md border-b px-5 py-3 flex flex-wrap items-center justify-between gap-3 ${darkMode ? 'bg-[#080A0F]/90 border-slate-800/80' : 'bg-white/90 border-slate-200'}`}>
          <span
            className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-extrabold border ${
              liveCount > 0
                ? 'bg-red-500/15 border-red-500/40 text-red-400'
                : 'bg-slate-800/40 border-slate-700/40 text-slate-400'
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${liveCount > 0 ? 'bg-red-500 animate-pulse' : 'bg-slate-500'}`} />
            {liveCount > 0 ? `ON AIR — ${liveCount}` : 'STANDBY'}
          </span>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
              className="rounded-xl bg-slate-800/60 hover:bg-slate-700/60 px-2.5 py-1.5 text-xs font-bold flex items-center gap-1"
              title="تبديل اللغة"
            >
              <Globe className="h-3.5 w-3.5" />
              {lang === 'ar' ? 'EN' : 'عربي'}
            </button>
            <button
              onClick={() => setDarkMode((d) => !d)}
              className="rounded-xl bg-slate-800/60 hover:bg-slate-700/60 p-1.5"
              title="Dark / Light Mode"
            >
              {darkMode ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4 text-indigo-600" />}
            </button>
            <div dir="ltr" className="rounded-xl bg-slate-900 text-indigo-300 border border-slate-800 px-3 py-1 font-mono text-xs font-bold">
              {clock}
            </div>
            <div className="hidden sm:flex items-center gap-1.5 rounded-xl bg-indigo-500/15 border border-indigo-500/30 px-2.5 py-1 text-xs font-bold text-indigo-400">
              <span>{user.username}</span>
              <span className="uppercase text-[10px] opacity-75">({user.role})</span>
            </div>
            <button
              onClick={() => {
                setAuthToken('');
                setUser(null);
              }}
              className="rounded-xl bg-red-500/15 hover:bg-red-500/25 text-red-400 p-1.5"
              title="تسجيل الخروج"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 p-5 lg:p-6 max-w-[1640px] w-full mx-auto">
          {activeTab === 'mcr' && (
            <MasterControlView
              channels={channels}
              media={media}
              system={system}
              alerts={alerts}
              auditLogs={auditLogs}
              onRefresh={refreshAll}
              onSelectTimeShift={(id) => {
                setFocusedTsChannelId(id);
                setActiveTab('timeshift');
              }}
              onToast={showToast}
            />
          )}
          {activeTab === 'cinema' && (
            <CinemaStudioView channels={channels} media={media} onRefresh={refreshAll} onToast={showToast} />
          )}
          {activeTab === 'filter' && <ContentFilterView onToast={showToast} />}
          {activeTab === 'timeshift' && (
            <TimeShiftStudioView
              channels={channels}
              initialChannelId={focusedTsChannelId}
              onRefresh={refreshAll}
              onToast={showToast}
            />
          )}
          {activeTab === 'multiview' && <MultiViewStudioView onToast={showToast} />}
          {activeTab === 'branding' && (
            <ChannelsBrandingView
              channels={channels}
              packages={packages}
              overlays={overlays}
              onRefresh={refreshAll}
              onToast={showToast}
            />
          )}
          {activeTab === 'schedule' && (
            <ScheduleView channels={channels} media={media} onRefresh={refreshAll} onToast={showToast} />
          )}
          {activeTab === 'media' && (
            <MediaLibraryView media={media} onRefresh={refreshAll} onToast={showToast} />
          )}
          {activeTab === 'enterprise' && (
            <EnterpriseSuiteView channels={channels} onRefresh={refreshAll} onToast={showToast} />
          )}
          {activeTab === 'export' && (
            <IptvExportView channels={channels} system={system} logs={logs} onToast={showToast} />
          )}
        </main>
      </div>

      {toast && (
        <div
          className={`fixed bottom-6 left-6 z-50 rounded-2xl px-5 py-3 text-sm font-bold shadow-2xl border backdrop-blur-md ${
            toast.type === 'err'
              ? 'bg-red-950/90 border-red-500/50 text-red-200'
              : 'bg-emerald-950/90 border-emerald-500/50 text-emerald-200'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}
