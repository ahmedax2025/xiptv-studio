import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { FFMPEG_BIN } from './mediaProbe.js';
import { UPLOADS_LOGOS_DIR } from './paths.js';

const execFileAsync = promisify(execFile);

/**
 * Generates sleek broadcast PNG server logos:
 * xsport-1.png, xsport-2.png, xsport-3.png, xsport-4.png, xsport-multiview.png
 */
export async function ensureXSportLogos(): Promise<Record<string, string>> {
  const fontArg = process.platform === 'win32' ? 'font=Arial:' : 'font=DejaVuSans:';
  const result: Record<string, string> = {};

  for (const num of [1, 2, 3, 4]) {
    const filename = `xsport-${num}.png`;
    const fullPath = path.join(UPLOADS_LOGOS_DIR, filename);
    result[`xsport_${num}`] = `/uploads/logos/${filename}`;

    if (!fs.existsSync(fullPath)) {
      await execFileAsync(
        FFMPEG_BIN,
        [
          '-y',
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=0x0B0F1A@0.94:s=260x64:d=1',
          '-vf',
          `format=rgba,drawbox=x=0:y=0:w=56:h=64:color=0xDC2626@1:t=fill,` +
            `drawbox=x=204:y=0:w=56:h=64:color=0xDC2626@1:t=fill,` +
            `drawbox=x=0:y=0:w=260:h=64:color=0xFFFFFF@0.25:t=2,` +
            `drawtext=${fontArg}text='X':fontcolor=white:fontsize=38:x=16:y=14,` +
            `drawtext=${fontArg}text='SPORT':fontcolor=white:fontsize=28:x=68:y=19,` +
            `drawtext=${fontArg}text='${num}':fontcolor=white:fontsize=34:x=222:y=16`,
          '-frames:v',
          '1',
          fullPath
        ],
        { timeout: 10000 }
      ).catch(() => {});
    }
  }

  const mvFile = 'xsport-multiview.png';
  const mvPath = path.join(UPLOADS_LOGOS_DIR, mvFile);
  result.multiview = `/uploads/logos/${mvFile}`;
  if (!fs.existsSync(mvPath)) {
    await execFileAsync(
      FFMPEG_BIN,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=0x0B0F1A@0.95:s=300x76:d=1',
        '-vf',
        `format=rgba,drawbox=x=0:y=0:w=66:h=76:color=0xDC2626@1:t=fill,` +
          `drawbox=x=0:y=72:w=300:h=4:color=0xDC2626@1:t=fill,` +
          `drawtext=${fontArg}text='X':fontcolor=white:fontsize=44:x=19:y=17,` +
          `drawtext=${fontArg}text='X SPORT':fontcolor=white:fontsize=28:x=80:y=12,` +
          `drawtext=${fontArg}text='LIVE MULTIVIEW':fontcolor=0xCBD5E1:fontsize=14:x=82:y=46`,
        '-frames:v',
        '1',
        mvPath
      ],
      { timeout: 10000 }
    ).catch(() => {});
  }

  return result;
}
