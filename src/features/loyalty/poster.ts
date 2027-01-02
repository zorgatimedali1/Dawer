import type { ContentLocale } from './types';

export interface PosterDimensions {
  width: number;
  height: number;
  unit: 'mm' | 'px';
  widthAttr: string;
  heightAttr: string;
  viewW: number;
  viewH: number;
}

export interface PosterInput {
  templateKey: string;
  locale: ContentLocale;
  businessName: string;
  businessLogo?: string | null;
  programName: string;
  rewardTitle: string;
  targetStamps: number;
  primaryColor: string;
  accentColor: string;
  background: string;
  textColor: string;
  mutedColor: string;
  qrSvg: string;
  photoHref?: string | null;
}

const POSTER_DIMS: Record<string, PosterDimensions> = {
  counter_standee_a5: {
    width: 148,
    height: 210,
    unit: 'mm',
    widthAttr: '148mm',
    heightAttr: '210mm',
    viewW: 1000,
    viewH: 1419,
  },
  table_tent_a5: {
    width: 148,
    height: 210,
    unit: 'mm',
    widthAttr: '148mm',
    heightAttr: '210mm',
    viewW: 1000,
    viewH: 1419,
  },
  round_sticker: {
    width: 100,
    height: 100,
    unit: 'mm',
    widthAttr: '100mm',
    heightAttr: '100mm',
    viewW: 1000,
    viewH: 1000,
  },
  social_square: {
    width: 1080,
    height: 1080,
    unit: 'px',
    widthAttr: '1080',
    heightAttr: '1080',
    viewW: 1000,
    viewH: 1000,
  },
};

export function posterDimensions(templateKey: string): PosterDimensions {
  return (
    POSTER_DIMS[templateKey] ??
    POSTER_DIMS['counter_standee_a5'] ?? {
      width: 148,
      height: 210,
      unit: 'mm',
      widthAttr: '148mm',
      heightAttr: '210mm',
      viewW: 1000,
      viewH: 1419,
    }
  );
}

export function escapeXml(value: string): string {
  const withoutControls = Array.from(value)
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
    })
    .join('');
  return withoutControls
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function safeColor(value: string | null | undefined, fallback: string): string {
  if (typeof value === 'string' && /^#[0-9A-Fa-f]{6}$/.test(value.trim())) {
    return value.trim();
  }
  return fallback;
}

