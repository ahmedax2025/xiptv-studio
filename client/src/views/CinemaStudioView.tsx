import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Clapperboard,
  Cpu,
  Film,
  Layers,
  Music,
  Play,
  Plus,
  RefreshCw,
  Save,
  SkipForward,
  Sparkles,
  Subtitles,
  Tv,
  Upload,
  Volume2,
  Wand2
} from 'lucide-react';
import { api, getAuthToken } from '../api';
import type { Channel, MediaItem } from '../types';

interface Props {
  channels: Channel[];
  media: MediaItem[];
  onRefresh: () => void;
  onToast: (msg: string, type?: 'ok' | 'err') => void;
}

interface CinemaPreset {
  key: string;
  name: string;
  category: string;
  template: string;
  desc: string;
}

interface CinemaTemplate {
  id: string;
  key: string;
  name: string;
  category: string;
  genre_match: string;
  accent_color: string;
  bg_color: string;
  text_color: string;
  badge_text: string;
  layers_json: string;
}

interface RenderedAsset {
  id: string;
  cache_hash: string;
  channel_id: string;
  asset_type: string;
  title: string;
  public_url: string;
  duration: number;
  created_at: string;
}

interface VisualLayer {
  id: string;
  type: 'badge' | 'title' | 'meta';
  text: string;
  x: number;
  y: number;
  size: number;
  color: string;
}

