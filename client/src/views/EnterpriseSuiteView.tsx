import React, { useEffect, useState } from 'react';
import {
  Bell,
  Cpu,
  DatabaseBackup,
  Download,
  Key,
  Plus,
  Server,
  Shield,
  Trash2,
  Upload,
  Zap
} from 'lucide-react';
import { api, formatBytes } from '../api';
import type { AuthUser, Channel, PreprocessJob, ServerNode } from '../types';

interface Props {
  channels: Channel[];
  onRefresh: () => void;
  onToast: (msg: string, type?: 'ok' | 'err') => void;
}

export const EnterpriseSuiteView: React.FC<Props> = ({ channels, onRefresh, onToast }) => {
  const [section, setSection] = useState<'preprocess' | 'nodes' | 'security' | 'notifications' | 'backup'>('preprocess');

  // Preprocess state
  const [cacheStats, setCacheStats] = useState<{ fileCount: number; totalBytes: number; jobs: PreprocessJob[] }>({
    fileCount: 0,
    totalBytes: 0,
    jobs: []
  });

  // Nodes
  const [nodes, setNodes] = useState<ServerNode[]>([]);
  const [nodeForm, setNodeForm] = useState({ name: '', host: '', port: 8444, max_channels: 20, cpu_cores: 8, gpu_name: 'CPU / NVENC' });

  // Security
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [apiKeys, setApiKeys] = useState<{ id: string; name: string; key_prefix: string; role: string }[]>([]);
  const [newUser, setNewUser] = useState({ username: '', password: '', role: 'operator', totp_enabled: false });
  const [newKeyName, setNewKeyName] = useState('');
  const [revealedKey, setRevealedKey] = useState('');

  // Settings / Notifications
  const [settings, setSettings] = useState<Record<string, string>>({});

  // Backups
  const [backups, setBackups] = useState<{ filename: string; sizeBytes: number; createdAt: string }[]>([]);

  const loadSectionData = async () => {
    try {
      const [prep, nds, st] = await Promise.all([
        api.getPreprocessStatus(),
        api.getNodes(),
        api.getSettings().catch(() => ({}))
      ]);
      setCacheStats(prep);
      setNodes(nds);
      setSettings(st);

      api.getUsers().then(setUsers).catch(() => {});
      api.getApiKeys().then(setApiKeys).catch(() => {});
      api.getBackups().then(setBackups).catch(() => {});
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadSectionData();
    const t = setInterval(() => {
      if (section === 'preprocess') api.getPreprocessStatus().then(setCacheStats).catch(() => {});
    }, 3000);
    return () => clearInterval(t);
  }, [section]);

  return (
    <div className="space-y-6">
      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['preprocess', 'التجهيز المسبق و Saved Channels', <Zap className="h-4 w-4" />],
            ['nodes', 'إدارة السيرفرات (Multi-Server)', <Server className="h-4 w-4" />],
            ['security', 'الأمان والصلاحيات و API Keys', <Shield className="h-4 w-4" />],
            ['notifications', 'الإشعارات و TMDB و Telegram', <Bell className="h-4 w-4" />],
            ['backup', 'النسخ الاحتياطي والاستعادة', <DatabaseBackup className="h-4 w-4" />]
          ] as const
        ).map(([k, label, icon]) => (
          <button
            key={k}
            onClick={() => setSection(k)}
            className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-extrabold transition ${
              section === k
                ? 'bg-indigo-600 text-white shadow-lg'
                : 'bg-slate-900 text-slate-400 border border-slate-800 hover:text-white'
            }`}
          >
            {icon}
            {label}
          </button>
        ))}
      </div>

      {/* 1. SMART PREPROCESSING & SAVED CHANNELS */}
      {section === 'preprocess' && (
        <div className="space-y-5">
          <div className="studio-glass rounded-2xl p-5 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 border-emerald-500/30">
            <div>
              <h3 className="text-base font-black text-white flex items-center gap-2">
                <Cpu className="h-5 w-5 text-emerald-400" />
                Smart Preprocessing & Saved Channels (Stream Copy)
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                جهّز أفلام أي قناة مسبقاً لتشغيلها بوضع Stream Copy بدون Transcoding — يوفر حتى 90% من استهلاك المعالج!
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <div className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-emerald-300">
                Cache: {cacheStats.fileCount} ملف ({formatBytes(cacheStats.totalBytes)})
              </div>
              <button
                onClick={async () => {
                  const r = await api.cleanPreprocessCache();
                  onToast(`تم تنظيف ${r.deletedFiles} ملف من الكاش`);
                  loadSectionData();
                }}
                className="rounded-xl bg-red-600/20 hover:bg-red-600/30 border border-red-500/40 px-3 py-2 font-bold text-red-300"
              >
                تنظيف الكاش
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {channels
              .filter((c) => c.mode === 'playout')
              .map((ch) => (
                <div key={ch.id} className="studio-glass rounded-2xl p-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-bold text-sm text-white">{ch.name}</p>
                    <p className="text-xs text-slate-400">
                      الوضع الحالي:{' '}
                      <span className={ch.is_saved_channel ? 'text-emerald-400 font-bold' : 'text-amber-300'}>
                        {ch.is_saved_channel ? 'Saved Channel (Stream Copy)' : 'Live Encoding'}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={async () => {
                        const r = await api.queuePreprocessChannel(ch.id);
                        onToast(`تمت جدولة تجهيز ${r.queuedCount} ملف للقناة!`);
                        loadSectionData();
                      }}
                      className="rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3 py-2 text-xs font-bold text-white"
                    >
                      تجهيز أفلام القناة
                    </button>
                    <button
                      onClick={async () => {
                        await api.updateChannel(ch.id, { is_saved_channel: ch.is_saved_channel ? 0 : 1 });
                        onToast(ch.is_saved_channel ? 'تم التحويل إلى Live Encoding' : 'تم التحويل إلى Saved Channel!');
                        onRefresh();
                      }}
                      className="rounded-xl bg-slate-800 hover:bg-slate-700 px-3 py-2 text-xs font-bold text-slate-200"
                    >
                      {ch.is_saved_channel ? 'عودة لـ Live' : 'تفعيل Saved'}
                    </button>
                  </div>
                </div>
              ))}
          </div>

          {/* Active Jobs */}
          <div className="studio-glass rounded-2xl p-5 space-y-3">
            <h4 className="text-sm font-extrabold text-white">طابور المعالجة المسبقة (Preprocessing Queue)</h4>
            {cacheStats.jobs.length === 0 ? (
              <p className="text-xs text-slate-500">لا توجد مهام تجهيز مسبق حالياً.</p>
            ) : (
              <div className="space-y-2">
                {cacheStats.jobs.slice(0, 12).map((j) => (
                  <div key={j.id} className="rounded-xl bg-slate-950 border border-slate-800 p-3 space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="font-bold text-white">{j.media_title}</span>
                      <span className="font-mono text-indigo-300">
                        {j.status.toUpperCase()} • {j.progress}% {j.eta_seconds > 0 ? `(ETA ${j.eta_seconds}s)` : ''}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          j.status === 'completed' ? 'bg-emerald-500' : j.status === 'failed' ? 'bg-red-500' : 'bg-indigo-500'
                        }`}
                        style={{ width: `${j.progress}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. MULTI-SERVER NODES */}
      {section === 'nodes' && (
        <div className="space-y-5">
          <div className="studio-glass rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-extrabold text-white">إضافة Streaming Node جديد</h3>
            <div className="grid grid-cols-1 md:grid-cols-5 gap-2.5 text-xs">
              <input
                value={nodeForm.name}
                onChange={(e) => setNodeForm({ ...nodeForm, name: e.target.value })}
                placeholder="اسم السيرفر (Node EU-1)"
                className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
              />
              <input
                dir="ltr"
                value={nodeForm.host}
                onChange={(e) => setNodeForm({ ...nodeForm, host: e.target.value })}
                placeholder="IP / Host (192.168.1.50)"
                className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
              />
              <input
                type="number"
                value={nodeForm.max_channels}
                onChange={(e) => setNodeForm({ ...nodeForm, max_channels: Number(e.target.value) })}
                placeholder="أقصى قنوات"
                className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
              />
              <input
                value={nodeForm.gpu_name}
                onChange={(e) => setNodeForm({ ...nodeForm, gpu_name: e.target.value })}
                placeholder="GPU / CPU"
                className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
              />
              <button
                onClick={async () => {
                  if (!nodeForm.name || !nodeForm.host) return;
                  await api.createNode(nodeForm);
                  setNodeForm({ name: '', host: '', port: 8444, max_channels: 20, cpu_cores: 8, gpu_name: 'CPU / NVENC' });
                  onToast('تمت إضافة السيرفر بنجاح!');
                  loadSectionData();
                }}
                className="rounded-xl bg-indigo-600 hover:bg-indigo-500 font-bold text-white flex items-center justify-center gap-1"
              >
                <Plus className="h-4 w-4" /> إضافة Node
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {nodes.map((n) => (
              <div key={n.id} className="studio-glass rounded-2xl p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="font-extrabold text-sm text-white">{n.name}</h4>
                  <span className="rounded-full bg-emerald-500/20 text-emerald-300 px-2 py-0.5 text-[10px] font-bold uppercase">
                    {n.role} • {n.status}
                  </span>
                </div>
                <p className="text-xs font-mono text-slate-400" dir="ltr">
                  {n.host}:{n.port} • {n.cpu_cores} Cores • {n.gpu_name}
                </p>
                <div className="flex items-center justify-between pt-2 border-t border-slate-800 text-xs">
                  <span className="text-indigo-300">
                    القنوات المسندة: {n.assignedChannels || 0} / {n.max_channels}
                  </span>
                  {n.role !== 'primary' && (
                    <button
                      onClick={async () => {
                        await api.deleteNode(n.id);
                        loadSectionData();
                      }}
                      className="text-red-400 hover:text-red-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 3. SECURITY, RBAC & API KEYS */}
      {section === 'security' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="studio-glass rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Shield className="h-4 w-4 text-emerald-400" />
              المستخدمين والصلاحيات (Admin / Operator / Viewer + 2FA)
            </h3>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <input
                value={newUser.username}
                onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
                placeholder="اسم المستخدم"
                className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
              />
              <input
                type="password"
                value={newUser.password}
                onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                placeholder="كلمة المرور (6+)"
                className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
              />
              <select
                value={newUser.role}
                onChange={(e) => setNewUser({ ...newUser, role: e.target.value })}
                className="rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
              >
                <option value="admin">Admin (صلاحيات كاملة)</option>
                <option value="operator">Operator (إدارة القنوات)</option>
                <option value="viewer">Viewer (مشاهدة فقط)</option>
              </select>
              <button
                onClick={async () => {
                  try {
                    await api.createUser(newUser);
                    setNewUser({ username: '', password: '', role: 'operator', totp_enabled: false });
                    onToast('تم إنشاء المستخدم بنجاح!');
                    loadSectionData();
                  } catch (err) {
                    onToast((err as Error).message, 'err');
                  }
                }}
                className="rounded-xl bg-indigo-600 font-bold text-white"
              >
                + إضافة مستخدم
              </button>
            </div>
            <div className="space-y-2">
              {users.map((u) => (
                <div key={u.id} className="flex items-center justify-between rounded-xl bg-slate-950 border border-slate-800 p-2.5 text-xs">
                  <span className="font-bold text-white">{u.username}</span>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-indigo-500/20 text-indigo-300 px-2 py-0.5 uppercase font-mono">{u.role}</span>
                    {u.username !== 'admin' && (
                      <button
                        onClick={async () => {
                          if (u.id) await api.deleteUser(u.id);
                          loadSectionData();
                        }}
                        className="text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="studio-glass rounded-2xl p-5 space-y-4">
            <h3 className="text-sm font-extrabold text-white flex items-center gap-2">
              <Key className="h-4 w-4 text-amber-400" />
              مفاتيح الربط البرمجي (Integration API Keys)
            </h3>
            <div className="flex gap-2 text-xs">
              <input
                value={newKeyName}
                onChange={(e) => setNewKeyName(e.target.value)}
                placeholder="اسم المفتاح (مثلاً StreamCreed Panel)"
                className="flex-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 text-white"
              />
              <button
                onClick={async () => {
                  const res = await api.createApiKey(newKeyName || 'External Panel', 'operator');
                  setRevealedKey(res.apiKey);
                  setNewKeyName('');
                  onToast('تم توليد API Key جديد — انسخه الآن!');
                  loadSectionData();
                }}
                className="rounded-xl bg-amber-500 text-slate-950 font-black px-4"
              >
                توليد Key
              </button>
            </div>
            {revealedKey && (
              <div className="rounded-xl bg-emerald-950/60 border border-emerald-500/40 p-3 text-xs font-mono text-emerald-300 break-all" dir="ltr">
                X-API-Key: {revealedKey}
              </div>
            )}
            <div className="space-y-2">
              {apiKeys.map((k) => (
                <div key={k.id} className="flex items-center justify-between rounded-xl bg-slate-950 border border-slate-800 p-2.5 text-xs">
                  <div>
                    <p className="font-bold text-white">{k.name}</p>
                    <p className="font-mono text-slate-400">{k.key_prefix}</p>
                  </div>
                  <button
                    onClick={async () => {
                      await api.deleteApiKey(k.id);
                      loadSectionData();
                    }}
                    className="text-red-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 4. NOTIFICATIONS, TMDB & IP WHITELIST */}
      {section === 'notifications' && (
        <div className="studio-glass rounded-2xl p-5 space-y-4 max-w-2xl">
          <h3 className="text-base font-black text-white">إعدادات TMDB وإشعارات Telegram و Webhooks</h3>
          <div className="space-y-3 text-xs">
            <div>
              <label className="text-slate-400">TMDB API Key (لجلب البوسترات وبيانات الأفلام والمسلسلات)</label>
              <input
                dir="ltr"
                value={settings.tmdb_api_key || ''}
                onChange={(e) => setSettings({ ...settings, tmdb_api_key: e.target.value })}
                className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-slate-400">Telegram Bot Token</label>
                <input
                  dir="ltr"
                  value={settings.telegram_bot_token || ''}
                  onChange={(e) => setSettings({ ...settings, telegram_bot_token: e.target.value })}
                  className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
                />
              </div>
              <div>
                <label className="text-slate-400">Telegram Chat ID</label>
                <input
                  dir="ltr"
                  value={settings.telegram_chat_id || ''}
                  onChange={(e) => setSettings({ ...settings, telegram_chat_id: e.target.value })}
                  className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
                />
              </div>
            </div>
            <div>
              <label className="text-slate-400">Webhook URL (Discord / Slack / Custom Panel)</label>
              <input
                dir="ltr"
                value={settings.webhook_url || ''}
                onChange={(e) => setSettings({ ...settings, webhook_url: e.target.value })}
                className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
              />
            </div>
            <div>
              <label className="text-slate-400">IP Whitelist (اختياري — اتركه فارغاً للسماح للكل، أو ضع IPs مفصولة بفاصلة)</label>
              <input
                dir="ltr"
                value={settings.ip_whitelist || ''}
                onChange={(e) => setSettings({ ...settings, ip_whitelist: e.target.value })}
                className="w-full mt-1 rounded-xl bg-slate-950 border border-slate-800 px-3 py-2 font-mono text-white"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button
              onClick={async () => {
                await api.updateSettings(settings);
                onToast('تم حفظ الإعدادات بنجاح!');
              }}
              className="rounded-xl bg-indigo-600 hover:bg-indigo-500 px-5 py-2.5 text-xs font-bold text-white"
            >
              حفظ الإعدادات
            </button>
            <button
              onClick={async () => {
                await api.testNotification();
                onToast('تم إرسال إشعار تجريبي!');
                onRefresh();
              }}
              className="rounded-xl bg-slate-800 hover:bg-slate-700 px-4 py-2.5 text-xs font-bold text-slate-200"
            >
              اختبار الإشعارات
            </button>
          </div>
        </div>
      )}

      {/* 5. BACKUP & RESTORE */}
      {section === 'backup' && (
        <div className="studio-glass rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-black text-white">النسخ الاحتياطي والاستعادة (Backup & Restore)</h3>
              <p className="text-xs text-slate-400">يحفظ القنوات والباقات والشعارات والجداول مع الحفاظ على روابط البث الثابتة</p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  const res = await api.createFullBackup();
                  onToast(`تم إنشاء النسخة الاحتياطية: ${res.filename}`);
                  loadSectionData();
                }}
                className="rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-bold text-white"
              >
                إنشاء نسخة احتياطية كاملة
              </button>
              <label className="cursor-pointer flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-bold text-white">
                <Upload className="h-3.5 w-3.5" />
                استعادة من ملف JSON
                <input
                  type="file"
                  accept="application/json"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    try {
                      const json = JSON.parse(await f.text());
                      const r = await api.restoreBackup(json);
                      onToast(`تمت استعادة ${r.restoredChannels} قناة و ${r.restoredPackages} باقة!`);
                      onRefresh();
                    } catch (err) {
                      onToast((err as Error).message, 'err');
                    }
                  }}
                />
              </label>
            </div>
          </div>

          <div className="space-y-2">
            {backups.map((b) => (
              <div key={b.filename} className="flex items-center justify-between rounded-xl bg-slate-950 border border-slate-800 p-3 text-xs">
                <div>
                  <p className="font-mono font-bold text-white">{b.filename}</p>
                  <p className="text-slate-400">
                    {formatBytes(b.sizeBytes)} • {new Date(b.createdAt).toLocaleString()}
                  </p>
                </div>
                <a
                  href={`/api/backups/download/${encodeURIComponent(b.filename)}`}
                  className="flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-indigo-300 font-bold"
                >
                  <Download className="h-3.5 w-3.5" />
                  تحميل
                </a>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
