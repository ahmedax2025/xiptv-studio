import React, { useState } from 'react';
import { Check, Copy, Download, Radio, Server, Terminal } from 'lucide-react';
import type { Channel, LogEntry, SystemStatus } from '../types';

interface Props {
  channels: Channel[];
  system: SystemStatus | null;
  logs: LogEntry[];
  onToast: (msg: string, type?: 'ok' | 'err') => void;
}

export const IptvExportView: React.FC<Props> = ({ channels, system, logs, onToast }) => {
  const [copied, setCopied] = useState<string | null>(null);
  const [logFilter, setLogFilter] = useState<string>('all');
  const baseUrl = system?.publicBaseUrl || window.location.origin;

  const copy = (key: string, val: string) => {
    navigator.clipboard.writeText(val);
    setCopied(key);
    onToast('تم النسخ!');
    setTimeout(() => setCopied(null), 1600);
  };

  const filteredLogs = logFilter === 'all' ? logs : logs.filter((l) => l.channelId === logFilter);

  return (
    <div className="space-y-6">
      {/* Main IPTV Integration Endpoints */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="studio-glass rounded-2xl p-5 space-y-3 border-indigo-500/30">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-black text-white flex items-center gap-2">
              <Server className="h-5 w-5 text-indigo-400" />
              ملف قنوات IPTV الموحد (M3U Playlist)
            </h3>
            <a
              href="/playlist.m3u"
              download="xiptv-playlist.m3u"
              className="flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-bold text-white"
            >
              <Download className="h-3.5 w-3.5" />
              تحميل M3U
            </a>
          </div>
          <p className="text-xs text-slate-400">
            اربط هذا الرابط مباشرة في XUI.one أو Xtream UI أو TiviMate أو IPTV Smarters لاستيراد كل قنواتك الخاصة مع اللوجو و EPG تلقائياً.
          </p>
          <div className="flex items-center gap-2 rounded-xl bg-slate-950 border border-slate-800 p-3">
            <code className="flex-1 text-xs font-mono text-indigo-300 truncate" dir="ltr">
              {baseUrl}/playlist.m3u
            </code>
            <button
              onClick={() => copy('m3u', `${baseUrl}/playlist.m3u`)}
              className="rounded-lg bg-slate-800 hover:bg-slate-700 p-2 text-white"
            >
              {copied === 'm3u' ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div className="studio-glass rounded-2xl p-5 space-y-3 border-amber-500/30">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-black text-white flex items-center gap-2">
              <Radio className="h-5 w-5 text-amber-400" />
              دليل البرامج الإلكتروني (XMLTV EPG)
            </h3>
            <a
              href="/epg.xml"
              download="xiptv-epg.xml"
              className="flex items-center gap-1 rounded-lg bg-amber-500 hover:bg-amber-400 px-3 py-1.5 text-xs font-bold text-slate-950"
            >
              <Download className="h-3.5 w-3.5" />
              تحميل XML
            </a>
          </div>
          <p className="text-xs text-slate-400">
            يتم توليده ديناميكياً لـ 24 ساعة قادمة من جدول البث وأسماء المباريات المباشرة في XIPTV Studio.
          </p>
          <div className="flex items-center gap-2 rounded-xl bg-slate-950 border border-slate-800 p-3">
            <code className="flex-1 text-xs font-mono text-amber-300 truncate" dir="ltr">
              {baseUrl}/epg.xml
            </code>
            <button
              onClick={() => copy('epg', `${baseUrl}/epg.xml`)}
              className="rounded-lg bg-slate-800 hover:bg-slate-700 p-2 text-white"
            >
              {copied === 'epg' ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </div>

      {/* Per-Channel Direct HLS Links */}
      <div className="studio-glass rounded-2xl p-5 space-y-3">
        <h3 className="text-sm font-extrabold text-white">روابط البث المباشر لكل قناة (Direct HLS .m3u8)</h3>
        <div className="space-y-2">
          {channels.map((ch) => {
            const url = `${baseUrl}/hls/${ch.slug}/index.m3u8`;
            return (
              <div
                key={ch.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl bg-slate-950/90 border border-slate-800 p-3"
              >
                <div>
                  <p className="text-sm font-bold text-white">{ch.name}</p>
                  <p className="text-[11px] text-slate-400 font-mono">
                    tvg-id: {ch.epg_id || ch.slug} • {ch.resolution}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <code className="text-xs font-mono text-emerald-300 bg-slate-900 px-2.5 py-1.5 rounded-lg truncate max-w-md" dir="ltr">
                    {url}
                  </code>
                  <button
                    onClick={() => copy(ch.id, url)}
                    className="rounded-lg bg-slate-800 hover:bg-slate-700 p-2 text-white shrink-0"
                  >
                    {copied === ch.id ? (
                      <Check className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Real-time FFmpeg Broadcast Logs */}
      <div className="studio-glass rounded-2xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
            <Terminal className="h-4 w-4 text-emerald-400" />
            سجل محرك البث المباشر (FFmpeg Live Console)
          </h3>
          <select
            value={logFilter}
            onChange={(e) => setLogFilter(e.target.value)}
            className="rounded-lg bg-slate-900 border border-slate-700 px-3 py-1.5 text-xs text-white"
          >
            <option value="all">كل القنوات</option>
            {channels.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div
          dir="ltr"
          className="h-64 overflow-y-auto rounded-xl bg-[#05070B] border border-slate-800 p-3 font-mono text-[11px] space-y-1"
        >
          {filteredLogs.length === 0 ? (
            <p className="text-slate-600">No broadcast logs yet. Start a channel to view live FFmpeg output...</p>
          ) : (
            filteredLogs.map((l, i) => (
              <div key={i} className="flex gap-2">
                <span className="text-slate-600 shrink-0">
                  {new Date(l.timestamp).toLocaleTimeString('en-GB')}
                </span>
                <span
                  className={
                    l.level === 'error'
                      ? 'text-red-400'
                      : l.level === 'warn'
                      ? 'text-amber-400'
                      : l.level === 'info'
                      ? 'text-emerald-400'
                      : 'text-slate-400'
                  }
                >
                  {l.message}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
