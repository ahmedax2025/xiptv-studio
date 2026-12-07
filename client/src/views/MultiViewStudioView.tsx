import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Check,
  Copy,
  Headphones,
  LayoutGrid,
  Play,
  Plus,
  Radio,
  Save,
  Square,
  Trash2,
  Tv,
  Volume2
} from 'lucide-react';
import { getAuthToken } from '../api';

interface MultiViewSlot {
  label: string;
  url: string;
  backupUrl?: string;
  audioTitle: string;
  logoX?: number;
  logoY?: number;
  logoScale?: number;
}

interface MultiViewItem {
  id: string;
  name: string;
  slug: string;
  layout: '2' | '3' | '4';
  brand_title: string;
  brand_subtitle: string;
  header_title: string;
  ticker_text: string;
  resolution: string;
  video_bitrate: string;
  abr_enabled?: number;
  hw_accel: string;
  slots_json: string;
  runtime?: {
    status: 'offline' | 'starting' | 'live' | 'error';
    fps: number;
    bitrate: string;
    speed: string;
    errorMessage: string | null;
    hlsUrl: string;
    tsUrl: string;
  };
}

interface Props {
  onToast: (msg: string, type?: 'ok' | 'err') => void;
}

async function mvReq<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getAuthToken()}`,
      ...(options?.headers as Record<string, string> | undefined)
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || 'Request failed');
  return data as T;
}

export const MultiViewStudioView: React.FC<Props> = ({ onToast }) => {
  const [list, setList] = useState<MultiViewItem[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [layout, setLayout] = useState<'2' | '3' | '4'>('4');
  const [brandTitle, setBrandTitle] = useState('X SPORT');
  const [brandSubtitle, setBrandSubtitle] = useState('LIVE MULTIVIEW');
  const [headerTitle, setHeaderTitle] = useState('مباريات اليوم');
  const [tickerText, setTickerText] = useState('');
  const [resolution, setResolution] = useState('1920x1080');
  const [bitrate, setBitrate] = useState('4500k');
  const [abrEnabled, setAbrEnabled] = useState(false);
  const [hwAccel, setHwAccel] = useState('cpu_ultrafast');
  const [slots, setSlots] = useState<MultiViewSlot[]>([
    { label: 'SPORT 1', url: '', audioTitle: 'SPORT 1 - تعليق عربي' },
    { label: 'SPORT 2', url: '', audioTitle: 'SPORT 2 - تعليق عربي' },
    { label: 'SPORT 3', url: '', audioTitle: 'SPORT 3 - تعليق عربي' },
    { label: 'SPORT 4', url: '', audioTitle: 'SPORT 4 - تعليق عربي' }
  ]);
  const [activePreviewAudio, setActivePreviewAudio] = useState(0);
  const [editLogosMode, setEditLogosMode] = useState(false);
  const [syncLogoSizes, setSyncLogoSizes] = useState(true);
  const [dragState, setDragState] = useState<{
    slotIdx: number;
    mode: 'move' | 'resize';
    startMouseX: number;
    startMouseY: number;
    startLogoX: number;
    startLogoY: number;
    startScale: number;
    boxW: number;
    boxH: number;
  } | null>(null);
  const [copied, setCopied] = useState('');
  const [saving, setSaving] = useState(false);
  const [liveMatches, setLiveMatches] = useState<
    { home: string; away: string; homeLogo: string; awayLogo: string; score: string; clock: string; state?: string }[]
  >([]);
  const [scoresMeta, setScoresMeta] = useState<{
    bannerLabel: string;
    hasImportantMatches: boolean;
    emptyMessage: string;
  }>({
    bannerLabel: 'مباريات اليوم',
    hasImportantMatches: true,
    emptyMessage: 'لا يوجد حدث رياضي مهم اليوم'
  });

  // Live HLS multi-audio player state
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [hlsAudioTracks, setHlsAudioTracks] = useState<{ id: number; name: string }[]>([]);
  const [selectedHlsTrack, setSelectedHlsTrack] = useState(0);

  const loadList = async () => {
    try {
      const items = await mvReq<MultiViewItem[]>('/api/multiviews');
      setList(items);
      if (!selectedId && items[0]) setSelectedId(items[0].id);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadList();
    mvReq<{
      bannerLabel: string;
      hasImportantMatches: boolean;
      emptyMessage: string;
      matches: { home: string; away: string; homeLogo: string; awayLogo: string; score: string; clock: string; state?: string }[];
    }>('/api/sports/live-scores')
      .then((d) => {
        setLiveMatches(d.matches || []);
        setScoresMeta({
          bannerLabel: d.bannerLabel || 'مباريات اليوم',
          hasImportantMatches: d.hasImportantMatches,
          emptyMessage: d.emptyMessage || 'لا يوجد حدث رياضي مهم اليوم'
        });
      })
      .catch(() => {});
    const t = setInterval(loadList, 4000);
    return () => clearInterval(t);
  }, []);

  const selected = list.find((m) => m.id === selectedId) || list[0] || null;
  const isLive = selected?.runtime?.status === 'live' || selected?.runtime?.status === 'starting';

  useEffect(() => {
    if (!selected) return;
    setLayout(selected.layout);
    setBrandTitle(selected.brand_title);
    setBrandSubtitle(selected.brand_subtitle);
    setHeaderTitle(selected.header_title);
    setTickerText(selected.ticker_text);
    setResolution(selected.resolution);
    setBitrate(selected.video_bitrate);
    setAbrEnabled(selected.abr_enabled === 1);
    setHwAccel(selected.hw_accel);
    try {
      const parsed = JSON.parse(selected.slots_json);
      if (Array.isArray(parsed) && parsed.length >= 2) {
        while (parsed.length < 4) {
          parsed.push({ label: `SPORT ${parsed.length + 1}`, url: '', audioTitle: `SPORT ${parsed.length + 1}` });
        }
        setSlots(parsed);
      }
    } catch {
      // ignore
    }
  }, [selected?.id]);

  // Attach HLS.js with Multi-Audio Track detection + Fast Auto-Retry!
  const [hlsRetryTick, setHlsRetryTick] = useState(0);
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !isLive || !selected) {
      setHlsAudioTracks([]);
      return;
    }
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: true,
      liveSyncDurationCount: 2,
      manifestLoadingMaxRetry: 8,
      manifestLoadingRetryDelay: 1200
    });
    hlsRef.current = hls;
    hls.loadSource(`/live/${selected.slug}/index.m3u8?t=${Date.now()}`);
    hls.attachMedia(v);
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      v.play().catch(() => {});
    });
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, (_ev, data) => {
      setHlsAudioTracks(data.audioTracks.map((t, i) => ({ id: i, name: t.name || `XSPORT ${i + 1}` })));
      setSelectedHlsTrack(hls.audioTrack);
    });
    hls.on(Hls.Events.ERROR, (_ev, data) => {
      if (data.fatal) {
        hls.destroy();
        retryTimer = setTimeout(() => setHlsRetryTick((n) => n + 1), 1500);
      }
    });
    return () => {
      if (retryTimer) clearTimeout(retryTimer);
      hls.destroy();
      hlsRef.current = null;
    };
  }, [isLive, selected?.slug, hlsRetryTick]);

  const handleSave = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      await mvReq(`/api/multiviews/${selected.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: `${brandTitle} ${brandSubtitle}`,
          layout,
          brand_title: brandTitle,
          brand_subtitle: brandSubtitle,
          header_title: headerTitle,
          ticker_text: tickerText,
          resolution,
          video_bitrate: bitrate,
          abr_enabled: abrEnabled ? 1 : 0,
          hw_accel: hwAccel,
          slots
        })
      });
      onToast('تم حفظ تصميم وإعدادات الـ MultiView!');
      loadList();
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const count = layout === '2' ? 2 : layout === '3' ? 3 : 4;
  const visibleSlots = slots.slice(0, count);
  const todayStr = new Date().toLocaleDateString('en-GB');
  const timeStr = new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

  useEffect(() => {
    if (!dragState) return;
    const onMove = (e: MouseEvent) => {
      const dxPct = ((e.clientX - dragState.startMouseX) / dragState.boxW) * 100;
      const dyPct = ((e.clientY - dragState.startMouseY) / dragState.boxH) * 100;
      setSlots((prev) =>
        prev.map((s, idx) => {
          if (dragState.mode === 'move') {
            if (idx !== dragState.slotIdx) return s;
            return {
              ...s,
              logoX: Number(Math.max(0, Math.min(92, dragState.startLogoX + dxPct)).toFixed(1)),
              logoY: Number(Math.max(0, Math.min(88, dragState.startLogoY + dyPct)).toFixed(1))
            };
          }
          // Resize mode: if syncLogoSizes is ON, ALL slots take the exact same size together!
          if (!syncLogoSizes && idx !== dragState.slotIdx) return s;
          const nextScale = Number(Math.max(8, Math.min(55, dragState.startScale + dxPct)).toFixed(1));
          return {
            ...s,
            logoScale: nextScale
          };
        })
      );
    };
    const onUp = () => setDragState(null);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragState, syncLogoSizes]);

  const visualOrder: number[] =
    layout === '2' ? [1, 0] : layout === '3' ? [1, 0, 2] : [1, 0, 3, 2];

  const getSlotLogoStyle = (slotIdx: number) => {
    const s = slots[slotIdx];
    const isFullBottom = layout === '3' && slotIdx === 2;
    const defScale = isFullBottom ? 14 : 25;
    const scale = typeof s?.logoScale === 'number' && s.logoScale > 5 ? s.logoScale : defScale;
    const x = typeof s?.logoX === 'number' && s.logoX >= 0 ? s.logoX : Math.max(0, 98 - scale);
    const y = typeof s?.logoY === 'number' && s.logoY >= 0 ? s.logoY : 2;
    return { x, y, scale };
  };

  const resetAllLogos = () => {
    setSlots((prev) => prev.map((s) => ({ ...s, logoX: undefined, logoY: undefined, logoScale: undefined })));
    onToast('تمت إعادة ضبط مواضع وأحجام اللوجوهات للوضع الافتراضي — اضغط حفظ وتطبيق');
  };

  const copyLink = (key: string, val: string) => {
    navigator.clipboard.writeText(val);
    setCopied(key);
    onToast('تم نسخ الرابط!');
    setTimeout(() => setCopied(''), 1600);
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="studio-glass rounded-2xl p-4 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border-red-500/40">
        <div>
          <h2 className="text-xl font-black text-white flex items-center gap-2">
            <LayoutGrid className="h-5 w-5 text-red-500" />
            استوديو البث متعدد المباريات (X SPORT LIVE MULTIVIEW — 2 / 3 / 4)
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            اعرض 2 أو 3 أو 4 مباريات في شاشة واحدة فخمة — وكل مباراة بمسار صوتي مستقل يختاره المشاهد من زرار{' '}
            <strong className="text-red-400">Audio</strong> في الريموت!
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={selected?.id || ''}
            onChange={(e) => setSelectedId(e.target.value)}
            className="rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs font-bold text-white"
          >
            {list.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.layout} شاشات)
              </option>
            ))}
          </select>
          <button
            onClick={async () => {
              const created = await mvReq<MultiViewItem>('/api/multiviews', {
                method: 'POST',
                body: JSON.stringify({ name: `X SPORT MULTIVIEW ${list.length + 1}`, layout: '4' })
              });
              await loadList();
              setSelectedId(created.id);
              onToast('تم إنشاء قناة MultiView جديدة!');
            }}
            className="flex items-center gap-1 rounded-xl bg-red-600 hover:bg-red-500 px-3.5 py-2 text-xs font-extrabold text-white"
          >
            <Plus className="h-4 w-4" />
            قناة MultiView
          </button>
        </div>
      </div>

      {/* EXACT BROADCAST VISUAL DESIGN PREVIEW (X SPORT LIVE MULTIVIEW) */}
      <div className="studio-glass rounded-2xl p-4 space-y-3 border-red-500/30">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-xs font-extrabold text-white">توزيع الشاشات (Layout):</span>
            {(['2', '3', '4'] as const).map((l) => (
              <button
                key={l}
                onClick={() => setLayout(l)}
                className={`rounded-xl px-4 py-1.5 text-xs font-black transition ${
                  layout === l
                    ? 'bg-red-600 text-white shadow-lg shadow-red-900/50'
                    : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-white'
                }`}
              >
                {l === '2' ? 'ماتشين (2-Up)' : l === '3' ? '3 ماتشات (3-Up)' : '4 ماتشات (2×2 Quad)'}
              </button>
            ))}
          </div>

          {selected && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setEditLogosMode((v) => !v)}
                className={`flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-extrabold border transition ${
                  editLogosMode
                    ? 'bg-amber-500 text-slate-950 border-amber-300 shadow-lg shadow-amber-900/40'
                    : 'bg-slate-900 text-amber-300 border-amber-500/40 hover:bg-slate-800'
                }`}
              >
                🖱️ {editLogosMode ? 'إغلاق وضع التحريك' : 'تحريك وتكبير اللوجوهات بالماوس'}
              </button>
              {editLogosMode && (
                <>
                  <button
                    type="button"
                    onClick={() => handleSave(true)}
                    disabled={saving}
                    className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-[11px] font-black text-white"
                  >
                    💾 حفظ وتطبيق على البث
                  </button>
                  <button
                    type="button"
                    onClick={resetAllLogos}
                    className="rounded-lg bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 text-[11px] font-bold text-slate-300"
                  >
                    ↺ ضبط افتراضي
                  </button>
                </>
              )}
              <button
                onClick={() => copyLink('hls', `${window.location.origin}/live/${selected.slug}/index.m3u8`)}
                className="flex items-center gap-1 rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-[11px] font-mono text-indigo-300"
              >
                {copied === 'hls' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                نسخ HLS (Multi-Audio)
              </button>
              <button
                onClick={() => copyLink('ts', `${window.location.origin}/live/${selected.slug}.ts`)}
                className="flex items-center gap-1 rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-[11px] font-mono text-emerald-300"
              >
                {copied === 'ts' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                نسخ MPEG-TS
              </button>
            </div>
          )}
        </div>

        {/* Dedicated Visible MultiView Logos Size & Mouse-Drag Control Bar */}
        <div className="rounded-xl bg-slate-950/90 border border-amber-500/35 px-3.5 py-2.5 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-black text-amber-300">🎨 تحكم لوجوهات المالتي (XSPORT 1..4):</span>
              <label className="flex items-center gap-2 text-slate-200 font-bold">
                <span>الحجم الموحد ({Math.round(slots[0]?.logoScale ?? 26)}%):</span>
                <input
                  type="range"
                  min={12}
                  max={42}
                  step={1}
                  value={Math.round(slots[0]?.logoScale ?? 26)}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setEditLogosMode(true);
                    setSlots((prev) =>
                      prev.map((s) => {
                        const curX = typeof s.logoX === 'number' && s.logoX >= 0 ? s.logoX : Math.max(0, 98 - val);
                        return { ...s, logoScale: val, logoX: Number(Math.min(curX, Math.max(0, 99 - val)).toFixed(1)) };
                      })
                    );
                  }}
                  className="w-32 accent-red-500"
                />
              </label>
              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncLogoSizes}
                  onChange={(e) => setSyncLogoSizes(e.target.checked)}
                  className="accent-red-500"
                />
                <span>توحيد حجم كل اللوجوهات معاً</span>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setEditLogosMode((v) => !v)}
                className={`rounded-lg px-3 py-1.5 text-[11px] font-black border transition ${
                  editLogosMode
                    ? 'bg-amber-500 text-slate-950 border-amber-300'
                    : 'bg-slate-900 text-amber-300 border-amber-500/50 hover:bg-slate-800'
                }`}
              >
                🖱️ {editLogosMode ? 'إغلاق التحريك' : 'تحريك بالماوس'}
              </button>
              <button
                type="button"
                onClick={() => handleSave(true)}
                disabled={saving}
                className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-[11px] font-black text-white"
              >
                💾 حفظ وتطبيق على البث
              </button>
              <button
                type="button"
                onClick={() => {
                  setEditLogosMode(true);
                  setSlots((prev) => prev.map((s) => ({ ...s, logoX: 72, logoY: 2, logoScale: 26 })));
                  onToast('تم ضبط كل اللوجوهات أعلى اليمين (26%) — اضغط حفظ وتطبيق');
                }}
                className="rounded-lg bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 text-[11px] font-bold text-slate-200"
              >
                ↺ ضبط مثالي
              </button>
            </div>
          </div>

          {/* Instant 1-Click Nudge ALL Logos Together */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-800/80">
            <span className="text-[11px] text-slate-400 font-bold ml-1">تحريك الكل معاً:</span>
            {[
              { label: '⬅️ شمال', dx: -1.5, dy: 0 },
              { label: 'يمين ➡️', dx: 1.5, dy: 0 },
              { label: '⬆️ فوق', dx: 0, dy: -1.5 },
              { label: '⬇️ تحت', dx: 0, dy: 1.5 }
            ].map((btn) => (
              <button
                key={btn.label}
                type="button"
                onClick={() => {
                  setEditLogosMode(true);
                  setSlots((prev) =>
                    prev.map((s) => {
                      const scale = typeof s.logoScale === 'number' && s.logoScale > 5 ? s.logoScale : 26;
                      const curX = typeof s.logoX === 'number' && s.logoX >= 0 ? s.logoX : Math.max(0, 98 - scale);
                      const curY = typeof s.logoY === 'number' && s.logoY >= 0 ? s.logoY : 2;
                      return {
                        ...s,
                        logoScale: scale,
                        logoX: Number(Math.max(0, Math.min(99 - scale, curX + btn.dx)).toFixed(1)),
                        logoY: Number(Math.max(0, Math.min(88, curY + btn.dy)).toFixed(1))
                      };
                    })
                  );
                }}
                className="rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 px-2.5 py-1 text-[11px] font-bold text-slate-200"
              >
                {btn.label}
              </button>
            ))}
            <span className="text-[10px] text-slate-400 mr-auto">
              (بعد التعديل اضغط <strong>💾 حفظ وتطبيق على البث</strong>)
            </span>
          </div>
        </div>

        {/* 16:9 X SPORT LIVE MULTIVIEW Broadcast Frame */}
        <div
          dir="ltr"
          className="relative aspect-video w-full overflow-hidden rounded-2xl bg-[#090C14] border border-slate-800 flex flex-col justify-between shadow-2xl"
        >
          {/* Top Broadcast Header (Matches uploaded screenshot!) */}
          <div className="relative h-[10%] min-h-[42px] bg-[#0B0F1A] border-b border-white/5 px-5 flex items-center justify-between">
            {/* Left: LIVE + Clock */}
            <div className="flex items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded bg-red-600 px-2.5 py-0.5 text-[11px] font-black tracking-wider text-white shadow-lg">
                LIVE <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
              </span>
              <span className="font-mono text-sm font-black text-white">{timeStr}</span>
            </div>

            {/* Center: Angled White/Red Banner */}
            <div className="relative flex items-center bg-white text-slate-950 px-6 py-1 rounded-sm shadow-xl border-b-2 border-red-600 -skew-x-12">
              <div className="skew-x-12 flex items-center gap-3 text-xs sm:text-sm font-black">
                <span className="font-mono">{todayStr}</span>
                <span className="text-red-600 font-black">»</span>
                <span>{headerTitle}</span>
              </div>
            </div>

            {/* Right: X SPORT Brand */}
            <div className="flex items-center gap-2 text-right">
              <div>
                <p className="text-sm sm:text-base font-black tracking-tight text-white leading-none">
                  <span className="text-red-500">X</span> {brandTitle.replace(/^X\s*/i, '')}
                </p>
                <p className="text-[9px] font-bold tracking-widest text-slate-400">{brandSubtitle}</p>
              </div>
              <div className="h-7 w-7 rounded bg-gradient-to-br from-red-600 to-rose-900 flex items-center justify-center font-black text-white text-sm italic">
                X
              </div>
            </div>
          </div>

          {/* Center Multi-Match Grid (Interactive Drag & Resize Logo Stage — works offline AND live over video!) */}
          <div className="relative flex-1 px-2 py-2 flex items-center justify-center">
            {isLive && (
              <div className="relative w-full h-full flex flex-col items-center justify-center">
                <video ref={videoRef} controls={!editLogosMode} playsInline autoPlay className="w-full h-full object-contain rounded-lg bg-black" />
              </div>
            )}

            {(!isLive || editLogosMode) && (
              <div
                style={
                  isLive
                    ? layout === '2'
                      ? { position: 'absolute', left: '0.6%', right: '0.6%', top: '12.6%', bottom: '14.5%', zIndex: 20 }
                      : { position: 'absolute', left: '0.6%', right: '0.6%', top: '8.0%', bottom: '7.5%', zIndex: 20 }
                    : undefined
                }
                className={`${isLive ? '' : 'w-full h-full'} grid ${
                  layout === '2' ? 'grid-cols-2 gap-2 items-stretch' : 'grid-cols-2 grid-rows-2 gap-2'
                }`}
              >
                {visualOrder.map((slotIdx) => {
                  const slot = slots[slotIdx];
                  if (!slot) return null;
                  const isActiveAudio = activePreviewAudio === slotIdx;
                  const spanThird = layout === '3' && slotIdx === 2 ? 'col-span-2 w-full' : '';
                  const lg = getSlotLogoStyle(slotIdx);

                  return (
                    <div
                      key={slotIdx}
                      onClick={() => !editLogosMode && setActivePreviewAudio(slotIdx)}
                      className={`relative rounded-xl overflow-hidden transition-all flex flex-col items-center justify-center h-full select-none ${spanThird} ${
                        isLive
                          ? 'bg-black/20 border-2 border-dashed border-amber-400/70'
                          : `cursor-pointer bg-gradient-to-br from-emerald-950/70 via-slate-900 to-slate-950 ${
                              isActiveAudio
                                ? 'ring-2 ring-red-500 shadow-[0_0_26px_rgba(239,68,68,0.45)]'
                                : 'border border-slate-700/80 hover:border-slate-500'
                            }`
                      }`}
                    >
                      {/* Draggable & Corner-Resizable XSPORT 1..4 Logo! */}
                      <div
                        style={{
                          left: `${lg.x}%`,
                          top: `${lg.y}%`,
                          width: `${lg.scale}%`
                        }}
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          e.preventDefault();
                          const parent = e.currentTarget.parentElement;
                          if (!parent) return;
                          const rect = parent.getBoundingClientRect();
                          setDragState({
                            slotIdx,
                            mode: 'move',
                            startMouseX: e.clientX,
                            startMouseY: e.clientY,
                            startLogoX: lg.x,
                            startLogoY: lg.y,
                            startScale: lg.scale,
                            boxW: rect.width,
                            boxH: rect.height
                          });
                        }}
                        title="اسحب بالماوس لتحريك اللوجو — واسحب الزاوية الحمراء لتكبيره أو تصغيره"
                        className="absolute z-30 cursor-move group rounded-md ring-2 ring-amber-400/90 hover:ring-red-500 bg-black/25 p-0.5"
                      >
                        <img
                          src={`/uploads/logos/xsport-${slotIdx + 1}.png`}
                          alt={`XSPORT ${slotIdx + 1}`}
                          draggable={false}
                          className="w-full h-auto object-contain drop-shadow-[0_4px_12px_rgba(0,0,0,0.9)] pointer-events-none"
                        />
                        <span className="absolute -top-5 left-0 rounded bg-slate-950/90 px-1.5 py-0.5 text-[9px] font-mono font-bold text-amber-300 whitespace-nowrap">
                          X:{Math.round(lg.x)}% Y:{Math.round(lg.y)}% W:{Math.round(lg.scale)}%
                        </span>
                        {/* Corner Resize Handle */}
                        <div
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            const parent = e.currentTarget.parentElement?.parentElement;
                            if (!parent) return;
                            const rect = parent.getBoundingClientRect();
                            setDragState({
                              slotIdx,
                              mode: 'resize',
                              startMouseX: e.clientX,
                              startMouseY: e.clientY,
                              startLogoX: lg.x,
                              startLogoY: lg.y,
                              startScale: lg.scale,
                              boxW: rect.width,
                              boxH: rect.height
                            });
                          }}
                          title="اسحب لتكبير أو تصغير اللوجو"
                          className="absolute -bottom-1.5 -right-1.5 h-4 w-4 rounded-full bg-red-600 border-2 border-white cursor-nwse-resize shadow-lg flex items-center justify-center text-[8px] font-black text-white"
                        >
                          ↘
                        </div>
                      </div>

                      {!isLive && (
                        <>
                          <Tv className={`${layout === '2' ? 'h-12 w-12' : 'h-8 w-8'} text-white/15 mb-1.5`} />
                          <span className="text-xs font-extrabold text-slate-200">{slot.audioTitle}</span>
                          <span className="text-[10px] font-mono text-slate-500 truncate max-w-[85%] mt-0.5">
                            {slot.url || 'أضف رابط المباراة بالأسفل'}
                          </span>
                          {isActiveAudio && (
                            <div className="absolute bottom-2.5 left-2.5 flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-0.5 text-[10px] font-bold text-white shadow">
                              <Volume2 className="h-3 w-3" />
                              الصوت النشط
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Bottom Ultra-Calm Seamless Infinite Scores Ticker with Real Team Logos & Day Awareness */}
          <div className="h-[10%] min-h-[40px] bg-[#0B0E17] border-t-2 border-red-600 flex items-center overflow-hidden" dir="rtl">
            <div className="bg-gradient-to-l from-red-600 to-rose-700 text-white text-xs font-black px-4 h-full flex items-center gap-1.5 shrink-0 z-10 shadow-xl">
              <span>»</span> {scoresMeta.bannerLabel}
            </div>
            <div className="flex-1 overflow-hidden px-3" dir="ltr">
              {scoresMeta.hasImportantMatches && liveMatches.length > 0 ? (
                <div className="animate-marquee-rtl gap-5">
                  {[...liveMatches, ...liveMatches].map((m, idx) => (
                    <div
                      key={idx}
                      className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] border border-white/10 px-3 py-1 text-[11px] font-bold text-slate-100 shrink-0"
                    >
                      {m.state === 'in' && <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse" />}
                      {m.homeLogo && <img src={m.homeLogo} alt={m.home} className="h-4 w-4 object-contain" />}
                      <span>{m.home}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[11px] font-black text-white ${
                          m.state === 'in' ? 'bg-red-600' : m.state === 'pre' ? 'bg-indigo-600' : 'bg-slate-700'
                        }`}
                      >
                        {m.score}
                      </span>
                      <span>{m.away}</span>
                      {m.awayLogo && <img src={m.awayLogo} alt={m.away} className="h-4 w-4 object-contain" />}
                      <span className="text-[10px] font-mono text-amber-300">{m.clock}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="w-full text-center text-xs font-bold text-slate-300" dir="rtl">
                  {scoresMeta.emptyMessage}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Remote Audio Track Switcher when Live */}
        {isLive && hlsAudioTracks.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl bg-slate-950 border border-red-500/30 p-3 text-xs">
            <Headphones className="h-4 w-4 text-red-400" />
            <span className="font-bold text-white">تبديل صوت المعلق (مثل زرار Audio بالريموت):</span>
            {hlsAudioTracks.map((tr) => (
              <button
                key={tr.id}
                onClick={() => {
                  if (hlsRef.current) {
                    hlsRef.current.audioTrack = tr.id;
                    setSelectedHlsTrack(tr.id);
                    onToast(`تم التحويل إلى صوت: ${tr.name}`);
                  }
                }}
                className={`rounded-lg px-3 py-1 font-bold transition ${
                  selectedHlsTrack === tr.id
                    ? 'bg-red-600 text-white'
                    : 'bg-slate-900 text-slate-300 border border-slate-800 hover:border-red-500/50'
                }`}
              >
                {tr.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Controls & Match Slots Config */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 studio-glass rounded-2xl p-5 space-y-3.5">
          <h3 className="text-sm font-black text-white">روابط المباريات ومسارات الصوت ({count} شاشات)</h3>
          <div className="space-y-3">
            {visibleSlots.map((slot, i) => (
              <div key={i} className="rounded-xl bg-slate-950/90 border border-slate-800 p-3 space-y-2">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <input
                    value={slot.label}
                    onChange={(e) => {
                      const next = [...slots];
                      next[i] = { ...next[i], label: e.target.value };
                      setSlots(next);
                    }}
                    placeholder={`SPORT ${i + 1}`}
                    className="rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5 font-bold text-white"
                  />
                  <input
                    value={slot.audioTitle}
                    onChange={(e) => {
                      const next = [...slots];
                      next[i] = { ...next[i], audioTitle: e.target.value };
                      setSlots(next);
                    }}
                    placeholder="اسم الصوت في ريموت المشاهد"
                    className="rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5 text-amber-300"
                  />
                </div>
                <input
                  dir="ltr"
                  value={slot.url}
                  onChange={(e) => {
                    const next = [...slots];
                    next[i] = { ...next[i], url: e.target.value };
                    setSlots(next);
                  }}
                  placeholder={`رابط بث المباراة #${i + 1} الأساسي (HLS .m3u8 / TS / RTMP)`}
                  className="w-full rounded-lg bg-slate-900 border border-slate-800 px-3 py-2 text-xs font-mono text-white"
                />
                <input
                  dir="ltr"
                  value={slot.backupUrl || ''}
                  onChange={(e) => {
                    const next = [...slots];
                    next[i] = { ...next[i], backupUrl: e.target.value };
                    setSlots(next);
                  }}
                  placeholder={`رابط احتياطي #${i + 1} (Backup Failover URL — اختياري)`}
                  className="w-full rounded-lg bg-slate-950 border border-slate-800/80 px-3 py-1.5 text-[11px] font-mono text-emerald-300"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="xl:col-span-5 studio-glass rounded-2xl p-5 space-y-4 text-xs">
          <h3 className="text-sm font-black text-white">إعدادات الهوية والبث</h3>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="text-slate-400">اسم الشعار</label>
              <input
                value={brandTitle}
                onChange={(e) => setBrandTitle(e.target.value)}
                className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white font-bold"
              />
            </div>
            <div>
              <label className="text-slate-400">عنوان البانر العلوي</label>
              <input
                value={headerTitle}
                onChange={(e) => setHeaderTitle(e.target.value)}
                className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
              />
            </div>
            <div>
              <label className="text-slate-400">الجودة</label>
              <select
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
                className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
              >
                <option value="1920x1080">1080p Full HD</option>
                <option value="1280x720">720p HD</option>
              </select>
            </div>
            <div>
              <label className="text-slate-400">محرك التشفير (CPU / GPU)</label>
              <select
                value={hwAccel}
                onChange={(e) => setHwAccel(e.target.value)}
                className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
              >
                <option value="cpu_ultrafast">CPU Ultrafast (720p+480p ABR)</option>
                <option value="nvenc">NVIDIA NVENC GPU (1080p+720p+480p)</option>
              </select>
            </div>
            <div>
              <label className="text-slate-400">البيتريت</label>
              <select
                value={bitrate}
                onChange={(e) => setBitrate(e.target.value)}
                disabled={abrEnabled}
                className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white disabled:opacity-40"
              >
                <option value="2500k">2500k (خفيف)</option>
                <option value="4000k">4000k (متوازن)</option>
                <option value="5500k">5500k (عالي)</option>
              </select>
            </div>
          </div>

          {/* Multi-Quality ABR Toggle for MultiView */}
          <label className="flex items-center justify-between rounded-xl bg-indigo-500/15 border border-indigo-500/40 p-3 cursor-pointer">
            <div>
              <p className="font-extrabold text-indigo-300">📶 مالتي كوالتي من نفس اللينك (1080p + 720p + 480p)</p>
              <p className="text-[11px] text-slate-400">يخرج 3 جودات + كل مسارات صوت المعلقين على نفس index.m3u8</p>
            </div>
            <input
              type="checkbox"
              checked={abrEnabled}
              onChange={(e) => setAbrEnabled(e.target.checked)}
              className="h-4 w-4 accent-indigo-500"
            />
          </label>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-slate-400">نص شريط عاجل / نتائج المباريات السفلي</label>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const data = await mvReq<{
                      ticker: string;
                      matches: { home: string; away: string; homeLogo: string; awayLogo: string; score: string; clock: string }[];
                    }>('/api/sports/live-scores');
                    setTickerText(data.ticker);
                    setLiveMatches(data.matches || []);
                    onToast(`تم جلب نتائج وأعلام ${data.matches.length} مباراة تلقائياً!`);
                  } catch (err) {
                    onToast((err as Error).message, 'err');
                  }
                }}
                className="rounded-lg bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 px-2.5 py-1 text-[11px] font-bold text-emerald-300"
              >
                ⚽ جلب نتائج مباريات اليوم تلقائياً
              </button>
            </div>
            <textarea
              rows={2}
              value={tickerText}
              onChange={(e) => setTickerText(e.target.value)}
              className="w-full rounded-xl bg-slate-950 border border-slate-800 p-2.5 text-white"
            />
          </div>

          {selected?.runtime?.errorMessage && (
            <div className="rounded-xl bg-red-950/60 border border-red-500/40 p-2.5 text-red-300">
              {selected.runtime.errorMessage}
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-2">
            <button
              onClick={handleSave}
              disabled={saving}
              className="flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2.5 font-bold text-white"
            >
              <Save className="h-4 w-4" />
              {saving ? 'حفظ...' : 'حفظ الإعدادات'}
            </button>

            {selected && !isLive ? (
              <button
                onClick={async () => {
                  await handleSave();
                  await mvReq(`/api/multiviews/${selected.id}/start`, { method: 'POST' });
                  onToast('تم بدء البث المتعدد بمسارات الصوت!');
                  loadList();
                }}
                className="flex-1 flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 py-2.5 font-black text-white"
              >
                <Play className="h-4 w-4 fill-current" />
                بدء بث MultiView الآن
              </button>
            ) : selected ? (
              <button
                onClick={async () => {
                  await mvReq(`/api/multiviews/${selected.id}/stop`, { method: 'POST' });
                  onToast('تم إيقاف البث المتعدد');
                  loadList();
                }}
                className="flex-1 flex items-center justify-center gap-1.5 rounded-xl bg-red-600 hover:bg-red-500 py-2.5 font-black text-white"
              >
                <Square className="h-4 w-4 fill-current" />
                إيقاف البث
              </button>
            ) : null}

            {selected && list.length > 1 && (
              <button
                onClick={async () => {
                  await mvReq(`/api/multiviews/${selected.id}`, { method: 'DELETE' });
                  setSelectedId('');
                  loadList();
                }}
                className="rounded-xl bg-slate-900 border border-slate-800 px-3 text-red-400"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
