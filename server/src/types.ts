export type ChannelMode = 'playout' | 'timeshift_mux';
export type ChannelType =
  | 'movies'
  | 'series'
  | 'kids'
  | 'documentary'
  | 'music'
  | 'live'
  | 'mixed'
  | 'events';
export type PlaybackMode =
  | 'sequential'
  | 'random'
  | 'shuffle'
  | 'loop'
  | 'smart_shuffle'
  | 'scheduled'
  | 'manual';
export type QualityPreset =
  | 'ultra_low_cpu'
  | 'low_bandwidth'
  | 'balanced'
  | 'high_quality'
  | 'gpu_optimized'
  | 'stream_copy';
export type LogoPosition = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type MediaType = 'movie' | 'series' | 'ad' | 'bumper' | 'intro' | 'outro' | 'promo' | 'live';
export type MediaSourceType = 'upload' | 'local' | 'url';
export type UserRole = 'admin' | 'operator' | 'viewer';

export interface ChannelPackage {
  id: string;
  name: string;
  slug: string;
  description: string;
  color: string;
  sort_order: number;
  created_at: string;
}

export interface Channel {
  id: string;
  name: string;
  slug: string;
  mode: ChannelMode;
  channel_type: ChannelType;
  package_id: string;
  description: string;
  category: string;
  epg_id: string;
  resolution: string;
  fps: number;
  video_bitrate: string;
  audio_bitrate: string;
  video_codec: string;
  audio_codec: string;
  quality_preset: QualityPreset;
  abr_enabled: number;
  hw_accel: string;
  cpu_threads: number;
  playback_mode: PlaybackMode;
  is_saved_channel: number;
  backup_source_url: string;
  stream_token_required: number;
  stream_token: string;
  node_id: string;
  logo_path: string;
  logo_position: LogoPosition;
  logo_x: number;
  logo_y: number;
  logo_scale: number;
  logo_opacity: number;
  logo_margin: number;
  logo_animation?: 'none' | 'spin3d' | 'rotate' | 'sway';
  delogo_x: number;
  delogo_y: number;
  delogo_w: number;
  delogo_h: number;
  ticker_enabled: number;
  ticker_text: string;
  ticker_bg_color: string;
  ticker_text_color: string;
  ticker_speed: number;
  overlay_show_now: number;
  overlay_show_next: number;
  overlay_show_live: number;
  overlay_watermark: string;
  timer_enabled: number;
  timer_mode: 'remaining' | 'next_countdown' | 'next_time' | 'event_countdown';
  timer_show_last_mins: number;
  timer_position: LogoPosition;
  timer_style: 'digital' | 'pill' | 'bar';
  timer_bg_color: string;
  timer_text_color: string;
  timer_label: string;
  rtmp_enabled: number;
  rtmp_url: string;
  ad_interval: number;
  ts_video_url: string;
  ts_audio_url: string;
  ts_audio_delay_ms: number;
  ts_keep_orig_audio: number;
  ts_orig_volume: number;
  ts_audio_volume: number;
  ts_match_title: string;
  auto_start: number;
  broadcast_mode?: 'live' | 'saved' | 'hybrid';
  cinema_cycle_json?: string;
  coming_next_overlay_json?: string;
  subtitle_config_json?: string;
  created_at: string;
  updated_at: string;
}

export interface CinemaCycleConfig {
  enabled: boolean;
  stages: {
    id: 'ident' | 'bumper' | 'promo' | 'coming_next' | 'schedule' | 'cross_promo' | 'now_showing';
    label: string;
    enabled: boolean;
    durationSec: number;
  }[];
  templateKey: string; // 'auto' | 'hollywood_premiere' | 'red_carpet' | 'dark_cinema' | 'action_edition' | 'horror_edition' | 'arabic_cinema' | 'luxury_metallic' | 'minimal_cinema'
  scheduleTitle: string;
  scheduleCount: number; // 2..10
  timezone: string; // 'Africa/Cairo' | 'Asia/Riyadh' | 'UTC'
  promoMusicPath?: string;
  fallbackBumperPath?: string;
}

export interface ComingNextOverlayConfig {
  enabled: boolean;
  showBeforeEndSec: number;
  durationSec: number;
  repeatCount: number;
  position: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  scale: number;
  opacity: number;
  accentColor: string;
  bgColor: string;
  textColor: string;
  label: string;
}

