import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Download,
  Eye,
  EyeOff,
  Film,
  FolderOpen,
  KeyRound,
  RefreshCw,
  Scissors,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Zap
} from 'lucide-react';
import { api, formatDuration } from '../api';

interface CutRange {
  id: string;
  startSec: number;
  endSec: number;
  score: number;
  reason: string;
  aiEngine?: string;
  enabled: boolean;
  previewUrl?: string;
}

interface FilterMediaItem {
  id: string;
  title: string;
  source_path: string;
  duration: number;
  poster_url?: string;
  thumbnail?: string;
  filter: {
    status: 'unscanned' | 'clean' | 'flagged' | 'filtered';
    sensitivity: 'low' | 'medium' | 'strict';
    ranges: CutRange[];
    enabledCutCount: number;
    totalCutSec: number;
    hasVirtualCut: boolean;
    cleanFilePath: string;
    scanMs: number;
    scannedAt: string;
  };
}

interface Props {
  onToast: (msg: string, type?: 'ok' | 'err') => void;
}

function fmtHMS(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export const ContentFilterView: React.FC<Props> = ({ onToast }) => {
  const [items, setItems] = useState<FilterMediaItem[]>([]);
  const [aiStatus, setAiStatus] = useState<{
    nudenetAvailable: boolean;
    geminiConfigured: boolean;
    activeEngine: 'nudenet' | 'gemini' | 'builtin_fine';
    activeLabel: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');
  const [sensitivity, setSensitivity] = useState<'low' | 'medium' | 'strict'>('medium');
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [manualText, setManualText] = useState('');
  const [geminiKey, setGeminiKey] = useState('');
  const [showAiSetup, setShowAiSetup] = useState(false);
  const [showFolderPicker, setShowFolderPicker] = useState(false);
  const [folderBrowser, setFolderBrowser] = useState<{
    currentDir: string;
    parentDir: string | null;
    videoCount: number;
    shortcuts: { label: string; path: string }[];
    dirs: { name: string; path: string }[];
  } | null>(null);
  const [importingFolder, setImportingFolder] = useState(false);

  const openFolderBrowser = async (dir?: string) => {
    setShowFolderPicker(true);
    try {
      const data = await api.browseServerFolders(dir);
      setFolderBrowser(data);
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const handleImportPickedFolder = async () => {
    if (!folderBrowser?.currentDir) return;
    setImportingFolder(true);
    try {
      const res = await api.scanFolder({
        folderPath: folderBrowser.currentDir,
        type: 'movie',
        category: 'فلترة عائلية'
      });
      onToast(`تم استيراد ${res.importedCount} فيلم من ${folderBrowser.currentDir} — جاهزة للفحص الفوري!`);
      setShowFolderPicker(false);
      await loadData();
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setImportingFolder(false);
    }
  };

  const loadData = useCallback(async () => {
    try {
      const res = await api.getContentFilterList();
      setAiStatus(res.ai);
      setItems(res.items as FilterMediaItem[]);
      setSelectedId((prev) => prev || res.items[0]?.id || '');
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selected = items.find((i) => i.id === selectedId) || null;
  const filteredItems = items.filter(
    (i) => !search.trim() || i.title.toLowerCase().includes(search.trim().toLowerCase())
  );

  const handleFastScan = async (mediaId: string) => {
    setScanningId(mediaId);
    try {
      const res = await api.scanMediaContentFilter(mediaId, sensitivity);
      const sec = ((res.filter?.scan_ms || 0) / 1000).toFixed(1);
      const count = res.filter?.ranges?.length || 0;
      onToast(
        count > 0
          ? `تم الفحص الفوري في ${sec} ثانية — تم رصد ${count} لقطة وتفعيل الحذف التلقائي في البث!`
          : `تم الفحص الفوري في ${sec} ثانية — الفيلم نظيف وعائلي 100%!`
      );
      await loadData();
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setScanningId(null);
    }
  };

  const handleUpdateRanges = async (mediaId: string, nextRanges: CutRange[]) => {
    try {
      await api.saveMediaContentFilter(mediaId, nextRanges, sensitivity);
      onToast('تم تحديث لقطات الحذف وتفعيل الفلترة الفورية في البث (0 ثانية)!');
      await loadData();
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const handleImportTimestamps = async () => {
    if (!selected || !manualText.trim()) return;
    try {
      const res = await api.importContentFilterTimestamps(selected.id, manualText);
      setManualText('');
      onToast(`تمت إضافة ${res.added} لقطة للحذف الفوري في البث!`);
      await loadData();
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const handleExportClean = async () => {
    if (!selected) return;
    setExportingId(selected.id);
    try {
      const res = await api.exportCleanMovieCopy(selected.id);
      onToast(`تم تصدير النسخة العائلية النظيفة في ${(res.exportMs / 1000).toFixed(1)} ثانية (Stream Copy)!`);
      await loadData();
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setExportingId(null);
    }
  };

  const handleClearFilter = async () => {
    if (!selected) return;
    try {
      await api.clearMediaContentFilter(selected.id);
      onToast('تم إلغاء الفلترة وإرجاع الفيلم لوضعه الأصلي');
      await loadData();
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const handleSaveAiKey = async () => {
    try {
      const res = await api.saveContentFilterAiConfig(geminiKey);
      onToast(`تم تحديث محرك الذكاء الاصطناعي: ${res.status.activeLabel}`);
      setGeminiKey('');
      await loadData();
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="studio-glass rounded-2xl p-5 border border-emerald-500/30 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-black text-white flex items-center gap-2.5">
            <ShieldCheck className="h-6 w-6 text-emerald-400" />
            فلترة الأفلام العائلية الفورية بالذكاء الاصطناعي (AI Shot-Level Filter)
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            يفحص الفيلم الكامل في <strong>ثوانٍ معدودة</strong> بنظام مرحلتين (فحص سريع + تدقيق بالثانية الواحدة) — يحذف{' '}
            <strong className="text-emerald-300">اللقطات الإباحية فقط</strong> بدون قص المشهد كامل، وبدون إعادة تشفير أو انتظار (تخطي فوري أثناء البث المباشر)!
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`rounded-xl px-3 py-2 text-xs font-extrabold border flex items-center gap-2 ${
              aiStatus?.activeEngine === 'nudenet'
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : aiStatus?.activeEngine === 'gemini'
                ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-300'
                : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
            }`}
          >
            <Sparkles className="h-4 w-4" />
            <span>{aiStatus?.activeLabel || 'جاري فحص محرك AI...'}</span>
          </div>
          <button
            onClick={() => openFolderBrowser()}
            className="rounded-xl bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 px-3 py-2 text-xs font-extrabold text-emerald-200 flex items-center gap-1.5"
          >
            <FolderOpen className="h-4 w-4 text-emerald-400" />
            تحديد مجلد من الجهاز / الديسكتوب
          </button>
          <button
            onClick={() => setShowAiSetup((s) => !s)}
            className="rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-bold text-white flex items-center gap-1.5"
          >
            <KeyRound className="h-3.5 w-3.5 text-amber-400" />
            إعداد محرك AI (NudeNet / Gemini)
          </button>
        </div>
      </div>

      {/* Optional AI Engine Setup Drawer */}
      {showAiSetup && (
        <div className="studio-glass rounded-2xl p-5 border border-indigo-500/40 grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
          <div className="space-y-2.5 bg-slate-950/70 rounded-xl p-4 border border-emerald-500/30">
            <p className="font-black text-emerald-300 text-sm flex items-center gap-2">
              <Zap className="h-4 w-4" />
              الخيار 1 (الأقوى مجاناً — محلي 100%): NudeNet v3 ONNX AI
            </p>
            <p className="text-slate-400 leading-relaxed">
              موديل ذكاء اصطناعي محلي خفيف (12 ميجا فقط) بيتعرف بدقة <strong>99%</strong> على اللقطات الإباحية الصريحة بالثانية ويتجاهل الوجوه والمشاهد العادية بدون أي مفاتيح أو اشتراك!
            </p>
            <div className="rounded-lg bg-black/80 border border-slate-800 p-2.5 font-mono text-[11px] text-emerald-300 select-all" dir="ltr">
              pip install nudenet
            </div>
            <p className="text-[11px] text-slate-500">
              الحالة الآن: {aiStatus?.nudenetAvailable ? '✅ مثبّت وشغّال تلقائياً!' : '⚠️ غير مثبّت بعد — نفّذ الأمر فوق على السيرفر واضغط تحديث.'}
            </p>
          </div>

          <div className="space-y-2.5 bg-slate-950/70 rounded-xl p-4 border border-indigo-500/30">
            <p className="font-black text-indigo-300 text-sm flex items-center gap-2">
              <Sparkles className="h-4 w-4" />
              الخيار 2 (سحابي فائق الذكاء): Gemini Vision AI
            </p>
            <p className="text-slate-400 leading-relaxed">
              لو مش عايز تسطّب Python على السيرفر، حط مفتاح <strong>Gemini API Key</strong> (مجاني من Google AI Studio) وهيميز اللقطات بالثانية بدقة خارقة!
            </p>
            <div className="flex gap-2">
              <input
                dir="ltr"
                type="password"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder="AIzaSy..."
                className="flex-1 rounded-xl bg-slate-900 border border-slate-700 px-3 py-2 text-xs font-mono text-white"
              />
              <button
                onClick={handleSaveAiKey}
                className="rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 font-bold text-white"
              >
                حفظ وتفعيل
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              الحالة الآن: {aiStatus?.geminiConfigured ? '✅ مفتاح Gemini مفعّل!' : 'غير مضاف (اختياري)'}
            </p>
          </div>
        </div>
      )}

      {/* Main Split Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left 5 cols: Movies List */}
        <div className="xl:col-span-5 studio-glass rounded-2xl p-4 space-y-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="h-4 w-4 text-slate-500 absolute right-3 top-2.5" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="ابحث عن فيلم في المكتبة..."
                className="w-full rounded-xl bg-slate-950 border border-slate-800 pr-9 pl-3 py-2 text-xs text-white outline-none focus:border-emerald-500"
              />
            </div>
            <button
              onClick={loadData}
              className="rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 p-2 text-slate-300"
              title="تحديث"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-2 max-h-[640px] overflow-y-auto pl-1">
            {loading ? (
              <p className="text-center text-xs text-slate-500 py-10">جاري تحميل المكتبة...</p>
            ) : filteredItems.length === 0 ? (
              <p className="text-center text-xs text-slate-500 py-10">لا توجد أفلام في المكتبة بعد — امسح مجلد أفلام أولاً.</p>
            ) : (
              filteredItems.map((m) => {
                const active = m.id === selectedId;
                const st = m.filter.status;
                return (
                  <button
                    key={m.id}
                    onClick={() => setSelectedId(m.id)}
                    className={`w-full text-right rounded-xl p-3 border transition flex items-center justify-between gap-3 ${
                      active
                        ? 'bg-emerald-500/15 border-emerald-500/60'
                        : 'bg-slate-950/70 border-slate-800/80 hover:border-slate-700'
                    }`}
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      <div className="h-10 w-10 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-center shrink-0 overflow-hidden">
                        {m.poster_url || m.thumbnail ? (
                          <img src={m.poster_url || m.thumbnail} alt="" className="h-full w-full object-cover" />
                        ) : (
                          <Film className="h-4 w-4 text-slate-500" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-white truncate">{m.title}</p>
                        <p className="text-[10px] text-slate-400 font-mono">
                          {formatDuration(m.duration)}
                          {m.filter.enabledCutCount > 0 ? ` • حذف ${m.filter.enabledCutCount} لقطة (${m.filter.totalCutSec}ث)` : ''}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-lg px-2 py-0.5 text-[10px] font-extrabold ${
                        st === 'filtered'
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : st === 'clean'
                          ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                          : st === 'flagged'
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {st === 'filtered' ? '🛡️ مفلتر' : st === 'clean' ? '✅ نظيف' : st === 'flagged' ? '⚠️ مراجعة' : 'لم يُفحص'}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right 7 cols: Selected Movie Filter Studio */}
        <div className="xl:col-span-7 space-y-4">
          {!selected ? (
            <div className="studio-glass rounded-2xl p-12 text-center text-slate-400 text-sm">
              اختار فيلم من القائمة على اليمين عشان تبدأ الفلترة الفورية بالذكاء الاصطناعي.
            </div>
          ) : (
            <>
              {/* Action Bar */}
              <div className="studio-glass rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-black text-white">{selected.title}</h3>
                    <p className="text-[11px] text-slate-400 font-mono truncate max-w-xl" dir="ltr">
                      {selected.source_path}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={sensitivity}
                      onChange={(e) => setSensitivity(e.target.value as 'low' | 'medium' | 'strict')}
                      className="rounded-xl bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-bold text-white"
                    >
                      <option value="low">حساسية عادية (صريح فقط)</option>
                      <option value="medium">حساسية متوسطة (موصى به)</option>
                      <option value="strict">حساسية صارمة جداً (عائلي 100%)</option>
                    </select>
                    <button
                      onClick={() => handleFastScan(selected.id)}
                      disabled={scanningId === selected.id}
                      className="rounded-xl bg-gradient-to-l from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 disabled:opacity-50 px-4 py-2 text-xs font-black text-white flex items-center gap-1.5 shadow-lg"
                    >
                      {scanningId === selected.id ? (
                        <RefreshCw className="h-4 w-4 animate-spin" />
                      ) : (
                        <Zap className="h-4 w-4" />
                      )}
                      {scanningId === selected.id ? 'جاري الفحص السريع...' : '⚡ فحص فوري بالذكاء الاصطناعي'}
                    </button>
                  </div>
                </div>

                {/* Live Status Strip */}
                <div className="grid grid-cols-3 gap-2.5 text-center text-xs">
                  <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-2.5">
                    <p className="text-slate-400 text-[10px]">اللقطات المحذوفة</p>
                    <p className="font-mono font-black text-emerald-400 text-base">{selected.filter.enabledCutCount}</p>
                  </div>
                  <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-2.5">
                    <p className="text-slate-400 text-[10px]">إجمالي الثواني المحذوفة</p>
                    <p className="font-mono font-black text-amber-400 text-base">{selected.filter.totalCutSec}s</p>
                  </div>
                  <div className="rounded-xl bg-slate-950/80 border border-slate-800 p-2.5">
                    <p className="text-slate-400 text-[10px]">سرعة الفحص</p>
                    <p className="font-mono font-black text-indigo-400 text-base">
                      {selected.filter.scanMs > 0 ? `${(selected.filter.scanMs / 1000).toFixed(1)}s` : '—'}
                    </p>
                  </div>
                </div>

                {/* Active Virtual Cut Banner */}
                {selected.filter.hasVirtualCut && (
                  <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/40 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-emerald-300 font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4" />
                      الحذف الفوري مفعّل الآن! أي قناة سينما هتشغّل الفيلم ده هتتخطى اللقطات دي تلقائياً بـ 0 ثانية انتظار و 0 ميجا مساحة إضافية!
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={handleExportClean}
                        disabled={exportingId === selected.id}
                        className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 font-bold text-white flex items-center gap-1"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {exportingId === selected.id ? 'جاري التصدير...' : 'تصدير نسخة MP4 نظيفة (ثواني)'}
                      </button>
                      <button
                        onClick={handleClearFilter}
                        className="rounded-lg bg-red-600/20 hover:bg-red-600/40 border border-red-500/40 px-2.5 py-1.5 font-bold text-red-300"
                      >
                        إلغاء الفلترة
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Detected Shot-Level Cuts List */}
              <div className="studio-glass rounded-2xl p-5 space-y-3">
                <h4 className="text-sm font-black text-white flex items-center gap-2">
                  <Scissors className="h-4 w-4 text-rose-400" />
                  اللقطات المرصودة للحذف الدقيق ({selected.filter.ranges.length})
                </h4>

                {selected.filter.ranges.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    {selected.filter.status === 'clean'
                      ? '✅ تم فحص الفيلم ولم يتم رصد أي لقطات إباحية — جاهز للبث العائلي!'
                      : 'اضغط «⚡ فحص فوري بالذكاء الاصطناعي» فوق، أو الصق توقيتات الحذف بالأسفل.'}
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-[340px] overflow-y-auto pl-1">
                    {selected.filter.ranges.map((r, idx) => {
                      const revealed = Boolean(revealedIds[r.id]);
                      return (
                        <div
                          key={r.id}
                          className={`rounded-xl p-3 border flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 ${
                            r.enabled
                              ? 'bg-rose-950/25 border-rose-500/40'
                              : 'bg-slate-950/60 border-slate-800 opacity-60'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            {r.previewUrl && (
                              <div className="relative h-14 w-24 rounded-lg overflow-hidden bg-black border border-slate-700 shrink-0">
                                <img
                                  src={r.previewUrl}
                                  alt=""
                                  className={`h-full w-full object-cover transition ${revealed ? '' : 'blur-xl scale-110'}`}
                                />
                                <button
                                  onClick={() => setRevealedIds((p) => ({ ...p, [r.id]: !p[r.id] }))}
                                  className="absolute inset-0 flex items-center justify-center bg-black/35 hover:bg-black/20 text-white"
                                  title={revealed ? 'إخفاء المعاينة' : 'إظهار للمراجعة'}
                                >
                                  {revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                </button>
                              </div>
                            )}
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 font-mono text-xs font-black text-white">
                                <span className="text-rose-400">#{idx + 1}</span>
                                <span dir="ltr">
                                  {fmtHMS(r.startSec)} → {fmtHMS(r.endSec)}
                                </span>
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-amber-300">
                                  {Math.max(1, Math.round(r.endSec - r.startSec))}ث
                                </span>
                                <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300">
                                  دقة {r.score}%
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1">
                                <ShieldAlert className="h-3 w-3 text-rose-400 shrink-0" />
                                {r.reason}
                              </p>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              onClick={() => {
                                const next = selected.filter.ranges.map((x) =>
                                  x.id === r.id ? { ...x, enabled: !x.enabled } : x
                                );
                                handleUpdateRanges(selected.id, next);
                              }}
                              className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                                r.enabled
                                  ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                                  : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                              }`}
                            >
                              {r.enabled ? 'سيتم حذفه ✓' : 'متجاهل'}
                            </button>
                            <button
                              onClick={() => {
                                const next = selected.filter.ranges.filter((x) => x.id !== r.id);
                                handleUpdateRanges(selected.id, next);
                              }}
                              className="rounded-lg bg-red-600/20 hover:bg-red-600/40 p-1.5 text-red-300"
                              title="حذف من القائمة"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Instant Manual Timestamps Paste Box */}
              <div className="studio-glass rounded-2xl p-5 space-y-2.5">
                <h4 className="text-xs font-black text-white flex items-center gap-2">
                  <ClipboardList className="h-4 w-4 text-indigo-400" />
                  إضافة أو لصق توقيتات لقطات للحذف الفوري (بصيغة دقيقة:ثانية — كل سطر لقطة)
                </h4>
                <div className="flex flex-col sm:flex-row gap-2">
                  <textarea
                    dir="ltr"
                    rows={2}
                    value={manualText}
                    onChange={(e) => setManualText(e.target.value)}
                    placeholder={'00:14:20 - 00:14:32\n01:02:05 - 01:02:18'}
                    className="flex-1 rounded-xl bg-slate-950 border border-slate-800 p-2.5 text-xs font-mono text-white outline-none focus:border-indigo-500"
                  />
                  <button
                    onClick={handleImportTimestamps}
                    className="rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-black text-white shrink-0"
                  >
                    إضافة وتطبيق فوراً
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Desktop & Drives Visual Folder Picker Modal */}
      {showFolderPicker && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-[#0D111A] border border-emerald-500/40 shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-black text-white flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-emerald-400" />
                اختار مجلد الأفلام من جهازك (الديسكتوب أو أي بارتيشن)
              </h3>
              <button
                onClick={() => setShowFolderPicker(false)}
                className="rounded-lg bg-slate-800 hover:bg-slate-700 p-1.5 text-slate-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {folderBrowser && (
              <div className="p-4 space-y-3">
                {/* Quick Shortcuts: Desktop + Drives */}
                <div className="flex flex-wrap gap-1.5">
                  {folderBrowser.shortcuts.map((sc) => (
                    <button
                      key={sc.path}
                      onClick={() => openFolderBrowser(sc.path)}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold border transition ${
                        folderBrowser.currentDir === sc.path
                          ? 'bg-emerald-600 border-emerald-400 text-white'
                          : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-emerald-500'
                      }`}
                    >
                      {sc.label}
                    </button>
                  ))}
                </div>

                {/* Current Path + Video Count */}
                <div className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <code className="font-mono text-emerald-300 truncate" dir="ltr">
                    {folderBrowser.currentDir}
                  </code>
                  <span className="shrink-0 rounded-md bg-emerald-500/20 text-emerald-300 px-2 py-0.5 font-bold text-[11px]">
                    {folderBrowser.videoCount} فيديو هنا
                  </span>
                </div>

                {/* Subfolders List */}
                <div className="max-h-72 overflow-y-auto space-y-1 bg-slate-950/60 rounded-xl p-2 border border-slate-800/80">
                  {folderBrowser.parentDir && (
                    <button
                      onClick={() => openFolderBrowser(folderBrowser.parentDir!)}
                      className="w-full text-right rounded-lg px-3 py-2 text-xs font-bold text-amber-300 hover:bg-slate-800/80 flex items-center gap-2"
                    >
                      ⬆️ رجوع للمجلد الأعلى (..)
                    </button>
                  )}
                  {folderBrowser.dirs.length === 0 ? (
                    <p className="text-center text-xs text-slate-500 py-6">لا توجد مجلدات فرعية هنا</p>
                  ) : (
                    folderBrowser.dirs.map((d) => (
                      <button
                        key={d.path}
                        onClick={() => openFolderBrowser(d.path)}
                        className="w-full text-right rounded-lg px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-800/80 flex items-center gap-2"
                      >
                        <FolderOpen className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                        <span className="truncate">{d.name}</span>
                      </button>
                    ))
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    onClick={() => setShowFolderPicker(false)}
                    className="rounded-xl bg-slate-800 hover:bg-slate-700 px-4 py-2 text-xs font-bold text-slate-300"
                  >
                    إلغاء
                  </button>
                  <button
                    onClick={handleImportPickedFolder}
                    disabled={importingFolder}
                    className="rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-5 py-2 text-xs font-black text-white"
                  >
                    {importingFolder ? 'جاري الاستيراد...' : '✅ اعتماد المجلد وجلب أفلامه فوراً'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
