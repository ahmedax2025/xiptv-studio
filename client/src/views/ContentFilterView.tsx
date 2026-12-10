import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Film,
  FolderInput,
  FolderOpen,
  FolderOutput,
  KeyRound,
  Play,
  RefreshCw,
  Scissors,
  ShieldCheck,
  Sparkles,
  Square,
  X,
  Zap
} from 'lucide-react';
import { api, formatBytes } from '../api';

interface FolderVideo {
  filePath: string;
  fileName: string;
  sizeBytes: number;
}

interface JobFileResult {
  filePath: string;
  fileName: string;
  sizeBytes: number;
  status: 'pending' | 'scanning' | 'ai_checking' | 'exporting' | 'done' | 'clean' | 'stopped' | 'error';
  percent: number;
  stageText: string;
  cutsCount: number;
  totalCutSec: number;
  elapsedSec: number;
  outputPath: string;
  aiSummary?: string;
  ranges: Array<{ startSec: number; endSec: number; score: number; reason: string }>;
  error?: string;
}

interface FilterJobState {
  running: boolean;
  stoppedByUser: boolean;
  inputDir: string;
  outputDir: string;
  sensitivity: 'low' | 'medium' | 'strict';
  aiLabel: string;
  totalFiles: number;
  completedFiles: number;
  overallPercent: number;
  currentFileName: string;
  currentStage: string;
  startedAt: number;
  files: JobFileResult[];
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
  const [aiStatus, setAiStatus] = useState<{
    nudenetAvailable: boolean;
    geminiConfigured: boolean;
    activeEngine: string;
    activeLabel: string;
  } | null>(null);

  const [inputDir, setInputDir] = useState('');
  const [outputDir, setOutputDir] = useState('');
  const [folderVideos, setFolderVideos] = useState<FolderVideo[]>([]);
  const [selectedPaths, setSelectedPaths] = useState<Record<string, boolean>>({});
  const [sensitivity, setSensitivity] = useState<'low' | 'medium' | 'strict'>('medium');
  const [engineMode, setEngineMode] = useState<'hybrid_zero_429' | 'dual' | 'gemini_only_2s' | 'gemini_groq_verify' | 'local_only'>('hybrid_zero_429');
  const [job, setJob] = useState<FilterJobState | null>(null);

  // Visual Desktop / Drives Folder Picker Modal
  const [pickerTarget, setPickerTarget] = useState<'input' | 'output' | null>(null);
  const [folderBrowser, setFolderBrowser] = useState<{
    currentDir: string;
    parentDir: string | null;
    videoCount: number;
    shortcuts: { label: string; path: string }[];
    dirs: { name: string; path: string }[];
  } | null>(null);

  // AI Setup drawer
  const [showAiSetup, setShowAiSetup] = useState(false);
  const [geminiKey, setGeminiKey] = useState('');
  const [testingGemini, setTestingGemini] = useState(false);
  const [geminiTestMsg, setGeminiTestMsg] = useState('');
  const [groqKey, setGroqKey] = useState('');
  const [testingGroq, setTestingGroq] = useState(false);
  const [groqTestMsg, setGroqTestMsg] = useState('');

  const pollStatus = useCallback(async () => {
    try {
      const res = await api.getFolderFilterJobStatus();
      setAiStatus(res.ai);
      if (res.job && (res.job.running || res.job.files?.length > 0)) {
        setJob(res.job);
        if (res.job.inputDir && !inputDir) setInputDir(res.job.inputDir);
        if (res.job.outputDir && !outputDir) setOutputDir(res.job.outputDir);
      }
    } catch {
      // ignore transient poll errors
    }
  }, [inputDir, outputDir]);

  useEffect(() => {
    pollStatus();
  }, [pollStatus]);

  // Poll every 1 second while job is running so progress % updates smoothly live!
  useEffect(() => {
    if (!job?.running) return;
    const t = setInterval(pollStatus, 1000);
    return () => clearInterval(t);
  }, [job?.running, pollStatus]);

