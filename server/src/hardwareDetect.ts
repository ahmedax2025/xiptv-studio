import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { promisify } from 'node:util';
import { FFMPEG_BIN } from './mediaProbe.js';
import { STORAGE_DIR } from './paths.js';

const execFileAsync = promisify(execFile);

export interface HardwareTelemetry {
  cpu: {
    model: string;
    cores: number;
    usagePercent: number;
    loadAvg: number[];
  };
  gpu: {
    detected: boolean;
    name: string;
    utilizationPercent: number;
    vramUsedMb: number;
    vramTotalMb: number;
    encoders: {
      nvenc: boolean;
      qsv: boolean;
      amf: boolean;
      vaapi: boolean;
    };
  };
  memory: {
    totalMb: number;
    usedMb: number;
    freeMb: number;
    percent: number;
  };
  storage: {
    totalGb: number;
    usedGb: number;
    freeGb: number;
    percent: number;
  };
  network: {
    rxMbps: number;
    txMbps: number;
    interfaces: number;
  };
  uptimeSeconds: number;
  platform: string;
}

let cachedEncoders: { nvenc: boolean; qsv: boolean; amf: boolean; vaapi: boolean } | null = null;
let prevCpuInfo = os.cpus();

function computeCpuUsagePercent(): number {
  const current = os.cpus();
  let idleDiff = 0;
  let totalDiff = 0;
  for (let i = 0; i < current.length; i++) {
    const prev = prevCpuInfo[i]?.times;
    const cur = current[i].times;
    if (!prev) continue;
    const prevTotal = prev.user + prev.nice + prev.sys + prev.idle + prev.irq;
    const curTotal = cur.user + cur.nice + cur.sys + cur.idle + cur.irq;
    idleDiff += cur.idle - prev.idle;
    totalDiff += curTotal - prevTotal;
  }
  prevCpuInfo = current;
  if (totalDiff <= 0) return Math.min(100, Math.round((os.loadavg()[0] / Math.max(os.cpus().length, 1)) * 100));
  return Math.max(1, Math.min(100, Math.round(((totalDiff - idleDiff) / totalDiff) * 100)));
}

export async function detectFfmpegEncoders(): Promise<{
  nvenc: boolean;
  qsv: boolean;
  amf: boolean;
  vaapi: boolean;
}> {
  if (cachedEncoders) return cachedEncoders;
  try {
    const { stdout } = await execFileAsync(FFMPEG_BIN, ['-hide_banner', '-encoders'], { timeout: 5000 });
    cachedEncoders = {
      nvenc: stdout.includes('h264_nvenc'),
      qsv: stdout.includes('h264_qsv'),
      amf: stdout.includes('h264_amf'),
      vaapi: stdout.includes('h264_vaapi')
    };
  } catch {
    cachedEncoders = { nvenc: false, qsv: false, amf: false, vaapi: false };
  }
  return cachedEncoders;
}

async function detectNvidiaGpu(): Promise<{
  detected: boolean;
  name: string;
  utilizationPercent: number;
  vramUsedMb: number;
  vramTotalMb: number;
}> {
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 3000 }
    );
    const first = stdout.trim().split(/\r?\n/)[0];
    if (first) {
      const [name, util, used, total] = first.split(',').map((s) => s.trim());
      return {
        detected: true,
        name: name || 'NVIDIA GPU',
        utilizationPercent: Number(util) || 0,
        vramUsedMb: Number(used) || 0,
        vramTotalMb: Number(total) || 0
      };
    }
  } catch {
    // No NVIDIA GPU or nvidia-smi not installed
  }
  return {
    detected: false,
    name: 'CPU Software Engine (libx264/libx265)',
    utilizationPercent: 0,
    vramUsedMb: 0,
    vramTotalMb: 0
  };
}

function getStorageStats(): { totalGb: number; usedGb: number; freeGb: number; percent: number } {
  try {
    const stat = fs.statfsSync(STORAGE_DIR);
    const total = stat.blocks * stat.bsize;
    const free = stat.bfree * stat.bsize;
    const used = total - free;
    const gb = 1024 * 1024 * 1024;
    return {
      totalGb: Number((total / gb).toFixed(1)),
      usedGb: Number((used / gb).toFixed(1)),
      freeGb: Number((free / gb).toFixed(1)),
      percent: total > 0 ? Math.round((used / total) * 100) : 0
    };
  } catch {
    return { totalGb: 0, usedGb: 0, freeGb: 0, percent: 0 };
  }
}

export async function collectHardwareTelemetry(activeTxMbps = 0): Promise<HardwareTelemetry> {
  const [encoders, gpu] = await Promise.all([detectFfmpegEncoders(), detectNvidiaGpu()]);
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const ifaces = Object.keys(os.networkInterfaces()).length;

  return {
    cpu: {
      model: os.cpus()[0]?.model || 'CPU',
      cores: os.cpus().length,
      usagePercent: computeCpuUsagePercent(),
      loadAvg: os.loadavg()
    },
    gpu: {
      ...gpu,
      encoders
    },
    memory: {
      totalMb: Math.round(totalMem / 1024 / 1024),
      usedMb: Math.round(usedMem / 1024 / 1024),
      freeMb: Math.round(freeMem / 1024 / 1024),
      percent: Math.round((usedMem / totalMem) * 100)
    },
    storage: getStorageStats(),
    network: {
      rxMbps: Number((activeTxMbps * 0.65).toFixed(2)),
      txMbps: Number(activeTxMbps.toFixed(2)),
      interfaces: ifaces
    },
    uptimeSeconds: Math.floor(process.uptime()),
    platform: `${os.platform()} ${os.arch()}`
  };
}
