import fs from 'node:fs';
import path from 'node:path';
import { UPLOADS_LOGOS_DIR } from './paths.js';

function loadLocalPngAsDataUri(filePath: string): string {
  if (!fs.existsSync(filePath)) return '';
  try {
    const buf = fs.readFileSync(filePath);
    return `data:image/png;base64,${buf.toString('base64')}`;
  } catch {
    return '';
  }
}

export interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ScoreBadgeMatch {
  home: string;
  away: string;
  homeLogo: string;
  awayLogo: string;
  score: string;
  clock: string;
  state: 'in' | 'pre' | 'post';
}

function escXml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function fetchImageAsDataUri(url: string): Promise<string> {
  if (!url || !/^https?:\/\//i.test(url)) return '';
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3500) });
    if (!res.ok) return '';
    const buf = Buffer.from(await res.arrayBuffer());
    const mime = res.headers.get('content-type') || 'image/png';
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return '';
  }
}

/**
 * Renders the anchored crimson-red right-side "مباريات اليوم" broadcast badge PNG
 * overlaid ON TOP of the scrolling scores strip so matches glide smoothly out of it!
 */
export async function renderTickerAnchorBadgePng(
  width: number,
  height: number,
  botBarH: number,
  label = 'مباريات اليوم',
  outPath: string
): Promise<string> {
  const { Resvg } = await import('@resvg/resvg-js');
  const W = width;
  const H = height;
  const badgeW = 218;
  const y0 = H - botBarH;
  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <defs>
      <linearGradient id="anchorRed" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#EF4444"/>
        <stop offset="55%" stop-color="#B91C1C"/>
        <stop offset="100%" stop-color="#7F1D1D"/>
      </linearGradient>
    </defs>
    <!-- Angled Luxury Crimson Anchor Plate on Right Side of Bottom Ticker -->
    <polygon points="${W - badgeW + 18},${y0} ${W},${y0} ${W},${H} ${W - badgeW},${H}" fill="url(#anchorRed)"/>
    <polygon points="${W - badgeW + 18},${y0} ${W - badgeW + 23},${y0} ${W - badgeW + 5},${H} ${W - badgeW},${H}" fill="#FFFFFF" fill-opacity="0.88"/>
    <!-- Official Double Chevron Icon >> -->
    <polygon points="${W - 42},${y0 + 14} ${W - 33},${y0 + 14} ${W - 25},${y0 + Math.round(botBarH / 2)} ${W - 33},${H - 14} ${W - 42},${H - 14} ${W - 34},${y0 + Math.round(botBarH / 2)}" fill="#FFFFFF"/>
    <polygon points="${W - 29},${y0 + 14} ${W - 20},${y0 + 14} ${W - 12},${y0 + Math.round(botBarH / 2)} ${W - 20},${H - 14} ${W - 29},${H - 14} ${W - 21},${y0 + Math.round(botBarH / 2)}" fill="#FFFFFF" fill-opacity="0.85"/>
    <text x="${W - 118}" y="${y0 + Math.round(botBarH / 2) + 7}" fill="#FFFFFF" font-family="Tahoma, Arial, sans-serif" font-weight="900" font-size="18" text-anchor="middle" direction="rtl">${escXml(label)}</text>
  </svg>`;
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: W } });
  fs.writeFileSync(outPath, resvg.render().asPng());
  return outPath;
}

/**
 * Renders the luxury Velvet Burgundy / Dark Ruby Studio Background PNG matching the official XIPTV Logo.
 * Decoded ONCE into RAM by FFmpeg (zero extra CPU!).
 */
export async function renderMultiViewBackgroundPng(width: number, height: number, outPath: string): Promise<string> {
  const { Resvg } = await import('@resvg/resvg-js');
  const W = width;
  const H = height;
  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <defs>
      <!-- Rich Velvet Burgundy / Dark Ruby gradient matching the official XIPTV Logo -->
      <linearGradient id="baseBg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#580B14"/>
        <stop offset="48%" stop-color="#33060C"/>
        <stop offset="100%" stop-color="#190306"/>
      </linearGradient>
      <radialGradient id="velvetGlowTop" cx="55%" cy="8%" r="62%">
        <stop offset="0%" stop-color="#8C1322" stop-opacity="0.78"/>
        <stop offset="55%" stop-color="#4A0912" stop-opacity="0.38"/>
        <stop offset="100%" stop-color="#190306" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="velvetGlowSides" cx="92%" cy="82%" r="55%">
        <stop offset="0%" stop-color="#7A101E" stop-opacity="0.65"/>
        <stop offset="100%" stop-color="#190306" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="${W}" height="${H}" fill="url(#baseBg)"/>
    <rect width="${W}" height="${H}" fill="url(#velvetGlowTop)"/>
    <rect width="${W}" height="${H}" fill="url(#velvetGlowSides)"/>
    <!-- Subtle diagonal glossy sheen matching the XIPTV Logo -->
    <polygon points="${Math.round(W * 0.60)},0 ${Math.round(W * 0.78)},0 ${Math.round(W * 0.52)},${H} ${Math.round(W * 0.36)},${H}" fill="#EF4444" fill-opacity="0.09"/>
  </svg>`;
  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: W } });
  fs.writeFileSync(outPath, resvg.render().asPng());
  return outPath;
}

