import React, { useState } from 'react';
import {
  CheckCircle2,
  CopyCheck,
  Film,
  FolderSearch,
  Globe,
  Link as LinkIcon,
  ListPlus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  XCircle
} from 'lucide-react';
import { api, formatBytes, formatDuration } from '../api';
import type { MediaItem } from '../types';

interface Props {
  media: MediaItem[];
  onRefresh: () => void;
  onToast: (msg: string, type?: 'ok' | 'err') => void;
}

export const MediaLibraryView: React.FC<Props> = ({ media, onRefresh, onToast }) => {
  const [tab, setTab] = useState<'all' | 'movie' | 'series' | 'ad' | 'bumper' | 'live'>('all');
  const [ingestMode, setIngestMode] = useState<'upload' | 'url' | 'bulk' | 'folder' | 'tmdb'>('upload');
  const [searchText, setSearchText] = useState('');

  // Upload
  const [uploadTitle, setUploadTitle] = useState('');
  const [uploadType, setUploadType] = useState('movie');
  const [uploadCat, setUploadCat] = useState('أفلام');
  const [uploading, setUploading] = useState(false);

  // URL
  const [urlTitle, setUrlTitle] = useState('');
  const [remoteUrl, setRemoteUrl] = useState('');
  const [urlType, setUrlType] = useState('movie');
  const [addingUrl, setAddingUrl] = useState(false);

  // Bulk M3U/TXT
  const [bulkText, setBulkText] = useState('');
  const [bulkType, setBulkType] = useState('movie');
  const [importingBulk, setImportingBulk] = useState(false);

  // Folder
  const [folderPath, setFolderPath] = useState('');
  const [folderType, setFolderType] = useState('movie');
  const [scanning, setScanning] = useState(false);

  // TMDB
  const [tmdbQuery, setTmdbQuery] = useState('');
  const [tmdbType, setTmdbType] = useState<'movie' | 'tv'>('movie');
  const [tmdbResults, setTmdbResults] = useState<
    { tmdb_id: string; title: string; year: string; poster_url: string; description: string; media_type: string }[]
  >([]);
  const [searchingTmdb, setSearchingTmdb] = useState(false);

  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [dupCount, setDupCount] = useState<number | null>(null);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      await api.uploadMedia(file, {
        title: uploadTitle.trim() || file.name.replace(/\.[^.]+$/, ''),
        type: uploadType,
        category: uploadCat,
        description: ''
      });
      setUploadTitle('');
      onToast('تم رفع الملف وتحليل جودته بـ FFprobe!');
      onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setUploading(false);
    }
  };

  const handleBulkImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkText.trim()) return;
    setImportingBulk(true);
    try {
      const res = await api.bulkImport(bulkText, bulkType, 'استيراد جماعي');
      setBulkText('');
      onToast(`تم استيراد ${res.imported.length} عنصر (تخطي ${res.skipped} مكرر)`);
      onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setImportingBulk(false);
    }
  };

  const handleTmdbSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tmdbQuery.trim()) return;
    setSearchingTmdb(true);
    try {
      const results = await api.searchTmdb(tmdbQuery.trim(), tmdbType);
      setTmdbResults(results);
      if (results.length === 0) onToast('لا توجد نتائج على TMDB', 'err');
    } catch (err) {
      onToast((err as Error).message, 'err');
    } finally {
      setSearchingTmdb(false);
    }
  };

  const filtered = media.filter((m) => {
    if (tab !== 'all' && m.type !== tab) return false;
    if (searchText.trim() && !m.title.toLowerCase().includes(searchText.trim().toLowerCase())) return false;
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Ingestion Console */}
      <div className="studio-glass rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-black text-white flex items-center gap-2">
            <Film className="h-5 w-5 text-indigo-400" />
            مكتبة الأفلام والمسلسلات ومصادر المحتوى
          </h2>

          <div className="flex flex-wrap rounded-xl bg-slate-950 p-1 border border-slate-800 text-xs font-bold gap-1">
            {(
              [
                ['upload', 'رفع ملف', <Upload className="h-3.5 w-3.5" />],
                ['url', 'رابط مباشر', <LinkIcon className="h-3.5 w-3.5" />],
                ['bulk', 'استيراد جماعي M3U/TXT', <ListPlus className="h-3.5 w-3.5" />],
                ['folder', 'مسح فولدر', <FolderSearch className="h-3.5 w-3.5" />],
                ['tmdb', 'جلب من TMDB', <Sparkles className="h-3.5 w-3.5" />]
              ] as const
            ).map(([k, label, icon]) => (
              <button
                key={k}
                onClick={() => setIngestMode(k)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition ${
                  ingestMode === k ? 'bg-indigo-600 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {icon}
                {label}
              </button>
            ))}
          </div>
        </div>

        {ingestMode === 'upload' && (
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-xs text-slate-400 mb-1">العنوان</label>
              <input
                value={uploadTitle}
                onChange={(e) => setUploadTitle(e.target.value)}
                placeholder="اسم الفيلم / الحلقة / الإعلان"
                className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">النوع</label>
              <select
                value={uploadType}
                onChange={(e) => setUploadType(e.target.value)}
                className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-sm text-white"
              >
                <option value="movie">فيلم (Movie)</option>
                <option value="series">مسلسل (Series)</option>
                <option value="ad">إعلان (Commercial)</option>
                <option value="bumper">فاصل قناة (Bumper)</option>
                <option value="intro">إنترو (Intro)</option>
                <option value="outro">أوترو (Outro)</option>
                <option value="promo">برومو (Promo)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">التصنيف</label>
              <input
                value={uploadCat}
                onChange={(e) => setUploadCat(e.target.value)}
                className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-sm text-white"
              />
            </div>
            <label className="cursor-pointer flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 py-2.5 text-sm font-bold text-white">
              <Upload className="h-4 w-4" />
              {uploading ? 'جاري الرفع...' : 'رفع فيديو (MP4/MKV/TS)'}
              <input type="file" accept="video/*" className="hidden" disabled={uploading} onChange={handleFileUpload} />
            </label>
          </div>
        )}

        {ingestMode === 'url' && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!remoteUrl.trim()) return;
              setAddingUrl(true);
              try {
                await api.addMediaUrl({
                  title: urlTitle.trim() || 'رابط VOD',
                  url: remoteUrl.trim(),
                  type: urlType,
                  category: 'VOD خارجي'
                });
                setUrlTitle('');
                setRemoteUrl('');
                onToast('تمت إضافة الرابط وفحصه!');
                onRefresh();
              } catch (err) {
                onToast((err as Error).message, 'err');
              } finally {
                setAddingUrl(false);
              }
            }}
            className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
          >
            <input
              value={urlTitle}
              onChange={(e) => setUrlTitle(e.target.value)}
              placeholder="اسم الفيلم / البث"
              className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-sm text-white"
            />
            <input
              dir="ltr"
              required
              value={remoteUrl}
              onChange={(e) => setRemoteUrl(e.target.value)}
              placeholder="HTTP / HTTPS / M3U8 / RTMP / SRT / Plex / Jellyfin URL"
              className="md:col-span-2 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs font-mono text-white"
            />
            <div className="flex gap-2">
              <select
                value={urlType}
                onChange={(e) => setUrlType(e.target.value)}
                className="rounded-xl bg-slate-950 border border-slate-800 px-2 py-2 text-xs text-white"
              >
                <option value="movie">فيلم</option>
                <option value="series">مسلسل</option>
                <option value="ad">إعلان</option>
                <option value="live">بث</option>
              </select>
              <button
                type="submit"
                disabled={addingUrl}
                className="flex-1 rounded-xl bg-indigo-600 py-2 text-xs font-bold text-white"
              >
                {addingUrl ? '...' : 'إضافة'}
              </button>
            </div>
          </form>
        )}

        {ingestMode === 'bulk' && (
          <form onSubmit={handleBulkImport} className="space-y-3">
            <textarea
              dir="ltr"
              rows={4}
              value={bulkText}
              onChange={(e) => setBulkText(e.target.value)}
              placeholder={'الصق قائمة M3U / M3U8 أو روابط TXT (كل رابط في سطر)...\n#EXTINF:-1,Movie 1\nhttps://server.com/movie1.mp4'}
              className="w-full rounded-xl bg-slate-950 border border-slate-800 p-3 text-xs font-mono text-white"
            />
            <div className="flex items-center justify-between gap-2">
              <select
                value={bulkType}
                onChange={(e) => setBulkType(e.target.value)}
                className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
              >
                <option value="movie">أفلام</option>
                <option value="series">مسلسلات</option>
                <option value="ad">إعلانات</option>
                <option value="live">بث مباشر</option>
              </select>
              <button
                type="submit"
                disabled={importingBulk}
                className="rounded-xl bg-indigo-600 hover:bg-indigo-500 px-5 py-2 text-xs font-bold text-white"
              >
                {importingBulk ? 'جاري الاستيراد...' : 'استيراد القائمة بالجملة'}
              </button>
            </div>
          </form>
        )}

        {ingestMode === 'folder' && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setScanning(true);
              try {
                const res = await api.scanFolder({ folderPath: folderPath.trim(), type: folderType, category: 'مجلد محلي' });
                onToast(`تم استيراد ${res.importedCount} ملف!`);
                onRefresh();
              } catch (err) {
                onToast((err as Error).message, 'err');
              } finally {
                setScanning(false);
              }
            }}
            className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
          >
            <input
              dir="ltr"
              required
              value={folderPath}
              onChange={(e) => setFolderPath(e.target.value)}
              placeholder="F:\Movies  أو  /mnt/vod/movies"
              className="md:col-span-2 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs font-mono text-white"
            />
            <select
              value={folderType}
              onChange={(e) => setFolderType(e.target.value)}
              className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
            >
              <option value="movie">أفلام</option>
              <option value="series">مسلسلات</option>
              <option value="ad">إعلانات</option>
              <option value="bumper">فواصل</option>
            </select>
            <button type="submit" disabled={scanning} className="rounded-xl bg-emerald-600 py-2 text-xs font-bold text-white">
              {scanning ? 'جاري المسح...' : 'مسح واستيراد'}
            </button>
          </form>
        )}

        {ingestMode === 'tmdb' && (
          <div className="space-y-3">
            <form onSubmit={handleTmdbSearch} className="flex flex-wrap gap-2">
              <input
                value={tmdbQuery}
                onChange={(e) => setTmdbQuery(e.target.value)}
                placeholder="ابحث باسم الفيلم أو المسلسل على TMDB..."
                className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-sm text-white"
              />
              <select
                value={tmdbType}
                onChange={(e) => setTmdbType(e.target.value as 'movie' | 'tv')}
                className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs text-white"
              >
                <option value="movie">أفلام</option>
                <option value="tv">مسلسلات</option>
              </select>
              <button
                type="submit"
                disabled={searchingTmdb}
                className="rounded-xl bg-amber-500 text-slate-950 font-black px-5 py-2 text-xs"
              >
                {searchingTmdb ? 'جاري البحث...' : 'بحث TMDB'}
              </button>
            </form>
            {tmdbResults.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-64 overflow-y-auto">
                {tmdbResults.map((r) => (
                  <div key={r.tmdb_id} className="flex gap-3 rounded-xl bg-slate-950 border border-slate-800 p-2.5">
                    {r.poster_url && (
                      <img src={r.poster_url} alt={r.title} className="h-16 w-12 object-cover rounded-lg shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-white truncate">
                        {r.title} ({r.year})
                      </p>
                      <p className="text-[11px] text-slate-400 line-clamp-2">{r.description}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Filter, Search & Duplicate Detector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', 'الكل'],
              ['movie', 'أفلام'],
              ['series', 'مسلسلات'],
              ['ad', 'إعلانات'],
              ['bumper', 'فواصل'],
              ['live', 'مباشر']
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                tab === k ? 'bg-indigo-600 text-white' : 'bg-slate-900 text-slate-400 border border-slate-800'
              }`}
            >
              {label} ({k === 'all' ? media.length : media.filter((m) => m.type === k).length})
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-500 absolute top-2.5 right-3" />
            <input
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="بحث في المكتبة..."
              className="rounded-xl bg-slate-900 border border-slate-800 pr-8 pl-3 py-1.5 text-xs text-white"
            />
          </div>
          <button
            onClick={async () => {
              const res = await api.getDuplicates();
              setDupCount(res.duplicates.length);
              onToast(
                res.duplicates.length === 0
                  ? 'ممتاز! لا يوجد محتوى مكرر في المكتبة.'
                  : `تم اكتشاف ${res.duplicates.length} عنوان مكرر!`
              );
            }}
            className="flex items-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 px-3 py-1.5 text-xs font-bold text-slate-300"
          >
            <CopyCheck className="h-3.5 w-3.5 text-amber-400" />
            فحص المكرر {dupCount !== null ? `(${dupCount})` : ''}
          </button>
        </div>
      </div>

      {/* Media Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {filtered.map((item) => (
          <div key={item.id} className="studio-glass rounded-2xl overflow-hidden flex flex-col justify-between group">
            <div>
              <div className="relative aspect-video bg-slate-950 overflow-hidden">
                {item.poster_url || item.thumbnail ? (
                  <img
                    src={item.poster_url || item.thumbnail}
                    alt={item.title}
                    className="h-full w-full object-cover group-hover:scale-105 transition duration-300"
                  />
                ) : (
                  <div className="h-full w-full flex items-center justify-center broadcast-grid-bg">
                    {item.source_type === 'url' ? (
                      <Globe className="h-8 w-8 text-indigo-400/50" />
                    ) : (
                      <Film className="h-8 w-8 text-slate-600" />
                    )}
                  </div>
                )}
                <span className="absolute bottom-2 left-2 rounded bg-black/80 px-2 py-0.5 font-mono text-[11px] text-white">
                  {formatDuration(item.duration)}
                </span>
                <span className="absolute top-2 right-2 rounded bg-indigo-600/90 px-2 py-0.5 text-[10px] font-bold text-white uppercase">
                  {item.type}
                </span>
                {item.preprocessed_path && (
                  <span className="absolute top-2 left-2 rounded bg-emerald-600/90 px-2 py-0.5 text-[10px] font-bold text-white">
                    READY COPY
                  </span>
                )}
              </div>
              <div className="p-3.5">
                <h4 className="font-bold text-sm text-white truncate">{item.title}</h4>
                <p className="text-[11px] font-mono text-slate-400 mt-1">
                  {item.width}x{item.height} • {item.codec || 'h264'} • {formatBytes(item.size_bytes)}
                </p>
              </div>
            </div>

            <div className="px-3.5 pb-3 flex items-center justify-between text-[11px]">
              <button
                disabled={checkingId === item.id}
                onClick={async () => {
                  setCheckingId(item.id);
                  try {
                    const r = await api.validateMedia(item.id);
                    onToast(r.ok ? 'المصدر سليم ويعمل!' : 'المصدر تالف أو غير متاح', r.ok ? 'ok' : 'err');
                    onRefresh();
                  } finally {
                    setCheckingId(null);
                  }
                }}
                className="flex items-center gap-1 text-slate-400 hover:text-emerald-400"
              >
                {item.source_status === 'broken' ? (
                  <XCircle className="h-3.5 w-3.5 text-red-400" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                )}
                {checkingId === item.id ? 'فحص...' : item.source_status === 'broken' ? 'تالف' : 'فحص المصدر'}
              </button>

              <button
                onClick={async () => {
                  if (!confirm('حذف الملف؟')) return;
                  await api.deleteMedia(item.id);
                  onRefresh();
                }}
                className="text-slate-500 hover:text-red-400"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