  const openFolderBrowser = async (target: 'input' | 'output', dir?: string) => {
    setPickerTarget(target);
    try {
      const data = await api.browseServerFolders(dir || (target === 'input' ? inputDir : outputDir) || undefined);
      setFolderBrowser(data);
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const loadFolderVideos = async (dir: string) => {
    try {
      const res = await api.listContentFilterFolderFiles(dir);
      setFolderVideos(res.videos);
      const sel: Record<string, boolean> = {};
      for (const v of res.videos) sel[v.filePath] = true;
      setSelectedPaths(sel);
      onToast(`تم تحميل ${res.videos.length} فيديو من المجلد المختار فقط!`);
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const confirmPickedFolder = async () => {
    if (!folderBrowser?.currentDir || !pickerTarget) return;
    const chosen = folderBrowser.currentDir;
    const target = pickerTarget;
    setPickerTarget(null);
    if (target === 'input') {
      setInputDir(chosen);
      const sep = chosen.includes('\\') ? '\\' : '/';
      setOutputDir(`${chosen.replace(/[\\/]+$/, '')}${sep}CLEAN_OUTPUT`);
      setJob(null);
      api.clearFolderFilterJob().catch(() => {});
      await loadFolderVideos(chosen);
    } else {
      setOutputDir(chosen);
      onToast(`تم تحديد مجلد الخرج OUTPUT: ${chosen}`);
    }
  };

  const handleStartJob = async () => {
    if (!inputDir.trim()) {
      onToast('اختار مجلد الأفلام المصدر أولاً!', 'err');
      return;
    }
    const chosenFiles = folderVideos.filter((v) => selectedPaths[v.filePath]).map((v) => v.filePath);
    if (folderVideos.length > 0 && chosenFiles.length === 0) {
      onToast('علّم على فيلم واحد على الأقل للفلترة!', 'err');
      return;
    }
    try {
      const res = await api.startFolderFilterJob({
        inputDir: inputDir.trim(),
        outputDir: outputDir.trim(),
        sensitivity,
        engineMode,
        selectedFiles: chosenFiles.length > 0 ? chosenFiles : undefined
      });
      setJob(res.job);
      onToast(`بدأت الفلترة الفورية لـ ${res.job.totalFiles} ملف — تابع نسبة الإنجاز الآن!`);
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const handleStopJob = async () => {
    try {
      const res = await api.stopFolderFilterJob();
      setJob(res.job);
      onToast('تم إيقاف الفلترة فوراً بنجاح!');
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const handleSaveAiKey = async () => {
    if (!geminiKey.trim()) {
      onToast('المفتاح محفوظ بالفعل — لو عايز تغيره اكتب المفتاح الجديد الأول!', 'err');
      return;
    }
    try {
      const res = await api.saveContentFilterAiConfig({ geminiApiKey: geminiKey.trim() });
      setAiStatus(res.status);
      setGeminiKey('');
      onToast(`تم حفظ مفتاح Gemini بشكل دائم وتفعيل: ${res.status.activeLabel}`);
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const handleSaveGroqKey = async () => {
    if (!groqKey.trim()) {
      onToast('اكتب مفتاح Groq (يبدأ بـ gsk_...) أولاً!', 'err');
      return;
    }
    try {
      const res = await api.saveContentFilterAiConfig({ groqApiKey: groqKey.trim() });
      setAiStatus(res.status);
      setGroqKey('');
      onToast(`تم حفظ مفتاح Groq بشكل دائم وتفعيل التأكيد المزدوج!`);
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const selectedCount = folderVideos.filter((v) => selectedPaths[v.filePath]).length;

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="studio-glass rounded-2xl p-5 border border-emerald-500/30 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-black text-white flex items-center gap-2.5">
            <ShieldCheck className="h-6 w-6 text-emerald-400" />
            فلترة الأفلام العائلية الفورية (مجلد المصدر ➔ مجلد OUTPUT)
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            اختار <strong>مجلد الفلترة فقط</strong> ومجلد <strong>OUTPUT</strong> — يفحص بالذكاء الاصطناعي ثانيتين ثانيتين ويقص اللقطات الإباحية والقبلات فقط ويحفظلك النسخ النظيفة بـ <strong>Stream Copy</strong> مع متابعة نسبة الإنجاز وإيقاف فوري!
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="rounded-xl px-3 py-2 text-xs font-extrabold border bg-emerald-500/15 border-emerald-500/40 text-emerald-300 flex items-center gap-2">
            <Sparkles className="h-4 w-4" />
            <span>{aiStatus?.activeLabel || 'جاري فحص محرك AI...'}</span>
          </div>
          <button
            onClick={() => setShowAiSetup((s) => !s)}
            className="rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-bold text-white flex items-center gap-1.5"
          >
            <KeyRound className="h-3.5 w-3.5 text-amber-400" />
            إعداد AI (NudeNet / Gemini)
          </button>
        </div>
      </div>

      {/* Optional AI Setup */}
      {showAiSetup && (
        <div className="studio-glass rounded-2xl p-5 border border-indigo-500/40 grid grid-cols-1 lg:grid-cols-3 gap-4 text-xs">
          <div className="rounded-xl bg-slate-950/70 p-4 border border-emerald-500/30 space-y-2">
            <p className="font-black text-emerald-300 text-sm">🔥 محلي بدون API: NudeNet + OpenCLIP</p>
            <div className="rounded-lg bg-black/80 border border-slate-800 p-2 font-mono text-[11px] text-emerald-300 select-all" dir="ltr">
              pip install nudenet open-clip-torch
            </div>
            <p className="text-slate-400">
              NudeNet: {aiStatus?.nudenetAvailable ? '✅ شغّال' : '⚠️ غير مثبّت'} • OpenCLIP: {(aiStatus as any)?.clipAvailable ? '✅ شغّال' : '⚠️ غير مثبّت'}
            </p>
          </div>
          <div className="rounded-xl bg-slate-950/70 p-4 border border-indigo-500/30 space-y-2">
            <p className="font-black text-indigo-300 text-sm">✨ Gemini 3 Flash Vision (يدعم 6+ مفاتيح بالتدوير التلقائي!)</p>
            <div className="flex flex-col gap-1.5">
              <textarea
                dir="ltr"
                rows={2}
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder={'AIzaSy... (مفتاح واحد أو 6 مفاتيح — كل مفتاح في سطر)'}
                className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs font-mono text-white"
              />
              <div className="flex gap-1.5">
                <button
                  onClick={handleSaveAiKey}
                  className="flex-1 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 font-bold text-white"
                >
                  حفظ المفاتيح
                </button>
                <button
                  onClick={async () => {
                    setTestingGemini(true);
                    setGeminiTestMsg('');
                    try {
                      const r = await api.testGeminiKey(geminiKey);
                      setGeminiTestMsg(r.message);
                      onToast(r.message, r.ok ? 'ok' : 'err');
                    } catch (e) {
                      onToast((e as Error).message, 'err');
                    } finally {
                      setTestingGemini(false);
                    }
                  }}
                  disabled={testingGemini}
                  className="rounded-xl bg-emerald-600/30 hover:bg-emerald-600/50 border border-emerald-500/40 px-3 py-1.5 font-bold text-emerald-200 shrink-0"
                >
                  {testingGemini ? '...' : '🧪 اختبار'}
                </button>
              </div>
            </div>
            <p className="text-slate-400">
              {aiStatus?.geminiConfigured
                ? `✅ محفوظ (${(aiStatus as any)?.geminiKeyMasked || 'محفوظ'})`
                : 'غير مضاف'}
              {geminiTestMsg ? ` — ${geminiTestMsg}` : ''}
            </p>
          </div>
          <div className="rounded-xl bg-slate-950/70 p-4 border border-amber-500/30 space-y-2">
            <p className="font-black text-amber-300 text-sm">⚡ Groq Llama 4 Vision (يدعم تعدد المفاتيح أيضاً)</p>
            <div className="flex flex-col gap-1.5">
              <textarea
                dir="ltr"
                rows={2}
                value={groqKey}
                onChange={(e) => setGroqKey(e.target.value)}
                placeholder={'gsk_... (مفتاح أو عدة مفاتيح — كل مفتاح في سطر)'}
                className="w-full rounded-xl bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs font-mono text-white"
              />
              <div className="flex gap-1.5">
                <button
                  onClick={handleSaveGroqKey}
                  className="flex-1 rounded-xl bg-amber-600 hover:bg-amber-500 px-3 py-1.5 font-bold text-white"
                >
                  حفظ المفاتيح
                </button>
                <button
                  onClick={async () => {
                    setTestingGroq(true);
                    setGroqTestMsg('');
                    try {
                      const r = await api.testGroqKey(groqKey);
                      setGroqTestMsg(r.message);
                      onToast(r.message, r.ok ? 'ok' : 'err');
                    } catch (e) {
                      onToast((e as Error).message, 'err');
                    } finally {
                      setTestingGroq(false);
                    }
                  }}
                  disabled={testingGroq}
                  className="rounded-xl bg-emerald-600/30 hover:bg-emerald-600/50 border border-emerald-500/40 px-3 py-1.5 font-bold text-emerald-200 shrink-0"
                >
                  {testingGroq ? '...' : '🧪 اختبار'}
                </button>
              </div>
            </div>
            <p className="text-slate-400">
              {(aiStatus as any)?.groqConfigured
                ? `✅ محفوظ (${(aiStatus as any)?.groqKeyMasked || 'محفوظ'})`
                : 'احصل عليه مجاناً من console.groq.com/keys'}
              {groqTestMsg ? ` — ${groqTestMsg}` : ''}
            </p>
          </div>
        </div>
      )}

      {/* Input Folder + Output Folder + Start/Stop Controls */}
      <div className="studio-glass rounded-2xl p-5 space-y-4 border border-slate-800">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Input Folder */}
          <div className="space-y-1.5">
            <label className="text-xs font-extrabold text-emerald-300 flex items-center gap-1.5">
              <FolderInput className="h-4 w-4" />
              1) مجلد الأفلام المراد فلترتها (INPUT)
            </label>
            <div className="flex gap-2">
              <input
                dir="ltr"
                value={inputDir}
                onChange={(e) => setInputDir(e.target.value)}
                placeholder="S:\New folder (4)  أو  C:\Users\...\Desktop\Movies"
                className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2.5 text-xs font-mono text-white outline-none focus:border-emerald-500"
              />
              <button
                onClick={() => openFolderBrowser('input')}
                disabled={job?.running}
                className="rounded-xl bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-500/40 px-3.5 py-2 text-xs font-black text-emerald-200 flex items-center gap-1.5 shrink-0 disabled:opacity-40"
              >
                <FolderOpen className="h-4 w-4" />
                تصفح الجهاز
              </button>
            </div>
          </div>

          {/* Output Folder */}
          <div className="space-y-1.5">
            <label className="text-xs font-extrabold text-indigo-300 flex items-center gap-1.5">
              <FolderOutput className="h-4 w-4" />
              2) مجلد حفظ الأفلام النظيفة بعد الفلترة (OUTPUT)
            </label>
            <div className="flex gap-2">
              <input
                dir="ltr"
                value={outputDir}
                onChange={(e) => setOutputDir(e.target.value)}
                placeholder="S:\CLEAN_OUTPUT  أو  C:\Users\...\Desktop\Clean"
                className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2.5 text-xs font-mono text-white outline-none focus:border-indigo-500"
              />
              <button
                onClick={() => openFolderBrowser('output')}
                disabled={job?.running}
                className="rounded-xl bg-indigo-600/25 hover:bg-indigo-600/40 border border-indigo-500/40 px-3.5 py-2 text-xs font-black text-indigo-200 flex items-center gap-1.5 shrink-0 disabled:opacity-40"
              >
                <FolderOpen className="h-4 w-4" />
                اختار OUTPUT
              </button>
            </div>
          </div>
        </div>

        {/* Action Row: Sensitivity + Start / Stop */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={engineMode}
              onChange={(e) => setEngineMode(e.target.value as 'hybrid_zero_429' | 'dual' | 'gemini_only_2s' | 'gemini_groq_verify' | 'local_only')}
              disabled={job?.running}
              className="rounded-xl bg-indigo-950/80 border border-indigo-500/50 px-3 py-2.5 text-xs font-extrabold text-indigo-200"
            >
              <option value="hybrid_zero_429">🚀 الوضع الذهبي (محلي NudeNet+OpenCLIP ➔ تأكيد Gemini/Groq — صفر 429 وأسرع 5x!)</option>
              <option value="gemini_groq_verify">🏆 تأكيد مزدوج: Gemini + Groq</option>
              <option value="gemini_only_2s">✨ Gemini فقط (كل ثانيتين)</option>
              <option value="dual">🔥 دمج الكل معاً</option>
              <option value="local_only">🤖 محلي فقط بدون API (NudeNet + OpenCLIP)</option>
            </select>
            <select
              value={sensitivity}
              onChange={(e) => setSensitivity(e.target.value as 'low' | 'medium' | 'strict')}
              disabled={job?.running}
              className="rounded-xl bg-slate-950 border border-slate-700 px-3 py-2.5 text-xs font-bold text-white"
            >
              <option value="low">حساسية عادية (إباحي صريح فقط)</option>
              <option value="medium">حساسية متوسطة (إباحي + قبلات — موصى به)</option>
              <option value="strict">حساسية صارمة جداً (عائلي 100%)</option>
            </select>
            {inputDir && !job?.running && (
              <button
                onClick={() => loadFolderVideos(inputDir)}
                className="rounded-xl bg-slate-800 hover:bg-slate-700 px-3 py-2.5 text-xs font-bold text-slate-200 flex items-center gap-1.5"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                تحديث ملفات المجلد ({folderVideos.length})
              </button>
            )}
            {!job?.running && (inputDir || (job && job.files.length > 0)) && (
              <button
                onClick={async () => {
                  try {
                    await api.clearFolderFilterJob();
                  } catch {
                    // ignore
                  }
                  setInputDir('');
                  setOutputDir('');
                  setFolderVideos([]);
                  setSelectedPaths({});
                  setJob(null);
                  onToast('تم عمل Clear للمجلد والقائمة — جاهز لاختيار مجلد جديد!');
                }}
                className="rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2.5 text-xs font-bold text-amber-300"
              >
                🧹 Clear المجلد
              </button>
            )}
            {!job?.running && outputDir && (
              <button
                onClick={async () => {
                  if (!window.confirm(`هل تريد حذف جميع الفيديوهات داخل مجلد الخرج:\n${outputDir} ؟`)) return;
                  try {
                    const r = await api.clearFilterOutputFolder(outputDir);
                    onToast(`تم تفريغ مجلد OUTPUT وحذف ${r.deletedCount} فيديو!`);
                  } catch (e) {
                    onToast((e as Error).message, 'err');
                  }
                }}
                className="rounded-xl bg-red-950/60 hover:bg-red-900/60 border border-red-500/40 px-3 py-2.5 text-xs font-bold text-red-300"
              >
                🗑️ تفريغ OUTPUT
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {!job?.running ? (
              <button
                onClick={handleStartJob}
                className="rounded-xl bg-gradient-to-l from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 px-6 py-2.5 text-sm font-black text-white flex items-center gap-2 shadow-lg shadow-emerald-950/50"
              >
                <Play className="h-4 w-4 fill-current" />
                بدء الفلترة الفورية {selectedCount > 0 ? `(${selectedCount} ملف)` : ''}
              </button>
            ) : (
              <button
                onClick={handleStopJob}
                className="rounded-xl bg-red-600 hover:bg-red-500 px-6 py-2.5 text-sm font-black text-white flex items-center gap-2 shadow-lg shadow-red-950/60 animate-pulse"
              >
                <Square className="h-4 w-4 fill-current" />
                إيقاف الفلترة فوراً
              </button>
            )}
          </div>
        </div>
      </div>

      {/* LIVE PROGRESS BAR & JOB TRACKER */}
      {job && job.files.length > 0 && (
        <div className="studio-glass rounded-2xl p-5 space-y-4 border border-emerald-500/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-black text-white flex items-center gap-2">
                {job.running ? (
                  <RefreshCw className="h-4 w-4 text-emerald-400 animate-spin" />
                ) : job.stoppedByUser ? (
                  <Square className="h-4 w-4 text-red-400" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                )}
                {job.currentStage}
              </p>
              <p className="text-[11px] text-slate-400 font-mono mt-0.5" dir="ltr">
                OUTPUT ➔ {job.outputDir}
              </p>
            </div>
            <div className="text-left">
              <span className="text-2xl font-mono font-black text-emerald-400">{job.overallPercent}%</span>
              <p className="text-[10px] text-slate-400">
                منجز {job.completedFiles} / {job.totalFiles} ملف
              </p>
            </div>
          </div>

          {/* Overall Progress Bar */}
          <div className="w-full h-3.5 rounded-full bg-slate-900 border border-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-500 ${
                job.stoppedByUser
                  ? 'bg-red-500'
                  : 'bg-gradient-to-r from-emerald-500 via-teal-400 to-cyan-400'
              }`}
              style={{ width: `${job.overallPercent}%` }}
            />
          </div>

          {/* Per-File Live Progress Cards */}
          <div className="space-y-2 max-h-[420px] overflow-y-auto pl-1">
            {job.files.map((f) => (
              <div
                key={f.filePath}
                className={`rounded-xl p-3.5 border space-y-2 ${
                  f.status === 'done' || f.status === 'clean'
                    ? 'bg-emerald-950/20 border-emerald-500/35'
                    : f.status === 'error' || f.status === 'stopped'
                    ? 'bg-red-950/20 border-red-500/35'
                    : f.status === 'pending'
                    ? 'bg-slate-950/60 border-slate-800'
                    : 'bg-indigo-950/25 border-indigo-500/50'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <Film className="h-4 w-4 text-emerald-400 shrink-0" />
                    <span className="font-extrabold text-white truncate">{f.fileName}</span>
                    <span className="text-[10px] text-slate-400 font-mono">({formatBytes(f.sizeBytes)})</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {f.cutsCount > 0 && (
                      <span className="rounded-md bg-rose-500/20 border border-rose-500/40 px-2 py-0.5 text-[10px] font-bold text-rose-300 flex items-center gap-1">
                        <Scissors className="h-3 w-3" />
                        حذف {f.cutsCount} لقطة ({f.totalCutSec}ث)
                      </span>
                    )}
                    {f.elapsedSec > 0 && (
                      <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[10px] font-mono text-indigo-300">
                        {f.elapsedSec}s
                      </span>
                    )}
                    <span className="font-mono font-black text-emerald-300 w-10 text-left">{f.percent}%</span>
                  </div>
                </div>

                {/* Individual File Progress Bar */}
                <div className="w-full h-1.5 rounded-full bg-slate-900 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      f.status === 'error' || f.status === 'stopped' ? 'bg-red-500' : 'bg-emerald-500'
                    }`}
                    style={{ width: `${f.percent}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-slate-300 font-bold">{f.stageText}</span>
                  {f.outputPath && (
                    <span className="font-mono text-[10px] text-emerald-400 truncate max-w-md" dir="ltr">
                      📁 {f.outputPath}
                    </span>
                  )}
                </div>

                {f.aiSummary && (
                  <div className="rounded-lg bg-slate-900/90 border border-indigo-500/30 px-2.5 py-1.5 text-[11px] font-bold text-indigo-200">
                    {f.aiSummary}
                  </div>
                )}

                {/* Detailed Exact Cut Timestamps & Reasons Breakdown */}
                {f.ranges.length > 0 && (
                  <div className="pt-1.5 border-t border-slate-800/70 space-y-1">
                    <p className="text-[11px] font-extrabold text-amber-300">
                      ✂️ تفاصيل اللقطات المقصوصة ({f.cutsCount} لقطة — إجمالي {f.totalCutSec} ثانية):
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {f.ranges.map((r, rIdx) => (
                        <span
                          key={rIdx}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-rose-950/50 border border-rose-500/40 px-2 py-1 text-[10px] text-rose-200"
                        >
                          <span className="font-mono font-black text-white" dir="ltr">
                            {fmtHMS(r.startSec)} ➔ {fmtHMS(r.endSec)}
                          </span>
                          <span className="rounded bg-black/40 px-1 font-mono text-amber-300">
                            {Math.max(1, Math.round(r.endSec - r.startSec))}ث
                          </span>
                          <span className="text-rose-300/90">{r.reason}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Selected Folder Videos Checklist (ONLY files in the chosen Input folder — NOT whole library!) */}
      {folderVideos.length > 0 && !job?.running && (
        <div className="studio-glass rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-white flex items-center gap-2">
              <Zap className="h-4 w-4 text-emerald-400" />
              ملفات المجلد المختار فقط ({selectedCount} / {folderVideos.length} محدد)
            </h3>
            <div className="flex gap-2 text-xs">
              <button
                onClick={() => {
                  const all: Record<string, boolean> = {};
                  for (const v of folderVideos) all[v.filePath] = true;
                  setSelectedPaths(all);
                }}
                className="text-emerald-400 hover:underline font-bold"
              >
                تحديد الكل
              </button>
              <button
                onClick={() => setSelectedPaths({})}
                className="text-slate-400 hover:underline font-bold"
              >
                إلغاء التحديد
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-72 overflow-y-auto pl-1">
            {folderVideos.map((v) => {
              const checked = Boolean(selectedPaths[v.filePath]);
              return (
                <label
                  key={v.filePath}
                  className={`flex items-center justify-between gap-2 rounded-xl p-2.5 border cursor-pointer transition text-xs ${
                    checked
                      ? 'bg-emerald-500/10 border-emerald-500/40 text-white'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => setSelectedPaths((p) => ({ ...p, [v.filePath]: !p[v.filePath] }))}
                      className="accent-emerald-500"
                    />
                    <span className="font-bold truncate">{v.fileName}</span>
                  </div>
                  <span className="font-mono text-[10px] text-slate-400 shrink-0">{formatBytes(v.sizeBytes)}</span>
                </label>
              );
            })}
          </div>
        </div>
      )}

      {/* Desktop & Drives Visual Folder Picker Modal */}
      {pickerTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-[#0D111A] border border-emerald-500/40 shadow-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <h3 className="text-sm font-black text-white flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-emerald-400" />
                {pickerTarget === 'input'
                  ? 'اختار مجلد الأفلام المصدر (INPUT) من الديسكتوب أو أي بارتيشن'
                  : 'اختار مجلد حفظ النسخ النظيفة (OUTPUT)'}
              </h3>
              <button
                onClick={() => setPickerTarget(null)}
                className="rounded-lg bg-slate-800 hover:bg-slate-700 p-1.5 text-slate-300"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {folderBrowser && (
              <div className="p-4 space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {folderBrowser.shortcuts.map((sc) => (
                    <button
                      key={sc.path}
                      onClick={() => openFolderBrowser(pickerTarget, sc.path)}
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

                <div className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <code className="font-mono text-emerald-300 truncate" dir="ltr">
                    {folderBrowser.currentDir}
                  </code>
                  <span className="shrink-0 rounded-md bg-emerald-500/20 text-emerald-300 px-2 py-0.5 font-bold text-[11px]">
                    {folderBrowser.videoCount} فيديو هنا
                  </span>
                </div>

                <div className="max-h-72 overflow-y-auto space-y-1 bg-slate-950/60 rounded-xl p-2 border border-slate-800/80">
                  {folderBrowser.parentDir && (
                    <button
                      onClick={() => openFolderBrowser(pickerTarget, folderBrowser.parentDir!)}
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
                        onClick={() => openFolderBrowser(pickerTarget, d.path)}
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
                    onClick={() => setPickerTarget(null)}
                    className="rounded-xl bg-slate-800 hover:bg-slate-700 px-4 py-2 text-xs font-bold text-slate-300"
                  >
                    إلغاء
                  </button>
                  <button
                    onClick={confirmPickedFolder}
                    className="rounded-xl bg-emerald-600 hover:bg-emerald-500 px-5 py-2 text-xs font-black text-white"
                  >
                    {pickerTarget === 'input' ? '✅ اعتماد مجلد المصدر (INPUT)' : '✅ اعتماد مجلد الخرج (OUTPUT)'}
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
