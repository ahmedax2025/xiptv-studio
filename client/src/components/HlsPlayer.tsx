import React, { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Maximize2, Radio, Volume2, VolumeX, RefreshCw } from 'lucide-react';

interface HlsPlayerProps {
  src: string;
  isLive: boolean;
  channelName: string;
  resolution?: string;
  compact?: boolean;
}

export const HlsPlayer: React.FC<HlsPlayerProps> = ({
  src,
  isLive,
  channelName,
  resolution = '1280x720',
  compact = false
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const [muted, setMuted] = useState(true);
  const [statusText, setStatusText] = useState<'idle' | 'loading' | 'playing' | 'waiting'>('idle');
  const [reloadKey, setReloadKey] = useState(0);
  const [levels, setLevels] = useState<{ index: number; label: string; height: number }[]>([]);
  const [selectedLevel, setSelectedLevel] = useState<number>(-1); // -1 = Auto ABR
  const [activeHeight, setActiveHeight] = useState<number>(0);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !isLive || !src) {
      setStatusText('idle');
      setLevels([]);
      setSelectedLevel(-1);
      setActiveHeight(0);
      return;
    }

    setStatusText('loading');
    let hls: Hls | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const attach = () => {
      const bustSrc = `${src}?t=${Date.now()}`;
      if (Hls.isSupported()) {
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: false,
          liveSyncDurationCount: 5,
          liveMaxLatencyDurationCount: 9,
          maxBufferLength: 45,
          manifestLoadingMaxRetry: 10,
          manifestLoadingRetryDelay: 1500
        });
        hlsRef.current = hls;
        hls.loadSource(bustSrc);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, (_ev, data) => {
          const parsedLevels = (data.levels || []).map((lv, idx) => {
            const urlName = String(lv.url?.[0] || '');
            const isSource = urlName.includes('vsource_');
            const label = isSource
              ? `الأصلية (${lv.height >= 2160 ? '4K 2160p' : lv.height ? `${lv.height}p` : 'Source'})`
              : lv.height >= 2160
              ? '4K 2160p'
              : lv.height
              ? `${lv.height}p`
              : `Track ${idx + 1}`;
            return { index: idx, label, height: lv.height || 0 };
          });
          setLevels(parsedLevels);
          setSelectedLevel(-1);
          video.play().catch(() => {});
          setStatusText('playing');
        });
        hls.on(Hls.Events.LEVEL_SWITCHED, (_ev, data) => {
          const lv = hls?.levels?.[data.level];
          if (lv?.height) setActiveHeight(lv.height);
        });
        hls.on(Hls.Events.ERROR, (_ev, data) => {
          if (data.fatal) {
            setStatusText('waiting');
            hls?.destroy();
            hlsRef.current = null;
            retryTimer = setTimeout(() => setReloadKey((k) => k + 1), 2500);
          }
        });
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
        video.src = bustSrc;
        video.play().catch(() => {});
        setStatusText('playing');
      }
    };

    attach();

    return () => {
      if (retryTimer) clearTimeout(retryTimer);
      if (hls) hls.destroy();
      hlsRef.current = null;
    };
  }, [src, isLive, reloadKey]);

  const handleQualityChange = (levelIdx: number) => {
    setSelectedLevel(levelIdx);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIdx; // -1 = Auto ABR, >= 0 = Lock specific quality
    }
  };

  const toggleFullscreen = () => {
    if (videoRef.current?.requestFullscreen) {
      videoRef.current.requestFullscreen();
    }
  };

  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-[#05070B] border border-slate-800/80 group">
      {isLive ? (
        <>
          <video
            ref={videoRef}
            muted={muted}
            playsInline
            autoPlay
            className="h-full w-full object-contain bg-black"
          />

          {/* Top Broadcast HUD */}
          <div className="absolute top-2.5 right-2.5 left-2.5 flex items-center justify-between pointer-events-none">
            <div className="flex items-center gap-1.5 rounded-md bg-red-600/90 px-2 py-0.5 text-[11px] font-bold tracking-wider text-white shadow-lg">
              <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
              ON AIR
            </div>
            <div className="rounded-md bg-black/70 backdrop-blur-md px-2 py-0.5 font-mono text-[11px] text-slate-200 border border-white/10">
              {activeHeight > 0 ? `${activeHeight}p${selectedLevel === -1 ? ' AUTO' : ''}` : resolution}
            </div>
          </div>

          {statusText === 'waiting' || statusText === 'loading' ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/60 backdrop-blur-xs gap-2">
              <RefreshCw className="h-6 w-6 text-indigo-400 animate-spin" />
              <span className="text-xs text-slate-300">جاري تهيئة مقاطع البث HLS...</span>
            </div>
          ) : null}

          {/* Bottom Controls */}
          <div className="absolute bottom-2 right-2 left-2 flex items-center justify-between opacity-0 group-hover:opacity-100 transition-opacity">
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setMuted((m) => !m)}
                className="rounded-lg bg-black/75 hover:bg-indigo-600 p-1.5 text-white transition"
                title={muted ? 'تشغيل الصوت' : 'كتم الصوت'}
              >
                {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
              </button>
              <button
                onClick={() => setReloadKey((k) => k + 1)}
                className="rounded-lg bg-black/75 hover:bg-indigo-600 p-1.5 text-white transition"
                title="تحديث البث"
              >
                <RefreshCw className="h-4 w-4" />
              </button>
            </div>
            <div className="flex items-center gap-1.5">
              {levels.length > 1 && (
                <select
                  value={selectedLevel}
                  onChange={(e) => handleQualityChange(Number(e.target.value))}
                  className="rounded-lg bg-black/85 border border-indigo-500/50 px-2 py-1 text-[11px] font-bold text-white outline-none cursor-pointer"
                  title="تبديل جودة البث (تلقائي حسب السرعة أو تثبيت جودة)"
                >
                  <option value={-1}>⚡ تلقائي (Auto{activeHeight ? ` ${activeHeight}p` : ''})</option>
                  {levels.map((lv) => (
                    <option key={lv.index} value={lv.index}>
                      {lv.label}
                    </option>
                  ))}
                </select>
              )}
              <button
                onClick={toggleFullscreen}
                className="rounded-lg bg-black/75 hover:bg-indigo-600 p-1.5 text-white transition"
                title="ملء الشاشة"
              >
                <Maximize2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        </>
      ) : (
        <div className="absolute inset-0 broadcast-grid-bg flex flex-col items-center justify-center text-center p-4">
          <div className="h-12 w-12 rounded-2xl bg-slate-900/90 border border-slate-800 flex items-center justify-center mb-2.5">
            <Radio className={`${compact ? 'h-5 w-5' : 'h-6 w-6'} text-slate-500`} />
          </div>
          <p className="text-sm font-bold text-slate-300">{channelName}</p>
          <p className="text-xs text-slate-500 mt-0.5">البث متوقف حالياً — اضغط تشغيل لبدء البث المباشر</p>
        </div>
      )}
    </div>
  );
};
