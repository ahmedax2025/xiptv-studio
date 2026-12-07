import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { db } from './db.js';
import { REMOTE_MOUNTS_DIR } from './paths.js';

const execFileAsync = promisify(execFile);

export interface RemoteStorageRecord {
  id: string;
  name: string;
  host: string;
  port: number;
  username: string;
  auth_type: 'password' | 'key';
  secret_enc: string;
  remote_path: string;
  mount_path: string;
  status: 'mounted' | 'unmounted' | 'error';
  last_error: string;
  auto_mount: number;
  created_at: string;
}

export type PublicRemoteStorage = Omit<RemoteStorageRecord, 'secret_enc'>;

function getEncKey(): Buffer {
  const secret = process.env.XIPTV_SECRET || 'xiptv-studio-enterprise-secret-2026-change-me';
  return crypto.createHash('sha256').update(secret).digest();
}

export function encryptSecret(plain: string): string {
  if (!plain) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

export function decryptSecret(stored: string): string {
  if (!stored) return '';
  const parts = stored.split(':');
  if (parts.length !== 3) return '';
  const [ivHex, tagHex, dataHex] = parts;
  const decipher = crypto.createDecipheriv('aes-256-gcm', getEncKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
}

export function validateSshParams(params: {
  host: string;
  port: number;
  username: string;
  remote_path: string;
}): string | null {
  if (!/^[a-zA-Z0-9._:-]+$/.test(params.host)) return 'عنوان الـ IP / Host غير صالح';
  if (!Number.isInteger(params.port) || params.port < 1 || params.port > 65535) return 'رقم بورت SSH غير صالح';
  if (!/^[a-zA-Z0-9._-]+$/.test(params.username)) return 'اسم مستخدم SSH غير صالح';
  if (!params.remote_path.startsWith('/') || /[;&|`$<>\\]/.test(params.remote_path)) {
    return 'المسار البعيد يجب أن يبدأ بـ / مثل /home/movies بدون رموز غير صالحة';
  }
  return null;
}

export function listRemoteStorages(): PublicRemoteStorage[] {
  const rows = db
    .prepare('SELECT id, name, host, port, username, auth_type, remote_path, mount_path, status, last_error, auto_mount, created_at FROM remote_storages ORDER BY created_at DESC')
    .all() as unknown as PublicRemoteStorage[];
  return rows;
}

export function getRemoteStorageById(id: string): RemoteStorageRecord | undefined {
  return db.prepare('SELECT * FROM remote_storages WHERE id = ?').get(id) as unknown as RemoteStorageRecord | undefined;
}

export async function isMounted(mountPath: string): Promise<boolean> {
  if (process.platform !== 'linux') return false;
  try {
    await execFileAsync('mountpoint', ['-q', mountPath], { timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

export async function mountRemoteStorage(id: string): Promise<{ ok: boolean; status: string; message: string; mountPath: string }> {
  const rec = getRemoteStorageById(id);
  if (!rec) throw new Error('سيرفر التخزين غير موجود');

  if (process.platform !== 'linux') {
    const msg = 'ميزة ربط SSHFS بدون مساحة تعمل على سيرفرات Ubuntu/Linux — عند تشغيل البانل على الأوبنتو سيُربط السيرفر فوراً بصفر مساحة محلية!';
    db.prepare("UPDATE remote_storages SET status = 'error', last_error = ? WHERE id = ?").run(msg, rec.id);
    return { ok: false, status: 'error', message: msg, mountPath: rec.mount_path };
  }

  fs.mkdirSync(rec.mount_path, { recursive: true });
  if (await isMounted(rec.mount_path)) {
    db.prepare("UPDATE remote_storages SET status = 'mounted', last_error = '' WHERE id = ?").run(rec.id);
    return { ok: true, status: 'mounted', message: `متصل بالفعل على ${rec.mount_path}`, mountPath: rec.mount_path };
  }

  const secret = decryptSecret(rec.secret_enc);
  const sshTarget = `${rec.username}@${rec.host}:${rec.remote_path}`;
  const args: string[] = [
    sshTarget,
    rec.mount_path,
    '-p',
    String(rec.port || 22),
    '-o',
    'StrictHostKeyChecking=accept-new',
    '-o',
    'reconnect',
    '-o',
    'ServerAliveInterval=15',
    '-o',
    'ServerAliveCountMax=3',
    '-o',
    'cache=yes',
    '-o',
    'kernel_cache',
    '-o',
    'compression=no',
    '-o',
    'ConnectTimeout=10'
  ];

  let tmpKeyFile = '';
  if (rec.auth_type === 'key' && secret) {
    tmpKeyFile = path.join(os.tmpdir(), `xiptv_key_${rec.id.slice(0, 8)}`);
    fs.writeFileSync(tmpKeyFile, secret.endsWith('\n') ? secret : `${secret}\n`, { mode: 0o600 });
    args.push('-o', `IdentityFile=${tmpKeyFile}`, '-o', 'BatchMode=yes');
  } else {
    args.push('-o', 'password_stdin', '-o', 'PreferredAuthentications=password,keyboard-interactive');
  }

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn('sshfs', args, { stdio: ['pipe', 'pipe', 'pipe'] });
      let errBuf = '';
      child.stderr?.on('data', (c: Buffer) => {
        errBuf += c.toString();
      });
      const timer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        reject(new Error('انتهى وقت الاتصال بسيرفر SSH (تأكد من IP والبورت واليوزر والباسورد)'));
      }, 15000);

      child.on('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`تعذر تشغيل sshfs (تأكد من تثبيت sshfs): ${err.message}`));
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(errBuf.trim() || `فشل اتصال SSHFS (كود ${code})`));
      });

      if (rec.auth_type === 'password' && child.stdin) {
        child.stdin.write(`${secret}\n`);
        child.stdin.end();
      }
    });

    if (tmpKeyFile && fs.existsSync(tmpKeyFile)) {
      try {
        fs.unlinkSync(tmpKeyFile);
      } catch {
        // ignore
      }
    }

    const ok = await isMounted(rec.mount_path);
    if (!ok) {
      throw new Error('لم يكتمل ربط المجلد البعيد — تحقق من الصلاحيات والمسار');
    }

    db.prepare("UPDATE remote_storages SET status = 'mounted', last_error = '' WHERE id = ?").run(rec.id);
    return {
      ok: true,
      status: 'mounted',
      message: `تم ربط ${rec.name} بنجاح بدون استهلاك أي مساحة محلية! (${rec.mount_path})`,
      mountPath: rec.mount_path
    };
  } catch (err) {
    if (tmpKeyFile && fs.existsSync(tmpKeyFile)) {
      try {
        fs.unlinkSync(tmpKeyFile);
      } catch {
        // ignore
      }
    }
    const msg = (err as Error).message;
    db.prepare("UPDATE remote_storages SET status = 'error', last_error = ? WHERE id = ?").run(msg, rec.id);
    return { ok: false, status: 'error', message: msg, mountPath: rec.mount_path };
  }
}

export async function unmountRemoteStorage(id: string): Promise<{ ok: boolean; message: string }> {
  const rec = getRemoteStorageById(id);
  if (!rec) throw new Error('سيرفر التخزين غير موجود');

  if (process.platform === 'linux' && (await isMounted(rec.mount_path))) {
    try {
      await execFileAsync('fusermount3', ['-uz', rec.mount_path], { timeout: 5000 });
    } catch {
      try {
        await execFileAsync('fusermount', ['-uz', rec.mount_path], { timeout: 5000 });
      } catch {
        await execFileAsync('umount', ['-l', rec.mount_path], { timeout: 5000 }).catch(() => {});
      }
    }
  }
  db.prepare("UPDATE remote_storages SET status = 'unmounted', last_error = '' WHERE id = ?").run(rec.id);
  return { ok: true, message: `تم فصل السيرفر البعيد "${rec.name}" بنجاح` };
}

export function browseMountedStorage(id: string, subRel = ''): {
  currentPath: string;
  subPath: string;
  folders: { name: string; fullPath: string }[];
  videoCount: number;
  logoFound: boolean;
} {
  const rec = getRemoteStorageById(id);
  if (!rec) throw new Error('سيرفر التخزين غير موجود');
  const safeSub = subRel.replace(/\.\./g, '').replace(/^\/+/, '');
  const targetDir = path.resolve(rec.mount_path, safeSub);
  if (!targetDir.startsWith(path.resolve(rec.mount_path))) {
    throw new Error('مسار غير مسموح به');
  }
  if (!fs.existsSync(targetDir)) {
    return { currentPath: targetDir, subPath: safeSub, folders: [], videoCount: 0, logoFound: false };
  }
  const videoExts = new Set(['.mp4', '.mkv', '.mov', '.ts', '.webm', '.avi', '.m4v']);
  const logoExts = new Set(['.png', '.gif', '.webp', '.jpg', '.jpeg']);
  const folders: { name: string; fullPath: string }[] = [];
  let videoCount = 0;
  let logoFound = false;

  for (const entry of fs.readdirSync(targetDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      folders.push({ name: entry.name, fullPath: path.join(targetDir, entry.name) });
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (videoExts.has(ext)) videoCount++;
      if (logoExts.has(ext)) logoFound = true;
    }
  }

  return { currentPath: targetDir, subPath: safeSub, folders, videoCount, logoFound };
}

export async function autoMountAllOnBoot(): Promise<void> {
  if (process.platform !== 'linux') return;
  fs.mkdirSync(REMOTE_MOUNTS_DIR, { recursive: true });
  const list = listRemoteStorages().filter((r) => r.auto_mount === 1);
  for (const item of list) {
    mountRemoteStorage(item.id).catch(() => {});
  }
}
