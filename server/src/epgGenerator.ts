import { getChannelSchedule, listChannels, listPackages } from './db.js';
import type { Channel } from './types.js';

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatXmltvDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const year = date.getUTCFullYear();
  const month = pad(date.getUTCMonth() + 1);
  const day = pad(date.getUTCDate());
  const hour = pad(date.getUTCHours());
  const min = pad(date.getUTCMinutes());
  const sec = pad(date.getUTCSeconds());
  return `${year}${month}${day}${hour}${min}${sec} +0000`;
}

export function generateM3U(baseUrl: string, filterPackageId?: string): string {
  const packages = new Map(listPackages().map((p) => [p.id, p]));
  let channels = listChannels();
  if (filterPackageId) {
    channels = channels.filter((c) => c.package_id === filterPackageId);
  }

  const cleanBase = baseUrl.replace(/\/+$/, '');
  const lines: string[] = [
    `#EXTM3U url-tvg="${cleanBase}/epg.xml" x-tvg-url="${cleanBase}/epg.xml"`
  ];

  for (const ch of channels) {
    const tvgId = ch.epg_id || ch.slug;
    const logoUrl = ch.logo_path ? `${cleanBase}${ch.logo_path}` : '';
    const pkgName = packages.get(ch.package_id)?.name || ch.category || 'XIPTV';
    const tokenQ = ch.stream_token_required && ch.stream_token ? `?token=${encodeURIComponent(ch.stream_token)}` : '';
    const streamUrl = `${cleanBase}/live/${ch.slug}/index.m3u8${tokenQ}`;
    lines.push(
      `#EXTINF:-1 tvg-id="${tvgId}" tvg-name="${ch.name}" tvg-logo="${logoUrl}" group-title="${pkgName}",${ch.name}`
    );
    lines.push(streamUrl);
  }

  return lines.join('\n') + '\n';
}

export function generateXMLTV(baseUrl: string): string {
  const channels = listChannels();
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE tv SYSTEM "xmltv.dtd">',
    '<tv generator-info-name="XIPTV STUDIO Enterprise" generator-info-url="https://xiptv.studio">'
  ];

  for (const ch of channels) {
    const tvgId = escapeXml(ch.epg_id || ch.slug);
    lines.push(`  <channel id="${tvgId}">`);
    lines.push(`    <display-name lang="ar">${escapeXml(ch.name)}</display-name>`);
    if (ch.logo_path) {
      lines.push(`    <icon src="${escapeXml(cleanBase + ch.logo_path)}" />`);
    }
    lines.push('  </channel>');
  }

  const now = new Date();
  const horizonEnd = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  for (const ch of channels) {
    appendChannelProgrammes(ch, now, horizonEnd, lines, cleanBase);
  }

  lines.push('</tv>');
  return lines.join('\n') + '\n';
}

function appendChannelProgrammes(
  ch: Channel,
  startFrom: Date,
  horizonEnd: Date,
  lines: string[],
  cleanBase: string
): void {
  const tvgId = escapeXml(ch.epg_id || ch.slug);

  if (ch.mode === 'timeshift_mux') {
    const blockMs = 2 * 60 * 60 * 1000;
    let cursor = new Date(startFrom.getTime());
    const title = ch.ts_match_title || `${ch.name} — بث مباشر متزامن`;
    while (cursor < horizonEnd) {
      const stop = new Date(Math.min(cursor.getTime() + blockMs, horizonEnd.getTime()));
      lines.push(
        `  <programme start="${formatXmltvDate(cursor)}" stop="${formatXmltvDate(stop)}" channel="${tvgId}">`
      );
      lines.push(`    <title lang="ar">${escapeXml(title)}</title>`);
      lines.push(
        `    <desc lang="ar">${escapeXml(
          `بث مباشر بتقنية Time-Shift Sync (${ch.ts_audio_delay_ms >= 0 ? '+' : ''}${ch.ts_audio_delay_ms}ms)`
        )}</desc>`
      );
      lines.push(`    <category lang="ar">${escapeXml(ch.category)}</category>`);
      lines.push('  </programme>');
      cursor = stop;
    }
    return;
  }

  const schedule = getChannelSchedule(ch.id).filter((s) => s.enabled === 1 && s.media);
  if (schedule.length === 0) {
    lines.push(
      `  <programme start="${formatXmltvDate(startFrom)}" stop="${formatXmltvDate(horizonEnd)}" channel="${tvgId}">`
    );
    lines.push(`    <title lang="ar">${escapeXml(ch.name)} — بث متواصل 24/7</title>`);
    lines.push(`    <category lang="ar">${escapeXml(ch.category)}</category>`);
    lines.push('  </programme>');
    return;
  }

  let cursor = new Date(startFrom.getTime());
  let idx = 0;
  let guard = 0;
  while (cursor < horizonEnd && guard < 400) {
    guard++;
    const item = schedule[idx % schedule.length];
    const media = item.media!;
    const durationSec = Math.max(media.duration || 60, 10);
    const stop = new Date(Math.min(cursor.getTime() + durationSec * 1000, horizonEnd.getTime()));

    const typeLabel =
      media.type === 'ad'
        ? 'فاصل إعلاني'
        : media.type === 'bumper' || media.type === 'intro' || media.type === 'outro'
        ? 'فاصل القناة'
        : media.type === 'series'
        ? 'مسلسل'
        : 'فيلم';

    lines.push(
      `  <programme start="${formatXmltvDate(cursor)}" stop="${formatXmltvDate(stop)}" channel="${tvgId}">`
    );
    lines.push(`    <title lang="ar">${escapeXml(media.title)}</title>`);
    lines.push(
      `    <desc lang="ar">${escapeXml(media.description || `${typeLabel} — ${ch.name}`)}</desc>`
    );
    lines.push(`    <category lang="ar">${escapeXml(media.category || typeLabel)}</category>`);
    if (media.season > 0 && media.episode > 0) {
      lines.push(`    <episode-num system="onscreen">S${media.season}E${media.episode}</episode-num>`);
    }
    const poster = media.poster_url || (media.thumbnail ? `${cleanBase}${media.thumbnail}` : '');
    if (poster) {
      lines.push(`    <icon src="${escapeXml(poster)}" />`);
    }
    lines.push('  </programme>');

    cursor = stop;
    idx++;
  }
}
