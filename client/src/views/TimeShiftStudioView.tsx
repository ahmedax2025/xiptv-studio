import React, { useEffect, useRef, useState } from 'react';
import {
  AudioWaveform,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Headphones,
  Maximize2,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Save,
  Sliders,
  Sparkles,
  Square,
  Tv,
  Volume2,
  X
} from 'lucide-react';
import { api } from '../api';
import { HlsPlayer } from '../components/HlsPlayer';
import type { AutoSyncResult, Channel } from '../types';

interface Props {
  channels: Channel[];
  initialChannelId?: string | null;
  onRefresh: () => void;
  onToast: (msg: string, type?: 'ok' | 'err') => void;
}

export const TimeShiftStudioView: React.FC<Props> = ({
  channels,
  initialChannelId,
  onRefresh,
  onToast
}) => {
  const tsChannels = channels.filter((c) => c.mode === 'timeshift_mux');
  const [selectedId, setSelectedId] = useState<string>(initialChannelId || tsChannels[0]?.id || '');
  const selected = tsChannels.find((c) => c.id === selectedId) || tsChannels[0] || null;

  const [videoUrl, setVideoUrl] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [matchTitle, setMatchTitle] = useState('');
  const [delayMs, setDelayMs] = useState(0);
  const [keepOrig, setKeepOrig] = useState(true);
  const [origVol, setOrigVol] = useState(0.18);
  const [commVol, setCommVol] = useState(1.0);
  const [resolution, setResolution] = useState('1920x1080');
  const [bitrate, setBitrate] = useState('2500k');
  const [cpuPreset, setCpuPreset] = useState('cpu_ultrafast');
  const [streamCopyMode, setStreamCopyMode] = useState(false);
  const [abrEnabled, setAbrEnabled] = useState(false);
  const [tickerEnabled, setTickerEnabled] = useState(true);
  const [tickerText, setTickerText] = useState('');
  const [tickerBg, setTickerBg] = useState('#0B101D');
  const [syncMethod, setSyncMethod] = useState<'auto' | 'audio' | 'ocr'>('auto');

  const [saving, setSaving] = useState(false);
  const [autoSyncing, setAutoSyncing] = useState(false);
  const [autoCovering, setAutoCovering] = useState(false);
  const [autoCoverOnSave, setAutoCoverOnSave] = useState(true);
  const [syncResult, setSyncResult] = useState<AutoSyncResult | null>(null);
  const [zoomedImg, setZoomedImg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState('');

  const [manualVidClock, setManualVidClock] = useState('');
  const [manualAudClock, setManualAudClock] = useState('');

  // Interactive Mouse Drag & Resize Logo right on top of the Live Preview
  const [editLogoOnPreview, setEditLogoOnPreview] = useState(false);
  const [dragX, setDragX] = useState(76);
  const [dragY, setDragY] = useState(3);
  const [dragWPct, setDragWPct] = useState(18);
  const previewBoxRef = useRef<HTMLDivElement | null>(null);

  const startLogoDrag = (type: 'move' | 'resize', e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const box = previewBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origX = dragX;
    const origY = dragY;
    const origW = dragWPct;

    const onMove = (ev: PointerEvent) => {
      const dxPct = ((ev.clientX - startClientX) / rect.width) * 100;
      const dyPct = ((ev.clientY - startClientY) / rect.height) * 100;
      if (type === 'move') {
        setDragX(Number(Math.max(0, Math.min(99 - origW, origX + dxPct)).toFixed(1)));
        setDragY(Number(Math.max(0, Math.min(92, origY + dyPct)).toFixed(1)));
      } else {
        setDragWPct(Number(Math.max(5, Math.min(35, origW + dxPct)).toFixed(1)));
      }
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  useEffect(() => {
    if (initialChannelId) setSelectedId(initialChannelId);
  }, [initialChannelId]);

  useEffect(() => {
    if (!selected) return;
    setVideoUrl(selected.ts_video_url || '');
    setAudioUrl(selected.ts_audio_url || '');
    setMatchTitle(selected.ts_match_title || '');
    setDelayMs(selected.ts_audio_delay_ms || 0);
    setKeepOrig(selected.ts_keep_orig_audio === 1);
    setOrigVol(selected.ts_orig_volume ?? 0.18);
    setCommVol(selected.ts_audio_volume ?? 1.0);
    setResolution(selected.resolution || '1920x1080');
    setBitrate(selected.video_bitrate || '2500k');
    setCpuPreset(selected.hw_accel || 'cpu_ultrafast');
    setStreamCopyMode(selected.video_codec === 'copy' || selected.quality_preset === 'stream_copy');
    setAbrEnabled(selected.abr_enabled === 1);
    setTickerEnabled(selected.ticker_enabled === 1);
    setTickerText(selected.ticker_text || '');
    setTickerBg(selected.ticker_bg_color || '#0B101D');
    setDragX(selected.logo_x >= 0 ? selected.logo_x : 76);
    setDragY(selected.logo_y >= 0 ? selected.logo_y : 3);
    setDragWPct(
      Math.max(5, Math.min(35, Number((((selected.logo_scale || 180) / 1280) * 100).toFixed(1))))
    );
  }, [selected?.id, selected?.logo_x, selected?.logo_y, selected?.logo_scale]);

  const handleCreate4KSports = async () => {
    try {
      const ch = await api.createChannel({
        name: `XIPTV 4K TimeShift ${tsChannels.length + 1}`,
        mode: 'timeshift_mux',
        channel_type: 'live',
        category: 'رياضة 4K',
        resolution: '3840x2160',
        fps: 30,
        video_bitrate: '8000k',
        audio_bitrate: '192k',
        hw_accel: 'cpu_ultrafast',
        ts_keep_orig_audio: 1,
        ts_orig_volume: 0.18,
        ts_audio_volume: 1.0,
        ts_match_title: 'مباراة اليوم 4K — تعليق عربي متزامن'
      });
      onToast('تم إنشاء قناة Time-Shift جديدة!');
      await onRefresh();
      setSelectedId(ch.id);
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const handleSaveAndApply = async (restartIfLive = true, overrideDelay?: number) => {
    if (!selected) return;
    const effectiveDelay = overrideDelay !== undefined ? overrideDelay : delayMs;
    setSaving(true);
    try {
      await api.updateChannel(selected.id, {
        ts_video_url: videoUrl,
        ts_audio_url: audioUrl,
        ts_match_title: matchTitle,
        ts_audio_delay_ms: effectiveDelay,
        ts_keep_orig_audio: keepOrig ? 1 : 0,
        ts_orig_volume: origVol,
        ts_audio_volume: commVol,
        resolution,
        video_bitrate: bitrate,
        video_codec: streamCopyMode ? 'copy' : 'h264',
        quality_preset: streamCopyMode ? 'stream_copy' : 'balanced',
        abr_enabled: abrEnabled ? 1 : 0,
        ticker_enabled: tickerEnabled ? 1 : 0,
        ticker_text: tickerText,
        ticker_bg_color: tickerBg,
        hw_accel: cpuPreset
      });
      if (autoCoverOnSave && !streamCopyMode && videoUrl.trim() && selected.logo_path) {
        try {
          const cov = await api.autoCoverLogo(selected.id, videoUrl.trim(), { no_restart: restartIfLive });
          onToast(cov.message);
        } catch {
          // non-fatal
        }
      }
      if (restartIfLive) {
        await api.applyTimeShift(selected.id, {
          ts_audio_delay_ms: effectiveDelay,
          ts_keep_orig_audio: keepOrig,
          ts_orig_volume: origVol,
          ts_audio_volume: commVol
        });
      }
      onToast(`تم تطبيق التزامن (${effectiveDelay >= 0 ? '+' : ''}${effectiveDelay}ms) بنجاح!`);
      onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleAutoSync = async () => {
    if (!selected) return;
    if (!videoUrl.trim() || !audioUrl.trim()) {
      onToast('أدخل رابط القناة الأجنبية ورابط القناة/الراديو العربي أولاً', 'err');
      return;
    }
    setAutoSyncing(true);
    setSyncResult(null);
    try {
      await api.updateChannel(selected.id, {
        ts_video_url: videoUrl,
        ts_audio_url: audioUrl,
        ts_match_title: matchTitle
      });
      const res = await api.autoSyncTimeShift(selected.id, {
        ts_video_url: videoUrl,
        ts_audio_url: audioUrl,
        autoApply: true,
        method: syncMethod
      });
      setSyncResult(res);
      if (res.success && res.calculatedDelayMs !== null) {
        setDelayMs(res.calculatedDelayMs);
        onToast(res.explanation);
        onRefresh();
      } else {
        onToast(res.explanation, 'err');
      }
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setAutoSyncing(false);
    }
  };

  const handleManualClockCalc = async () => {
    const parseClock = (s: string) => {
      const m = s.trim().match(/^(\d{1,3}):([0-5]\d)$/);
      return m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : null;
    };
    const v = parseClock(manualVidClock);
    const a = parseClock(manualAudClock);
    if (v === null || a === null) {
      onToast('أدخل التوقيت بصيغة دقيقة:ثانية مثل 64:18', 'err');
      return;
    }
    const diffMs = (a - v) * 1000;
    setDelayMs(diffMs);
    await handleSaveAndApply(true, diffMs);
  };

  const nudge = (deltaMs: number) => {
    setDelayMs((prev) => Math.max(-60000, Math.min(60000, prev + deltaMs)));
  };

  const isLive = selected?.runtime?.status === 'live' || selected?.runtime?.status === 'starting';

  return (
    <div className="space-y-6">
      {/* Dedicated Time-Shift Studio Header */}
      <div className="studio-glass rounded-2xl p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border-amber-500/40">
        <div>
          <h2 className="text-xl font-black text-white flex items-center gap-2">
            <Sliders className="h-5 w-5 text-amber-400" />
            قسم Time-Shift المستقل — دمج 4K + تعليق عربي بمزامنة تلقائية ذكية
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            يجمع بين <strong>بصمة صوت الملعب (Audio Cross-Correlation)</strong> + <strong>قراءة ساعة الماتش بـ 3x Zoom OCR</strong> + صور Full-HD واضحة قابلة للتكبير!
          </p>
        </div>

        <div className="flex items-center gap-2 w-full md:w-auto">
          <select
            value={selected?.id || ''}
            onChange={(e) => setSelectedId(e.target.value)}
            className="flex-1 md:w-64 rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-sm font-bold text-white"
          >
            {tsChannels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.resolution})
              </option>
            ))}
          </select>
          <button
            onClick={handleCreate4KSports}
            className="flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold px-3.5 py-2 text-xs transition shrink-0"
          >
            <Plus className="h-4 w-4" />
            قناة 4K جديدة
          </button>
        </div>
      </div>

      {!selected ? (
        <div className="studio-glass rounded-2xl p-10 text-center">
          <button
            onClick={handleCreate4KSports}
            className="rounded-xl bg-amber-500 px-5 py-2.5 text-sm font-bold text-slate-950"
          >
            إنشاء أول قناة Time-Shift
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          {/* Left 7 cols */}
          <div className="xl:col-span-7 space-y-5">
            {/* Sources */}
            <div className="studio-glass rounded-2xl p-5 space-y-3.5">
              <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                <Tv className="h-4 w-4 text-indigo-400" />
                روابط البث (الفيديو الأجنبي + التعليق العربي)
              </h3>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  رابط القناة الأجنبية 4K / FHD (مصدر الصورة)
                </label>
                <input
                  dir="ltr"
                  value={videoUrl}
                  onChange={(e) => setVideoUrl(e.target.value)}
                  placeholder="http://server.com/live/sky-4k.m3u8"
                  className="w-full rounded-xl bg-slate-950 border border-slate-800 focus:border-indigo-500 px-3.5 py-2.5 text-xs font-mono text-white outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  رابط التعليق العربي (قناة عربية تنقل نفس الماتش أو راديو عربي)
                </label>
                <input
                  dir="ltr"
                  value={audioUrl}
                  onChange={(e) => setAudioUrl(e.target.value)}
                  placeholder="http://server.com/live/bein-ar.m3u8  OR  https://radio.com/stream.mp3"
                  className="w-full rounded-xl bg-slate-950 border border-slate-800 focus:border-amber-500 px-3.5 py-2.5 text-xs font-mono text-white outline-none"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <input
                  value={matchTitle}
                  onChange={(e) => setMatchTitle(e.target.value)}
                  placeholder="اسم المباراة (EPG)"
                  className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
                />
                <select
                  value={resolution}
                  onChange={(e) => setResolution(e.target.value)}
                  disabled={streamCopyMode || abrEnabled}
                  className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs font-mono text-white disabled:opacity-40"
                >
                  <option value="original">نفس دقة المصدر الأصلية (4K/FHD Auto)</option>
                  <option value="3840x2160">4K UHD (3840x2160)</option>
                  <option value="1920x1080">Full HD (1920x1080)</option>
                  <option value="1280x720">HD (1280x720)</option>
                  <option value="854x480">SD (854x480)</option>
                </select>
                <select
                  value={bitrate}
                  onChange={(e) => setBitrate(e.target.value)}
                  disabled={streamCopyMode || abrEnabled}
                  className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs font-mono text-white disabled:opacity-40"
                >
                  <option value="crf18">تلقائي فائق النقاء (CRF 18 — شبه أصلي)</option>
                  <option value="20000k">20000k (4K أصلي)</option>
                  <option value="15000k">15000k (4K فائق)</option>
                  <option value="9000k">9000k (4K عالي)</option>
                  <option value="6500k">6500k (4K متوسط)</option>
                  <option value="4500k">4500k (Full HD)</option>
                  <option value="3000k">3000k (HD عالي)</option>
                  <option value="2000k">2000k (HD متوازن)</option>
                  <option value="1500k">1500k (توفير باقة)</option>
                  <option value="1000k">1000k (خفيف جداً)</option>
                </select>
                <select
                  value={cpuPreset}
                  onChange={(e) => setCpuPreset(e.target.value)}
                  disabled={streamCopyMode}
                  className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white disabled:opacity-40"
                >
                  <option value="cpu_ultrafast">CPU Ultrafast</option>
                  <option value="none">CPU Veryfast</option>
                  <option value="nvenc">NVIDIA NVENC (GPU)</option>
                </select>
              </div>

              {/* One-Click Stream Copy (Zero CPU) & Multi-Quality ABR Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const next = !streamCopyMode;
                    setStreamCopyMode(next);
                    if (next) setAbrEnabled(false);
                  }}
                  className={`rounded-xl p-3 text-right border transition text-xs ${
                    streamCopyMode
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <p className="font-black">⚡ وضع Stream Copy (صفر معالج)</p>
                  <p className="text-[11px] opacity-80 mt-0.5">
                    يخرج الفيديو بنفس الجودة والبيتريت الأصلي بدون Transcoding + تعليق عربي فقط!
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const next = !abrEnabled;
                    setAbrEnabled(next);
                    if (next) setStreamCopyMode(false);
                  }}
                  className={`rounded-xl p-3 text-right border transition text-xs ${
                    abrEnabled
                      ? 'bg-indigo-500/20 border-indigo-400 text-indigo-200'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <p className="font-black">📶 مالتي كوالتي من نفس اللينك (4K ABR)</p>
                  <p className="text-[11px] opacity-80 mt-0.5">
                    يخرج الأصلية 4K (باللوجو CRF 18 أو Stream Copy بدون لوجو) + 1080p + 720p + 480p من نفس رابط index.m3u8!
                  </p>
                </button>
              </div>
            </div>

            {/* DUAL-ENGINE AUTO-SYNC CARD */}
            <div className="studio-glass rounded-2xl p-5 space-y-4 border-indigo-500/40">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-black text-white flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-indigo-400" />
                    المزامنة التلقائية الذكية (Dual Auto-Sync Engine)
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    يفحص ساعة الماتش بـ 3x Zoom OCR + يطابق بصمة صوت الجمهور والصفارة (12 ثانية) أوتوماتيك!
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={syncMethod}
                    onChange={(e) => setSyncMethod(e.target.value as 'auto' | 'audio' | 'ocr')}
                    className="rounded-xl bg-slate-950 border border-slate-700 px-2.5 py-2 text-xs font-bold text-white"
                  >
                    <option value="auto">شامل (OCR + بصمة الصوت)</option>
                    <option value="audio">بصمة صوت الملعب (ممتاز للراديو)</option>
                    <option value="ocr">قراءة ساعة الماتش (OCR 3x)</option>
                  </select>
                  <button
                    onClick={handleAutoSync}
                    disabled={autoSyncing}
                    className="flex items-center gap-2 rounded-xl bg-gradient-to-l from-indigo-600 to-cyan-600 hover:from-indigo-500 hover:to-cyan-500 px-4 py-2 text-xs font-black text-white shadow-lg transition disabled:opacity-50"
                  >
                    <Camera className={`h-4 w-4 ${autoSyncing ? 'animate-spin' : ''}`} />
                    {autoSyncing ? 'جاري التحليل (12 ث)...' : 'ضبط تلقائي الآن'}
                  </button>
                </div>
              </div>

              {syncResult && (
                <div className="rounded-2xl bg-slate-950/90 border border-slate-800 p-4 space-y-4">
                  <div
                    className={`flex items-center gap-2 text-xs font-bold p-3 rounded-xl ${
                      syncResult.success
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>{syncResult.explanation}</span>
                  </div>

                  {/* Audio Fingerprint Analysis Strip */}
                  {syncResult.audioSync?.attempted && (
                    <div className="rounded-xl bg-slate-900/90 border border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2">
                        <AudioWaveform className="h-4 w-4 text-cyan-400" />
                        <span className="text-slate-300">{syncResult.audioSync.note}</span>
                      </div>
                      {syncResult.audioSync.delayMs !== null && (
                        <button
                          onClick={() => {
                            const d = syncResult.audioSync!.delayMs!;
                            setDelayMs(d);
                            handleSaveAndApply(true, d);
                          }}
                          className="rounded-lg bg-cyan-600 hover:bg-cyan-500 px-3 py-1 font-mono text-[11px] font-bold text-white"
                        >
                          تطبيق {syncResult.audioSync.delayMs >= 0 ? '+' : ''}
                          {syncResult.audioSync.delayMs}ms
                        </button>
                      )}
                    </div>
                  )}

                  {/* Full-HD Crisp Snapshots + Zoomed Scoreboard Loupe */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {[
                      { label: 'القناة الأجنبية (فيديو)', color: 'indigo', data: syncResult.videoStream },
                      { label: 'القناة العربية (تعليق)', color: 'amber', data: syncResult.audioStream }
                    ].map((side) => (
                      <div key={side.label} className="rounded-xl bg-slate-900/80 border border-slate-800 p-3 space-y-2.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className={`font-extrabold ${side.color === 'indigo' ? 'text-indigo-300' : 'text-amber-300'}`}>
                            {side.label}
                          </span>
                          <span className="font-mono font-black text-white bg-slate-800 px-2.5 py-0.5 rounded-lg">
                            {side.data.detectedClock || 'لم تُقرأ'}
                          </span>
                        </div>

                        {/* Zoomed Scoreboard Bar (Crystal Clear!) */}
                        {side.data.scoreboardCropUrl && (
                          <div className="space-y-1">
                            <span className="text-[10px] text-slate-400">تكبير شريط السكوربورد (اضغط للتكبير):</span>
                            <img
                              src={`${side.data.scoreboardCropUrl}?t=${Date.now()}`}
                              alt="Scoreboard Zoom"
                              onClick={() => setZoomedImg(side.data.scoreboardCropUrl)}
                              className="w-full h-14 object-contain bg-black rounded-lg border border-slate-700 cursor-zoom-in"
                            />
                          </div>
                        )}

                        {side.data.snapshotUrl ? (
                          <div className="relative group cursor-zoom-in" onClick={() => setZoomedImg(side.data.snapshotUrl)}>
                            <img
                              src={`${side.data.snapshotUrl}?t=${Date.now()}`}
                              alt={side.label}
                              className="w-full aspect-video object-contain bg-black rounded-lg border border-slate-800"
                            />
                            <div className="absolute bottom-2 left-2 rounded-lg bg-black/80 px-2 py-1 text-[10px] text-white flex items-center gap-1 opacity-80 group-hover:opacity-100">
                              <Maximize2 className="h-3 w-3" />
                              تكبير Full-HD
                            </div>
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-500 py-6 text-center">
                            {side.data.error || 'لا توجد صورة'}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Quick Clock Calculator */}
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80 text-xs">
                <Clock className="h-4 w-4 text-slate-400" />
                <span className="text-slate-400">حاسبة فورية بالدقيقة:</span>
                <input
                  dir="ltr"
                  value={manualVidClock}
                  onChange={(e) => setManualVidClock(e.target.value)}
                  placeholder="أجنبي 64:15"
                  className="w-28 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-white"
                />
                <input
                  dir="ltr"
                  value={manualAudClock}
                  onChange={(e) => setManualAudClock(e.target.value)}
                  placeholder="عربي 64:19"
                  className="w-28 rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1.5 font-mono text-white"
                />
                <button
                  onClick={handleManualClockCalc}
                  className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 font-bold text-white transition"
                >
                  احسب وطبق فوراً
                </button>
              </div>
            </div>

            {/* LIVE MANUAL NUDGE & AUDIO MIXER DECK */}
            <div className="studio-glass rounded-2xl p-5 space-y-5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Headphones className="h-4 w-4 text-emerald-400" />
                  التحكم اليدوي اللحظي ومكسر صوت الجمهور
                </h3>
                <div className="rounded-xl bg-slate-950 border border-amber-500/40 px-3 py-1 font-mono text-base font-black text-amber-400" dir="ltr">
                  {delayMs >= 0 ? `+${(delayMs / 1000).toFixed(2)}s` : `${(delayMs / 1000).toFixed(2)}s`}
                  <span className="text-[10px] text-slate-400 ml-1">({delayMs}ms)</span>
                </div>
              </div>

              <div className="grid grid-cols-4 sm:grid-cols-9 gap-1.5" dir="ltr">
                {[-5000, -2000, -1000, -250, 0, 250, 1000, 2000, 5000].map((val) => (
                  <button
                    key={val}
                    onClick={() => (val === 0 ? setDelayMs(0) : nudge(val))}
                    className={`rounded-lg py-2 text-xs font-mono font-bold transition ${
                      val === 0
                        ? 'bg-indigo-600/25 border border-indigo-500/40 text-indigo-300'
                        : val < 0
                        ? 'bg-slate-900 hover:bg-rose-950/60 border border-slate-800 text-rose-300'
                        : 'bg-slate-900 hover:bg-emerald-950/60 border border-slate-800 text-emerald-300'
                    }`}
                  >
                    {val === 0 ? '0s' : Math.abs(val) >= 1000 ? `${val > 0 ? '+' : ''}${val / 1000}s` : `${val > 0 ? '+' : ''}${val}ms`}
                  </button>
                ))}
              </div>

              <input
                type="range"
                min={-30000}
                max={30000}
                step={100}
                value={delayMs}
                onChange={(e) => setDelayMs(Number(e.target.value))}
                className="w-full accent-amber-500"
              />

              <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-4 space-y-3">
                <label className="flex items-center justify-between cursor-pointer">
                  <span className="text-xs font-bold text-white flex items-center gap-2">
                    <Volume2 className="h-4 w-4 text-emerald-400" />
                    دمج صوت الجمهور من القناة الأجنبية مع المعلق العربي
                  </span>
                  <input
                    type="checkbox"
                    checked={keepOrig}
                    onChange={(e) => setKeepOrig(e.target.checked)}
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                  <div className={keepOrig ? '' : 'opacity-40 pointer-events-none'}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-300">صوت الملعب (الأجنبية)</span>
                      <span className="font-mono text-indigo-300">{Math.round(origVol * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={origVol}
                      onChange={(e) => setOrigVol(Number(e.target.value))}
                      className="w-full accent-indigo-500"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-300">صوت المعلق العربي</span>
                      <span className="font-mono text-emerald-300">{Math.round(commVol * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={2.5}
                      step={0.05}
                      value={commVol}
                      onChange={(e) => setCommVol(Number(e.target.value))}
                      className="w-full accent-emerald-500"
                    />
                  </div>
                </div>
              </div>

              <button
                onClick={() => handleSaveAndApply(true)}
                disabled={saving}
                className="w-full flex items-center justify-center gap-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black py-3 text-sm transition disabled:opacity-50"
              >
                <Save className="h-4 w-4" />
                {saving ? 'جاري التطبيق...' : 'حفظ وتطبيق التزامن على البث المباشر'}
              </button>
            </div>

            {/* DIRECT LOGO & OVERLAY CONTROL RIGHT INSIDE TIME-SHIFT */}
            <div className="studio-glass rounded-2xl p-5 space-y-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-white">لوجو قناة الـ Time-Shift والتغطية التلقائية</h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={autoCovering}
                    onClick={async () => {
                      if (!selected || !videoUrl.trim()) {
                        onToast('أدخل رابط القناة الأجنبية أولاً', 'err');
                        return;
                      }
                      setAutoCovering(true);
                      try {
                        const r = await api.autoCoverLogo(selected.id, videoUrl.trim());
                        setStreamCopyMode(false);
                        onToast(r.message);
                        onRefresh();
                      } catch (err) {
                        onToast((err as Error).message, 'err');
                      } finally {
                        setAutoCovering(false);
                      }
                    }}
                    className="rounded-xl bg-gradient-to-l from-amber-500 to-rose-500 hover:from-amber-400 hover:to-rose-400 px-3 py-1.5 font-black text-slate-950 transition disabled:opacity-50"
                  >
                    {autoCovering ? 'جاري كشف اللوجو...' : '🎯 غطّي لوجو القناة تلقائياً'}
                  </button>
                  <label className="cursor-pointer rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3.5 py-1.5 font-bold text-white transition">
                    رفع لوجو PNG
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f || !selected) return;
                        await api.uploadLogo(selected.id, f);
                        if (streamCopyMode) {
                          setStreamCopyMode(false);
                          setResolution('original');
                          setBitrate('crf18');
                          await api.updateChannel(selected.id, {
                            video_codec: 'h264',
                            quality_preset: 'balanced',
                            resolution: 'original',
                            video_bitrate: 'crf18'
                          });
                        }
                        if (isLive) await api.restartChannel(selected.id);
                        onToast('تم رفع اللوجو وتفعيله على بث الـ Time-Shift!');
                        onRefresh();
                      }}
                    />
                  </label>
                </div>
              </div>
              <label className="flex items-center justify-between rounded-lg bg-slate-950/70 border border-slate-800 px-3 py-2 cursor-pointer">
                <span className="text-slate-300 font-bold">اكتشاف وتغطية لوجو القناة الأجنبية تلقائياً عند الضغط على "حفظ وتطبيق"</span>
                <input
                  type="checkbox"
                  checked={autoCoverOnSave}
                  onChange={(e) => setAutoCoverOnSave(e.target.checked)}
                  className="accent-amber-500"
                />
              </label>

              {/* Quick Pick Official 3D XSPORT 1..4 Logos */}
              <div className="space-y-1.5">
                <span className="text-slate-400">اختيار سريع من لوجوهات السيرفر الرسمية (3D PNG):</span>
                <div className="grid grid-cols-4 gap-2">
                  {[1, 2, 3, 4].map((num) => {
                    const p = `/uploads/logos/xsport-${num}.png`;
                    return (
                      <button
                        key={num}
                        type="button"
                        onClick={async () => {
                          if (!selected) return;
                          setStreamCopyMode(false);
                          setResolution('original');
                          setBitrate('crf18');
                          await api.updateChannel(selected.id, {
                            logo_path: p,
                            logo_opacity: 1.0,
                            video_codec: 'h264',
                            quality_preset: 'balanced',
                            resolution: 'original',
                            video_bitrate: 'crf18'
                          });
                          if (isLive) await api.restartChannel(selected.id);
                          onToast(`تم تفعيل لوجو XSPORT ${num} الرسمي!`);
                          onRefresh();
                        }}
                        className={`rounded-xl p-1.5 bg-slate-950 border transition ${
                          selected.logo_path === p ? 'border-red-500 ring-1 ring-red-500' : 'border-slate-800 hover:border-slate-600'
                        }`}
                      >
                        <img src={p} alt={`XSPORT ${num}`} className="h-7 w-full object-contain" />
                      </button>
                    );
                  })}
                </div>
              </div>
              {streamCopyMode && (
                <div className="rounded-lg bg-amber-950/50 border border-amber-500/40 p-2 text-[11px] text-amber-300">
                  ⚠️ ملاحظة: وضع <strong>Stream Copy</strong> ينسخ الفيديو بدون تعديل؛ لإظهار اللوجو على البث أوقف Stream Copy واضغط حفظ وتطبيق.
                </div>
              )}
              <div className="grid grid-cols-4 gap-1.5">
                {(['top-right', 'top-left', 'bottom-right', 'bottom-left'] as const).map((pos) => (
                  <button
                    key={pos}
                    onClick={async () => {
                      await api.updateChannel(selected.id, {
                        logo_position: pos,
                        logo_x: -1,
                        logo_y: -1,
                        delogo_w: 0,
                        delogo_h: 0
                      });
                      if (isLive) await api.restartChannel(selected.id);
                      onToast(`تم نقل اللوجو إلى ${pos}`);
                      onRefresh();
                    }}
                    className={`rounded-lg py-1.5 font-mono text-[10px] border ${
                      selected.logo_position === pos
                        ? 'bg-indigo-600 text-white border-indigo-400'
                        : 'bg-slate-950 text-slate-400 border-slate-800'
                    }`}
                  >
                    {pos}
                  </button>
                ))}
              </div>

              {/* 1-Click Fine Nudge & Eraser Expand Bar (for instant millimeter precision on any channel) */}
              <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-2.5 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-slate-300">تحريك وتوسيع دقيق بضغطة واحدة (مباشر على البث):</span>
                  <span className="font-mono text-amber-300">
                    X:{selected.logo_x >= 0 ? `${selected.logo_x}%` : 'تلقائي'} | Y:{selected.logo_y >= 0 ? `${selected.logo_y}%` : 'تلقائي'} | مسح:{selected.delogo_w ? `${selected.delogo_w}%` : 'تلقائي'}
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                  {[
                    { label: '⬅️ شمال', dx: -1.2, dy: 0, dw: 0, ds: 0 },
                    { label: 'يمين ➡️', dx: 1.2, dy: 0, dw: 0, ds: 0 },
                    { label: '⬆️ فوق', dx: 0, dy: -0.8, dw: 0, ds: 0 },
                    { label: '⬇️ تحت', dx: 0, dy: 0.8, dw: 0, ds: 0 },
                    { label: '↔️ توسيع المسح', dx: -1.0, dy: 0, dw: 2.2, ds: 16 },
                    { label: '➕ تكبير اللوجو', dx: -0.6, dy: -0.2, dw: 1.2, ds: 20 }
                  ].map((b) => (
                    <button
                      key={b.label}
                      type="button"
                      onClick={async () => {
                        const baseX = selected.logo_x >= 0 ? selected.logo_x : 73;
                        const baseY = selected.logo_y >= 0 ? selected.logo_y : 2.5;
                        const baseScale = selected.logo_scale || 280;
                        const baseDx = (selected.delogo_w ?? 0) > 0 ? (selected.delogo_x ?? baseX) : baseX;
                        const baseDy = (selected.delogo_h ?? 0) > 0 ? (selected.delogo_y ?? baseY + 0.8) : baseY + 0.8;
                        const baseDw = (selected.delogo_w ?? 0) > 0 ? (selected.delogo_w ?? 22) : 22;
                        const baseDh = (selected.delogo_h ?? 0) > 0 ? (selected.delogo_h ?? 9) : 9;

                        const nextX = Number(Math.max(0.5, Math.min(94, baseX + b.dx)).toFixed(2));
                        const nextY = Number(Math.max(0.5, Math.min(88, baseY + b.dy)).toFixed(2));
                        const nextScale = Math.max(80, Math.min(440, baseScale + b.ds));
                        const nextDx = Number(Math.max(0.5, Math.min(94, baseDx + b.dx)).toFixed(2));
                        const nextDy = Number(Math.max(0.5, Math.min(88, baseDy + b.dy)).toFixed(2));
                        const nextDw = Number(Math.max(8, Math.min(98 - nextDx, baseDw + b.dw)).toFixed(2));

                        await api.updateChannel(selected.id, {
                          logo_x: nextX,
                          logo_y: nextY,
                          logo_scale: nextScale,
                          delogo_x: nextDx,
                          delogo_y: nextDy,
                          delogo_w: nextDw,
                          delogo_h: baseDh
                        });
                        if (isLive) await api.restartChannel(selected.id);
                        onRefresh();
                      }}
                      className="rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 py-1.5 text-[11px] font-bold text-slate-200 transition"
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="text-slate-400">حجم اللوجو: {selected.logo_scale}px</span>
                  <input
                    type="range"
                    min={80}
                    max={440}
                    key={`scale-${selected.logo_scale}`}
                    defaultValue={selected.logo_scale || 260}
                    onMouseUp={async (e) => {
                      await api.updateChannel(selected.id, { logo_scale: Number((e.target as HTMLInputElement).value) });
                      if (isLive) await api.restartChannel(selected.id);
                      onRefresh();
                    }}
                    className="w-full accent-indigo-500 mt-1"
                  />
                </div>
                <div>
                  <span className="text-slate-400">الشفافية: {Math.round((selected.logo_opacity ?? 1) * 100)}%</span>
                  <input
                    type="range"
                    min={0.2}
                    max={1}
                    step={0.05}
                    key={`op-${selected.logo_opacity}`}
                    defaultValue={selected.logo_opacity ?? 1}
                    onMouseUp={async (e) => {
                      await api.updateChannel(selected.id, { logo_opacity: Number((e.target as HTMLInputElement).value) });
                      if (isLive) await api.restartChannel(selected.id);
                      onRefresh();
                    }}
                    className="w-full accent-indigo-500 mt-1"
                  />
                </div>
              </div>

              {/* WORLD-CLASS NEWS TICKER CONTROL */}
              <div className="pt-3 border-t border-slate-800 space-y-2.5">
                <label className="flex items-center justify-between cursor-pointer font-extrabold text-white">
                  <span>📰 الشريط الإخباري العالمي المتحرك أسفل الشاشة</span>
                  <input
                    type="checkbox"
                    checked={tickerEnabled}
                    onChange={(e) => setTickerEnabled(e.target.checked)}
                    className="h-4 w-4 accent-red-500"
                  />
                </label>

                {tickerEnabled && (
                  <div className="space-y-2">
                    <input
                      value={tickerText}
                      onChange={(e) => setTickerText(e.target.value)}
                      placeholder="اكتب الجملة اللي عايزها تتحرك أسفل الشاشة..."
                      className="w-full rounded-xl bg-slate-950 border border-slate-800 focus:border-red-500 px-3 py-2 text-xs text-white outline-none"
                    />
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-slate-400">ثيم الشريط:</span>
                      {[
                        ['#0B101D', 'كحلي عالمي'],
                        ['#7F1D1D', 'أحمر إخباري'],
                        ['#1E1B4B', 'أزرق الأبطال']
                      ].map(([col, label]) => (
                        <button
                          key={col}
                          type="button"
                          onClick={() => setTickerBg(col)}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-bold border ${
                            tickerBg === col ? 'border-white text-white' : 'border-slate-700 text-slate-300'
                          }`}
                          style={{ backgroundColor: col }}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right 5 cols: Live Monitor */}
          <div className="xl:col-span-5">
            <div className="studio-glass rounded-2xl p-4 space-y-4 sticky top-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Radio className={`h-4 w-4 ${isLive ? 'text-red-500 animate-pulse' : 'text-slate-500'}`} />
                  شاشة مراقبة البث المدمج مباشرة
                </span>
                <div className="flex items-center gap-2">
                  {selected.logo_path && (
                    <button
                      type="button"
                      onClick={() => setEditLogoOnPreview((v) => !v)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold border transition ${
                        editLogoOnPreview
                          ? 'bg-amber-500 text-slate-950 border-amber-300'
                          : 'bg-slate-900 hover:bg-slate-800 text-amber-300 border-amber-500/40'
                      }`}
                    >
                      {editLogoOnPreview ? '✓ إغلاق التحريك' : '🖱️ سحب اللوجو بالماوس'}
                    </button>
                  )}
                  <span className="text-xs font-mono text-slate-400">{resolution}</span>
                </div>
              </div>

              <div ref={previewBoxRef} className="relative select-none">
                <HlsPlayer
                  src={`/live/${selected.slug}/index.m3u8`}
                  isLive={isLive}
                  channelName={selected.name}
                  resolution={resolution}
                />

                {editLogoOnPreview && selected.logo_path && (
                  <div className="absolute inset-0 z-30 pointer-events-auto touch-none">
                    <div
                      onPointerDown={(e) => startLogoDrag('move', e)}
                      style={{
                        left: `${dragX}%`,
                        top: `${dragY}%`,
                        width: `${dragWPct}%`
                      }}
                      className="absolute cursor-move touch-none border-2 border-dashed border-amber-400 bg-black/25 rounded shadow-lg"
                      title="اسحب اللوجو بالماوس فوق لوجو القناة الأجنبية"
                    >
                      <img
                        src={selected.logo_path}
                        alt="logo-drag"
                        draggable={false}
                        className="w-full h-auto block pointer-events-none"
                      />
                      <div
                        onPointerDown={(e) => startLogoDrag('resize', e)}
                        className="absolute -bottom-2.5 -right-2.5 h-5 w-5 rounded-full bg-amber-400 border-2 border-slate-950 cursor-nwse-resize shadow-md"
                        title="اسحب لتكبير أو تصغير اللوجو"
                      />
                    </div>
                  </div>
                )}
              </div>

              {editLogoOnPreview && selected.logo_path && (
                <div className="rounded-xl bg-amber-950/40 border border-amber-500/40 p-3 space-y-2.5 text-[11px]">
                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1">
                      <span className="text-amber-200 font-mono block">X (يمين/شمال): {dragX}%</span>
                      <input
                        type="range"
                        min={0}
                        max={95}
                        step={0.5}
                        value={dragX}
                        onChange={(e) => setDragX(Number(e.target.value))}
                        className="w-full accent-amber-400"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-amber-200 font-mono block">Y (فوق/تحت): {dragY}%</span>
                      <input
                        type="range"
                        min={0}
                        max={90}
                        step={0.5}
                        value={dragY}
                        onChange={(e) => setDragY(Number(e.target.value))}
                        className="w-full accent-amber-400"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-amber-200 font-mono block">الحجم: {dragWPct}%</span>
                      <input
                        type="range"
                        min={5}
                        max={35}
                        step={0.5}
                        value={dragWPct}
                        onChange={(e) => setDragWPct(Number(e.target.value))}
                        className="w-full accent-amber-400"
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const newScale = Math.max(60, Math.min(450, Math.round((dragWPct / 100) * 1280)));
                      await api.updateChannel(selected.id, {
                        logo_x: dragX,
                        logo_y: dragY,
                        logo_scale: newScale,
                        logo_opacity: 1.0
                      });
                      if (isLive) await api.restartChannel(selected.id);
                      onToast(`تم تثبيت اللوجو على X:${dragX}% Y:${dragY}%!`);
                      setEditLogoOnPreview(false);
                      onRefresh();
                    }}
                    className="w-full rounded-lg bg-amber-500 hover:bg-amber-400 py-1.5 font-extrabold text-slate-950 transition"
                  >
                    ✅ تطبيق مكان وحجم اللوجو على البث
                  </button>
                </div>
              )}

              {/* OUTPUT STREAM LINKS (HLS + MPEG-TS) */}
              <div className="rounded-xl bg-slate-950/90 border border-indigo-500/30 p-3 space-y-2 text-xs">
                <p className="font-extrabold text-indigo-300">📡 روابط الخرج (OUTPUT) الجاهزة لـ IPTV / VLC:</p>
                <div className="flex items-center gap-2 rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5">
                  <span className="font-mono font-bold text-indigo-400 shrink-0">HLS</span>
                  <code className="flex-1 font-mono text-[11px] text-slate-200 truncate" dir="ltr">
                    {window.location.origin}/live/{selected.slug}/index.m3u8
                  </code>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(`${window.location.origin}/live/${selected.slug}/index.m3u8`);
                      setCopiedKey('hls');
                      onToast('تم نسخ رابط HLS Output!');
                      setTimeout(() => setCopiedKey(''), 1600);
                    }}
                    className="text-slate-300 hover:text-white shrink-0"
                  >
                    {copiedKey === 'hls' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
                <div className="flex items-center gap-2 rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5">
                  <span className="font-mono font-bold text-emerald-400 shrink-0">TS</span>
                  <code className="flex-1 font-mono text-[11px] text-slate-200 truncate" dir="ltr">
                    {window.location.origin}/live/{selected.slug}.ts
                  </code>
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(`${window.location.origin}/live/${selected.slug}.ts`);
                      setCopiedKey('ts');
                      onToast('تم نسخ رابط MPEG-TS Output!');
                      setTimeout(() => setCopiedKey(''), 1600);
                    }}
                    className="text-slate-300 hover:text-white shrink-0"
                  >
                    {copiedKey === 'ts' ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
                {abrEnabled && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[10px] text-slate-400">روابط تثبيت جودة معينة:</span>
                    {[
                      { key: 'src', label: 'الأصلية 4K (Source)', file: 'vsource_prog.m3u8' },
                      { key: '1080', label: '1080p FHD', file: 'v1080p_prog.m3u8' },
                      { key: '720', label: '720p HD', file: 'v720p_prog.m3u8' },
                      { key: '480', label: '480p SD', file: 'v480p_prog.m3u8' }
                    ].map((q) => (
                      <button
                        key={q.key}
                        onClick={() => {
                          navigator.clipboard.writeText(`${window.location.origin}/live/${selected.slug}/${q.file}`);
                          setCopiedKey(q.key);
                          onToast(`تم نسخ رابط جودة ${q.label}!`);
                          setTimeout(() => setCopiedKey(''), 1600);
                        }}
                        className="rounded-md bg-indigo-950/80 hover:bg-indigo-700 border border-indigo-500/40 px-2 py-0.5 text-[10px] font-bold text-indigo-200 transition"
                      >
                        {copiedKey === q.key ? '✓ تم النسخ' : q.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2">
                {!isLive ? (
                  <button
                    onClick={async () => {
                      await handleSaveAndApply(false);
                      await api.startChannel(selected.id);
                      onToast('تم تشغيل البث المدمج بنجاح!');
                      onRefresh();
                    }}
                    className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 py-2.5 text-sm font-bold text-white"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    تشغيل البث المدمج
                  </button>
                ) : (
                  <>
                    <button
                      onClick={async () => {
                        await api.stopChannel(selected.id);
                        onToast('تم إيقاف البث');
                        onRefresh();
                      }}
                      className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-red-600 hover:bg-red-500 py-2.5 text-sm font-bold text-white"
                    >
                      <Square className="h-4 w-4 fill-current" />
                      إيقاف البث
                    </button>
                    <button
                      onClick={async () => {
                        await handleSaveAndApply(false);
                        await api.restartChannel(selected.id);
                        onToast(`تمت إعادة التشغيل بنفس الفارق الزمني (${delayMs >= 0 ? '+' : ''}${delayMs}ms)!`);
                        onRefresh();
                      }}
                      className="flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2.5 text-xs font-bold text-white"
                      title="إعادة تشغيل بنفس الفارق الزمني"
                    >
                      <RefreshCw className="h-4 w-4" />
                      ريستارت
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Crisp Image Zoom Lightbox */}
      {zoomedImg && (
        <div
          onClick={() => setZoomedImg(null)}
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-md flex items-center justify-center p-4 cursor-zoom-out"
        >
          <button
            onClick={() => setZoomedImg(null)}
            className="absolute top-5 right-5 rounded-full bg-white/10 hover:bg-white/20 p-2 text-white"
          >
            <X className="h-6 w-6" />
          </button>
          <img
            src={zoomedImg}
            alt="Zoomed Full-HD"
            className="max-w-[95vw] max-h-[90vh] object-contain rounded-xl border border-slate-700 shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};