export interface SubtitleAudioConfig {
  enabled: boolean;
  subtitlePath: string;
  fontSize: number;
  fontColor: string;
  marginV: number;
  syncOffsetMs: number;
  audioTrackIndex: number;
  loudnessNormalize: boolean;
  targetLufs: number;
}

export interface CinemaTemplateRecord {
  id: string;
  key: string;
  name: string;
  category: 'coming_next' | 'promo' | 'schedule' | 'ident' | 'visual_editor';
  genre_match: string;
  accent_color: string;
  bg_color: string;
  text_color: string;
  badge_text: string;
  layers_json: string;
  created_at: string;
}

export interface RenderedAssetRecord {
  id: string;
  cache_hash: string;
  channel_id: string;
  asset_type: 'ident' | 'bumper' | 'promo' | 'coming_next' | 'schedule' | 'now_showing' | 'outro';
  title: string;
  file_path: string;
  public_url: string;
  duration: number;
  status: 'ready' | 'rendering' | 'error';
  created_at: string;
}

export interface MediaItem {
  id: string;
  title: string;
  type: MediaType;
  source_type: MediaSourceType;
  source_path: string;
  duration: number;
  width: number;
  height: number;
  codec: string;
  size_bytes: number;
  thumbnail: string;
  poster_url: string;
  title_en?: string;
  rating?: string;
  backdrop_url?: string;
  trailer_url?: string;
  year: string;
  season: number;
  episode: number;
  audio_tracks: string;
  subtitles: string;
  source_status: 'ok' | 'broken' | 'unchecked';
  tmdb_id: string;
  preprocessed_path: string;
  preprocessed_hash: string;
  description: string;
  category: string;
  created_at: string;
}

export interface ScheduleItem {
  id: string;
  channel_id: string;
  media_id: string;
  position: number;
  scheduled_time: string;
  day_of_week: string;
  timezone: string;
  enabled: number;
  created_at: string;
  media?: MediaItem;
}

export interface OverlayTemplate {
  id: string;
  name: string;
  config_json: string;
  created_at: string;
}

export interface PreprocessJob {
  id: string;
  channel_id: string;
  media_id: string;
  media_title: string;
  status: 'queued' | 'running' | 'completed' | 'failed';
  progress: number;
  eta_seconds: number;
  output_path: string;
  output_size_bytes: number;
  error_message: string;
  created_at: string;
  updated_at: string;
}

export interface ServerNode {
  id: string;
  name: string;
  host: string;
  port: number;
  role: 'primary' | 'worker';
  max_channels: number;
  status: 'online' | 'offline' | 'degraded';
  api_key: string;
  cpu_cores: number;
  gpu_name: string;
  last_heartbeat: string;
  created_at: string;
}

export interface User {
  id: string;
  username: string;
  password_hash: string;
  role: UserRole;
  totp_enabled: number;
  totp_secret: string;
  created_at: string;
}

export interface ApiKey {
  id: string;
  name: string;
  key_hash: string;
  key_prefix: string;
  role: UserRole;
  created_at: string;
  last_used_at: string;
}

export interface AuditLog {
  id: string;
  actor: string;
  action: string;
  target: string;
  details: string;
  ip: string;
  created_at: string;
}

export interface AlertItem {
  id: string;
  severity: 'info' | 'warning' | 'critical';
  category: string;
  title: string;
  message: string;
  channel_id: string;
  acknowledged: number;
  created_at: string;
}

export interface ChannelRuntimeState {
  channelId: string;
  slug: string;
  status: 'offline' | 'starting' | 'live' | 'error' | 'recovering';
  mode: ChannelMode;
  startedAt: number | null;
  currentIndex: number;
  currentMediaId: string | null;
  currentTitle: string;
  currentType: MediaType | 'timeshift' | 'external_inject';
  currentDuration: number;
  itemStartedAt: number | null;
  seekOffsetSec: number;
  nextTitle: string;
  fps: number;
  bitrate: string;
  speed: string;
  retryCount: number;
  isInjectedLive: boolean;
  usingSavedCopy: boolean;
  errorMessage: string | null;
  hlsUrl: string;
  tsUrl: string;
  rtmpActive: boolean;
  audioDelayMs: number;
  viewers: number;
}
