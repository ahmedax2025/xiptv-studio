import React, { useState } from 'react';
import { Lock, Radio, ShieldCheck, User } from 'lucide-react';
import { api, setAuthToken } from '../api';
import type { AuthUser } from '../types';

interface Props {
  onSuccess: (user: AuthUser) => void;
}

export const LoginScreen: React.FC<Props> = ({ onSuccess }) => {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('xiptv2026');
  const [totp, setTotp] = useState('');
  const [showTotp, setShowTotp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await api.login(username, password, totp);
      setAuthToken(res.token);
      onSuccess(res.user);
    } catch (err) {
      const msg = (err as Error).message;
      if (msg.includes('2FA')) setShowTotp(true);
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#080A0F] broadcast-grid-bg flex items-center justify-center p-4">
      <div className="w-full max-w-md studio-glass rounded-3xl p-8 space-y-6 border-indigo-500/30">
        <div className="text-center space-y-3">
          <div className="mx-auto h-16 w-16 rounded-2xl bg-gradient-to-br from-indigo-600 via-violet-600 to-rose-600 flex items-center justify-center shadow-2xl shadow-indigo-900/60">
            <Radio className="h-8 w-8 text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-black text-white tracking-tight">
              XIPTV <span className="text-indigo-400">STUDIO</span>
            </h1>
            <p className="text-xs text-slate-400 mt-1">
              Enterprise Broadcast Playout & Custom Channels System
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1.5">اسم المستخدم</label>
            <div className="relative">
              <User className="h-4 w-4 text-slate-500 absolute top-3 right-3.5" />
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                className="w-full rounded-xl bg-slate-950 border border-slate-800 focus:border-indigo-500 pr-10 pl-3 py-2.5 text-sm text-white outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-300 mb-1.5">كلمة المرور</label>
            <div className="relative">
              <Lock className="h-4 w-4 text-slate-500 absolute top-3 right-3.5" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full rounded-xl bg-slate-950 border border-slate-800 focus:border-indigo-500 pr-10 pl-3 py-2.5 text-sm text-white outline-none"
              />
            </div>
          </div>

          {showTotp && (
            <div>
              <label className="block text-xs font-bold text-amber-300 mb-1.5">رمز التحقق الثنائي (2FA)</label>
              <input
                dir="ltr"
                value={totp}
                onChange={(e) => setTotp(e.target.value)}
                placeholder="123456"
                className="w-full rounded-xl bg-slate-950 border border-amber-500/50 px-3 py-2.5 text-center font-mono text-base tracking-widest text-white"
              />
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-red-950/60 border border-red-500/40 p-3 text-xs font-bold text-red-300">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-indigo-600 to-violet-600 hover:from-indigo-500 hover:to-violet-500 py-3 text-sm font-black text-white shadow-xl shadow-indigo-950/60 transition disabled:opacity-50"
          >
            <ShieldCheck className="h-4 w-4" />
            {loading ? 'جاري التحقق...' : 'دخول إلى غرفة التحكم'}
          </button>
        </form>

        <div className="rounded-xl bg-slate-950/70 border border-slate-800/80 p-3 text-center text-[11px] text-slate-400">
          الحساب الافتراضي: <code className="text-indigo-300 font-mono">admin</code> /{' '}
          <code className="text-indigo-300 font-mono">xiptv2026</code>
        </div>
      </div>
    </div>
  );
};
