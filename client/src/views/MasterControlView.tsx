import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Cpu,
  FastForward,
  HardDrive,
  Network,
  Package,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  SkipBack,
  SkipForward,
  Sparkles,
  Square,
  Tv,
  Users,
  Zap
} from 'lucide-react';
import { api, formatDuration, getAuthToken } from '../api';
import { HlsPlayer } from '../components/HlsPlayer';
import type { AlertItem, AuditLog, Channel, MediaItem, SystemStatus } from '../types';

interface Props {
  channels: Channel[];
  media: MediaItem[];
  system: SystemStatus | null;
  alerts: AlertItem[];
  auditLogs: AuditLog[];
  onRefresh: () => void;
  onSelectTimeShift: (channelId: string) => void;
  onToast: (msg: string, type?: 'ok' | 'err') => void;
}

export const MasterControlView: React.FC<Props> = ({
  channels,
  media,
  system,
  alerts,
  auditLogs,
  onRefresh,
  onSelectTimeShift,
  onToast
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [generatingKit, setGeneratingKit] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [injectChannelId, setInjectChannelId] = useState<string | null>(null);
  const [injectUrl, setInjectUrl] = useState('');
  const [injectTitle, setInjectTitle] = useState('بث خارجي مباشر');
  const [seekSeconds, setSeekSeconds] = useState<Record<string, string>>({});

  const baseUrl = system?.publicBaseUrl || window.location.origin;

  const copyText = (key: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    onToast('تم نسخ الرابط بنجاح');
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleAction = async (id: string, action: 'start' | 'stop' | 'restart' | 'skip' | 'prev' | 'return') => {
    setBusyId(id);
    try {
      if (action === 'start') await api.startChannel(id);
      else if (action === 'stop') await api.stopChannel(id);
      else if (action === 'restart') await api.restartChannel(id);
      else if (action === 'skip') await api.skipChannel(id);
      else if (action === 'prev') await api.prevChannel(id);
      else if (action === 'return') await api.returnToSchedule(id);
      onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleInjectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!injectChannelId || !injectUrl.trim()) return;
    try {
      await api.injectLive(injectChannelId, injectUrl.trim(), injectTitle);
      onToast('تم إدخال البث الخارجي المؤقت بنجاح!');
      setInjectChannelId(null);
      setInjectUrl('');
      onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const handleGenerateKit = async () => {
    setGeneratingKit(true);
    try {
      const res = await api.generateSampleKit();
      onToast(res.message || 'تم إنشاء حزمة البث التجريبية!');
      onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setGeneratingKit(false);
    }
  };

  const stats = system?.stats;
  const unackedAlerts = alerts.filter((a) => a.acknowledged === 0);

  return (
    <div className="space-y-6">
      {/* Enterprise Telemetry KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3.5">
        <div className="studio-glass rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>القنوات المباشرة</span>
            <Radio className={`h-4 w-4 ${(stats?.liveChannels ?? 0) > 0 ? 'text-red-400 animate-pulse' : 'text-slate-500'}`} />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-black text-white font-mono">{stats?.liveChannels ?? 0}</span>
            <span className="text-xs text-slate-400">/ {stats?.totalChannels ?? channels.length}</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1">
            متوقف: {stats?.offlineChannels ?? 0} • أعطال: <span className="text-red-400">{stats?.errorChannels ?? 0}</span>
          </p>
        </div>

        <div className="studio-glass rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>المعالج (CPU)</span>
            <Cpu className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-black text-emerald-400 font-mono">{system?.cpu.usagePercent ?? 0}%</span>
            <span className="text-[11px] text-slate-400">{system?.cpu.cores ?? 0}C</span>
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div className="h-full bg-emerald-500 transition-all" style={{ width: `${system?.cpu.usagePercent ?? 0}%` }} />
          </div>
        </div>

        <div className="studio-glass rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>GPU / VRAM</span>
            <Zap className="h-4 w-4 text-violet-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-xl font-black text-violet-300 font-mono">
              {system?.gpu.detected ? `${system.gpu.utilizationPercent}%` : 'CPU'}
            </span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1 truncate" title={system?.gpu.name}>
            {system?.gpu.detected ? `${system.gpu.vramUsedMb}/${system.gpu.vramTotalMb}MB` : 'libx264/x265 Ready'}
          </p>
        </div>

        <div className="studio-glass rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>الذاكرة (RAM)</span>
            <Activity className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-black text-amber-400 font-mono">{system?.memory.percent ?? 0}%</span>
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div className="h-full bg-amber-500 transition-all" style={{ width: `${system?.memory.percent ?? 0}%` }} />
          </div>
        </div>

        <div className="studio-glass rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>التخزين (Disk)</span>
            <HardDrive className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-black text-cyan-300 font-mono">{system?.storage.percent ?? 0}%</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1 font-mono">
            متاح: {system?.storage.freeGb ?? 0} GB
          </p>
        </div>

        <div className="studio-glass rounded-2xl p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>الشبكة والمشاهدين</span>
            <Network className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-xl font-black text-white font-mono">{system?.network.txMbps ?? 0}</span>
            <span className="text-[11px] text-indigo-300 font-mono">Mbps</span>
          </div>
          <p className="text-[11px] text-slate-400 mt-1 flex items-center gap-1">
            <Users className="h-3 w-3" /> {stats?.activeViewers ?? 0} مشاهد • <Package className="h-3 w-3" /> {stats?.totalPackages ?? 0} باقة
          </p>
        </div>
      </div>

      {/* Quick IPTV Links & Demo Kit Bar */}
      <div className="studio-glass rounded-2xl p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 border-indigo-500/30">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 rounded-xl bg-slate-900/90 border border-slate-800 px-3 py-2">
            <span className="text-xs font-bold text-indigo-400">M3U:</span>
            <code className="text-xs font-mono text-slate-300" dir="ltr">
              {baseUrl}/playlist.m3u
            </code>
            <button onClick={() => copyText('m3u', `${baseUrl}/playlist.m3u`)} className="text-slate-400 hover:text-white">
              {copiedKey === 'm3u' ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
            </button>
          </div>
          <div className="flex items-center gap-2 rounded-xl bg-slate-900/90 border border-slate-800 px-3 py-2">
            <span className="text-xs font-bold text-amber-400">EPG:</span>
            <code className="text-xs font-mono text-slate-300" dir="ltr">
              {baseUrl}/epg.xml
            </code>
            <button onClick={() => copyText('epg', `${baseUrl}/epg.xml`)} className="text-slate-400 hover:text-white">
              {copiedKey === 'epg' ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
            </button>
          </div>
          <span className="text-xs font-mono text-slate-400 px-2">
            Uptime: {formatDuration(system?.uptimeSeconds ?? 0)}
          </span>
        </div>

        <button
          onClick={handleGenerateKit}
          disabled={generatingKit}
          className="flex items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 px-4 py-2 text-xs font-bold text-white shadow-lg transition disabled:opacity-50"
        >
          <Sparkles className={`h-4 w-4 ${generatingKit ? 'animate-spin' : ''}`} />
          {generatingKit ? 'جاري التوليد...' : 'توليد حزمة تجريبية (فيلم + إعلان + لوجو)'}
        </button>
      </div>

      {/* Live Control Room Multi-View */}
      <div>
        <h2 className="text-lg font-black text-white flex items-center gap-2 mb-4">
          <Tv className="h-5 w-5 text-indigo-400" />
          غرفة التحكم المباشرة (Live Control Room)
        </h2>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {channels.map((ch) => {
            const rt = ch.runtime;
            const isLive = rt?.status === 'live' || rt?.status === 'starting';
            const isBusy = busyId === ch.id;
            const elapsedSec = rt?.itemStartedAt
              ? Math.floor((Date.now() - rt.itemStartedAt) / 1000) + (rt.seekOffsetSec || 0)
              : 0;
            const durSec = rt?.currentDuration || 0;
            const pct = durSec > 0 ? Math.min(100, Math.round((elapsedSec / durSec) * 100)) : 0;
            const hlsUrl = `${baseUrl}/live/${ch.slug}/index.m3u8`;
            const tsUrl = `${baseUrl}/live/${ch.slug}.ts`;

            return (
              <div
                key={ch.id}
                className={`studio-glass rounded-2xl p-4 transition-all ${
                  isLive ? 'border-red-500/40' : 'hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {ch.logo_path ? (
                      <img
                        src={ch.logo_path}
                        alt={ch.name}
                        className="h-10 w-14 rounded-lg object-contain bg-slate-950 border border-slate-800 p-1"
                      />
                    ) : (
                      <div className="h-10 w-10 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center font-black text-indigo-300 text-xs">
                        TV
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h3 className="font-extrabold text-white truncate">{ch.name}</h3>
                        {ch.is_saved_channel === 1 && (
                          <span className="rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-bold">
                            SAVED COPY
                          </span>
                        )}
                        {rt?.isInjectedLive && (
                          <span className="rounded bg-rose-500/20 text-rose-300 border border-rose-500/40 px-1.5 py-0.5 text-[10px] font-bold">
                            EXTERNAL LIVE
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400 font-mono truncate" dir="ltr">
                        /live/{ch.slug}/index.m3u8 • {ch.resolution} • {ch.hw_accel}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold shrink-0 ${
                      isLive
                        ? 'bg-red-500/20 border border-red-500/40 text-red-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {isLive ? '● ON AIR' : 'OFFLINE'}
                  </span>
                </div>

                <HlsPlayer
                  src={`/live/${ch.slug}/index.m3u8`}
                  isLive={isLive}
                  channelName={ch.name}
                  resolution={ch.resolution}
                />

                {/* Now Playing + Progress Bar */}
                <div className="mt-3 rounded-xl bg-slate-950/80 border border-slate-800/80 p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">الحالي:</span>
                    <span className="font-bold text-white truncate">{rt?.currentTitle || 'متوقف'}</span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">التالي:</span>
                    <span className="text-indigo-300 truncate">{rt?.nextTitle || '-'}</span>
                  </div>
                  {isLive && durSec > 0 && (
                    <div className="space-y-1">
                      <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div className="h-full bg-indigo-500 transition-all" style={{ width: `${pct}%` }} />
                      </div>
                      <div className="flex justify-between font-mono text-[10px] text-slate-400">
                        <span>منقضي: {formatDuration(elapsedSec)}</span>
                        <span>متبقي: {formatDuration(Math.max(0, durSec - elapsedSec))}</span>
                      </div>
                    </div>
                  )}
                  {isLive && (
                    <div className="flex flex-wrap items-center gap-3 pt-1 border-t border-slate-800/80 font-mono text-[11px] text-emerald-400">
                      <span>FPS: {rt?.fps || ch.fps}</span>
                      <span>{rt?.bitrate || ch.video_bitrate}</span>
                      <span>{rt?.speed || '1.0x'}</span>
                      <span className="text-cyan-400">Viewers: {rt?.viewers || 0}</span>
                    </div>
                  )}
                  {rt?.errorMessage && (
                    <div className="text-xs text-red-400 bg-red-950/40 border border-red-900/50 rounded-lg p-2">
                      {rt.errorMessage}
                    </div>
                  )}
                </div>

                {/* Live Control Room Buttons */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!isLive ? (
                      <button
                        disabled={isBusy}
                        onClick={() => handleAction(ch.id, 'start')}
                        className="flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 text-xs font-bold text-white"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        تشغيل
                      </button>
                    ) : (
                      <>
                        <button
                          disabled={isBusy}
                          onClick={() => handleAction(ch.id, 'stop')}
                          className="flex items-center gap-1 rounded-xl bg-red-600 hover:bg-red-500 px-3 py-2 text-xs font-bold text-white"
                        >
                          <Square className="h-3.5 w-3.5 fill-current" />
                          إيقاف
                        </button>
                        <button
                          disabled={isBusy}
                          onClick={() => handleAction(ch.id, 'restart')}
                          className="rounded-xl bg-slate-800 hover:bg-slate-700 p-2 text-slate-200"
                          title="إعادة تشغيل"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                        {ch.mode === 'playout' && (
                          <>
                            <button
                              onClick={() => handleAction(ch.id, 'prev')}
                              className="rounded-xl bg-slate-800 hover:bg-slate-700 p-2 text-slate-200"
                              title="السابق"
                            >
                              <SkipBack className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => handleAction(ch.id, 'skip')}
                              className="rounded-xl bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/30 p-2 text-amber-300"
                              title="التالي"
                            >
                              <SkipForward className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </>
                    )}

                    {rt?.isInjectedLive ? (
                      <button
                        onClick={() => handleAction(ch.id, 'return')}
                        className="flex items-center gap-1 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-bold text-white"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        العودة للجدول
                      </button>
                    ) : (
                      <button
                        onClick={() => setInjectChannelId(ch.id)}
                        className="rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 px-2.5 py-2 text-[11px] font-bold text-slate-300"
                      >
                        حقن بث مباشر
                      </button>
                    )}

                    {ch.mode === 'playout' && (
                      <div className="w-full flex flex-wrap items-center gap-1.5 pt-2 mt-1 border-t border-slate-800/80">
                        <span className="text-[10px] font-extrabold text-red-400">🎬 سينما مباشر:</span>
                        {[
                          { act: 'promo', label: 'إعلان الآن' },
                          { act: 'coming_next', label: 'بعد قليل' },
                          { act: 'schedule', label: 'جدول اليوم' },
                          { act: 'ident', label: 'فاصل القناة' },
                          { act: 'skip_promo', label: 'تخطي الفاصل' }
                        ].map((b) => (
                          <button
                            key={b.act}
                            onClick={async () => {
                              try {
                                const r = await fetch(`/api/cinema/channels/${ch.id}/live-action`, {
                                  method: 'POST',
                                  headers: {
                                    'Content-Type': 'application/json',
                                    Authorization: `Bearer ${getAuthToken()}`
                                  },
                                  body: JSON.stringify({ action: b.act })
                                }).then((x) => x.json());
                                onToast(r.message || 'تم التنفيذ على الهواء!');
                                onRefresh();
                              } catch (err) {
                                onToast((err as Error).message, 'err');
                              }
                            }}
                            className="rounded-lg bg-red-950/50 hover:bg-red-600 border border-red-500/35 px-2 py-1 text-[10px] font-bold text-red-200 hover:text-white transition"
                          >
                            {b.label}
                          </button>
                        ))}
                      </div>
                    )}

                    {ch.mode === 'timeshift_mux' && (
                      <button
                        onClick={() => onSelectTimeShift(ch.id)}
                        className="rounded-xl bg-amber-500/15 border border-amber-500/30 px-2.5 py-2 text-[11px] font-bold text-amber-300"
                      >
                        Time-Shift
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => copyText(ch.id + 'hls', hlsUrl)}
                      className="rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 px-2.5 py-1.5 text-[11px] font-mono text-indigo-300"
                    >
                      {copiedKey === ch.id + 'hls' ? '✓ HLS' : 'HLS'}
                    </button>
                    <button
                      onClick={() => copyText(ch.id + 'ts', tsUrl)}
                      className="rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 px-2.5 py-1.5 text-[11px] font-mono text-emerald-300"
                    >
                      {copiedKey === ch.id + 'ts' ? '✓ TS' : 'MPEG-TS'}
                    </button>
                  </div>
                </div>

                {/* Live Play-Now & Seek Micro-Bar for Playout Channels */}
                {ch.mode === 'playout' && media.length > 0 && (
                  <div className="mt-2.5 pt-2.5 border-t border-slate-800/70 flex flex-wrap items-center gap-2">
                    <select
                      defaultValue=""
                      onChange={async (e) => {
                        if (!e.target.value) return;
                        await api.playMediaNow(ch.id, e.target.value);
                        onToast('تم تشغيل الملف فوراً على الهواء!');
                        e.target.value = '';
                        onRefresh();
                      }}
                      className="flex-1 min-w-[160px] rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      <option value="">🎬 تشغيل فيلم محدد فوراً...</option>
                      {media.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.title}
                        </option>
                      ))}
                    </select>

                    {isLive && (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          min={0}
                          placeholder="ثانية"
                          value={seekSeconds[ch.id] || ''}
                          onChange={(e) => setSeekSeconds({ ...seekSeconds, [ch.id]: e.target.value })}
                          className="w-20 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1.5 text-xs font-mono text-white"
                        />
                        <button
                          onClick={async () => {
                            const sec = Number(seekSeconds[ch.id] || 0);
                            await api.seekChannel(ch.id, sec);
                            onToast(`تم التقديم إلى ${sec}s`);
                          }}
                          className="rounded-lg bg-indigo-600/20 hover:bg-indigo-600/40 border border-indigo-500/30 px-2.5 py-1.5 text-xs font-bold text-indigo-300 flex items-center gap-1"
                        >
                          <FastForward className="h-3 w-3" />
                          Seek
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Bottom Alerts & Recent Operations */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="studio-glass rounded-2xl p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            تنبيهات النظام والاستعادة التلقائية ({unackedAlerts.length})
          </h3>
          <div className="space-y-2 max-h-48 overflow-y-auto">
            {alerts.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">لا توجد أعطال — جميع الأنظمة تعمل باستقرار تام.</p>
            ) : (
              alerts.slice(0, 8).map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between gap-2 rounded-xl bg-slate-950/80 border border-slate-800 p-2.5 text-xs"
                >
                  <div>
                    <p className="font-bold text-white">{a.title}</p>
                    <p className="text-slate-400 text-[11px]">{a.message}</p>
                  </div>
                  {a.acknowledged === 0 && (
                    <button
                      onClick={async () => {
                        await api.ackAlert(a.id);
                        onRefresh();
                      }}
                      className="rounded-lg bg-slate-800 px-2 py-1 text-[10px] text-slate-300 shrink-0"
                    >
                      تم
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>

        <div className="studio-glass rounded-2xl p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <Activity className="h-4 w-4 text-indigo-400" />
            آخر العمليات (Audit Trail)
          </h3>
          <div className="space-y-1.5 max-h-48 overflow-y-auto font-mono text-[11px]">
            {auditLogs.slice(0, 10).map((l) => (
              <div key={l.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-950/70 px-2.5 py-1.5">
                <span className="text-indigo-300 font-bold">{l.actor}</span>
                <span className="text-slate-200 truncate flex-1">{l.action} — {l.target}</span>
                <span className="text-slate-500">{new Date(l.created_at).toLocaleTimeString('en-GB')}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Inject External Live Modal */}
      {injectChannelId && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form onSubmit={handleInjectSubmit} className="studio-glass rounded-2xl p-6 max-w-md w-full space-y-4">
            <h3 className="text-base font-black text-white">إدخال بث خارجي مؤقت على القناة</h3>
            <p className="text-xs text-slate-400">
              سيتم بث الرابط الخارجي فوراً على نفس رابط القناة الثابت، ويمكنك العودة للجدول بضغطة زر!
            </p>
            <input
              value={injectTitle}
              onChange={(e) => setInjectTitle(e.target.value)}
              placeholder="عنوان البث الخارجي"
              className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-sm text-white"
            />
            <input
              dir="ltr"
              required
              value={injectUrl}
              onChange={(e) => setInjectUrl(e.target.value)}
              placeholder="http://.../live.m3u8  OR  rtmp://..."
              className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs font-mono text-white"
            />
            <div className="flex gap-2 justify-end">
              <button
                type="button"
                onClick={() => setInjectChannelId(null)}
                className="rounded-xl bg-slate-800 px-4 py-2 text-xs font-bold text-slate-300"
              >
                إلغاء
              </button>
              <button type="submit" className="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white">
                بث الآن
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
