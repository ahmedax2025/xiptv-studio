import type {
  AlertItem,
  AuditLog,
  AuthUser,
  AutoSyncResult,
  Channel,
  ChannelPackage,
  LogEntry,
  MediaItem,
  OverlayTemplate,
  PreprocessJob,
  ScheduleItem,
  ServerNode,
  SystemStatus
} from './types';

const TOKEN_KEY = 'xiptv_session_token';

export function getAuthToken(): string {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function setAuthToken(token: string): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (!(options?.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    ...options,
    headers: { ...headers, ...(options?.headers as Record<string, string> | undefined) }
  });

  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.includes('/api/auth/login')) {
    setAuthToken('');
    window.dispatchEvent(new Event('xiptv:unauthorized'));
  }
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  // Auth
  login: (username: string, password: string, totp = '') =>
    request<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password, totp })
    }),
  getMe: () => request<{ user: AuthUser }>('/api/auth/me'),
  getUsers: () => request<AuthUser[]>('/api/auth/users'),
  createUser: (body: { username: string; password: string; role: string; totp_enabled?: boolean }) =>
    request<{ id: string; username: string; role: string; totp_secret?: string }>('/api/auth/users', {
      method: 'POST',
      body: JSON.stringify(body)
    }),
  deleteUser: (id: string) => request('/api/auth/users/' + id, { method: 'DELETE' }),
  getApiKeys: () =>
    request<{ id: string; name: string; key_prefix: string; role: string; created_at: string; last_used_at: string }[]>(
      '/api/auth/api-keys'
    ),
  createApiKey: (name: string, role: string) =>
    request<{ id: string; name: string; role: string; apiKey: string }>('/api/auth/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name, role })
    }),
  deleteApiKey: (id: string) => request('/api/auth/api-keys/' + id, { method: 'DELETE' }),
  getAuditLogs: () => request<AuditLog[]>('/api/auth/audit-logs'),

  // System & Settings
  getSystemStatus: () => request<SystemStatus>('/api/system/status'),
  generateSampleKit: () =>
    request<{ ok: boolean; message: string }>('/api/system/generate-sample-kit', { method: 'POST' }),
  getLogs: (channelId?: string, search = '') =>
    request<LogEntry[]>(
      `/api/logs?${new URLSearchParams({
        ...(channelId ? { channelId } : {}),
        ...(search ? { search } : {})
      })}`
    ),
  getAlerts: () => request<AlertItem[]>('/api/alerts'),
  ackAlert: (id: string) => request(`/api/alerts/${id}/ack`, { method: 'POST' }),
  getSettings: () => request<Record<string, string>>('/api/settings'),
  updateSettings: (body: Record<string, string>) =>
    request('/api/settings', { method: 'PUT', body: JSON.stringify(body) }),
  testNotification: () => request('/api/settings/test-notification', { method: 'POST' }),

  // Packages
  getPackages: () => request<ChannelPackage[]>('/api/packages'),
  createPackage: (body: { name: string; description: string; color: string }) =>
    request<ChannelPackage>('/api/packages', { method: 'POST', body: JSON.stringify(body) }),
  deletePackage: (id: string) => request('/api/packages/' + id, { method: 'DELETE' }),

  // Channels & Live Control
  getChannels: () => request<Channel[]>('/api/channels'),
  createChannel: (body: Partial<Channel>) =>
    request<Channel>('/api/channels', { method: 'POST', body: JSON.stringify(body) }),
  updateChannel: (id: string, body: Partial<Channel>) =>
    request<Channel>(`/api/channels/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteChannel: (id: string) => request<{ ok: boolean }>(`/api/channels/${id}`, { method: 'DELETE' }),
  uploadLogo: (id: string, file: File) => {
    const fd = new FormData();
    fd.append('logo', file);
    return request<{ logo_path: string; channel: Channel }>(`/api/channels/${id}/logo`, {
      method: 'POST',
      body: fd
    });
  },
  startChannel: (id: string) => request(`/api/channels/${id}/start`, { method: 'POST' }),
  stopChannel: (id: string) => request(`/api/channels/${id}/stop`, { method: 'POST' }),
  restartChannel: (id: string) => request(`/api/channels/${id}/restart`, { method: 'POST' }),
  skipChannel: (id: string) => request(`/api/channels/${id}/skip`, { method: 'POST' }),
  prevChannel: (id: string) => request(`/api/channels/${id}/prev`, { method: 'POST' }),
  playMediaNow: (id: string, media_id: string) =>
    request(`/api/channels/${id}/play-now`, { method: 'POST', body: JSON.stringify({ media_id }) }),
  seekChannel: (id: string, seconds: number) =>
    request(`/api/channels/${id}/seek`, { method: 'POST', body: JSON.stringify({ seconds }) }),
  injectLive: (id: string, url: string, title: string) =>
    request(`/api/channels/${id}/inject-live`, { method: 'POST', body: JSON.stringify({ url, title }) }),
  returnToSchedule: (id: string) => request(`/api/channels/${id}/return-to-schedule`, { method: 'POST' }),

  // Time-Shift Sync
  applyTimeShift: (
    id: string,
    body: { ts_audio_delay_ms: number; ts_keep_orig_audio: boolean; ts_orig_volume: number; ts_audio_volume: number }
  ) => request(`/api/channels/${id}/timeshift/apply`, { method: 'POST', body: JSON.stringify(body) }),
  autoSyncTimeShift: (
    id: string,
    body: { ts_video_url: string; ts_audio_url: string; autoApply: boolean; method?: 'auto' | 'audio' | 'ocr' }
  ) =>
    request<AutoSyncResult>(`/api/channels/${id}/timeshift/auto-sync`, {
      method: 'POST',
      body: JSON.stringify(body)
    }),
  autoCoverLogo: (id: string, stream_url: string, opts?: { no_restart?: boolean; preferred_corner?: string }) =>
    request<{
      detected: boolean;
      corner: string;
      logo_x: number;
      logo_y: number;
      logo_scale: number;
      delogo_x: number;
      delogo_y: number;
      delogo_w: number;
      delogo_h: number;
      message: string;
    }>(`/api/channels/${id}/auto-cover-logo`, {
      method: 'POST',
      body: JSON.stringify({ stream_url, ...(opts || {}) })
    }),

  // Overlay Templates
  getOverlays: () => request<OverlayTemplate[]>('/api/overlays'),
  saveOverlay: (name: string, config: Record<string, unknown>) =>
    request<OverlayTemplate>('/api/overlays', { method: 'POST', body: JSON.stringify({ name, config }) }),
  deleteOverlay: (id: string) => request('/api/overlays/' + id, { method: 'DELETE' }),

  // Media + TMDB + Bulk + Health
  getMedia: (type?: string) => request<MediaItem[]>(`/api/media${type ? `?type=${type}` : ''}`),
  uploadMedia: (
    file: File,
    meta: { title: string; type: string; category: string; description: string; year?: string; season?: number; episode?: number }
  ) => {
    const fd = new FormData();
    fd.append('file', file);
    Object.entries(meta).forEach(([k, v]) => fd.append(k, String(v ?? '')));
    return request<MediaItem>('/api/media/upload', { method: 'POST', body: fd });
  },
  addMediaUrl: (body: {
    title: string;
    url: string;
    type: string;
    category: string;
    poster_url?: string;
    year?: string;
    description?: string;
  }) => request<MediaItem>('/api/media/url', { method: 'POST', body: JSON.stringify(body) }),
  scanFolder: (body: { folderPath: string; type: string; category: string }) =>
    request<{ ok: boolean; importedCount: number }>('/api/media/scan-folder', {
      method: 'POST',
      body: JSON.stringify(body)
    }),
  bulkImport: (content: string, type: string, category: string) =>
    request<{ imported: MediaItem[]; skipped: number }>('/api/media/bulk-import', {
      method: 'POST',
      body: JSON.stringify({ content, type, category })
    }),
  searchTmdb: (q: string, type: 'movie' | 'tv') =>
    request<
      { tmdb_id: string; title: string; year: string; poster_url: string; description: string; media_type: string }[]
    >(`/api/media/tmdb/search?q=${encodeURIComponent(q)}&type=${type}`),
  validateMedia: (id: string) =>
    request<{ ok: boolean; duration: number; width: number; height: number }>(`/api/media/${id}/validate`, {
      method: 'POST'
    }),
  getDuplicates: () => request<{ duplicates: { key: string; items: MediaItem[] }[] }>('/api/media/duplicates'),
  deleteMedia: (id: string) => request<{ ok: boolean }>(`/api/media/${id}`, { method: 'DELETE' }),

  // Schedule
  getSchedule: (channelId: string) => request<ScheduleItem[]>(`/api/channels/${channelId}/schedule`),
  addScheduleItem: (channelId: string, media_id: string, scheduled_time = '', day_of_week = 'daily') =>
    request<ScheduleItem[]>(`/api/channels/${channelId}/schedule`, {
      method: 'POST',
      body: JSON.stringify({ media_id, scheduled_time, day_of_week })
    }),
  reorderSchedule: (channelId: string, orderedIds: string[]) =>
    request<ScheduleItem[]>(`/api/channels/${channelId}/schedule/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ orderedIds })
    }),
  deleteScheduleItem: (channelId: string, itemId: string) =>
    request<ScheduleItem[]>(`/api/channels/${channelId}/schedule/${itemId}`, { method: 'DELETE' }),
  autoInjectAds: (channelId: string, everyN: number, includeBumpers: boolean) =>
    request<ScheduleItem[]>(`/api/channels/${channelId}/schedule/auto-ads`, {
      method: 'POST',
      body: JSON.stringify({ everyN, includeBumpers })
    }),

  // Smart Preprocessing & Saved Channels
  getPreprocessStatus: () =>
    request<{ fileCount: number; totalBytes: number; jobs: PreprocessJob[] }>('/api/preprocess/status'),
  queuePreprocessChannel: (channelId: string) =>
    request<{ ok: boolean; queuedCount: number }>(`/api/preprocess/channel/${channelId}`, { method: 'POST' }),
  cleanPreprocessCache: () => request<{ deletedFiles: number }>('/api/preprocess/clean', { method: 'POST' }),

  // Nodes
  getNodes: () => request<ServerNode[]>('/api/nodes'),
  createNode: (body: { name: string; host: string; port: number; max_channels: number; cpu_cores: number; gpu_name: string }) =>
    request<ServerNode>('/api/nodes', { method: 'POST', body: JSON.stringify(body) }),
  deleteNode: (id: string) => request('/api/nodes/' + id, { method: 'DELETE' }),

  // Backups
  getBackups: () => request<{ filename: string; sizeBytes: number; createdAt: string }[]>('/api/backups'),
  createFullBackup: () => request<{ filename: string }>('/api/backups/full', { method: 'POST' }),
  restoreBackup: (payload: unknown) =>
    request<{ ok: boolean; restoredChannels: number; restoredPackages: number }>('/api/backups/restore', {
      method: 'POST',
      body: JSON.stringify(payload)
    }),

  // AI Fast Family Content Filter
  getContentFilterList: () =>
    request<{
      ai: {
        nudenetAvailable: boolean;
        pythonCmd: string | null;
        geminiConfigured: boolean;
        activeEngine: 'nudenet' | 'gemini' | 'builtin_fine';
        activeLabel: string;
      };
      items: Array<
        MediaItem & {
          filter: {
            status: 'unscanned' | 'clean' | 'flagged' | 'filtered';
            sensitivity: 'low' | 'medium' | 'strict';
            ranges: Array<{
              id: string;
              startSec: number;
              endSec: number;
              score: number;
              reason: string;
              aiEngine?: string;
              enabled: boolean;
              previewUrl?: string;
            }>;
            enabledCutCount: number;
            totalCutSec: number;
            hasVirtualCut: boolean;
            cleanFilePath: string;
            scanMs: number;
            scannedAt: string;
          };
        }
      >;
    }>('/api/content-filter/list'),
  saveContentFilterAiConfig: (payload: { geminiApiKey?: string; groqApiKey?: string }) =>
    request<{ ok: boolean; status: any }>(
      '/api/content-filter/ai-config',
      { method: 'POST', body: JSON.stringify(payload) }
    ),
  scanMediaContentFilter: (mediaId: string, sensitivity: 'low' | 'medium' | 'strict') =>
    request<{ ok: boolean; filter: { ranges: unknown[]; scan_ms: number }; ai: { activeLabel: string } }>(
      `/api/content-filter/scan/${mediaId}`,
      { method: 'POST', body: JSON.stringify({ sensitivity }) }
    ),
  saveMediaContentFilter: (mediaId: string, ranges: unknown[], sensitivity: 'low' | 'medium' | 'strict') =>
    request<{ ok: boolean }>(`/api/content-filter/${mediaId}`, {
      method: 'PUT',
      body: JSON.stringify({ ranges, sensitivity })
    }),
  importContentFilterTimestamps: (mediaId: string, text: string) =>
    request<{ ok: boolean; added: number }>(`/api/content-filter/${mediaId}/import-timestamps`, {
      method: 'POST',
      body: JSON.stringify({ text })
    }),
  exportCleanMovieCopy: (mediaId: string) =>
    request<{ ok: boolean; cleanFilePath: string; exportMs: number }>(`/api/content-filter/${mediaId}/export-clean`, {
      method: 'POST'
    }),
  clearMediaContentFilter: (mediaId: string) =>
    request<{ ok: boolean }>(`/api/content-filter/${mediaId}`, { method: 'DELETE' }),
  browseServerFolders: (dir?: string) =>
    request<{
      currentDir: string;
      parentDir: string | null;
      videoCount: number;
      shortcuts: { label: string; path: string }[];
      dirs: { name: string; path: string }[];
    }>(`/api/fs/browse${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`),
  listContentFilterFolderFiles: (inputDir: string) =>
    request<{ ok: boolean; inputDir: string; videos: { filePath: string; fileName: string; sizeBytes: number }[] }>(
      '/api/content-filter/folder-files',
      { method: 'POST', body: JSON.stringify({ inputDir }) }
    ),
  startFolderFilterJob: (body: {
    inputDir: string;
    outputDir: string;
    sensitivity: 'low' | 'medium' | 'strict';
    engineMode?: 'hybrid_zero_429' | 'dual' | 'gemini_only_2s' | 'gemini_groq_verify' | 'local_only';
    selectedFiles?: string[];
  }) =>
    request<{ ok: boolean; job: any }>('/api/content-filter/job/start', {
      method: 'POST',
      body: JSON.stringify(body)
    }),
  stopFolderFilterJob: () => request<{ ok: boolean; job: any }>('/api/content-filter/job/stop', { method: 'POST' }),
  clearFolderFilterJob: () => request<{ ok: boolean; job: any }>('/api/content-filter/job/clear', { method: 'POST' }),
  clearFilterOutputFolder: (outputDir: string) =>
    request<{ ok: boolean; deletedCount: number }>('/api/content-filter/clear-output', {
      method: 'POST',
      body: JSON.stringify({ outputDir })
    }),
  getFolderFilterJobStatus: () => request<{ ok: boolean; job: any; ai: any }>('/api/content-filter/job/status'),
  testGeminiKey: (geminiApiKey?: string) =>
    request<{ ok: boolean; model: string; message: string }>('/api/content-filter/test-gemini', {
      method: 'POST',
      body: JSON.stringify({ geminiApiKey: geminiApiKey || '' })
    }),
  testGroqKey: (groqApiKey?: string) =>
    request<{ ok: boolean; model: string; message: string }>('/api/content-filter/test-groq', {
      method: 'POST',
      body: JSON.stringify({ groqApiKey: groqApiKey || '' })
    })
};

export function formatDuration(seconds: number): string {
  if (!seconds || seconds <= 0) return '00:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '—';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