export function sanitizeLogoHref(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return trimmed;
  }
  if (/^https?:\/\/[^\s"'<>]+$/i.test(trimmed)) return trimmed;
  if (/^\/[^\s"'<>]*$/.test(trimmed)) return trimmed;
  return null;
}

interface PosterLocaleText {
  tagline: string;
  cta: string;
  scanBadge: string;
  rewardPrefix: string;
  stamps: (count: number) => string;
}

const POSTER_LOCALE_TEXT: Record<ContentLocale, PosterLocaleText> = {
  fr: {
    tagline: 'Carte de fidélité',
    cta: 'Scannez pour commencer',
    scanBadge: 'Scannez ici',
    rewardPrefix: 'Votre récompense',
    stamps: (count) => `${count} tampon${count > 1 ? 's' : ''}`,
  },
  en: {
    tagline: 'Loyalty card',
    cta: 'Scan to start',
    scanBadge: 'Scan here',
    rewardPrefix: 'Your reward',
    stamps: (count) => `${count} stamp${count > 1 ? 's' : ''}`,
  },
  'ar-TN': {
    tagline: 'بطاقة الولاء',
    cta: 'امسح للبدء',
    scanBadge: 'امسح هنا',
    rewardPrefix: 'مكافأتك',
    stamps: (count) => `${count} ختمات`,
  },
};

export function posterLocaleText(locale: ContentLocale): PosterLocaleText {
  return POSTER_LOCALE_TEXT[locale] ?? POSTER_LOCALE_TEXT.fr;
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (!current || candidate.length <= maxChars) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  const last = kept[maxLines - 1] ?? '';
  kept[maxLines - 1] = last.length >= maxChars ? `${last.slice(0, Math.max(1, maxChars - 1))}…` : `${last}…`;
  return kept;
}

interface TextOptions {
  size: number;
  fill: string;
  weight?: number;
  anchor?: 'start' | 'middle' | 'end';
  opacity?: number;
  letterSpacing?: number;
  rtl?: boolean;
}

function svgText(content: string, x: number, y: number, options: TextOptions): string {
  const weight = options.weight ?? 400;
  const anchor = options.anchor ?? 'middle';
  const attrs = [
    `x="${x}"`,
    `y="${y}"`,
    `font-size="${options.size}"`,
    `font-weight="${weight}"`,
    `fill="${escapeXml(options.fill)}"`,
    `text-anchor="${anchor}"`,
    options.opacity !== undefined ? `opacity="${options.opacity}"` : '',
    options.letterSpacing !== undefined ? `letter-spacing="${options.letterSpacing}"` : '',
    options.rtl ? 'direction="rtl"' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return `<text ${attrs}>${escapeXml(content)}</text>`;
}

function renderLines(
  lines: string[],
  x: number,
  firstBaseline: number,
  lineHeight: number,
  options: TextOptions,
): string {
  return lines
    .map((line, index) => svgText(line, x, firstBaseline + index * lineHeight, options))
    .join('');
}

function renderLogo(
  logoHref: string | null,
  x: number,
  y: number,
  size: number,
  ringColor: string,
): string {
  if (!logoHref) return '';
  const pad = Math.round(size * 0.1);
  const radius = Math.round(size * 0.26);
  return (
    `<g>` +
    `<rect x="${x}" y="${y + 8}" width="${size}" height="${size}" rx="${radius}" fill="#0F172A" fill-opacity="0.16" />` +
    `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${radius}" fill="#FFFFFF" stroke="${escapeXml(ringColor)}" stroke-width="${Math.max(3, Math.round(size * 0.04))}" />` +
    `<image x="${x + pad}" y="${y + pad}" width="${size - pad * 2}" height="${size - pad * 2}" href="${escapeXml(logoHref)}" preserveAspectRatio="xMidYMid meet" />` +
    `</g>`
  );
}

function renderShadow(x: number, y: number, width: number, height: number, radius: number): string {
  return `<rect x="${x}" y="${y + 12}" width="${width}" height="${height}" rx="${radius}" fill="#0F172A" fill-opacity="0.13" />`;
}

interface ExtractedQr {
  viewBox: string;
  inner: string;
}

function extractQr(qrSvg: string): ExtractedQr | null {
  if (typeof qrSvg !== 'string' || !qrSvg.trim()) return null;
  const openMatch = /<svg\b([^>]*)>/i.exec(qrSvg);
  if (!openMatch) return null;
  const closeIndex = qrSvg.toLowerCase().lastIndexOf('</svg>');
  if (closeIndex < 0) return null;
  const attrs = openMatch[1] ?? '';
  const viewBoxMatch = /viewBox=["']([^"']+)["']/i.exec(attrs);
  const viewBox = viewBoxMatch?.[1] ?? '0 0 29 29';
  const start = openMatch.index + openMatch[0].length;
  return { viewBox, inner: qrSvg.slice(start, closeIndex) };
}

function renderQr(qr: ExtractedQr | null, x: number, y: number, size: number): string {
  if (!qr) {
    return `<rect x="${x}" y="${y}" width="${size}" height="${size}" fill="#FFFFFF" />`;
  }
  return (
    `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="${escapeXml(qr.viewBox)}" shape-rendering="crispEdges">` +
    qr.inner +
    `</svg>`
  );
}

function renderQrCard(
  qr: ExtractedQr | null,
  x: number,
  y: number,
  size: number,
  primary: string,
  padding: number,
): string {
  const radius = Math.round(size * 0.11);
  const stroke = Math.max(4, Math.round(size * 0.013));
  return [
    renderShadow(x, y, size, size, radius),
    `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${radius}" fill="#FFFFFF" stroke="${escapeXml(primary)}" stroke-width="${stroke}" />`,
    renderQr(qr, x + padding, y + padding, size - padding * 2),
  ].join('');
}

function renderDecorCircles(primary: string, accent: string): string {
  return (
    `<circle cx="872" cy="64" r="210" fill="#FFFFFF" fill-opacity="0.10" />` +
    `<circle cx="72" cy="560" r="185" fill="${escapeXml(accent)}" fill-opacity="0.22" />` +
    `<circle cx="930" cy="590" r="105" fill="${escapeXml(accent)}" fill-opacity="0.30" />` +
    `<circle cx="160" cy="90" r="70" fill="${escapeXml(primary)}" fill-opacity="0.10" />`
  );
}

function posterDefs(
  primary: string,
  accent: string,
  extra: string,
): string {
  return (
    `<defs>` +
    `<linearGradient id="poster-brand-grad" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${escapeXml(primary)}" />` +
    `<stop offset="1" stop-color="${escapeXml(primary)}" stop-opacity="0.72" />` +
    `</linearGradient>` +
    `<linearGradient id="poster-photo-fade" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${escapeXml(primary)}" stop-opacity="0.52" />` +
    `<stop offset="0.48" stop-color="${escapeXml(primary)}" stop-opacity="0.68" />` +
    `<stop offset="1" stop-color="${escapeXml(primary)}" stop-opacity="0.96" />` +
    `</linearGradient>` +
    `<linearGradient id="poster-accent-grad" x1="0" y1="0" x2="1" y2="0">` +
    `<stop offset="0" stop-color="${escapeXml(accent)}" stop-opacity="0.25" />` +
    `<stop offset="0.5" stop-color="${escapeXml(accent)}" />` +
    `<stop offset="1" stop-color="${escapeXml(accent)}" stop-opacity="0.25" />` +
    `</linearGradient>` +
    extra +
    `</defs>`
  );
}

export function buildPosterSvg(input: PosterInput): string {
  const dims = posterDimensions(input.templateKey);
  const localeText = posterLocaleText(input.locale);
  const rtl = input.locale === 'ar-TN';
  const primary = safeColor(input.primaryColor, '#0F766E');
  const accent = safeColor(input.accentColor, '#F59E0B');
  const background = safeColor(input.background, '#F0FDFA');
  const textColor = safeColor(input.textColor, '#134E4A');
  const mutedColor = safeColor(input.mutedColor, '#5F8F8A');
  const logoHref = sanitizeLogoHref(input.businessLogo);
  const photoHref = sanitizeLogoHref(input.photoHref);
  const qr = extractQr(input.qrSvg);
  const businessName = input.businessName.trim() || ' ';
  const programName = input.programName.trim() || ' ';
  const rewardTitle = input.rewardTitle.trim() || ' ';
  const target = Math.max(1, Math.round(input.targetStamps || 1));

  const openSvg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${dims.widthAttr}" height="${dims.heightAttr}" ` +
    `viewBox="0 0 ${dims.viewW} ${dims.viewH}" role="img" aria-label="${escapeXml(
      `${localeText.tagline} ${businessName}`,
    )}" font-family="Inter, 'Segoe UI', Tahoma, Arial, sans-serif">`;

  const layoutArgs: LayoutArgs = {
    logoHref,
    photoHref,
    qr,
    businessName,
    programName,
    rewardTitle,
    target,
    localeText,
    rtl,
    primary,
    accent,
    background,
    textColor,
    mutedColor,
  };

  let body: string;
  if (input.templateKey === 'round_sticker') {
    body = renderRoundSticker(layoutArgs);
  } else if (input.templateKey === 'social_square') {
    body = renderSocialSquare(layoutArgs);
  } else if (input.templateKey === 'table_tent_a5') {
    body = renderTableTent(layoutArgs);
  } else {
    body = renderCounterStandee(layoutArgs);
  }

  return `${openSvg}${body}</svg>`;
}

interface LayoutArgs {
  logoHref: string | null;
  photoHref: string | null;
  qr: ExtractedQr | null;
  businessName: string;
  programName: string;
  rewardTitle: string;
  target: number;
  localeText: PosterLocaleText;
  rtl: boolean;
  primary: string;
  accent: string;
  background: string;
  textColor: string;
  mutedColor: string;
}

function renderCounterStandee(args: LayoutArgs): string {
  const {
    logoHref,
    photoHref,
    qr,
    businessName,
    programName,
    rewardTitle,
    target,
    localeText,
    rtl,
    primary,
    accent,
    background,
    textColor,
  } = args;
  const programLines = wrapLines(programName, 20, 2);
  const rewardLines = wrapLines(rewardTitle, 28, 2);
  const heroClip = `<clipPath id="poster-hero-clip"><path d="M0 0 H1000 V590 Q500 720 0 590 Z" /></clipPath>`;
  const parts: string[] = [];
  parts.push(posterDefs(primary, accent, heroClip));
  parts.push(`<rect x="0" y="0" width="1000" height="1419" fill="${escapeXml(background)}" />`);
  parts.push(`<circle cx="930" cy="1280" r="210" fill="${escapeXml(primary)}" fill-opacity="0.06" />`);
  parts.push(`<circle cx="70" cy="800" r="130" fill="${escapeXml(accent)}" fill-opacity="0.10" />`);

  parts.push(`<g clip-path="url(#poster-hero-clip)">`);
  if (photoHref) {
    parts.push(
      `<image x="0" y="0" width="1000" height="720" href="${escapeXml(photoHref)}" preserveAspectRatio="xMidYMid slice" />`,
    );
    parts.push(`<rect x="0" y="0" width="1000" height="720" fill="url(#poster-photo-fade)" />`);
  } else {
    parts.push(`<rect x="0" y="0" width="1000" height="720" fill="url(#poster-brand-grad)" />`);
    parts.push(renderDecorCircles(primary, accent));
  }
  parts.push(`</g>`);

  const logoSize = 122;
  if (logoHref) {
    parts.push(renderLogo(logoHref, 500 - logoSize / 2, 62, logoSize, accent));
  }
  const businessY = logoHref ? 252 : 172;
  parts.push(
    svgText(businessName, 500, businessY, {
      size: 30,
      fill: '#FFFFFF',
      opacity: 0.9,
      weight: 600,
      letterSpacing: 2,
      rtl,
    }),
  );
  const programStart = businessY + 82;
  parts.push(
    renderLines(programLines, 500, programStart, 72, {
      size: 58,
      fill: '#FFFFFF',
      weight: 800,
      rtl,
    }),
  );
  const lastProgramBaseline = programStart + Math.max(0, programLines.length - 1) * 72;
  parts.push(
    `<rect x="458" y="${lastProgramBaseline + 28}" width="84" height="6" rx="3" fill="url(#poster-accent-grad)" />`,
  );

  const rewardY = 588;
  parts.push(renderShadow(80, rewardY, 840, 236, 40));
  parts.push(
    `<rect x="80" y="${rewardY}" width="840" height="236" rx="40" fill="#FFFFFF" stroke="${escapeXml(primary)}" stroke-opacity="0.16" stroke-width="2" />`,
  );
  parts.push(
    svgText(localeText.rewardPrefix, 500, rewardY + 54, {
      size: 22,
      fill: primary,
      weight: 700,
      letterSpacing: 2,
      rtl,
    }),
  );
  parts.push(
    renderLines(rewardLines, 500, rewardY + 112, 46, {
      size: 40,
      fill: textColor,
      weight: 800,
      rtl,
    }),
  );
  const stampsLabel = localeText.stamps(target);
  const pillWidth = Math.min(520, Math.max(190, stampsLabel.length * 15 + 68));
  const pillX = 500 - pillWidth / 2;
  parts.push(
    `<rect x="${pillX}" y="${rewardY + 176}" width="${pillWidth}" height="44" rx="22" fill="${escapeXml(primary)}" fill-opacity="0.10" />`,
  );
  parts.push(
    svgText(stampsLabel, 500, rewardY + 207, {
      size: 24,
      fill: primary,
      weight: 700,
      rtl,
    }),
  );

  const qrSize = 430;
  const qrX = 500 - qrSize / 2;
  const qrY = 858;
  parts.push(renderQrCard(qr, qrX, qrY, qrSize, primary, 38));
  const badgeWidth = 226;
  parts.push(
    `<rect x="${500 - badgeWidth / 2}" y="${qrY - 23}" width="${badgeWidth}" height="46" rx="23" fill="${escapeXml(primary)}" />`,
  );
  parts.push(
    svgText(localeText.scanBadge, 500, qrY + 8, {
      size: 22,
      fill: '#FFFFFF',
      weight: 700,
      rtl,
    }),
  );

  const ctaY = 1332;
  parts.push(
    `<rect x="220" y="${ctaY}" width="560" height="58" rx="29" fill="${escapeXml(primary)}" />`,
  );
  parts.push(
    svgText(localeText.cta, 500, ctaY + 38, {
      size: 28,
      fill: '#FFFFFF',
      weight: 700,
      rtl,
    }),
  );
  parts.push(`<rect x="0" y="1403" width="1000" height="16" fill="${escapeXml(accent)}" />`);
  return parts.join('');
}

function renderTableTent(args: LayoutArgs): string {
  const {
    logoHref,
    photoHref,
    qr,
    businessName,
    programName,
    rewardTitle,
    target,
    localeText,
    rtl,
    primary,
    accent,
    background,
  } = args;
  const programLines = wrapLines(programName, 22, 2);
  const rewardLines = wrapLines(rewardTitle, 34, 2);
  const heroClip = `<clipPath id="poster-hero-clip"><path d="M0 0 H1000 V740 Q500 880 0 740 Z" /></clipPath>`;
  const parts: string[] = [];
  parts.push(posterDefs(primary, accent, heroClip));
  parts.push(`<rect x="0" y="0" width="1000" height="1419" fill="${escapeXml(background)}" />`);
  parts.push(`<circle cx="80" cy="1300" r="190" fill="${escapeXml(primary)}" fill-opacity="0.06" />`);
  parts.push(`<circle cx="940" cy="690" r="150" fill="${escapeXml(accent)}" fill-opacity="0.12" />`);

  parts.push(`<g clip-path="url(#poster-hero-clip)">`);
  if (photoHref) {
    parts.push(
      `<image x="0" y="0" width="1000" height="900" href="${escapeXml(photoHref)}" preserveAspectRatio="xMidYMid slice" />`,
    );
    parts.push(`<rect x="0" y="0" width="1000" height="900" fill="url(#poster-photo-fade)" />`);
  } else {
    parts.push(`<rect x="0" y="0" width="1000" height="900" fill="url(#poster-brand-grad)" />`);
    parts.push(renderDecorCircles(primary, accent));
  }
  parts.push(`</g>`);

  const logoSize = 116;
  if (logoHref) {
    parts.push(renderLogo(logoHref, 500 - logoSize / 2, 58, logoSize, accent));
  }
  const businessY = logoHref ? 238 : 152;
  parts.push(
    svgText(businessName, 500, businessY, {
      size: 30,
      fill: '#FFFFFF',
      opacity: 0.9,
      weight: 600,
      letterSpacing: 2,
      rtl,
    }),
  );
  const programStart = businessY + 80;
  parts.push(
    renderLines(programLines, 500, programStart, 72, {
      size: 56,
      fill: '#FFFFFF',
      weight: 800,
      rtl,
    }),
  );
  const lastProgramBaseline = programStart + Math.max(0, programLines.length - 1) * 72;
  parts.push(
    `<rect x="458" y="${lastProgramBaseline + 26}" width="84" height="6" rx="3" fill="url(#poster-accent-grad)" />`,
  );
  const rewardPrefixY = lastProgramBaseline + 80;
  parts.push(
    svgText(localeText.rewardPrefix, 500, rewardPrefixY, {
      size: 21,
      fill: '#FFFFFF',
      opacity: 0.82,
      weight: 600,
      letterSpacing: 2,
      rtl,
    }),
  );
  parts.push(
    renderLines(rewardLines, 500, rewardPrefixY + 52, 44, {
      size: 36,
      fill: '#FFFFFF',
      weight: 700,
      rtl,
    }),
  );

  const qrSize = 480;
  const qrX = 500 - qrSize / 2;
  const qrY = 724;
  parts.push(renderQrCard(qr, qrX, qrY, qrSize, primary, 44));
  const badgeWidth = 226;
  parts.push(
    `<rect x="${500 - badgeWidth / 2}" y="${qrY - 22}" width="${badgeWidth}" height="44" rx="22" fill="${escapeXml(primary)}" />`,
  );
  parts.push(
    svgText(localeText.scanBadge, 500, qrY + 8, {
      size: 21,
      fill: '#FFFFFF',
      weight: 700,
      rtl,
    }),
  );

  parts.push(
    svgText(localeText.cta, 500, 1272, {
      size: 38,
      fill: primary,
      weight: 800,
      rtl,
    }),
  );
  const stampsLabel = localeText.stamps(target);
  const pillWidth = Math.min(520, Math.max(190, stampsLabel.length * 15 + 68));
  parts.push(
    `<rect x="${500 - pillWidth / 2}" y="1296" width="${pillWidth}" height="44" rx="22" fill="${escapeXml(primary)}" fill-opacity="0.10" />`,
  );
  parts.push(
    svgText(stampsLabel, 500, 1327, {
      size: 24,
      fill: primary,
      weight: 700,
      rtl,
    }),
  );
  parts.push(`<rect x="0" y="1380" width="1000" height="39" fill="${escapeXml(accent)}" />`);
  return parts.join('');
}

function renderRoundSticker(args: LayoutArgs): string {
  const {
    logoHref,
    photoHref,
    qr,
    businessName,
    programName,
    rewardTitle,
    target,
    localeText,
    rtl,
    primary,
    accent,
    background,
    textColor,
    mutedColor,
  } = args;
  const programLines = wrapLines(programName, 24, 2);
  const rewardLines = wrapLines(rewardTitle, 32, 1);
  const onPhoto = Boolean(photoHref);
  const headingColor = onPhoto ? '#FFFFFF' : textColor;
  const subColor = onPhoto ? '#FFFFFF' : mutedColor;
  const ringColor = onPhoto ? '#FFFFFF' : primary;
  const clip = `<clipPath id="poster-round-clip"><circle cx="500" cy="500" r="486" /></clipPath>`;
  const parts: string[] = [];
  parts.push(posterDefs(primary, accent, clip));
  parts.push(`<g clip-path="url(#poster-round-clip)">`);
  parts.push(`<rect x="0" y="0" width="1000" height="1000" fill="${escapeXml(background)}" />`);
  if (photoHref) {
    parts.push(
      `<image x="0" y="0" width="1000" height="1000" href="${escapeXml(photoHref)}" preserveAspectRatio="xMidYMid slice" />`,
    );
    parts.push(`<rect x="0" y="0" width="1000" height="1000" fill="url(#poster-photo-fade)" />`);
  } else {
    parts.push(`<circle cx="820" cy="170" r="190" fill="${escapeXml(accent)}" fill-opacity="0.16" />`);
    parts.push(`<circle cx="180" cy="860" r="200" fill="${escapeXml(primary)}" fill-opacity="0.08" />`);
  }
  parts.push(
    `<circle cx="500" cy="500" r="474" fill="none" stroke="${escapeXml(ringColor)}" stroke-width="26" />`,
  );
  parts.push(
    `<circle cx="500" cy="500" r="432" fill="none" stroke="${escapeXml(accent)}" stroke-width="8" stroke-dasharray="14 14" />`,
  );
  const logoSize = 116;
  if (logoHref) {
    parts.push(renderLogo(logoHref, 500 - logoSize / 2, 96, logoSize, accent));
  }
  const businessY = logoHref ? 286 : 200;
  parts.push(
    svgText(businessName, 500, businessY, {
      size: 28,
      fill: subColor,
      opacity: 0.9,
      weight: 600,
      letterSpacing: 1.5,
      rtl,
    }),
  );
  const programStart = businessY + 64;
  parts.push(
    renderLines(programLines, 500, programStart, 52, {
      size: 44,
      fill: headingColor,
      weight: 800,
      rtl,
    }),
  );

  const qrSize = 348;
  parts.push(renderQrCard(qr, 500 - qrSize / 2, 444, qrSize, primary, 34));
  parts.push(
    svgText(localeText.cta, 500, 848, {
      size: 32,
      fill: onPhoto ? '#FFFFFF' : primary,
      weight: 800,
      rtl,
    }),
  );
  parts.push(
    renderLines(rewardLines, 500, 884, 30, {
      size: 23,
      fill: subColor,
      opacity: onPhoto ? 0.92 : 1,
      weight: 600,
      rtl,
    }),
  );
  parts.push(
    svgText(localeText.stamps(target), 500, 920, {
      size: 22,
      fill: subColor,
      opacity: onPhoto ? 0.92 : 1,
      weight: 600,
      rtl,
    }),
  );
  parts.push(`</g>`);
  return parts.join('');
}

function renderSocialSquare(args: LayoutArgs): string {
  const {
    logoHref,
    photoHref,
    qr,
    businessName,
    programName,
    rewardTitle,
    target,
    localeText,
    rtl,
    primary,
    accent,
  } = args;
  const programLines = wrapLines(programName, 24, 2);
  const rewardLines = wrapLines(rewardTitle, 34, 1);
  const socialFade = `<linearGradient id="poster-social-fade" x1="0" y1="0" x2="0" y2="1">` +
    `<stop offset="0" stop-color="${escapeXml(primary)}" stop-opacity="0.52" />` +
    `<stop offset="0.55" stop-color="${escapeXml(primary)}" stop-opacity="0.72" />` +
    `<stop offset="1" stop-color="${escapeXml(primary)}" stop-opacity="0.94" />` +
    `</linearGradient>`;
  const parts: string[] = [];
  parts.push(posterDefs(primary, accent, socialFade));
  if (photoHref) {
    parts.push(
      `<image x="0" y="0" width="1000" height="1000" href="${escapeXml(photoHref)}" preserveAspectRatio="xMidYMid slice" />`,
    );
    parts.push(`<rect x="0" y="0" width="1000" height="1000" fill="url(#poster-social-fade)" />`);
  } else {
    parts.push(`<rect x="0" y="0" width="1000" height="1000" fill="${escapeXml(primary)}" />`);
    parts.push(`<rect x="0" y="0" width="1000" height="1000" fill="url(#poster-brand-grad)" fill-opacity="0.85" />`);
  }
  parts.push(`<circle cx="910" cy="90" r="230" fill="${escapeXml(accent)}" fill-opacity="0.24" />`);
  parts.push(`<circle cx="70" cy="930" r="220" fill="#FFFFFF" fill-opacity="0.10" />`);
  parts.push(`<circle cx="860" cy="860" r="120" fill="none" stroke="#FFFFFF" stroke-opacity="0.16" stroke-width="18" />`);

  const logoSize = 96;
  if (logoHref) {
    parts.push(renderLogo(logoHref, 500 - logoSize / 2, 38, logoSize, accent));
  }
  const businessY = logoHref ? 188 : 122;
  parts.push(
    svgText(businessName, 500, businessY, {
      size: 28,
      fill: '#FFFFFF',
      opacity: 0.9,
      weight: 600,
      letterSpacing: 2,
      rtl,
    }),
  );
  const programStart = businessY + 70;
  parts.push(
    renderLines(programLines, 500, programStart, 58, {
      size: 52,
      fill: '#FFFFFF',
      weight: 800,
      rtl,
    }),
  );
  const lastProgramBaseline = programStart + Math.max(0, programLines.length - 1) * 58;
  parts.push(
    `<rect x="458" y="${lastProgramBaseline + 24}" width="84" height="6" rx="3" fill="url(#poster-accent-grad)" />`,
  );
  const rewardBoxY = lastProgramBaseline + 58;
  parts.push(
    `<rect x="100" y="${rewardBoxY}" width="800" height="118" rx="30" fill="#FFFFFF" fill-opacity="0.16" stroke="#FFFFFF" stroke-opacity="0.28" stroke-width="2" />`,
  );
  parts.push(
    svgText(localeText.rewardPrefix, 500, rewardBoxY + 40, {
      size: 20,
      fill: '#FFFFFF',
      opacity: 0.84,
      weight: 600,
      letterSpacing: 2,
      rtl,
    }),
  );
  parts.push(
    renderLines(rewardLines, 500, rewardBoxY + 84, 38, {
      size: 32,
      fill: '#FFFFFF',
      weight: 700,
      rtl,
    }),
  );

  const qrSize = 380;
  parts.push(renderQrCard(qr, 500 - qrSize / 2, 520, qrSize, primary, 36));
  parts.push(
    svgText(localeText.cta, 500, 944, {
      size: 36,
      fill: '#FFFFFF',
      weight: 800,
      rtl,
    }),
  );
  parts.push(
    svgText(localeText.stamps(target), 500, 982, {
      size: 23,
      fill: '#FFFFFF',
      opacity: 0.86,
      weight: 600,
      rtl,
    }),
  );
  return parts.join('');
}