async function cinemaReq<T>(url: string, options?: RequestInit): Promise<T> {
  const isForm = options?.body instanceof FormData;
  const res = await fetch(url, {
    ...options,
    headers: {
      ...(isForm ? {} : { 'Content-Type': 'application/json' }),
      Authorization: `Bearer ${getAuthToken()}`,
      ...(options?.headers as Record<string, string> | undefined)
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || 'Request failed');
  return data as T;
}

const DEFAULT_STAGES = [
  { id: 'ident', label: 'ظهور لوجو القناة المتحرك (Channel Ident)', enabled: true, durationSec: 4 },
  { id: 'bumper', label: 'فاصل سينمائي قصير (Cinematic Bumper)', enabled: false, durationSec: 4 },
  { id: 'promo', label: 'إعلان تشويقي للفيلم القادم (Auto Promo)', enabled: true, durationSec: 10 },
  { id: 'coming_next', label: 'شاشة الفيلم القادم بالعد التنازلي (Coming Next)', enabled: true, durationSec: 6 },
  { id: 'schedule', label: 'جدول الأفلام القادمة المتحرك (On-Air Schedule)', enabled: true, durationSec: 8 },
  { id: 'cross_promo', label: 'فاصل ترويجي للقنوات الأخرى (Cross-Channel)', enabled: false, durationSec: 6 },
  { id: 'now_showing', label: 'شاشة يُعرض الآن (NOW SHOWING)', enabled: true, durationSec: 4 }
];

export const CinemaStudioView: React.FC<Props> = ({ channels, media, onRefresh, onToast }) => {
  const cinemaChannels = useMemo(() => channels.filter((c) => c.mode === 'playout'), [channels]);
  const [selectedId, setSelectedId] = useState('');
  const [subTab, setSubTab] = useState<'network' | 'remote' | 'render' | 'overlay' | 'editor' | 'program'>('network');

  const [presets, setPresets] = useState<CinemaPreset[]>([]);
  const [templates, setTemplates] = useState<CinemaTemplate[]>([]);
  const [assets, setAssets] = useState<RenderedAsset[]>([]);
  const [previewVideoUrl, setPreviewVideoUrl] = useState('');
  const [busy, setBusy] = useState('');

  // Cycle & Broadcast Mode
  const [broadcastMode, setBroadcastMode] = useState<'live' | 'saved' | 'hybrid'>('hybrid');
  const [cycleEnabled, setCycleEnabled] = useState(true);
  const [stages, setStages] = useState(DEFAULT_STAGES);
  const [templateKey, setTemplateKey] = useState('auto');
  const [scheduleTitle, setScheduleTitle] = useState('TONIGHT ON XCINEMA');
  const [scheduleCount, setScheduleCount] = useState(4);
  const [timezone, setTimezone] = useState('Africa/Cairo');
  const [promoMusicPath, setPromoMusicPath] = useState('');

  // Render controls
  const [promoDuration, setPromoDuration] = useState(10);
  const [selectedMovieId, setSelectedMovieId] = useState('');

  // On-Screen Coming Next Overlay
  const [cnEnabled, setCnEnabled] = useState(true);
  const [cnBeforeEnd, setCnBeforeEnd] = useState(18);
  const [cnDuration, setCnDuration] = useState(10);
  const [cnPos, setCnPos] = useState<'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'>('top-left');
  const [cnScale, setCnScale] = useState(340);
  const [cnOpacity, setCnOpacity] = useState(0.94);
  const [cnLabel, setCnLabel] = useState('COMING NEXT • بعد قليل');
  const [cnAccent, setCnAccent] = useState('#DC2626');

  // Audio & Subtitle Studio
  const [subEnabled, setSubEnabled] = useState(false);
  const [subPath, setSubPath] = useState('');
  const [subFontSize, setSubFontSize] = useState(24);
  const [subMarginV, setSubMarginV] = useState(28);
  const [audioTrackIdx, setAudioTrackIdx] = useState(0);
  const [loudnessNorm, setLoudnessNorm] = useState(true);
  const [targetLufs, setTargetLufs] = useState(-16);

  // Visual Template Editor
  const [edName, setEdName] = useState('XCINEMA Custom Premiere');
  const [edAccent, setEdAccent] = useState('#DC2626');
  const [edBg, setEdBg] = useState('#09090B');
  const [edBadge, setEdBadge] = useState('EXCLUSIVE PREMIERE');
  const [edLayers, setEdLayers] = useState<VisualLayer[]>([
    { id: 'l1', type: 'badge', text: 'COMING NEXT • {{channel_name}}', x: 6, y: 10, size: 18, color: '#EF4444' },
    { id: 'l2', type: 'title', text: '{{next_movie}}', x: 6, y: 38, size: 36, color: '#FFFFFF' },
    { id: 'l3', type: 'meta', text: '{{year}}  •  ★ {{rating}}  •  {{showtime}}', x: 6, y: 62, size: 18, color: '#E2E8F0' }
  ]);
  const [dragLayerId, setDragLayerId] = useState<string | null>(null);

  // Smart Programming + Timeline + Media Server Importer + Benchmark
  const [progGenre, setProgGenre] = useState('');
  const [progMinRating, setProgMinRating] = useState(0);
  const [progMinYear, setProgMinYear] = useState(0);
  const [progKeyword, setProgKeyword] = useState('');
  const [progCount, setProgCount] = useState(6);
  const [progPlan, setProgPlan] = useState<{ media: MediaItem; showtime: string }[]>([]);
  const [timeline, setTimeline] = useState<{
    timezone: string;
    totalMinutes: number;
    intermissionSec: number;
    slots: { scheduleId: string; mediaId: string; title: string; year: string; category: string; poster: string; startTime: string; endTime: string; durationSec: number }[];
  } | null>(null);
  const [msProvider, setMsProvider] = useState<'jellyfin' | 'emby' | 'plex'>('jellyfin');
  const [msUrl, setMsUrl] = useState('');
  const [msToken, setMsToken] = useState('');
  const [folderPathInput, setFolderPathInput] = useState('');
  const [folderChName, setFolderChName] = useState('');
  const [folderLogoAnim, setFolderLogoAnim] = useState<'spin3d' | 'rotate' | 'none'>('spin3d');
  const [folderAdEveryN, setFolderAdEveryN] = useState(1);
  const [packagesList, setPackagesList] = useState<{ id: string; name: string; slug: string; color: string }[]>([]);
  const [activePkgId, setActivePkgId] = useState('');
  const [newPkgName, setNewPkgName] = useState('');
  const [renamePkgName, setRenamePkgName] = useState('');
  const [customPkgChannelName, setCustomPkgChannelName] = useState('');

  // Remote Ubuntu SSH / SSHFS Zero-Disk Storage state
  const [remoteList, setRemoteList] = useState<
    { id: string; name: string; host: string; port: number; username: string; auth_type: string; remote_path: string; mount_path: string; status: string; last_error: string }[]
  >([]);
  const [sshName, setSshName] = useState('');
  const [sshHost, setSshHost] = useState('');
  const [sshPort, setSshPort] = useState(22);
  const [sshUser, setSshUser] = useState('root');
  const [sshAuthType, setSshAuthType] = useState<'password' | 'key'>('password');
  const [sshSecret, setSshSecret] = useState('');
  const [sshRemotePath, setSshRemotePath] = useState('/home/movies');
  const [browseInfo, setBrowseInfo] = useState<{
    storageId: string;
    currentPath: string;
    subPath: string;
    folders: { name: string; fullPath: string }[];
    videoCount: number;
    logoFound: boolean;
  } | null>(null);

  const [benchmark, setBenchmark] = useState<{
    cpuCores: number;
    totalRamGb: number;
    encoderTested: string;
    measured720pSpeedX: number;
    recommendedMaxChannels: { live720p: number; live1080p: number; live4k: number; savedStreamCopy: number };
  } | null>(null);

  const selected = cinemaChannels.find((c) => c.id === selectedId) || cinemaChannels[0] || null;

  const loadMeta = async (chId?: string) => {
    try {
      const [p, t, a, pkgs, rems] = await Promise.all([
        cinemaReq<CinemaPreset[]>('/api/cinema/presets'),
        cinemaReq<CinemaTemplate[]>('/api/cinema/templates'),
        cinemaReq<RenderedAsset[]>(`/api/cinema/assets${chId ? `?channelId=${chId}` : ''}`),
        api.getPackages(),
        cinemaReq<typeof remoteList>('/api/cinema/remote-storage')
      ]);
      setPresets(p);
      setTemplates(t);
      setAssets(a);
      setPackagesList(pkgs);
      setRemoteList(rems);
      if (!activePkgId && pkgs[0]) {
        setActivePkgId(pkgs[0].id);
        setRenamePkgName(pkgs[0].name);
      }
      if (a[0] && !previewVideoUrl) setPreviewVideoUrl(a[0].public_url);
      if (chId) {
        const tl = await cinemaReq<typeof timeline>(`/api/cinema/channels/${chId}/timeline?timezone=${encodeURIComponent(timezone)}`);
        setTimeline(tl);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!selectedId && cinemaChannels[0]) setSelectedId(cinemaChannels[0].id);
  }, [cinemaChannels, selectedId]);

  useEffect(() => {
    loadMeta(selected?.id);
  }, [selected?.id]);

  useEffect(() => {
    if (!selected) return;
    const raw = selected as unknown as Record<string, string | undefined>;
    setBroadcastMode((raw.broadcast_mode as 'live' | 'saved' | 'hybrid') || 'hybrid');
    try {
      if (raw.cinema_cycle_json) {
        const c = JSON.parse(raw.cinema_cycle_json);
        setCycleEnabled(c.enabled !== false);
        if (Array.isArray(c.stages) && c.stages.length) setStages(c.stages);
        setTemplateKey(c.templateKey || 'auto');
        setScheduleTitle(c.scheduleTitle || `TONIGHT ON ${selected.name.toUpperCase()}`);
        setScheduleCount(c.scheduleCount || 4);
        setTimezone(c.timezone || 'Africa/Cairo');
        setPromoMusicPath(c.promoMusicPath || '');
      }
    } catch {
      // ignore
    }
    try {
      if (raw.coming_next_overlay_json) {
        const o = JSON.parse(raw.coming_next_overlay_json);
        setCnEnabled(o.enabled !== false);
        setCnBeforeEnd(o.showBeforeEndSec ?? 18);
        setCnDuration(o.durationSec ?? 10);
        setCnPos(o.position || 'top-left');
        setCnScale(o.scale ?? 340);
        setCnOpacity(o.opacity ?? 0.94);
        setCnLabel(o.label || 'COMING NEXT • بعد قليل');
        setCnAccent(o.accentColor || '#DC2626');
      }
    } catch {
      // ignore
    }
    try {
      if (raw.subtitle_config_json) {
        const s = JSON.parse(raw.subtitle_config_json);
        setSubEnabled(Boolean(s.enabled));
        setSubPath(s.subtitlePath || '');
        setSubFontSize(s.fontSize ?? 24);
        setSubMarginV(s.marginV ?? 28);
        setAudioTrackIdx(s.audioTrackIndex ?? 0);
        setLoudnessNorm(s.loudnessNormalize !== false);
        setTargetLufs(s.targetLufs ?? -16);
      }
    } catch {
      // ignore
    }
  }, [selected?.id]);

  const handleSaveConfig = async () => {
    if (!selected) return;
    setBusy('save');
    try {
      await cinemaReq(`/api/cinema/channels/${selected.id}/config`, {
        method: 'PUT',
        body: JSON.stringify({
          broadcast_mode: broadcastMode,
          cinema_cycle: {
            enabled: cycleEnabled,
            stages,
            templateKey,
            scheduleTitle,
            scheduleCount,
            timezone,
            promoMusicPath
          },
          coming_next_overlay: {
            enabled: cnEnabled,
            showBeforeEndSec: cnBeforeEnd,
            durationSec: cnDuration,
            repeatCount: 1,
            position: cnPos,
            scale: cnScale,
            opacity: cnOpacity,
            accentColor: cnAccent,
            bgColor: '#09090B',
            textColor: '#FFFFFF',
            label: cnLabel
          },
          subtitle_config: {
            enabled: subEnabled,
            subtitlePath: subPath,
            fontSize: subFontSize,
            fontColor: '#FFFFFF',
            marginV: subMarginV,
            syncOffsetMs: 0,
            audioTrackIndex: audioTrackIdx,
            loudnessNormalize: loudnessNorm,
            targetLufs
          }
        })
      });
      onToast('تم حفظ إعدادات البث السينمائي بنجاح!');
      onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };

  const handleRender = async (kind: string) => {
    if (!selected) return;
    setBusy(`render-${kind}`);
    try {
      const res = await cinemaReq<{ ok: boolean; asset?: RenderedAsset; rendered?: RenderedAsset[] }>(
        `/api/cinema/channels/${selected.id}/render`,
        {
          method: 'POST',
          body: JSON.stringify({
            kind,
            durationSec: kind === 'promo' ? promoDuration : kind === 'schedule' ? 8 : kind === 'coming_next' ? 6 : 4,
            templateKey,
            scheduleTitle,
            count: scheduleCount,
            mediaId: selectedMovieId || undefined
          })
        }
      );
      if (res.asset) {
        setPreviewVideoUrl(res.asset.public_url);
        onToast(`🎬 تم توليد ${res.asset.title} بنجاح وحفظه في الكاش!`);
      } else if (res.rendered?.length) {
        setPreviewVideoUrl(res.rendered[0].public_url);
        onToast(`✨ تم تجهيز حزمة كاملة (${res.rendered.length} فيديوهات سينمائية) بنجاح!`);
      }
      await loadMeta(selected.id);
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };

  const handleLiveAction = async (action: string) => {
    if (!selected) return;
    setBusy(`live-${action}`);
    try {
      const r = await cinemaReq<{ ok: boolean; message: string }>(`/api/cinema/channels/${selected.id}/live-action`, {
        method: 'POST',
        body: JSON.stringify({ action })
      });
      onToast(r.message);
      onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };

  const handleGenerateDemoChannel = async () => {
    setBusy('demo');
    try {
      const r = await cinemaReq<{
        ok: boolean;
        channel: Channel;
        movieCount: number;
        renderedAssets: RenderedAsset[];
      }>('/api/cinema/demo-channel', { method: 'POST' });
      onToast(`🎬 تم إنشاء قناة ${r.channel.name} بـ ${r.movieCount} أفلام + ${r.renderedAssets.length} فواصل وإعلانات سينمائية!`);
      await onRefresh();
      setSelectedId(r.channel.id);
      if (r.renderedAssets[0]) setPreviewVideoUrl(r.renderedAssets[0].public_url);
      await loadMeta(r.channel.id);
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };

  const handleRunBenchmark = async () => {
    setBusy('bench');
    try {
      const res = await cinemaReq<typeof benchmark>('/api/cinema/benchmark', { method: 'POST' });
      setBenchmark(res);
      onToast('تم قياس قدرات السيرفر الحقيقية بنجاح!');
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="space-y-6">
      {/* Luxury Red / Black / Metallic Header */}
      <div className="relative overflow-hidden rounded-2xl border border-red-500/40 bg-gradient-to-l from-[#2A050A] via-[#0D0A0E] to-[#190408] p-5 shadow-2xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <img
              src="/uploads/logos/xiptv-server-logo.png"
              alt="XIPTV"
              className="h-12 w-12 rounded-xl object-contain shadow-lg shadow-red-900/60 border border-red-500/40"
              onError={(e) => ((e.currentTarget.style.display = 'none'))}
            />
            <div>
              <h2 className="text-xl font-black tracking-tight text-white flex items-center gap-2">
                <Clapperboard className="h-5 w-5 text-red-500" />
                XIPTV CINEMA STUDIO — ULTIMATE BROADCAST EDITION
              </h2>
              <p className="text-xs text-slate-300 mt-0.5">
                نظام بث سينمائي متكامل بمستوى HBO و OSN Movies: دورة بث 12 مرحلة تلقائية + مولّد إعلانات متحركة + قوالب Coming Next + جدول عروض متحرك + ترجمة وتوحيد صوت.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selected?.id || ''}
              onChange={(e) => setSelectedId(e.target.value)}
              className="rounded-xl bg-black/70 border border-red-500/40 px-3.5 py-2 text-xs font-extrabold text-white"
            >
              {cinemaChannels.map((c) => (
                <option key={c.id} value={c.id}>
                  🎬 {c.name} ({c.runtime?.status === 'live' ? 'LIVE' : 'OFFLINE'})
                </option>
              ))}
            </select>

            <button
              onClick={async () => {
                setBusy('enrich');
                try {
                  const r = await cinemaReq<{ updated: number; scanned: number }>('/api/cinema/enrich-posters', { method: 'POST' });
                  onToast(`✨ تم جلب البوسترات الرسمية تلقائياً لـ ${r.updated} فيلم (من أصل ${r.scanned}) بدون API Key!`);
                  onRefresh();
                  loadMeta(selected?.id);
                } catch (err) {
                  onToast((err as Error).message, 'err');
                } finally {
                  setBusy('');
                }
              }}
              disabled={busy === 'enrich'}
              className="flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 px-3.5 py-2 text-xs font-black text-slate-950 transition disabled:opacity-50"
            >
              ✨ {busy === 'enrich' ? 'جاري جلب البوسترات...' : 'جلب بوسترات كل الأفلام تلقائياً'}
            </button>

            <button
              onClick={handleGenerateDemoChannel}
              disabled={busy === 'demo'}
              className="flex items-center gap-1.5 rounded-xl bg-gradient-to-l from-red-600 to-rose-700 hover:from-red-500 hover:to-rose-600 px-4 py-2 text-xs font-black text-white shadow-lg shadow-red-950/60 transition disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              {busy === 'demo' ? 'جاري بناء القناة التجريبية...' : 'إنشاء قناة سينمائية تجريبية كاملة'}
            </button>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="flex flex-wrap gap-2 mt-4 pt-3.5 border-t border-white/10">
          {[
            { id: 'network', label: 'الباقات والقنوات والفولدر السريع', icon: Tv },
            { id: 'remote', label: '🔗 سيرفرات Ubuntu SSH (مساحة 0 MB)', icon: Cpu },
            { id: 'render', label: 'مولّد الإعلانات والقادم وجدول البث', icon: Wand2 },
            { id: 'overlay', label: 'بطاقة "بعد قليل" + الصوت والترجمة', icon: Subtitles },
            { id: 'editor', label: 'المحرر المرئي للقوالب', icon: Layers },
            { id: 'program', label: 'البرمجة الذكية واختبار السيرفر', icon: CalendarClock }
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id as typeof subTab)}
                className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                  subTab === t.id
                    ? 'bg-red-600 text-white shadow-lg shadow-red-900/50'
                    : 'bg-black/40 text-slate-300 border border-white/10 hover:text-white hover:border-red-500/40'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* TAB 1: CINEMA NETWORK & 12-STAGE CYCLE + LIVE CONTROL DECK */}
      {subTab === 'network' && (
        <div className="space-y-5">
          {/* 1-CLICK FOLDER-TO-CHANNEL WIZARD (Easiest way: 1 folder = Movies + Logo + Fixed Ads -> Full Channel!) */}
          <div className="rounded-2xl border border-amber-500/45 bg-gradient-to-l from-amber-950/35 via-slate-950/95 to-red-950/35 p-5 space-y-3 shadow-xl">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-amber-300">
                  📁 اصنع قناة كاملة بضغطة واحدة من فولدر واحد (الأسهل على الإطلاق!)
                </h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  حط في فولدر واحد على جهازك: <strong>الأفلام</strong> + <strong>صورة اللوجو</strong> (`logo.png` أو `.gif`) + <strong>الإعلانات الثابتة</strong> (داخل فولدر فرعي `ads` أو ملف اسمه فيه `ad` / `اعلان`) — وهيعمل القناة والجدول باللوجو المتحرك، وبعدها تتحكم في كل حاجة براحتك!
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 text-xs">
              <input
                dir="ltr"
                value={folderPathInput}
                onChange={(e) => setFolderPathInput(e.target.value)}
                placeholder="مسار الفولدر على جهازك مثلاً: D:\XCINEMA_ACTION"
                className="md:col-span-5 rounded-xl bg-black/70 border border-slate-700 focus:border-amber-400 px-3.5 py-2.5 font-mono text-white outline-none"
              />
              <input
                value={folderChName}
                onChange={(e) => setFolderChName(e.target.value)}
                placeholder="اسم القناة (اختياري — لو فاضي ياخد اسم الفولدر)"
                className="md:col-span-3 rounded-xl bg-black/70 border border-slate-700 focus:border-amber-400 px-3 py-2.5 text-white outline-none"
              />
              <select
                value={folderLogoAnim}
                onChange={(e) => setFolderLogoAnim(e.target.value as 'spin3d' | 'rotate' | 'none')}
                className="md:col-span-2 rounded-xl bg-black/70 border border-slate-700 px-2.5 py-2.5 text-white font-bold"
              >
                <option value="spin3d">🌀 لوجو بيلف 3D</option>
                <option value="rotate">🔄 لوجو بيلف 360°</option>
                <option value="none">لوجو ثابت</option>
              </select>
              <button
                disabled={busy === 'folder'}
                onClick={async () => {
                  if (!folderPathInput.trim()) {
                    onToast('اكتب مسار الفولدر أولاً مثل D:\\XCINEMA_ACTION', 'err');
                    return;
                  }
                  setBusy('folder');
                  try {
                    const r = await cinemaReq<{
                      channel: Channel;
                      moviesCount: number;
                      adsCount: number;
                      logoDetected: boolean;
                    }>('/api/cinema/channel-from-folder', {
                      method: 'POST',
                      body: JSON.stringify({
                        folderPath: folderPathInput.trim(),
                        channelName: folderChName.trim(),
                        logoAnimation: folderLogoAnim,
                        adEveryN: folderAdEveryN,
                        fetchPosters: true
                      })
                    });
                    onToast(
                      `🎉 تم إنشاء قناة "${r.channel.name}" (${r.moviesCount} أفلام + ${r.adsCount} إعلانات${r.logoDetected ? ' + اللوجو' : ''}) وجاهزة للتحكم والتشغيل!`
                    );
                    await onRefresh();
                    setSelectedId(r.channel.id);
                    setFolderPathInput('');
                    setFolderChName('');
                  } catch (err) {
                    onToast((err as Error).message, 'err');
                  } finally {
                    setBusy('');
                  }
                }}
                className="md:col-span-2 rounded-xl bg-gradient-to-l from-amber-500 to-red-600 hover:from-amber-400 hover:to-red-500 py-2.5 px-3 font-black text-slate-950 transition disabled:opacity-50"
              >
                {busy === 'folder' ? 'جاري الإنشاء...' : '🚀 أنشئ القناة الآن'}
              </button>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-slate-400">
              <span>تكرار الإعلان الثابت بعد كل:</span>
              <select
                value={folderAdEveryN}
                onChange={(e) => setFolderAdEveryN(Number(e.target.value))}
                className="rounded-lg bg-slate-900 border border-slate-700 px-2 py-0.5 text-white font-bold"
              >
                <option value={1}>كل فيلم (1)</option>
                <option value={2}>كل فيلمين (2)</option>
                <option value={3}>كل 3 أفلام (3)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Custom Packages & Auto-Prefixed Channels Manager (e.g. XTV PURE -> XTV PURE AFLAM, MOVIES, ACTION...) */}
          <div className="xl:col-span-5 studio-glass rounded-2xl p-5 space-y-4 border-red-500/25 text-xs">
            <h3 className="text-sm font-black text-white flex items-center gap-2">
              <Film className="h-4 w-4 text-red-500" />
              📦 إدارة الباقات وقنواتها (تحكم كامل بالاسم والإضافة والحذف)
            </h3>

            {/* Create New Package */}
            <div className="flex gap-2">
              <input
                value={newPkgName}
                onChange={(e) => setNewPkgName(e.target.value)}
                placeholder="اسم الباقة الجديدة مثلاً: XTV PURE"
                className="flex-1 rounded-xl bg-slate-950 border border-slate-700 focus:border-red-500 px-3 py-2 text-white font-bold outline-none"
              />
              <button
                onClick={async () => {
                  if (!newPkgName.trim()) return;
                  const created = await api.createPackage({ name: newPkgName.trim(), description: '', color: '#DC2626' });
                  setNewPkgName('');
                  setActivePkgId(created.id);
                  setRenamePkgName(created.name);
                  onToast(`تم إنشاء باقة "${created.name}" بنجاح!`);
                  await loadMeta(selected?.id);
                  onRefresh();
                }}
                className="rounded-xl bg-red-600 hover:bg-red-500 px-3.5 py-2 font-black text-white shrink-0"
              >
                + باقة جديدة
              </button>
            </div>

            {/* Package Pills Selector */}
            <div className="flex flex-wrap gap-1.5">
              {packagesList.map((pkg) => (
                <button
                  key={pkg.id}
                  onClick={() => {
                    setActivePkgId(pkg.id);
                    setRenamePkgName(pkg.name);
                  }}
                  className={`rounded-lg px-3 py-1.5 font-extrabold border transition ${
                    activePkgId === pkg.id
                      ? 'bg-red-600 text-white border-red-400'
                      : 'bg-slate-950 text-slate-300 border-slate-800 hover:border-red-500/50'
                  }`}
                >
                  {pkg.name}
                </button>
              ))}
            </div>

            {/* Inside Active Package: Rename, Delete, Quick-Create Prefixed Channels, Add/Delete Channels */}
            {(() => {
              const activePkg = packagesList.find((p) => p.id === activePkgId) || packagesList[0];
              if (!activePkg) return null;
              const pkgChannels = channels.filter((c) => c.package_id === activePkg.id);
              return (
                <div className="rounded-xl bg-slate-950/90 border border-red-500/30 p-3.5 space-y-3">
                  <div className="flex items-center gap-2">
                    <input
                      value={renamePkgName}
                      onChange={(e) => setRenamePkgName(e.target.value)}
                      className="flex-1 rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-white font-black"
                    />
                    <button
                      onClick={async () => {
                        if (!renamePkgName.trim()) return;
                        await cinemaReq(`/api/packages/${activePkg.id}`, {
                          method: 'PUT',
                          body: JSON.stringify({ name: renamePkgName.trim() })
                        });
                        onToast(`تم تعديل اسم الباقة إلى "${renamePkgName.trim()}"`);
                        await loadMeta(selected?.id);
                        onRefresh();
                      }}
                      className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1.5 font-bold text-white"
                    >
                      تعديل الاسم
                    </button>
                    <button
                      onClick={async () => {
                        await api.deletePackage(activePkg.id);
                        onToast(`تم حذف باقة "${activePkg.name}"`);
                        setActivePkgId('');
                        await loadMeta(selected?.id);
                        onRefresh();
                      }}
                      className="rounded-lg bg-red-950 hover:bg-red-700 border border-red-500/40 px-2.5 py-1.5 font-bold text-red-200"
                    >
                      حذف الباقة
                    </button>
                  </div>

                  {/* 1-Click Auto-Prefixed Channels inside Package */}
                  <div className="space-y-1.5">
                    <span className="text-[11px] text-slate-400 font-bold block">
                      إنشاء سريع داخل "{activePkg.name}" (بضغطة واحدة):
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {['AFLAM', 'MOVIES', 'ACTION', 'SERIES', 'HORROR', 'COMEDY', 'KIDS', 'PREMIERE'].map((suf) => (
                        <button
                          key={suf}
                          onClick={async () => {
                            const r = await cinemaReq<{ channel: Channel }>(`/api/cinema/packages/${activePkg.id}/channels`, {
                              method: 'POST',
                              body: JSON.stringify({ suffix: suf })
                            });
                            onToast(`تم إنشاء قناة "${r.channel.name}" داخل باقة ${activePkg.name}!`);
                            await onRefresh();
                            setSelectedId(r.channel.id);
                          }}
                          className="rounded-lg bg-slate-900 hover:bg-red-600 border border-slate-700 hover:border-red-400 px-2.5 py-1 text-[10px] font-black text-slate-200 hover:text-white transition"
                        >
                          + {activePkg.name} {suf}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Add Any Custom Channel Name Inside This Package */}
                  <div className="flex gap-2">
                    <input
                      value={customPkgChannelName}
                      onChange={(e) => setCustomPkgChannelName(e.target.value)}
                      placeholder={`أو اكتب أي اسم قناة جوا ${activePkg.name}...`}
                      className="flex-1 rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-white"
                    />
                    <button
                      onClick={async () => {
                        if (!customPkgChannelName.trim()) return;
                        const r = await cinemaReq<{ channel: Channel }>(`/api/cinema/packages/${activePkg.id}/channels`, {
                          method: 'POST',
                          body: JSON.stringify({ name: customPkgChannelName.trim() })
                        });
                        setCustomPkgChannelName('');
                        onToast(`تم إنشاء قناة "${r.channel.name}"!`);
                        await onRefresh();
                        setSelectedId(r.channel.id);
                      }}
                      className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 font-black text-white shrink-0"
                    >
                      + إضافة قناة
                    </button>
                  </div>

                  {/* Channels Inside This Package (Select or Delete Freely) */}
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pt-1 border-t border-slate-800">
                    {pkgChannels.length === 0 ? (
                      <p className="text-[11px] text-slate-500 text-center py-2">لا توجد قنوات داخل هذه الباقة بعد — اضغط أي زر فوق لإضافتها فوراً.</p>
                    ) : (
                      pkgChannels.map((c) => (
                        <div
                          key={c.id}
                          className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 border ${
                            selected?.id === c.id ? 'bg-red-950/40 border-red-500' : 'bg-slate-900 border-slate-800'
                          }`}
                        >
                          <button onClick={() => setSelectedId(c.id)} className="font-bold text-white text-right flex-1 truncate">
                            🎬 {c.name}
                          </button>
                          <button
                            onClick={async () => {
                              await api.deleteChannel(c.id);
                              onToast(`تم حذف قناة "${c.name}"`);
                              onRefresh();
                            }}
                            className="text-[10px] font-bold text-red-400 hover:text-red-300 px-2"
                          >
                            حذف
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              );
            })()}
          </div>

          {/* 12-Stage Broadcast Cycle + Live / Saved / Hybrid Mode + Instant On-Air Deck */}
          <div className="xl:col-span-7 space-y-5">
            {selected && (
              <>
                <div className="studio-glass rounded-2xl p-5 space-y-4 border-red-500/25">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-black text-white">وضع التشغيل (Live / Saved / Hybrid)</h3>
                    <div className="flex gap-1.5">
                      {(['live', 'hybrid', 'saved'] as const).map((m) => (
                        <button
                          key={m}
                          onClick={() => setBroadcastMode(m)}
                          className={`rounded-lg px-3 py-1.5 text-xs font-black border transition ${
                            broadcastMode === m
                              ? 'bg-red-600 text-white border-red-400'
                              : 'bg-slate-950 text-slate-400 border-slate-800'
                          }`}
                        >
                          {m === 'live' ? 'Live Mode' : m === 'hybrid' ? 'Hybrid Mode (موصى به)' : 'Saved Mode (Stream Copy)'}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Animated In-Place Channel Logo Effect (MBC / OSN 3D Spin!) */}
                  <div className="rounded-xl bg-slate-950/90 border border-red-500/30 p-3 space-y-2">
                    <span className="text-xs font-black text-white block">🌀 حركة لوجو القناة في مكانه (Animated Logo — MBC / OSN Style):</span>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {[
                        { key: 'none', label: 'ثابت (Static)' },
                        { key: 'spin3d', label: '🌀 دوران 3D في مكانه' },
                        { key: 'rotate', label: '🔄 دوران 360°' },
                        { key: 'sway', label: '✨ تمايل سينمائي' }
                      ].map((opt) => (
                        <button
                          key={opt.key}
                          onClick={async () => {
                            await api.updateChannel(selected.id, {
                              logo_animation: opt.key as 'none' | 'spin3d' | 'rotate' | 'sway'
                            });
                            if (selected.runtime?.status === 'live') await api.restartChannel(selected.id);
                            onToast(`تم تفعيل حركة اللوجو (${opt.label}) في مكانه على البث!`);
                            onRefresh();
                          }}
                          className={`rounded-lg py-2 px-2.5 text-[11px] font-extrabold border transition ${
                            (selected.logo_animation || 'none') === opt.key
                              ? 'bg-red-600 text-white border-red-400 shadow-lg shadow-red-900/50'
                              : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-red-500/60'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Instant On-Air Cinema Controls */}
                  <div className="rounded-xl bg-black/50 border border-red-500/25 p-3 space-y-2">
                    <span className="text-[11px] font-extrabold text-red-400">🎛️ تحكم فوري على الهواء لـ {selected.name} (الرابط ثابت لا يتغير):</span>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={async () => {
                          await api.startChannel(selected.id);
                          onToast(`تم بدء بث ${selected.name}!`);
                          onRefresh();
                        }}
                        className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-black text-white flex items-center gap-1"
                      >
                        <Play className="h-3.5 w-3.5" /> بدء البث
                      </button>
                      <button
                        onClick={() => handleLiveAction('promo')}
                        className="rounded-lg bg-red-600 hover:bg-red-500 px-3 py-1.5 text-xs font-bold text-white"
                      >
                        🎬 Play Promo Now
                      </button>
                      <button
                        onClick={() => handleLiveAction('coming_next')}
                        className="rounded-lg bg-amber-600 hover:bg-amber-500 px-3 py-1.5 text-xs font-bold text-white"
                      >
                        ⏱️ Show Coming Next
                      </button>
                      <button
                        onClick={() => handleLiveAction('schedule')}
                        className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-bold text-white"
                      >
                        📅 Show Schedule
                      </button>
                      <button
                        onClick={() => handleLiveAction('ident')}
                        className="rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-bold text-white"
                      >
                        ✨ Play Ident
                      </button>
                      <button
                        onClick={() => handleLiveAction('skip_promo')}
                        className="rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-bold text-amber-300 flex items-center gap-1"
                      >
                        <SkipForward className="h-3.5 w-3.5" /> Skip Promo
                      </button>
                    </div>
                  </div>

                  {/* Automated 12-Stage Cycle Builder */}
                  <div className="space-y-2.5">
                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-xs font-black text-white">تفعيل دورة البث السينمائي التلقائية بين الأفلام</span>
                      <input
                        type="checkbox"
                        checked={cycleEnabled}
                        onChange={(e) => setCycleEnabled(e.target.checked)}
                        className="h-4 w-4 accent-red-600"
                      />
                    </label>
                    <div className="space-y-2">
                      {stages.map((st, idx) => (
                        <div
                          key={st.id}
                          className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-2 text-xs"
                        >
                          <label className="flex items-center gap-2.5 cursor-pointer flex-1">
                            <input
                              type="checkbox"
                              checked={st.enabled}
                              onChange={(e) =>
                                setStages((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, enabled: e.target.checked } : x))
                                )
                              }
                              className="accent-red-600"
                            />
                            <span className="font-bold text-slate-200">{st.label}</span>
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="number"
                              min={3}
                              max={60}
                              value={st.durationSec}
                              onChange={(e) =>
                                setStages((prev) =>
                                  prev.map((x, i) => (i === idx ? { ...x, durationSec: Number(e.target.value) || 5 } : x))
                                )
                              }
                              className="w-16 rounded-lg bg-slate-900 border border-slate-700 px-2 py-1 text-center font-mono text-white"
                            />
                            <span className="text-slate-400">ثانية</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <button
                    onClick={handleSaveConfig}
                    disabled={busy === 'save'}
                    className="w-full flex items-center justify-center gap-2 rounded-xl bg-red-600 hover:bg-red-500 py-2.5 text-xs font-black text-white transition"
                  >
                    <Save className="h-4 w-4" />
                    {busy === 'save' ? 'جاري الحفظ...' : 'حفظ إعدادات الدورة السينمائية'}
                  </button>
                </div>
              </>
            )}
          </div>
          </div>
        </div>
      )}

      {/* TAB 1.5: REMOTE UBUNTU SSH / SSHFS ZERO-DISK STORAGE SERVERS */}
      {subTab === 'remote' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 text-xs">
          {/* Add Remote Ubuntu SSH Server Form */}
          <div className="xl:col-span-5 studio-glass rounded-2xl p-5 space-y-3 border-emerald-500/35">
            <h3 className="text-sm font-black text-emerald-300">
              🔗 إضافة سيرفر أوبنتو خارجي بـ SSH (بث مباشر بصفر مساحة محلية!)
            </h3>
            <p className="text-[11px] text-slate-300">
              يربط مسار الأفلام من أي سيرفر أوبنتو تاني عبر <strong>SSHFS مشفّر</strong> بدون ما ينسخ ولا ميجا واحدة على هارد سيرفرك الأساسي!
            </p>

            <input
              value={sshName}
              onChange={(e) => setSshName(e.target.value)}
              placeholder="اسم السيرفر مثلاً: VOD Storage 1"
              className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white font-bold"
            />
            <div className="grid grid-cols-3 gap-2">
              <input
                dir="ltr"
                value={sshHost}
                onChange={(e) => setSshHost(e.target.value)}
                placeholder="IP السيرفر البعيد"
                className="col-span-2 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
              />
              <input
                dir="ltr"
                type="number"
                value={sshPort}
                onChange={(e) => setSshPort(Number(e.target.value) || 22)}
                placeholder="22"
                className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white text-center"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                dir="ltr"
                value={sshUser}
                onChange={(e) => setSshUser(e.target.value)}
                placeholder="Username (مثلاً root)"
                className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
              />
              <select
                value={sshAuthType}
                onChange={(e) => setSshAuthType(e.target.value as 'password' | 'key')}
                className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white font-bold"
              >
                <option value="password">كلمة مرور (Password)</option>
                <option value="key">مفتاح خاص (SSH Key)</option>
              </select>
            </div>
            {sshAuthType === 'password' ? (
              <input
                dir="ltr"
                type="password"
                value={sshSecret}
                onChange={(e) => setSshSecret(e.target.value)}
                placeholder="SSH Password (يُحفظ مشفراً بـ AES-256)"
                className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
              />
            ) : (
              <textarea
                dir="ltr"
                rows={3}
                value={sshSecret}
                onChange={(e) => setSshSecret(e.target.value)}
                placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-[11px] text-white"
              />
            )}
            <input
              dir="ltr"
              value={sshRemotePath}
              onChange={(e) => setSshRemotePath(e.target.value)}
              placeholder="مسار الأفلام على السيرفر التاني مثلاً: /home/vod/movies"
              className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
            />
            <button
              disabled={busy === 'add-ssh'}
              onClick={async () => {
                setBusy('add-ssh');
                try {
                  const r = await cinemaReq<{ mountResult?: { ok: boolean; message: string } }>('/api/cinema/remote-storage', {
                    method: 'POST',
                    body: JSON.stringify({
                      name: sshName,
                      host: sshHost,
                      port: sshPort,
                      username: sshUser,
                      auth_type: sshAuthType,
                      secret: sshSecret,
                      remote_path: sshRemotePath,
                      mountNow: true
                    })
                  });
                  onToast(r.mountResult?.message || 'تم إضافة السيرفر البعيد بنجاح!', r.mountResult?.ok === false ? 'err' : 'ok');
                  setSshName('');
                  setSshHost('');
                  setSshSecret('');
                  await loadMeta(selected?.id);
                } catch (err) {
                  onToast((err as Error).message, 'err');
                } finally {
                  setBusy('');
                }
              }}
              className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-500 py-2.5 font-black text-white transition disabled:opacity-50"
            >
              {busy === 'add-ssh' ? 'جاري الربط عبر SSHFS...' : '🔗 إضافة وربط السيرفر البعيد الآن'}
            </button>
          </div>

          {/* Connected Remote Servers List + Interactive Remote Subfolder Browser */}
          <div className="xl:col-span-7 space-y-4">
            <div className="studio-glass rounded-2xl p-5 space-y-3 border-slate-800">
              <h3 className="text-sm font-black text-white">السيرفرات البعيدة المربوطة ({remoteList.length})</h3>
              {remoteList.length === 0 ? (
                <p className="text-slate-400">لم تتم إضافة أي سيرفرات SSH بعيدة بعد.</p>
              ) : (
                <div className="space-y-2.5">
                  {remoteList.map((r) => (
                    <div key={r.id} className="rounded-xl bg-slate-950 border border-slate-800 p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="font-black text-white text-sm">{r.name}</span>
                          <span className="mr-2 font-mono text-[11px] text-slate-400" dir="ltr">
                            {r.username}@{r.host}:{r.port} ➔ {r.remote_path}
                          </span>
                        </div>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[10px] font-black ${
                            r.status === 'mounted'
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              : r.status === 'error'
                                ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                                : 'bg-slate-800 text-slate-400'
                          }`}
                        >
                          {r.status === 'mounted' ? '● متصل (0 MB محلي)' : r.status === 'error' ? 'خطأ اتصال' : 'مفصول'}
                        </span>
                      </div>
                      {r.last_error && <p className="text-[11px] text-amber-300">{r.last_error}</p>}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          onClick={async () => {
                            const res = await cinemaReq<{ ok: boolean; message: string }>(`/api/cinema/remote-storage/${r.id}/mount`, { method: 'POST' });
                            onToast(res.message, res.ok ? 'ok' : 'err');
                            loadMeta(selected?.id);
                          }}
                          className="rounded-lg bg-emerald-600/20 hover:bg-emerald-600 border border-emerald-500/40 px-2.5 py-1 font-bold text-emerald-200 hover:text-white"
                        >
                          🔗 ربط (Mount)
                        </button>
                        <button
                          onClick={async () => {
                            const res = await cinemaReq<{ message: string }>(`/api/cinema/remote-storage/${r.id}/unmount`, { method: 'POST' });
                            onToast(res.message);
                            loadMeta(selected?.id);
                          }}
                          className="rounded-lg bg-slate-800 hover:bg-slate-700 px-2.5 py-1 font-bold text-slate-300"
                        >
                          ⏏️ فصل
                        </button>
                        <button
                          onClick={async () => {
                            const info = await cinemaReq<typeof browseInfo>(`/api/cinema/remote-storage/${r.id}/browse`);
                            if (info) setBrowseInfo({ ...info, storageId: r.id });
                          }}
                          className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1 font-bold text-white"
                        >
                          📂 تصفح الفولدرات
                        </button>
                        <button
                          onClick={() => {
                            setFolderPathInput(r.mount_path);
                            setFolderChName(r.name);
                            setSubTab('network');
                            onToast('تم وضع مسار السيرفر البعيد في "اصنع قناة من فولدر واحد" — اضغط أنشئ القناة الآن!');
                          }}
                          className="rounded-lg bg-amber-500 hover:bg-amber-400 px-2.5 py-1 font-black text-slate-950"
                        >
                          🚀 اصنع قناة منه
                        </button>
                        <button
                          onClick={async () => {
                            await cinemaReq(`/api/cinema/remote-storage/${r.id}`, { method: 'DELETE' });
                            onToast(`تم حذف ${r.name}`);
                            loadMeta(selected?.id);
                          }}
                          className="rounded-lg bg-red-950 hover:bg-red-700 px-2.5 py-1 font-bold text-red-300 mr-auto"
                        >
                          حذف
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {browseInfo && (
              <div className="studio-glass rounded-2xl p-4 space-y-2.5 border-indigo-500/40">
                <div className="flex items-center justify-between">
                  <span className="font-black text-indigo-300 font-mono" dir="ltr">
                    📂 {browseInfo.currentPath} ({browseInfo.videoCount} فيديو{browseInfo.logoFound ? ' • لوجو ✓' : ''})
                  </span>
                  <button
                    onClick={() => {
                      setFolderPathInput(browseInfo.currentPath);
                      setSubTab('network');
                      onToast('تم اختيار هذا الفولدر البعيد لإنشاء قناة مباشرة بدون نسخ!');
                    }}
                    className="rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-1 font-black text-slate-950"
                  >
                    🚀 استخدم هذا الفولدر لقناة
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {browseInfo.folders.map((f) => (
                    <button
                      key={f.fullPath}
                      onClick={async () => {
                        const nextSub = browseInfo.subPath ? `${browseInfo.subPath}/${f.name}` : f.name;
                        const next = await cinemaReq<typeof browseInfo>(
                          `/api/cinema/remote-storage/${browseInfo.storageId}/browse?sub=${encodeURIComponent(nextSub)}`
                        );
                        if (next) setBrowseInfo({ ...next, storageId: browseInfo.storageId });
                      }}
                      className="rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 px-3 py-1.5 font-bold text-slate-200"
                    >
                      📁 {f.name}
                    </button>
                  ))}
                  {browseInfo.folders.length === 0 && (
                    <span className="text-slate-400">لا توجد فولدرات فرعية داخل هذا المسار.</span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: REAL FFMPEG PROMO, COMING NEXT & SCHEDULE RENDER STUDIO */}
      {subTab === 'render' && selected && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          <div className="xl:col-span-5 studio-glass rounded-2xl p-5 space-y-4 border-red-500/25 text-xs">
            <h3 className="text-sm font-black text-white flex items-center gap-2">
              <Wand2 className="h-4 w-4 text-red-500" />
              محرك الريندر السينمائي الحقيقي (FFmpeg + Smart Cache)
            </h3>

            <div className="space-y-2">
              <label className="block text-slate-300 font-bold">اختر الفيلم المستهدف للإعلان / Coming Next:</label>
              <select
                value={selectedMovieId}
                onChange={(e) => setSelectedMovieId(e.target.value)}
                className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
              >
                <option value="">تلقائي (أول فيلم في جدول القناة)</option>
                {media.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title} ({m.year || '2026'})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label className="block text-slate-300 font-bold">قالب Coming Next & Promo (8 قوالب احترافية):</label>
              <select
                value={templateKey}
                onChange={(e) => setTemplateKey(e.target.value)}
                className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
              >
                <option value="auto">اختيار تلقائي حسب تصنيف الفيلم (Auto)</option>
                {templates.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.name} — {t.badge_text}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-300 font-bold mb-1">مدة الإعلان (5–60s):</label>
                <input
                  type="number"
                  min={5}
                  max={60}
                  value={promoDuration}
                  onChange={(e) => setPromoDuration(Number(e.target.value) || 10)}
                  className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
                />
              </div>
              <div>
                <label className="block text-slate-300 font-bold mb-1">عدد أفلام الجدول (2–10):</label>
                <input
                  type="number"
                  min={2}
                  max={10}
                  value={scheduleCount}
                  onChange={(e) => setScheduleCount(Number(e.target.value) || 4)}
                  className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-slate-300 font-bold mb-1">عنوان فيديو جدول البث (On-Air Schedule):</label>
              <select
                value={scheduleTitle}
                onChange={(e) => setScheduleTitle(e.target.value)}
                className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
              >
                <option value="TONIGHT ON XCINEMA">TONIGHT ON XCINEMA</option>
                <option value="TODAY'S MOVIES">TODAY'S MOVIES</option>
                <option value="COMING UP">COMING UP</option>
                <option value="WEEKEND PREMIERES">WEEKEND PREMIERES</option>
                <option value="أفلام الليلة">أفلام الليلة</option>
                <option value="جدول عروض اليوم">جدول عروض اليوم</option>
                <option value="قريبًا على شاشتنا">قريبًا على شاشتنا</option>
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              {[
                { kind: 'promo', label: '🎬 توليد Promo متحرك' },
                { kind: 'coming_next', label: '⏱️ توليد Coming Next' },
                { kind: 'schedule', label: '📅 توليد فيديو الجدول' },
                { kind: 'ident', label: '✨ توليد Channel Ident' },
                { kind: 'now_showing', label: '🔴 توليد NOW SHOWING' },
                { kind: 'pack', label: '⚡ تجهيز الكل (Pre-Render)' }
              ].map((b) => (
                <button
                  key={b.kind}
                  disabled={Boolean(busy)}
                  onClick={() => handleRender(b.kind)}
                  className={`rounded-xl py-2.5 px-3 font-black text-white transition disabled:opacity-50 ${
                    b.kind === 'pack'
                      ? 'bg-gradient-to-l from-red-600 to-rose-700 hover:from-red-500'
                      : 'bg-slate-900 hover:bg-slate-800 border border-slate-700'
                  }`}
                >
                  {busy === `render-${b.kind}` ? 'جاري الريندر...' : b.label}
                </button>
              ))}
            </div>
          </div>

          {/* Live Rendered Video Preview + Smart Cache Gallery */}
          <div className="xl:col-span-7 space-y-4">
            <div className="studio-glass rounded-2xl p-4 space-y-3 border-red-500/25">
              <h3 className="text-sm font-black text-white">معاينة الفيديو السينمائي المُولّد (MP4 حقيقي)</h3>
              <div className="aspect-video w-full rounded-xl overflow-hidden bg-black border border-slate-800 flex items-center justify-center">
                {previewVideoUrl ? (
                  <video key={previewVideoUrl} src={previewVideoUrl} controls autoPlay className="w-full h-full object-contain" />
                ) : (
                  <span className="text-xs text-slate-500">اضغط على أي زر توليد باليمين لمشاهدة الفيديو المتحرك هنا فوراً</span>
                )}
              </div>
            </div>

            <div className="studio-glass rounded-2xl p-4 space-y-2.5 border-slate-800">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black text-white">مكتبة الكاش الذكي (Smart Render Cache — {assets.length} ملف)</h4>
                <button onClick={() => loadMeta(selected.id)} className="text-xs text-slate-400 hover:text-white flex items-center gap-1">
                  <RefreshCw className="h-3.5 w-3.5" /> تحديث
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto">
                {assets.map((a) => (
                  <button
                    key={a.id}
                    onClick={() => setPreviewVideoUrl(a.public_url)}
                    className={`flex items-center justify-between rounded-xl p-2.5 text-right border transition text-xs ${
                      previewVideoUrl === a.public_url
                        ? 'bg-red-950/40 border-red-500 text-white'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <div className="truncate">
                      <p className="font-bold truncate">{a.title}</p>
                      <p className="text-[10px] font-mono text-slate-400">{a.asset_type.toUpperCase()} • {a.duration}s</p>
                    </div>
                    <Play className="h-4 w-4 text-red-400 shrink-0" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: ON-SCREEN COMING NEXT OVERLAY + AUDIO & SUBTITLE STUDIO */}
      {subTab === 'overlay' && selected && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
          <div className="studio-glass rounded-2xl p-5 space-y-3.5 border-red-500/25">
            <h3 className="text-sm font-black text-white">بطاقة "بعد قليل" أثناء الفيلم (On-Screen Coming Next)</h3>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="font-bold text-slate-200">إظهار بطاقة الفيلم القادم قبل نهاية الفيلم تلقائياً</span>
              <input type="checkbox" checked={cnEnabled} onChange={(e) => setCnEnabled(e.target.checked)} className="h-4 w-4 accent-red-600" />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-slate-400 block mb-1">الظهور قبل النهاية (ثانية):</label>
                <input type="number" min={5} max={600} value={cnBeforeEnd} onChange={(e) => setCnBeforeEnd(Number(e.target.value))} className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white" />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">مدة الظهور (ثانية):</label>
                <input type="number" min={4} max={45} value={cnDuration} onChange={(e) => setCnDuration(Number(e.target.value))} className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-slate-400 block mb-1">مكان البطاقة (بعيداً عن الترجمة):</label>
                <select value={cnPos} onChange={(e) => setCnPos(e.target.value as typeof cnPos)} className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white">
                  <option value="top-left">أعلى اليسار (آمن للترجمة)</option>
                  <option value="top-right">أعلى اليمين</option>
                  <option value="bottom-left">أسفل اليسار (مرتفع فوق الترجمة)</option>
                  <option value="bottom-right">أسفل اليمين (مرتفع فوق الترجمة)</option>
                </select>
              </div>
              <div>
                <label className="text-slate-400 block mb-1">العنوان:</label>
                <input value={cnLabel} onChange={(e) => setCnLabel(e.target.value)} className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white" />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-slate-400 block mb-1">العرض ({cnScale}px):</label>
                <input type="range" min={260} max={480} value={cnScale} onChange={(e) => setCnScale(Number(e.target.value))} className="w-full accent-red-500" />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">الشفافية ({Math.round(cnOpacity * 100)}%):</label>
                <input type="range" min={0.4} max={1} step={0.05} value={cnOpacity} onChange={(e) => setCnOpacity(Number(e.target.value))} className="w-full accent-red-500" />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">اللون المميز:</label>
                <input type="color" value={cnAccent} onChange={(e) => setCnAccent(e.target.value)} className="h-8 w-full rounded bg-slate-950 border border-slate-800" />
              </div>
            </div>
            <button onClick={handleSaveConfig} className="w-full rounded-xl bg-red-600 hover:bg-red-500 py-2.5 font-black text-white">
              حفظ إعدادات بطاقة "بعد قليل"
            </button>
          </div>

          <div className="studio-glass rounded-2xl p-5 space-y-3.5 border-red-500/25">
            <h3 className="text-sm font-black text-white flex items-center gap-2">
              <Volume2 className="h-4 w-4 text-red-500" />
              استوديو الصوت والترجمة (Audio & Subtitle Studio)
            </h3>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="font-bold text-slate-200">تفعيل حرق الترجمة الخارجية (SRT / ASS / SSA)</span>
              <input type="checkbox" checked={subEnabled} onChange={(e) => setSubEnabled(e.target.checked)} className="h-4 w-4 accent-red-600" />
            </label>
            <div className="flex items-center gap-2">
              <input value={subPath} onChange={(e) => setSubPath(e.target.value)} placeholder="مسار ملف الترجمة .srt أو ارفعه..." className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white" />
              <label className="cursor-pointer rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3 py-2 font-bold text-white flex items-center gap-1">
                <Upload className="h-3.5 w-3.5" /> رفع SRT
                <input
                  type="file"
                  accept=".srt,.ass,.ssa"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const fd = new FormData();
                    fd.append('subtitle', f);
                    const r = await cinemaReq<{ filePath: string }>(`/api/cinema/channels/${selected.id}/upload-subtitle`, { method: 'POST', body: fd });
                    setSubPath(r.filePath);
                    setSubEnabled(true);
                    onToast('تم رفع ملف الترجمة بنجاح!');
                  }}
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="text-slate-400 block mb-1">حجم خط الترجمة:</label>
                <input type="number" min={14} max={48} value={subFontSize} onChange={(e) => setSubFontSize(Number(e.target.value))} className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white" />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">ارتفاع الترجمة (MarginV):</label>
                <input type="number" min={10} max={120} value={subMarginV} onChange={(e) => setSubMarginV(Number(e.target.value))} className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white" />
              </div>
              <div>
                <label className="text-slate-400 block mb-1">رقم المسار الصوتي:</label>
                <input type="number" min={0} max={8} value={audioTrackIdx} onChange={(e) => setAudioTrackIdx(Number(e.target.value))} className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white" />
              </div>
            </div>

            <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-3 space-y-2">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="font-bold text-emerald-300">توحيد مستوى الصوت (EBU R128 Loudness Normalization)</span>
                <input type="checkbox" checked={loudnessNorm} onChange={(e) => setLoudnessNorm(e.target.checked)} className="h-4 w-4 accent-emerald-500" />
              </label>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">المستوى المستهدف ({targetLufs} LUFS — يمنع ارتفاع صوت الفواصل):</span>
                <input type="range" min={-22} max={-12} value={targetLufs} onChange={(e) => setTargetLufs(Number(e.target.value))} className="w-32 accent-emerald-500" />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-slate-300 font-bold flex items-center gap-1"><Music className="h-3.5 w-3.5 text-red-400" /> موسيقى الإعلانات:</span>
              <label className="cursor-pointer rounded-xl bg-slate-800 hover:bg-slate-700 px-3 py-1.5 font-bold text-white">
                رفع MP3 / WAV مرخص
                <input
                  type="file"
                  accept="audio/*"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const fd = new FormData();
                    fd.append('music', f);
                    const r = await cinemaReq<{ filePath: string }>(`/api/cinema/channels/${selected.id}/upload-music`, { method: 'POST', body: fd });
                    setPromoMusicPath(r.filePath);
                    onToast('تم رفع موسيقى الإعلانات بنجاح!');
                  }}
                />
              </label>
              {promoMusicPath && <span className="text-[10px] text-emerald-400 font-mono truncate">✓ مفعّلة</span>}
            </div>

            <button onClick={handleSaveConfig} className="w-full rounded-xl bg-red-600 hover:bg-red-500 py-2.5 font-black text-white">
              حفظ إعدادات الصوت والترجمة
            </button>
          </div>
        </div>
      )}

      {/* TAB 4: VISUAL TEMPLATE EDITOR (DRAG-AND-DROP LAYERS + DYNAMIC VARIABLES) */}
      {subTab === 'editor' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 text-xs">
          <div className="xl:col-span-8 studio-glass rounded-2xl p-4 space-y-3 border-red-500/25">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-white">المحرر المرئي التفاعلي (اسحب العناصر بالماوس)</h3>
              <button
                onClick={() =>
                  setEdLayers((prev) => [
                    ...prev,
                    { id: `l${Date.now()}`, type: 'meta', text: '{{channel_name}} • {{showtime}}', x: 10, y: 78, size: 18, color: '#FFFFFF' }
                  ])
                }
                className="flex items-center gap-1 rounded-lg bg-red-600 hover:bg-red-500 px-3 py-1.5 font-bold text-white"
              >
                <Plus className="h-3.5 w-3.5" /> إضافة طبقة متغيرة
              </button>
            </div>
            <div
              dir="ltr"
              style={{ background: `linear-gradient(135deg, ${edBg}, #180509)` }}
              onMouseMove={(e) => {
                if (!dragLayerId) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const x = Math.max(2, Math.min(82, ((e.clientX - rect.left) / rect.width) * 100));
                const y = Math.max(4, Math.min(88, ((e.clientY - rect.top) / rect.height) * 100));
                setEdLayers((prev) => prev.map((l) => (l.id === dragLayerId ? { ...l, x: Math.round(x), y: Math.round(y) } : l)));
              }}
              onMouseUp={() => setDragLayerId(null)}
              className="relative aspect-video w-full rounded-xl overflow-hidden border border-red-500/40 select-none"
            >
              <div style={{ backgroundColor: edAccent }} className="absolute bottom-0 inset-x-0 h-1.5" />
              {edLayers.map((l) => (
                <div
                  key={l.id}
                  onMouseDown={() => setDragLayerId(l.id)}
                  style={{ left: `${l.x}%`, top: `${l.y}%`, fontSize: `${l.size}px`, color: l.color }}
                  className="absolute cursor-move font-black px-2 py-0.5 rounded border border-dashed border-white/30 hover:border-amber-400 bg-black/30"
                >
                  {l.text
                    .replace('{{channel_name}}', selected?.name || 'XCINEMA 1')
                    .replace('{{next_movie}}', media[0]?.title || 'MIDNIGHT PROTOCOL')
                    .replace('{{year}}', media[0]?.year || '2026')
                    .replace('{{rating}}', '8.8')
                    .replace('{{showtime}}', '22:00')}
                </div>
              ))}
            </div>
          </div>

          <div className="xl:col-span-4 studio-glass rounded-2xl p-4 space-y-3 border-red-500/25">
            <h4 className="text-sm font-black text-white">خصائص القالب والمتغيرات الديناميكية</h4>
            <input value={edName} onChange={(e) => setEdName(e.target.value)} placeholder="اسم القالب" className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white font-bold" />
            <input value={edBadge} onChange={(e) => setEdBadge(e.target.value)} placeholder="نص الشارة" className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white" />
            <div className="grid grid-cols-2 gap-2">
              <label className="block"><span className="text-slate-400">اللون المميز:</span><input type="color" value={edAccent} onChange={(e) => setEdAccent(e.target.value)} className="w-full h-8 rounded mt-1" /></label>
              <label className="block"><span className="text-slate-400">لون الخلفية:</span><input type="color" value={edBg} onChange={(e) => setEdBg(e.target.value)} className="w-full h-8 rounded mt-1" /></label>
            </div>
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {edLayers.map((l) => (
                <div key={l.id} className="rounded-lg bg-slate-950 border border-slate-800 p-2 space-y-1">
                  <input
                    value={l.text}
                    onChange={(e) => setEdLayers((prev) => prev.map((x) => (x.id === l.id ? { ...x, text: e.target.value } : x)))}
                    className="w-full bg-slate-900 rounded px-2 py-1 text-white font-mono text-[11px]"
                  />
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>X:{l.x}% Y:{l.y}%</span>
                    <input type="number" min={12} max={64} value={l.size} onChange={(e) => setEdLayers((prev) => prev.map((x) => (x.id === l.id ? { ...x, size: Number(e.target.value) } : x)))} className="w-14 bg-slate-900 rounded px-1 text-center text-white" />
                  </div>
                </div>
              ))}
            </div>
            <button
              onClick={async () => {
                await cinemaReq('/api/cinema/templates', {
                  method: 'POST',
                  body: JSON.stringify({
                    name: edName,
                    badge_text: edBadge,
                    accent_color: edAccent,
                    bg_color: edBg,
                    text_color: '#FFFFFF',
                    layers: edLayers
                  })
                });
                onToast('تم حفظ القالب بنجاح ويمكن استخدامه في الريندر!');
                loadMeta(selected?.id);
              }}
              className="w-full rounded-xl bg-red-600 hover:bg-red-500 py-2.5 font-black text-white"
            >
              💾 حفظ القالب في المكتبة
            </button>
          </div>
        </div>
      )}

      {/* TAB 5: SMART CINEMA PROGRAMMING & REAL SERVER BENCHMARK */}
      {subTab === 'program' && selected && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
          <div className="studio-glass rounded-2xl p-5 space-y-3.5 border-red-500/25">
            <h3 className="text-sm font-black text-white flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-red-500" />
              محرك البرمجة السينمائية الذكية (Smart Cinema Programming)
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <input value={progGenre} onChange={(e) => setProgGenre(e.target.value)} placeholder="التصنيف (أكشن / رعب / دراما...)" className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white" />
              <input value={progKeyword} onChange={(e) => setProgKeyword(e.target.value)} placeholder="ماراثون (اسم ممثل أو سلسلة)" className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white" />
              <input type="number" step="0.5" value={progMinRating} onChange={(e) => setProgMinRating(Number(e.target.value))} placeholder="الحد الأدنى للتقييم" className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white" />
              <input type="number" value={progMinYear} onChange={(e) => setProgMinYear(Number(e.target.value))} placeholder="من سنة إنتاج (مثلاً 2020)" className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <select value={timezone} onChange={(e) => setTimezone(e.target.value)} className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white">
                <option value="Africa/Cairo">توقيت القاهرة (Cairo)</option>
                <option value="Asia/Riyadh">توقيت مكة المكرمة (Riyadh)</option>
                <option value="UTC">التوقيت العالمي (UTC)</option>
              </select>
              <input type="number" min={2} max={30} value={progCount} onChange={(e) => setProgCount(Number(e.target.value))} className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white" />
            </div>
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  const r = await cinemaReq<{ plan: { media: MediaItem; showtime: string }[] }>(
                    `/api/cinema/channels/${selected.id}/smart-program`,
                    {
                      method: 'POST',
                      body: JSON.stringify({
                        genre: progGenre,
                        minRating: progMinRating,
                        minYear: progMinYear,
                        marathonKeyword: progKeyword,
                        count: progCount,
                        timezone,
                        commit: false
                      })
                    }
                  );
                  setProgPlan(r.plan);
                  onToast('تم توليد معاينة الجدول الذكي — راجعها واضغط اعتماد!');
                }}
                className="flex-1 rounded-xl bg-slate-800 hover:bg-slate-700 py-2.5 font-black text-white"
              >
                🔍 معاينة الجدول الذكي
              </button>
              <button
                onClick={async () => {
                  const r = await cinemaReq<{ plan: { media: MediaItem; showtime: string }[] }>(
                    `/api/cinema/channels/${selected.id}/smart-program`,
                    {
                      method: 'POST',
                      body: JSON.stringify({
                        genre: progGenre,
                        minRating: progMinRating,
                        minYear: progMinYear,
                        marathonKeyword: progKeyword,
                        count: progCount,
                        timezone,
                        commit: true
                      })
                    }
                  );
                  setProgPlan(r.plan);
                  onToast(`تم اعتماد الجدول الذكي (${r.plan.length} أفلام) على ${selected.name}!`);
                  onRefresh();
                }}
                className="flex-1 rounded-xl bg-red-600 hover:bg-red-500 py-2.5 font-black text-white"
              >
                ✅ اعتماد الجدول الآن
              </button>
            </div>
            {progPlan.length > 0 && (
              <div className="space-y-1.5 max-h-48 overflow-y-auto pt-2 border-t border-slate-800">
                {progPlan.map((p, idx) => (
                  <div key={idx} className="flex items-center justify-between rounded-lg bg-slate-950 px-3 py-1.5 border border-slate-800">
                    <span className="font-bold text-white">{idx + 1}. {p.media.title}</span>
                    <span className="font-mono text-red-400 font-bold">{p.showtime}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-5">
            {/* Live Broadcast Timeline (Start-End Showtimes + Set Next Movie On-Air) */}
            <div className="studio-glass rounded-2xl p-5 space-y-3 border-red-500/25">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-white">🗓️ خط زمني مباشر للجدول (Broadcast Timeline — {timeline?.timezone || timezone})</h3>
                <button onClick={() => loadMeta(selected.id)} className="text-[11px] text-red-400 hover:text-red-300 font-bold">
                  تحديث المواعيد
                </button>
              </div>
              {timeline && timeline.slots.length > 0 ? (
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {timeline.slots.map((s) => (
                    <div key={s.scheduleId} className="flex items-center justify-between gap-2 rounded-xl bg-slate-950 border border-slate-800 p-2.5">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {s.poster ? (
                          <img src={s.poster} alt={s.title} className="h-10 w-7 rounded object-cover shrink-0 border border-slate-700" />
                        ) : (
                          <div className="h-10 w-7 rounded bg-red-950/60 border border-red-500/30 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <p className="font-bold text-white truncate">{s.title}</p>
                          <p className="text-[10px] font-mono text-slate-400">
                            {s.startTime} ➔ {s.endTime} • {Math.max(1, Math.round(s.durationSec / 60))}m
                          </p>
                        </div>
                      </div>
                      <button
                        onClick={async () => {
                          await cinemaReq(`/api/cinema/channels/${selected.id}/live-action`, {
                            method: 'POST',
                            body: JSON.stringify({ action: 'set_next_movie', mediaId: s.mediaId })
                          });
                          onToast(`تم تعيين "${s.title}" كفيلم قادم على الهواء!`);
                          onRefresh();
                        }}
                        className="rounded-lg bg-red-600/20 hover:bg-red-600 border border-red-500/40 px-2.5 py-1 text-[10px] font-bold text-red-200 hover:text-white shrink-0"
                      >
                        تعيين كقادم
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-slate-400">اضغط "اعتماد الجدول الآن" باليمين لتظهر المواعيد المحسوبة تلقائياً.</p>
              )}
            </div>

            {/* Plex / Jellyfin / Emby Direct Media Server Importer */}
            <div className="studio-glass rounded-2xl p-5 space-y-3 border-red-500/25">
              <h3 className="text-sm font-black text-white">🔌 استيراد مباشر من Plex / Jellyfin / Emby</h3>
              <div className="grid grid-cols-3 gap-2">
                {(['jellyfin', 'emby', 'plex'] as const).map((prov) => (
                  <button
                    key={prov}
                    onClick={() => setMsProvider(prov)}
                    className={`rounded-xl py-1.5 font-black uppercase border ${
                      msProvider === prov ? 'bg-red-600 text-white border-red-400' : 'bg-slate-950 text-slate-400 border-slate-800'
                    }`}
                  >
                    {prov}
                  </button>
                ))}
              </div>
              <input
                dir="ltr"
                value={msUrl}
                onChange={(e) => setMsUrl(e.target.value)}
                placeholder={msProvider === 'plex' ? 'http://192.168.1.10:32400' : 'http://192.168.1.10:8096'}
                className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
              />
              <input
                dir="ltr"
                value={msToken}
                onChange={(e) => setMsToken(e.target.value)}
                placeholder={msProvider === 'plex' ? 'X-Plex-Token' : 'API Key'}
                className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
              />
              <button
                disabled={busy === 'ms'}
                onClick={async () => {
                  setBusy('ms');
                  try {
                    const r = await cinemaReq<{ imported: number; skipped: number }>('/api/cinema/import-media-server', {
                      method: 'POST',
                      body: JSON.stringify({ provider: msProvider, serverUrl: msUrl, apiToken: msToken, limit: 80 })
                    });
                    onToast(`تم استيراد ${r.imported} فيلم/حلقة من ${msProvider.toUpperCase()} ببوستراتها الرسمية!`);
                    onRefresh();
                  } catch (err) {
                    onToast((err as Error).message, 'err');
                  } finally {
                    setBusy('');
                  }
                }}
                className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 py-2.5 font-black text-white disabled:opacity-50"
              >
                {busy === 'ms' ? 'جاري الاستيراد...' : `استيراد مكتبة ${msProvider.toUpperCase()} الآن`}
              </button>
            </div>

            <div className="studio-glass rounded-2xl p-5 space-y-4 border-red-500/25">
            <h3 className="text-sm font-black text-white flex items-center gap-2">
              <Cpu className="h-4 w-4 text-red-500" />
              اختبار قدرات السيرفر الحقيقي (Real FFmpeg Benchmark)
            </h3>
            <p className="text-slate-400">
              يقيس سرعة التشفير الفعلية على المعالج/كارت الشاشة لحساب العدد الدقيق للقنوات المتزامنة بدون تخمين.
            </p>
            <button
              onClick={handleRunBenchmark}
              disabled={busy === 'bench'}
              className="w-full rounded-xl bg-gradient-to-l from-red-600 to-rose-700 hover:from-red-500 py-3 font-black text-white"
            >
              {busy === 'bench' ? 'جاري اختبار FFmpeg الفعلي (3 ثوانٍ)...' : '⚡ تشغيل Benchmark حقيقي للسيرفر الآن'}
            </button>
            {benchmark && (
              <div className="grid grid-cols-2 gap-2.5 pt-2">
                <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
                  <span className="text-slate-400 block">الإنكودر المختبر</span>
                  <strong className="text-white font-mono">{benchmark.encoderTested}</strong>
                </div>
                <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
                  <span className="text-slate-400 block">السرعة الفعلية المقاسة</span>
                  <strong className="text-emerald-400 font-mono text-base">{benchmark.measured720pSpeedX}x</strong>
                </div>
                <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
                  <span className="text-slate-400 block">قنوات Live 720p آمنة</span>
                  <strong className="text-amber-300 font-mono text-base">{benchmark.recommendedMaxChannels.live720p} قناة</strong>
                </div>
                <div className="rounded-xl bg-slate-950 border border-slate-800 p-3">
                  <span className="text-slate-400 block">قنوات Saved (Stream Copy)</span>
                  <strong className="text-red-400 font-mono text-base">{benchmark.recommendedMaxChannels.savedStreamCopy}+ قناة</strong>
                </div>
              </div>
            )}
          </div>
          </div>
        </div>
      )}
    </div>
  );
};