/**
 * Renders a luxury 16:9 transparent Broadcast Frame PNG (X SPORT LIVE MULTIVIEW)
 * matching real sports television graphics (angled banners, gradients, XSPORT 1..4 badges).
 */
export async function renderMultiViewFramePng(opts: {
  width: number;
  height: number;
  topBarH: number;
  botBarH: number;
  brandTitle: string;
  brandSubtitle: string;
  headerTitle: string;
  boxes: BoxRect[];
  slotLabels: string[];
  slotLogoBoxes?: { logoX?: number; logoY?: number; logoScale?: number }[];
  outPath: string;
}): Promise<string> {
  const { Resvg } = await import('@resvg/resvg-js');
  const { width: W, height: H, topBarH, botBarH, brandTitle, brandSubtitle, boxes, slotLabels, slotLogoBoxes, outPath } = opts;

  const dateStr = new Date().toLocaleDateString('en-GB');
  const timeStr = new Date().toLocaleTimeString('en-GB', {
    timeZone: 'Africa/Cairo',
    hour: '2-digit',
    minute: '2-digit'
  });

  const cx = Math.round(W / 2);
  const bannerW = Math.round(W * 0.42);
  const bLeft = cx - Math.round(bannerW / 2);
  const bRight = cx + Math.round(bannerW / 2);
  const bY1 = 7;
  const bY2 = topBarH - 7;

  const officialServerIconUri = loadLocalPngAsDataUri(path.join(UPLOADS_LOGOS_DIR, 'xiptv-server-logo.png'));
  const topServerLogoUri = officialServerIconUri || loadLocalPngAsDataUri(path.join(UPLOADS_LOGOS_DIR, 'xsport-1.png'));

  const tileOverlays = boxes
    .map((b, i) => {
      const logoFile = path.join(UPLOADS_LOGOS_DIR, `xsport-${i + 1}.png`);
      const logoDataUri = loadLocalPngAsDataUri(logoFile);
      // Custom mouse-dragged/resized position & scale per slot (or crisp default top-right)
      const custom = slotLogoBoxes?.[i];
      const defaultPctW = b.w > W * 0.7 ? 14 : 25;
      const pctW = typeof custom?.logoScale === 'number' && custom.logoScale > 5 ? Math.min(55, Math.max(8, custom.logoScale)) : defaultPctW;
      const badgeW = Math.round((pctW / 100) * b.w);
      const badgeH = Math.round(badgeW * 0.33);
      const bx =
        typeof custom?.logoX === 'number' && custom.logoX >= 0
          ? Math.round(b.x + (Math.min(95, Math.max(0, custom.logoX)) / 100) * b.w)
          : b.x + b.w - badgeW - 8;
      const by =
        typeof custom?.logoY === 'number' && custom.logoY >= 0
          ? Math.round(b.y + (Math.min(92, Math.max(0, custom.logoY)) / 100) * b.h)
          : b.y + 6;
      const label = escXml(slotLabels[i] || `XSPORT ${i + 1}`);

      const badgeSvg = logoDataUri
        ? `<image href="${logoDataUri}" x="${bx}" y="${by}" width="${badgeW}" height="${badgeH}" preserveAspectRatio="xMidYMid meet"/>`
        : `<g>
            <polygon points="${bx + 12},${by} ${bx + badgeW},${by} ${bx + badgeW - 10},${by + 36} ${bx},${by + 36}" fill="#09090D" fill-opacity="0.9" stroke="#DC2626" stroke-width="1.5"/>
            <text x="${bx + Math.round(badgeW / 2)}" y="${by + 24}" fill="#F8FAFC" font-family="Arial, sans-serif" font-weight="900" font-size="18" text-anchor="middle">${label}</text>
          </g>`;

      return `
        <!-- Sleek Velvet-Crimson Glass Window Header Strip directly above each match -->
        ${
          boxes.length === 2
            ? `<rect x="${b.x}" y="${b.y - 34}" width="${b.w}" height="30" rx="8" fill="#1F0409" fill-opacity="0.94" stroke="#7F1D1D" stroke-opacity="0.7" stroke-width="1"/>
               <rect x="${b.x + 8}" y="${b.y - 27}" width="58" height="16" rx="4" fill="url(#redGrad)"/>
               <text x="${b.x + 37}" y="${b.y - 15}" fill="#FFFFFF" font-family="Arial, sans-serif" font-weight="900" font-size="10" text-anchor="middle">HD LIVE</text>
               <text x="${b.x + 78}" y="${b.y - 14}" fill="#FFFFFF" font-family="Arial, sans-serif" font-weight="900" font-size="13" letter-spacing="1">${label}</text>
               <rect x="${b.x + b.w - 94}" y="${b.y - 28}" width="84" height="18" rx="9" fill="#3B0811" stroke="#EF4444" stroke-opacity="0.45" stroke-width="1"/>
               <text x="${b.x + b.w - 52}" y="${b.y - 15}" fill="#FECACA" font-family="Tahoma, Arial, sans-serif" font-weight="800" font-size="11" text-anchor="middle" direction="rtl">المسار الصوتي ${i + 1}</text>`
            : ''
        }
        <!-- Luxury crimson-metallic glass border -->
        <rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="10" fill="none" stroke="url(#tileBorder)" stroke-width="2.5" />
        <rect x="${b.x + 2}" y="${b.y + 1}" width="${b.w - 4}" height="3" rx="2" fill="#EF4444" fill-opacity="0.82" />
        ${badgeSvg}
      `;
    })
    .join('\n');

  const audioTracksList = slotLabels.map((l, i) => escXml(l || `XSPORT ${i + 1}`)).join('  •  ');

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <defs>
      <linearGradient id="topGrad" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#4A0811" stop-opacity="0.95"/>
        <stop offset="50%" stop-color="#290409" stop-opacity="0.94"/>
        <stop offset="100%" stop-color="#520913" stop-opacity="0.96"/>
      </linearGradient>
      <linearGradient id="botGrad" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#2E050B" stop-opacity="0.96"/>
        <stop offset="50%" stop-color="#1E0307" stop-opacity="0.96"/>
        <stop offset="100%" stop-color="#3B060D" stop-opacity="0.96"/>
      </linearGradient>
      <linearGradient id="redGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#EF4444"/>
        <stop offset="100%" stop-color="#991B1B"/>
      </linearGradient>
      <linearGradient id="whiteBanner" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#FFFFFF"/>
        <stop offset="100%" stop-color="#E2E8F0"/>
      </linearGradient>
      <linearGradient id="tileBorder" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#EF4444" stop-opacity="0.95"/>
        <stop offset="50%" stop-color="#7F1D1D" stop-opacity="0.85"/>
        <stop offset="100%" stop-color="#EF4444" stop-opacity="0.95"/>
      </linearGradient>
    </defs>

    <!-- Luxury Velvet Burgundy Top Header Bar (matching XIPTV Logo!) -->
    <rect x="0" y="0" width="${W}" height="${topBarH}" fill="url(#topGrad)"/>
    <rect x="0" y="${topBarH - 2}" width="${W}" height="2" fill="#EF4444" fill-opacity="0.9"/>

    <!-- Left: Glowing LIVE pill + Cairo Clock + Date -->
    <rect x="16" y="${Math.round((topBarH - 28) / 2)}" width="80" height="28" rx="6" fill="url(#redGrad)"/>
    <circle cx="32" cy="${Math.round(topBarH / 2)}" r="4.5" fill="#FFFFFF"/>
    <text x="64" y="${Math.round(topBarH / 2) + 5}" fill="#FFFFFF" font-family="Arial, sans-serif" font-weight="900" font-size="15" text-anchor="middle">LIVE</text>
    <text x="110" y="${Math.round(topBarH / 2) + 6}" fill="#FFFFFF" font-family="Arial, sans-serif" font-weight="800" font-size="18">${escXml(timeStr)}</text>
    <text x="174" y="${Math.round(topBarH / 2) + 5}" fill="#FCA5A5" font-family="Arial, sans-serif" font-weight="700" font-size="13">${escXml(dateStr)}</text>

    <!-- Center: Luxury Angled White & Crimson Broadcast Plate ("مباريات اليوم") -->
    <polygon points="${bLeft + 18},${bY1} ${bRight},${bY1} ${bRight - 18},${bY2} ${bLeft},${bY2}" fill="url(#whiteBanner)"/>
    <polygon points="${bLeft},${bY2 - 4} ${bRight - 18},${bY2 - 4} ${bRight - 20},${bY2} ${bLeft - 2},${bY2}" fill="#DC2626"/>
    <text x="${cx}" y="${Math.round((bY1 + bY2) / 2) + 7}" fill="#180407" font-family="Tahoma, Arial, sans-serif" font-weight="900" font-size="18" text-anchor="middle" direction="rtl">${escXml(opts.headerTitle || 'مباريات اليوم')}  »  ${escXml(brandTitle || 'X SPORT')}</text>

    <!-- Right: Official XIPTV Server Logo + X SPORT Brand -->
    ${
      officialServerIconUri
        ? `<g>
            <text x="${W - 68}" y="${Math.round(topBarH / 2) - 1}" fill="#FFFFFF" font-family="Arial, sans-serif" font-weight="900" font-size="18" text-anchor="end">${escXml(brandTitle || 'X SPORT')}</text>
            <text x="${W - 68}" y="${Math.round(topBarH / 2) + 14}" fill="#CBD5E1" font-family="Arial, sans-serif" font-weight="700" font-size="10" letter-spacing="1.5" text-anchor="end">${escXml(brandSubtitle || 'LIVE MULTIVIEW')}</text>
            <image href="${officialServerIconUri}" x="${W - 58}" y="${Math.round((topBarH - 40) / 2)}" width="40" height="40" preserveAspectRatio="xMidYMid meet"/>
          </g>`
        : topServerLogoUri
          ? `<image href="${topServerLogoUri}" x="${W - 196}" y="${Math.round((topBarH - 42) / 2)}" width="178" height="42" preserveAspectRatio="xMidYMid meet"/>`
          : ''
    }

    <!-- Match Tile Frames & Floating 3D XSPORT 1..4 Logos -->
    ${tileOverlays}

    <!-- Full-Width Luxury Velvet-Crimson Arabic Remote Audio Switcher Bar (ZERO bidi flipping!) -->
    ${
      boxes.length === 2
        ? (() => {
            const dockY = boxes[0].y + boxes[0].h + 8;
            const dockW = W - 16;
            const dockX = 8;
            const t1 = escXml(slotLabels[0] || 'X SPORT 1');
            const t2 = escXml(slotLabels[1] || 'X SPORT 2');
            return `
              <g>
                <rect x="${dockX}" y="${dockY}" width="${dockW}" height="44" rx="12" fill="#22040A" fill-opacity="0.95" stroke="#991B1B" stroke-opacity="0.75" stroke-width="1.5"/>

                <!-- Track 2 Metallic-Ruby Pill (Left) -->
                <rect x="${dockX + 12}" y="${dockY + 7}" width="210" height="30" rx="15" fill="#360710" stroke="#F87171" stroke-opacity="0.4" stroke-width="1.2"/>
                <circle cx="${dockX + 30}" cy="${dockY + 22}" r="10" fill="#7F1D1D"/>
                <text x="${dockX + 30}" y="${dockY + 26}" fill="#FFFFFF" font-family="Arial, sans-serif" font-weight="900" font-size="12" text-anchor="middle">2</text>
                <text x="${dockX + 128}" y="${dockY + 27}" fill="#FFFFFF" font-family="Arial, sans-serif" font-weight="900" font-size="13" letter-spacing="1" text-anchor="middle">${t2}</text>

                <!-- Track 1 Glowing-Crimson Pill -->
                <rect x="${dockX + 236}" y="${dockY + 7}" width="210" height="30" rx="15" fill="#450A14" stroke="#EF4444" stroke-opacity="0.85" stroke-width="1.4"/>
                <circle cx="${dockX + 254}" cy="${dockY + 22}" r="10" fill="#DC2626"/>
                <text x="${dockX + 254}" y="${dockY + 26}" fill="#FFFFFF" font-family="Arial, sans-serif" font-weight="900" font-size="12" text-anchor="middle">1</text>
                <text x="${dockX + 352}" y="${dockY + 27}" fill="#FFFFFF" font-family="Arial, sans-serif" font-weight="900" font-size="13" letter-spacing="1" text-anchor="middle">${t1}</text>

                <!-- Pure Connected Arabic Broadcast Guide (No mixed LTR words -> 100% clean Arabic!) -->
                <text x="${dockX + 762}" y="${dockY + 27}" fill="#FEF2F2" font-family="Tahoma, Arial, sans-serif" font-weight="800" font-size="15" text-anchor="middle" direction="rtl">اضغط زر الصوت في الريموت للتبديل بين المعلقين</text>

                <!-- Glowing Crimson AUDIO Keycap Pill (Right) -->
                <rect x="${dockX + dockW - 186}" y="${dockY + 5}" width="176" height="34" rx="17" fill="url(#redGrad)"/>
                <polygon points="${dockX + dockW - 166},${dockY + 18} ${dockX + dockW - 160},${dockY + 18} ${dockX + dockW - 154},${dockY + 13} ${dockX + dockW - 154},${dockY + 31} ${dockX + dockW - 160},${dockY + 26} ${dockX + dockW - 166},${dockY + 26}" fill="#FFFFFF"/>
                <path d="M ${dockX + dockW - 150} ${dockY + 17} Q ${dockX + dockW - 146} ${dockY + 22} ${dockX + dockW - 150} ${dockY + 27}" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round"/>
                <text x="${dockX + dockW - 78}" y="${dockY + 27}" fill="#FFFFFF" font-family="Tahoma, Arial, sans-serif" font-weight="900" font-size="14" text-anchor="middle" direction="rtl">تبديل المعلق</text>
              </g>
            `;
          })()
        : ''
    }

    <!-- Bottom Live Scores Ticker Dock (Velvet Burgundy matching XIPTV Logo!) -->
    <rect x="0" y="${H - botBarH}" width="${W}" height="${botBarH}" fill="url(#botGrad)"/>
    <rect x="0" y="${H - botBarH}" width="${W}" height="2.5" fill="url(#redGrad)"/>
  </svg>
  `;

  const resvg = new Resvg(svg, { fitTo: { mode: 'width', value: W } });
  const pngData = resvg.render().asPng();
  fs.writeFileSync(outPath, pngData);
  return outPath;
}

/**
 * Renders a crisp horizontal PNG Strip of Live Matches WITH REAL TEAM CREST LOGOS
 * so FFmpeg scrolls real club badges + score pills smoothly along the bottom bar in VLC/IPTV!
 */
export async function renderScoresStripPng(
  matches: ScoreBadgeMatch[],
  barHeight: number,
  outPath: string,
  fallbackText: string
): Promise<{ path: string; width: number; height: number }> {
  const { Resvg } = await import('@resvg/resvg-js');
  const h = Math.max(40, barHeight - 4);
  const pillH = Math.max(30, h - 10);
  const pillY = Math.round((h - pillH) / 2);

  if (matches.length === 0) {
    const w = 1100;
    const svg = `
      <svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
        <text x="30" y="${Math.round(h / 2) + 7}" fill="#E2E8F0" font-family="Arial, sans-serif" font-weight="700" font-size="20">${escXml(fallbackText)}</text>
      </svg>`;
    const png = new Resvg(svg).render().asPng();
    fs.writeFileSync(outPath, png);
    return { path: outPath, width: w, height: h };
  }

  const subset = matches.slice(0, 6);
  const enriched = await Promise.all(
    subset.map(async (m) => ({
      ...m,
      homeData: await fetchImageAsDataUri(m.homeLogo),
      awayData: await fetchImageAsDataUri(m.awayLogo)
    }))
  );

  const cardW = 355;
  const cardGap = 22;
  const totalW = enriched.length * (cardW + cardGap) + 40;

  const cardsSvg = enriched
    .map((m, idx) => {
      const x = 20 + idx * (cardW + cardGap);
      const scoreBg = m.state === 'in' ? '#DC2626' : m.state === 'pre' ? '#4F46E5' : '#334155';
      const logoSz = Math.min(24, pillH - 6);
      const logoY = pillY + Math.round((pillH - logoSz) / 2);
      const txtY = pillY + Math.round(pillH / 2) + 5;

      return `
        <g>
          <rect x="${x}" y="${pillY}" width="${cardW}" height="${pillH}" rx="${Math.round(pillH / 2)}" fill="#141B2D" stroke="#FFFFFF" stroke-opacity="0.14" stroke-width="1"/>
          ${
            m.homeData
              ? `<image href="${m.homeData}" x="${x + 12}" y="${logoY}" width="${logoSz}" height="${logoSz}" preserveAspectRatio="xMidYMid meet"/>`
              : ''
          }
          <text x="${x + 44}" y="${txtY}" fill="#F8FAFC" font-family="Arial, sans-serif" font-weight="800" font-size="14">${escXml(m.home.slice(0, 11))}</text>
          <rect x="${x + 136}" y="${pillY + 4}" width="54" height="${pillH - 8}" rx="6" fill="${scoreBg}"/>
          <text x="${x + 163}" y="${txtY}" fill="#FFFFFF" font-family="Arial, sans-serif" font-weight="900" font-size="14" text-anchor="middle">${escXml(m.score)}</text>
          <text x="${x + 200}" y="${txtY}" fill="#F8FAFC" font-family="Arial, sans-serif" font-weight="800" font-size="14">${escXml(m.away.slice(0, 11))}</text>
          ${
            m.awayData
              ? `<image href="${m.awayData}" x="${x + 286}" y="${logoY}" width="${logoSz}" height="${logoSz}" preserveAspectRatio="xMidYMid meet"/>`
              : ''
          }
          <text x="${x + 332}" y="${txtY}" fill="#FBBF24" font-family="Arial, sans-serif" font-weight="800" font-size="12" text-anchor="middle">${escXml(m.clock.slice(0, 6))}</text>
        </g>
      `;
    })
    .join('\n');

  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${h}" viewBox="0 0 ${totalW} ${h}">
      ${cardsSvg}
    </svg>
  `;

  const png = new Resvg(svg, { fitTo: { mode: 'width', value: totalW } }).render().asPng();
  fs.writeFileSync(outPath, png);
  return { path: outPath, width: totalW, height: h };
}
