import React, { useEffect, useRef, useState } from 'react';
import {
  Clock,
  Copy,
  Image as ImageIcon,
  Layers,
  Package,
  Plus,
  Save,
  Shield,
  Trash2,
  Tv,
  Type,
  Upload
} from 'lucide-react';
import { api } from '../api';
import type { Channel, ChannelPackage, LogoPosition, OverlayTemplate } from '../types';

interface Props {
  channels: Channel[];
  packages: ChannelPackage[];
  overlays: OverlayTemplate[];
  onRefresh: () => void;
  onToast: (msg: string, type?: 'ok' | 'err') => void;
}

export const ChannelsBrandingView: React.FC<Props> = ({
  channels,
  packages,
  overlays,
  onRefresh,
  onToast
}) => {
  const [selectedId, setSelectedId] = useState<string>(channels[0]?.id || '');
  const selected = channels.find((c) => c.id === selectedId) || channels[0] || null;
  const [form, setForm] = useState<Partial<Channel>>({});
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [newPkgName, setNewPkgName] = useState('');
  const [newTplName, setNewTplName] = useState('');
  const [draggingLogo, setDraggingLogo] = useState(false);
  const [resizingLogo, setResizingLogo] = useState<{ startX: number; startScale: number } | null>(null);
  const canvasRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (selected) setForm({ ...selected });
  }, [selected?.id]);

  const applyPreset = (preset: Channel['quality_preset']) => {
    const map: Record<string, Partial<Channel>> = {
      ultra_low_cpu: { resolution: '1280x720', fps: 25, video_bitrate: '2000k', hw_accel: 'cpu_ultrafast', quality_preset: 'ultra_low_cpu' },
      low_bandwidth: { resolution: '854x480', fps: 25, video_bitrate: '1200k', hw_accel: 'cpu_ultrafast', quality_preset: 'low_bandwidth' },
      balanced: { resolution: '1280x720', fps: 25, video_bitrate: '3000k', hw_accel: 'none', quality_preset: 'balanced' },
      high_quality: { resolution: '1920x1080', fps: 30, video_bitrate: '5000k', hw_accel: 'none', quality_preset: 'high_quality' },
      gpu_optimized: { resolution: '1920x1080', fps: 30, video_bitrate: '5500k', hw_accel: 'nvenc', quality_preset: 'gpu_optimized' },
      stream_copy: { is_saved_channel: 1, quality_preset: 'stream_copy' }
    };
    setForm((f) => ({ ...f, ...(map[preset] || {}) }));
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resizingLogo) {
      const delta = e.clientX - resizingLogo.startX;
      const nextScale = Math.max(50, Math.min(380, Math.round(resizingLogo.startScale + delta * 1.6)));
      setForm((f) => ({ ...f, logo_scale: nextScale }));
      return;
    }
    if (!draggingLogo || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const xPct = Math.max(2, Math.min(86, Math.round(((e.clientX - rect.left) / rect.width) * 100)));
    const yPct = Math.max(2, Math.min(82, Math.round(((e.clientY - rect.top) / rect.height) * 100)));
    setForm((f) => ({ ...f, logo_x: xPct, logo_y: yPct }));
  };

  const handleCreateChannel = async () => {
    try {
      const ch = await api.createChannel({
        name: `XIPTV Channel ${channels.length + 1}`,
        mode: 'playout',
        channel_type: 'movies',
        package_id: packages[0]?.id || '',
        category: packages[0]?.name || 'XIPTV CINEMA',
        resolution: '1920x1080',
        fps: 25,
        video_bitrate: '3500k',
        hw_accel: 'cpu_ultrafast'
      });
      onToast('تم إنشاء القناة الجديدة بنجاح!');
      await onRefresh();
      setSelectedId(ch.id);
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const handleSave = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      await api.updateChannel(selected.id, form);
      onToast('تم حفظ إعدادات القناة والتصميم والتايمر بنجاح!');
      onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTemplate = async () => {
    if (!newTplName.trim()) return;
    try {
      await api.saveOverlay(newTplName.trim(), {
        logo_position: form.logo_position,
        logo_x: form.logo_x,
        logo_y: form.logo_y,
        logo_scale: form.logo_scale,
        logo_opacity: form.logo_opacity,
        ticker_enabled: form.ticker_enabled,
        ticker_bg_color: form.ticker_bg_color,
        ticker_text_color: form.ticker_text_color,
        overlay_show_live: form.overlay_show_live,
        overlay_show_now: form.overlay_show_now,
        timer_enabled: form.timer_enabled,
        timer_mode: form.timer_mode,
        timer_style: form.timer_style,
        timer_position: form.timer_position,
        timer_bg_color: form.timer_bg_color,
        timer_text_color: form.timer_text_color
      });
      setNewTplName('');
      onToast('تم حفظ قالب الـ Overlay بنجاح!');
      onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const logoStyle = (): React.CSSProperties => {
    if ((form.logo_x ?? -1) >= 0 && (form.logo_y ?? -1) >= 0) {
      return {
        position: 'absolute',
        left: `${form.logo_x}%`,
        top: `${form.logo_y}%`,
        width: `${Math.round((form.logo_scale || 140) * 0.65)}px`,
        opacity: form.logo_opacity ?? 0.9
      };
    }
    const m = `${Math.round((form.logo_margin ?? 24) * 0.5)}px`;
    const pos = form.logo_position || 'top-right';
    return {
      position: 'absolute',
      top: pos.startsWith('top') ? m : undefined,
      bottom: pos.startsWith('bottom') ? (form.ticker_enabled ? '46px' : m) : undefined,
      left: pos.endsWith('left') ? m : undefined,
      right: pos.endsWith('right') ? m : undefined,
      width: `${Math.round((form.logo_scale || 140) * 0.65)}px`,
      opacity: form.logo_opacity ?? 0.9
    };
  };

  return (
    <div className="space-y-6">
      {/* Packages Strip */}
      <div className="studio-glass rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-white flex items-center gap-2">
            <Package className="h-4 w-4 text-indigo-400" />
            الباقات (Packages) — تصدير M3U مستقل لكل باقة
          </h3>
          <div className="flex items-center gap-2">
            <input
              value={newPkgName}
              onChange={(e) => setNewPkgName(e.target.value)}
              placeholder="اسم باقة جديدة..."
              className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-1.5 text-xs text-white"
            />
            <button
              onClick={async () => {
                if (!newPkgName.trim()) return;
                await api.createPackage({ name: newPkgName.trim(), description: '', color: '#6366F1' });
                setNewPkgName('');
                onToast('تمت إضافة الباقة!');
                onRefresh();
              }}
              className="rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-bold text-white"
            >
              + باقة
            </button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {packages.map((p) => (
            <div
              key={p.id}
              className="flex items-center gap-2 rounded-xl bg-slate-950/80 border border-slate-800 px-3 py-1.5 text-xs"
            >
              <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: p.color }} />
              <span className="font-bold text-white">{p.name}</span>
              <span className="text-slate-400 font-mono">({p.channelCount || 0})</span>
              <button
                onClick={() => {
                  navigator.clipboard.writeText(`${window.location.origin}/packages/${p.slug}/playlist.m3u`);
                  onToast(`تم نسخ رابط M3U لباقة ${p.name}`);
                }}
                className="text-indigo-400 hover:text-indigo-300"
                title="نسخ M3U للباقة"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Channels List (3 cols) */}
        <div className="xl:col-span-3 space-y-3">
          <button
            onClick={handleCreateChannel}
            className="w-full flex items-center justify-center gap-2 rounded-2xl bg-indigo-600 hover:bg-indigo-500 py-3 text-sm font-extrabold text-white transition"
          >
            <Plus className="h-4 w-4" />
            إنشاء قناة مخصصة جديدة
          </button>

          <div className="space-y-2">
            {channels.map((ch) => (
              <div
                key={ch.id}
                onClick={() => setSelectedId(ch.id)}
                className={`cursor-pointer rounded-2xl p-3 border transition flex items-center justify-between gap-2 ${
                  selected?.id === ch.id
                    ? 'bg-indigo-600/15 border-indigo-500/60'
                    : 'bg-slate-900/70 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="min-w-0">
                  <p className="font-bold text-sm text-white truncate">{ch.name}</p>
                  <p className="text-[11px] text-slate-400 font-mono">
                    {ch.channel_type} • {ch.resolution}
                  </p>
                </div>
                <button
                  onClick={async (e) => {
                    e.stopPropagation();
                    if (!confirm('حذف القناة؟')) return;
                    await api.deleteChannel(ch.id);
                    onRefresh();
                  }}
                  className="p-1.5 text-slate-500 hover:text-red-400"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* Main Studio Editor (9 cols) */}
        {selected && (
          <div className="xl:col-span-9 space-y-5">
            {/* Interactive 16:9 Drag & Drop Overlay + Timer Preview */}
            <div className="studio-glass rounded-2xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Layers className="h-4 w-4 text-indigo-400" />
                  محرر اللوجو والـ Overlay والتايمر (اسحب اللوجو بالماوس لتغيير مكانه!)
                </h3>
                <div className="flex items-center gap-2">
                  <select
                    defaultValue=""
                    onChange={(e) => {
                      const tpl = overlays.find((o) => o.id === e.target.value);
                      if (!tpl) return;
                      try {
                        setForm((f) => ({ ...f, ...JSON.parse(tpl.config_json) }));
                        onToast(`تم تطبيق قالب "${tpl.name}"`);
                      } catch {
                        // ignore
                      }
                    }}
                    className="rounded-lg bg-slate-950 border border-slate-800 px-2.5 py-1 text-xs text-slate-300"
                  >
                    <option value="">تطبيق قالب Overlay...</option>
                    {overlays.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                  <input
                    value={newTplName}
                    onChange={(e) => setNewTplName(e.target.value)}
                    placeholder="حفظ كقالب..."
                    className="w-28 rounded-lg bg-slate-950 border border-slate-800 px-2 py-1 text-xs text-white"
                  />
                  <button
                    onClick={handleSaveTemplate}
                    className="rounded-lg bg-indigo-600 px-2.5 py-1 text-xs font-bold text-white"
                  >
                    حفظ قالب
                  </button>
                </div>
              </div>

              <div
                ref={canvasRef}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={() => {
                  setDraggingLogo(false);
                  setResizingLogo(null);
                }}
                onPointerLeave={() => {
                  setDraggingLogo(false);
                  setResizingLogo(null);
                }}
                className="relative aspect-video w-full overflow-hidden rounded-2xl border border-slate-700 bg-gradient-to-br from-slate-900 via-[#0c1222] to-indigo-950/60 select-none"
              >
                <div className="absolute inset-4 border border-dashed border-white/10 rounded-lg pointer-events-none" />

                {/* LIVE Badge */}
                {Boolean(form.overlay_show_live) && (
                  <div className="absolute top-4 left-4 rounded-md bg-red-600 px-2.5 py-1 text-xs font-black text-white shadow-lg flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
                    LIVE
                  </div>
                )}

                {/* Now / Next Info Pill */}
                {Boolean(form.overlay_show_now) && (
                  <div className="absolute top-4 left-24 rounded-md bg-black/65 backdrop-blur px-3 py-1 text-xs text-slate-200 border border-white/10">
                    الآن: <span className="font-bold text-white">فيلم السهرة الحصري</span>
                  </div>
                )}

                {/* Draggable + Resizable Channel Logo */}
                {form.logo_path && (
                  <div
                    style={logoStyle()}
                    onPointerDown={() => setDraggingLogo(true)}
                    className="group cursor-move ring-2 ring-indigo-400/50 hover:ring-amber-400 rounded p-0.5"
                    title="اسحب لنقل اللوجو — اسحب الزاوية للتكبير والتصغير"
                  >
                    <img src={form.logo_path} alt="Logo" draggable={false} className="w-full h-auto block drop-shadow-2xl" />
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        setResizingLogo({ startX: e.clientX, startScale: form.logo_scale || 140 });
                      }}
                      className="absolute -bottom-2 -right-2 h-4 w-4 rounded-full bg-amber-400 border-2 border-slate-950 cursor-nwse-resize shadow-lg"
                      title="اسحب للتكبير/التصغير"
                    />
                  </div>
                )}

                {/* Advanced Timer Preview */}
                {Boolean(form.timer_enabled) && (
                  <div
                    className="absolute px-3.5 py-2 rounded-xl border border-white/15 shadow-xl flex items-center gap-2 font-mono text-xs font-black"
                    style={{
                      backgroundColor: form.timer_bg_color || '#0F172A',
                      color: form.timer_text_color || '#F59E0B',
                      bottom: form.ticker_enabled ? '52px' : '16px',
                      left: form.timer_position?.endsWith('right') ? undefined : '16px',
                      right: form.timer_position?.endsWith('right') ? '16px' : undefined
                    }}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    <span>{form.timer_label || 'المتبقي'}: 01:14:22</span>
                  </div>
                )}

                {/* Ticker Preview */}
                {Boolean(form.ticker_enabled) && (
                  <div
                    className="absolute bottom-0 left-0 right-0 h-10 flex items-center overflow-hidden border-t border-white/15"
                    style={{
                      backgroundColor: form.ticker_bg_color || '#0F172A',
                      color: form.ticker_text_color || '#FFFFFF'
                    }}
                  >
                    <div className="bg-red-600 text-white text-[11px] font-black px-3 h-full flex items-center shrink-0">
                      XIPTV
                    </div>
                    <div className="flex-1 overflow-hidden px-3">
                      <span className="animate-marquee-rtl text-sm font-bold">
                        {form.ticker_text || 'مرحباً بكم في XIPTV STUDIO'}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Settings Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Channel, Package, Quality Presets & Hardware Engine */}
              <div className="studio-glass rounded-2xl p-5 space-y-3.5">
                <h4 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <Tv className="h-4 w-4 text-indigo-400" />
                  إعدادات القناة والجودة ومحرك المعالجة
                </h4>

                {/* Quick Quality Presets */}
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['ultra_low_cpu', 'Ultra Low CPU'],
                      ['low_bandwidth', 'Low BW'],
                      ['balanced', 'Balanced'],
                      ['high_quality', '1080p HQ'],
                      ['gpu_optimized', 'GPU NVENC'],
                      ['stream_copy', 'Stream Copy']
                    ] as [Channel['quality_preset'], string][]
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => applyPreset(key)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold border transition ${
                        form.quality_preset === key
                          ? 'bg-indigo-600 text-white border-indigo-400'
                          : 'bg-slate-950 text-slate-400 border-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="text-slate-400">اسم القناة</label>
                    <input
                      value={form.name || ''}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="text-slate-400">الباقة (Package)</label>
                    <select
                      value={form.package_id || ''}
                      onChange={(e) => setForm({ ...form, package_id: e.target.value })}
                      className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
                    >
                      <option value="">بدون باقة</option>
                      {packages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-400">نوع القناة</label>
                    <select
                      value={form.channel_type || 'movies'}
                      onChange={(e) => setForm({ ...form, channel_type: e.target.value as Channel['channel_type'] })}
                      className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
                    >
                      <option value="movies">Movies Channel</option>
                      <option value="series">Series Channel</option>
                      <option value="kids">Kids Channel</option>
                      <option value="documentary">Documentary</option>
                      <option value="music">Music Channel</option>
                      <option value="live">Live Channel</option>
                      <option value="mixed">Mixed Channel</option>
                      <option value="events">Special Events</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-400">وضع التشغيل (Playback)</label>
                    <select
                      value={form.playback_mode || 'loop'}
                      onChange={(e) => setForm({ ...form, playback_mode: e.target.value as Channel['playback_mode'] })}
                      className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
                    >
                      <option value="loop">Loop (متواصل)</option>
                      <option value="sequential">Sequential</option>
                      <option value="smart_shuffle">Smart Shuffle (بدون تكرار)</option>
                      <option value="random">Random / Shuffle</option>
                      <option value="scheduled">Scheduled</option>
                      <option value="manual">Manual</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-400">الدقة (Resolution)</label>
                    <select
                      value={form.resolution || '1280x720'}
                      onChange={(e) => setForm({ ...form, resolution: e.target.value })}
                      className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
                    >
                      <option value="640x360">360p</option>
                      <option value="854x480">480p</option>
                      <option value="1024x576">576p</option>
                      <option value="1280x720">720p HD</option>
                      <option value="1920x1080">1080p Full HD</option>
                      <option value="2560x1440">1440p QHD</option>
                      <option value="3840x2160">2160p 4K UHD</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-400">محرك المعالجة (CPU/GPU)</label>
                    <select
                      value={form.hw_accel || 'cpu_ultrafast'}
                      onChange={(e) => setForm({ ...form, hw_accel: e.target.value })}
                      className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
                    >
                      <option value="cpu_ultrafast">CPU Ultrafast</option>
                      <option value="none">CPU Veryfast</option>
                      <option value="nvenc">NVIDIA NVENC</option>
                      <option value="qsv">Intel Quick Sync</option>
                      <option value="amf">AMD AMF</option>
                      <option value="vaapi">Linux VAAPI</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-400">كوديك الفيديو</label>
                    <select
                      value={form.video_codec || 'h264'}
                      onChange={(e) => setForm({ ...form, video_codec: e.target.value })}
                      className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
                    >
                      <option value="copy">Stream Copy (صفر معالج — نفس المصدر)</option>
                      <option value="h264">H.264 (AVC)</option>
                      <option value="h265">H.265 (HEVC)</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-slate-400">البيتريت (Bitrate)</label>
                    <input
                      dir="ltr"
                      value={form.video_bitrate || '2800k'}
                      onChange={(e) => setForm({ ...form, video_bitrate: e.target.value })}
                      className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
                    />
                  </div>
                </div>

                {/* One-click Multi-Quality ABR Toggle */}
                <label className="flex items-center justify-between rounded-xl bg-indigo-500/10 border border-indigo-500/30 p-3 cursor-pointer text-xs">
                  <div>
                    <p className="font-extrabold text-indigo-300">📶 بث متعدد الجودات من نفس اللينك (Multi-Quality ABR)</p>
                    <p className="text-[11px] text-slate-400">يولّد 1080p + 720p + 480p على نفس رابط index.m3u8 تلقائياً</p>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(form.abr_enabled)}
                    onChange={(e) => setForm({ ...form, abr_enabled: e.target.checked ? 1 : 0 })}
                    className="h-4 w-4 accent-indigo-500"
                  />
                </label>

                {/* Security Token & Backup Source */}
                <div className="pt-2 border-t border-slate-800 space-y-2 text-xs">
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="flex items-center gap-1.5 font-bold text-slate-200">
                      <Shield className="h-3.5 w-3.5 text-emerald-400" />
                      حماية رابط البث بـ Stream Token
                    </span>
                    <input
                      type="checkbox"
                      checked={Boolean(form.stream_token_required)}
                      onChange={(e) => setForm({ ...form, stream_token_required: e.target.checked ? 1 : 0 })}
                      className="accent-emerald-500"
                    />
                  </label>
                  <input
                    dir="ltr"
                    value={form.backup_source_url || ''}
                    onChange={(e) => setForm({ ...form, backup_source_url: e.target.value })}
                    placeholder="مصدر احتياطي عند الأعطال (Backup Fallback URL)"
                    className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
                  />
                </div>
              </div>

              {/* Logo, Overlays, Ticker & Advanced Timer Studio */}
              <div className="studio-glass rounded-2xl p-5 space-y-3.5 text-xs">
                <h4 className="text-sm font-extrabold text-white flex items-center gap-2">
                  <ImageIcon className="h-4 w-4 text-amber-400" />
                  اللوجو + التايمر المتقدم (Advanced Timer Studio)
                </h4>

                <div className="flex items-center gap-3">
                  <label className="flex items-center gap-1.5 cursor-pointer rounded-xl bg-indigo-600/20 border border-indigo-500/40 px-3.5 py-2 font-bold text-indigo-300">
                    <Upload className="h-3.5 w-3.5" />
                    {uploadingLogo ? 'جاري الرفع...' : 'رفع لوجو PNG'}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (!f || !selected) return;
                        setUploadingLogo(true);
                        const res = await api.uploadLogo(selected.id, f);
                        setForm((prev) => ({ ...prev, logo_path: res.logo_path }));
                        setUploadingLogo(false);
                        onToast('تم رفع اللوجو!');
                        onRefresh();
                      }}
                    />
                  </label>
                  <button
                    onClick={() => setForm({ ...form, logo_x: -1, logo_y: -1 })}
                    className="rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-2 text-slate-300"
                  >
                    إعادة ضبط الموقع
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-1.5">
                  {(['top-right', 'top-left', 'bottom-right', 'bottom-left'] as LogoPosition[]).map((pos) => (
                    <button
                      key={pos}
                      onClick={() => setForm({ ...form, logo_position: pos, logo_x: -1, logo_y: -1 })}
                      className={`rounded-lg py-1.5 font-mono text-[10px] border ${
                        form.logo_position === pos && (form.logo_x ?? -1) < 0
                          ? 'bg-indigo-600 text-white border-indigo-400'
                          : 'bg-slate-950 text-slate-400 border-slate-800'
                      }`}
                    >
                      {pos}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <span className="text-slate-400">حجم اللوجو: {form.logo_scale}px</span>
                    <input
                      type="range"
                      min={60}
                      max={340}
                      value={form.logo_scale || 140}
                      onChange={(e) => setForm({ ...form, logo_scale: Number(e.target.value) })}
                      className="w-full accent-indigo-500 mt-1"
                    />
                  </div>
                  <div>
                    <span className="text-slate-400">الشفافية: {Math.round((form.logo_opacity ?? 0.9) * 100)}%</span>
                    <input
                      type="range"
                      min={0.2}
                      max={1}
                      step={0.05}
                      value={form.logo_opacity ?? 0.9}
                      onChange={(e) => setForm({ ...form, logo_opacity: Number(e.target.value) })}
                      className="w-full accent-indigo-500 mt-1"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 pt-2 border-t border-slate-800">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(form.overlay_show_live)}
                      onChange={(e) => setForm({ ...form, overlay_show_live: e.target.checked ? 1 : 0 })}
                      className="accent-red-500"
                    />
                    <span>علامة LIVE</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(form.overlay_show_now)}
                      onChange={(e) => setForm({ ...form, overlay_show_now: e.target.checked ? 1 : 0 })}
                      className="accent-indigo-500"
                    />
                    <span>اسم الفيلم الحالي</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(form.timer_enabled)}
                      onChange={(e) => setForm({ ...form, timer_enabled: e.target.checked ? 1 : 0 })}
                      className="accent-amber-500"
                    />
                    <span className="font-bold text-amber-300">تفعيل التايمر المتقدم</span>
                  </label>
                </div>

                {Boolean(form.timer_enabled) && (
                  <div className="grid grid-cols-2 gap-2.5 rounded-xl bg-slate-950/80 border border-amber-500/25 p-3">
                    <div>
                      <label className="text-slate-400">نوع التايمر</label>
                      <select
                        value={form.timer_mode || 'remaining'}
                        onChange={(e) => setForm({ ...form, timer_mode: e.target.value as Channel['timer_mode'] })}
                        className="w-full mt-1 rounded-lg bg-slate-900 border border-slate-800 px-2 py-1.5 text-white"
                      >
                        <option value="remaining">الوقت المتبقي للفيلم</option>
                        <option value="next_countdown">العد التنازلي للفيلم القادم</option>
                        <option value="next_time">موعد عرض الفيلم القادم</option>
                        <option value="event_countdown">العد التنازلي لحدث خاص</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-slate-400">نص التايمر</label>
                      <input
                        value={form.timer_label || ''}
                        onChange={(e) => setForm({ ...form, timer_label: e.target.value })}
                        className="w-full mt-1 rounded-lg bg-slate-900 border border-slate-800 px-2 py-1.5 text-white"
                      />
                    </div>
                  </div>
                )}

                {/* Ticker */}
                <div className="pt-2 border-t border-slate-800 space-y-2">
                  <label className="flex items-center justify-between cursor-pointer font-bold text-white">
                    <span className="flex items-center gap-1.5">
                      <Type className="h-3.5 w-3.5 text-cyan-400" />
                      شريط أخبار متحرك (Ticker)
                    </span>
                    <input
                      type="checkbox"
                      checked={Boolean(form.ticker_enabled)}
                      onChange={(e) => setForm({ ...form, ticker_enabled: e.target.checked ? 1 : 0 })}
                      className="accent-cyan-500"
                    />
                  </label>
                  {Boolean(form.ticker_enabled) && (
                    <input
                      value={form.ticker_text || ''}
                      onChange={(e) => setForm({ ...form, ticker_text: e.target.value })}
                      className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
                    />
                  )}
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                onClick={handleSave}
                disabled={saving}
                className="flex items-center gap-2 rounded-2xl bg-gradient-to-l from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 px-8 py-3 text-sm font-black text-white shadow-xl transition"
              >
                <Save className="h-4 w-4" />
                {saving ? 'جاري الحفظ...' : 'حفظ إعدادات القناة والـ Overlay'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
