import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CalendarClock,
  Film,
  Megaphone,
  Plus,
  Sparkles,
  Trash2,
  Tv
} from 'lucide-react';
import { api, formatDuration } from '../api';
import type { Channel, MediaItem, ScheduleItem } from '../types';

interface Props {
  channels: Channel[];
  media: MediaItem[];
  onRefresh: () => void;
  onToast: (msg: string, type?: 'ok' | 'err') => void;
}

const typeBadge = (type?: string) => {
  switch (type) {
    case 'ad':
      return { label: 'إعلان تجاري', cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30' };
    case 'bumper':
      return { label: 'فاصل القناة', cls: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30' };
    case 'series':
      return { label: 'مسلسل', cls: 'bg-purple-500/15 text-purple-300 border-purple-500/30' };
    case 'live':
      return { label: 'بث مباشر', cls: 'bg-red-500/15 text-red-300 border-red-500/30' };
    default:
      return { label: 'فيلم', cls: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' };
  }
};

export const ScheduleView: React.FC<Props> = ({ channels, media, onRefresh, onToast }) => {
  const playoutChannels = channels.filter((c) => c.mode === 'playout');
  const [channelId, setChannelId] = useState<string>(playoutChannels[0]?.id || '');
  const [schedule, setSchedule] = useState<ScheduleItem[]>([]);
  const [everyN, setEveryN] = useState(1);
  const [includeBumpers, setIncludeBumpers] = useState(true);
  const [filterType, setFilterType] = useState<string>('all');

  const loadSchedule = async (id: string) => {
    if (!id) return;
    try {
      const items = await api.getSchedule(id);
      setSchedule(items);
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  useEffect(() => {
    if (!channelId && playoutChannels[0]) setChannelId(playoutChannels[0].id);
  }, [channels.length]);

  useEffect(() => {
    if (channelId) loadSchedule(channelId);
  }, [channelId]);

  const handleAdd = async (mediaId: string) => {
    if (!channelId) return;
    try {
      const updated = await api.addScheduleItem(channelId, mediaId);
      setSchedule(updated);
      onToast('تمت الإضافة لجدول البث');
      onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const handleDelete = async (itemId: string) => {
    if (!channelId) return;
    try {
      const updated = await api.deleteScheduleItem(channelId, itemId);
      setSchedule(updated);
      onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= schedule.length) return;
    const copy = [...schedule];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    setSchedule(copy);
    try {
      await api.reorderSchedule(
        channelId,
        copy.map((i) => i.id)
      );
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  const handleAutoAds = async () => {
    if (!channelId) return;
    try {
      const updated = await api.autoInjectAds(channelId, everyN, includeBumpers);
      setSchedule(updated);
      onToast('تم حقن الفواصل والإعلانات تلقائياً في جدول البث!');
      onRefresh();
    } catch (err) {
      onToast((err as Error).message, 'err');
    }
  };

  // Compute broadcast timeline start/stop clock starting from current time
  let cursorMs = Date.now();
  const totalSec = schedule.reduce((acc, s) => acc + Math.max(s.media?.duration || 60, 10), 0);

  const fmtTime = (ms: number) =>
    new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const filteredMedia = filterType === 'all' ? media : media.filter((m) => m.type === filterType);

  return (
    <div className="space-y-6">
      {/* Header Controls */}
      <div className="studio-glass rounded-2xl p-4 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <CalendarClock className="h-6 w-6 text-indigo-400 shrink-0" />
          <div>
            <h2 className="text-lg font-black text-white">جدول البث الذكي وحقن الإعلانات (Playout Timeline)</h2>
            <p className="text-xs text-slate-400">
              رتب الأفلام والمسلسلات واحقن الفواصل الإعلانية تلقائياً — يتم تحديث الـ EPG أوتوماتيك!
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={channelId}
            onChange={(e) => setChannelId(e.target.value)}
            className="rounded-xl bg-slate-900 border border-slate-700 px-3.5 py-2 text-sm font-bold text-white"
          >
            {playoutChannels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <div className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-xs font-mono text-indigo-300">
            إجمالي الدورة: {formatDuration(totalSec)}
          </div>
        </div>
      </div>

      {/* Auto-Commercial Injection Bar */}
      <div className="studio-glass rounded-2xl p-4 border-amber-500/30 flex flex-col md:flex-row items-start md:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Megaphone className="h-5 w-5 text-amber-400" />
          <div className="text-xs">
            <p className="font-extrabold text-white">حقن الإعلانات والفواصل تلقائياً (Auto Commercial Breaks)</p>
            <p className="text-slate-400">يدرج إعلاناً وفاصلاً من المكتبة بين كل عدد محدد من الأفلام تلقائياً</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex items-center gap-1.5 text-slate-300">
            <span>إعلان بعد كل</span>
            <select
              value={everyN}
              onChange={(e) => setEveryN(Number(e.target.value))}
              className="rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 font-bold text-white"
            >
              <option value={1}>1 فيلم</option>
              <option value={2}>2 فيلم</option>
              <option value={3}>3 أفلام</option>
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={includeBumpers}
              onChange={(e) => setIncludeBumpers(e.target.checked)}
              className="accent-amber-500"
            />
            <span>إضافة فاصل القناة (Bumper)</span>
          </label>
          <button
            onClick={handleAutoAds}
            className="flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black px-4 py-2 transition"
          >
            <Sparkles className="h-3.5 w-3.5" />
            توزيع الإعلانات تلقائياً
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Timeline (7 cols) */}
        <div className="xl:col-span-7 studio-glass rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Tv className="h-4 w-4 text-indigo-400" />
              قائمة البث المرتبة ({schedule.length} عنصر)
            </h3>
            <span className="text-[11px] text-slate-400">بث متواصل 24/7 (Loop)</span>
          </div>

          {schedule.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 py-14 text-center text-slate-500 text-sm">
              جدول البث فارغ حالياً — اختر أفلاماً أو إعلانات من القائمة المجاورة لإضافتها.
            </div>
          ) : (
            <div className="space-y-2 max-h-[600px] overflow-y-auto pl-1">
              {schedule.map((item, idx) => {
                const dur = Math.max(item.media?.duration || 60, 10);
                const startStr = fmtTime(cursorMs);
                cursorMs += dur * 1000;
                const endStr = fmtTime(cursorMs);
                const badge = typeBadge(item.media?.type);

                return (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 rounded-xl bg-slate-950/90 border border-slate-800 hover:border-slate-700 p-3 transition"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-xs text-slate-500 w-5 text-center">
                        {idx + 1}
                      </span>
                      <div className="rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5 font-mono text-[11px] text-indigo-300 shrink-0" dir="ltr">
                        {startStr} → {endStr}
                      </div>
                      <div className="min-w-0">
                        <p className="font-bold text-sm text-white truncate">
                          {item.media?.title || 'ملف محذوف'}
                        </p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold border ${badge.cls}`}>
                            {badge.label}
                          </span>
                          <span className="text-[11px] font-mono text-slate-400">
                            {formatDuration(dur)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => handleMove(idx, -1)}
                        disabled={idx === 0}
                        className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => handleMove(idx, 1)}
                        disabled={idx === schedule.length - 1}
                        className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => handleDelete(item.id)}
                        className="p-1.5 rounded-lg bg-slate-900 hover:bg-red-950 text-slate-400 hover:text-red-400"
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

        {/* Media Picker (5 cols) */}
        <div className="xl:col-span-5 studio-glass rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Film className="h-4 w-4 text-amber-400" />
              إضافة من المكتبة
            </h3>
            <div className="flex gap-1 text-[11px]">
              {[
                ['all', 'الكل'],
                ['movie', 'أفلام'],
                ['ad', 'إعلانات'],
                ['bumper', 'فواصل']
              ].map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setFilterType(key)}
                  className={`px-2 py-1 rounded-lg font-bold transition ${
                    filterType === key ? 'bg-indigo-600 text-white' : 'bg-slate-900 text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 max-h-[560px] overflow-y-auto pl-1">
            {filteredMedia.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-10">
                لا توجد ملفات في هذا التصنيف. ارفع ملفات من صفحة "مكتبة الأفلام والإعلانات".
              </p>
            ) : (
              filteredMedia.map((m) => {
                const badge = typeBadge(m.type);
                return (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-2 rounded-xl bg-slate-950/80 border border-slate-800 p-2.5"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">{m.title}</p>
                      <div className="flex items-center gap-2 mt-1">
                        <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold border ${badge.cls}`}>
                          {badge.label}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">
                          {formatDuration(m.duration)}
                        </span>
                      </div>
                    </div>
                    <button
                      onClick={() => handleAdd(m.id)}
                      className="flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1.5 text-xs font-bold text-white shrink-0 transition"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      إضافة
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
