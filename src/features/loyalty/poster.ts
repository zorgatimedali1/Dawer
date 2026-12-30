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
  rewardPrefix: string;
  stamps: (count: number) => string;
}

const POSTER_LOCALE_TEXT: Record<ContentLocale, PosterLocaleText> = {
  fr: {
    tagline: 'Carte de fidélité',
    cta: 'Scannez pour commencer',
    rewardPrefix: 'Votre récompense',
    stamps: (count) => `${count} tampon${count > 1 ? 's' : ''}`,
  },
  en: {
    tagline: 'Loyalty card',
    cta: 'Scan to start',
    rewardPrefix: 'Your reward',
    stamps: (count) => `${count} stamp${count > 1 ? 's' : ''}`,
  },
  'ar-TN': {
    tagline: 'بطاقة الولاء',
    cta: 'امسح للبدء',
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
  return (
    `<g>` +
    `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${Math.round(size * 0.2)}" fill="#FFFFFF" stroke="${escapeXml(ringColor)}" stroke-width="3" />` +
    `<image x="${x + pad}" y="${y + pad}" width="${size - pad * 2}" height="${size - pad * 2}" href="${escapeXml(logoHref)}" preserveAspectRatio="xMidYMid meet" />` +
    `</g>`
  );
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

  let body: string;

  if (input.templateKey === 'round_sticker') {
    body = renderRoundSticker({
      logoHref,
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
    });
  } else if (input.templateKey === 'social_square') {
    body = renderSocialSquare({
      logoHref,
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
    });
  } else if (input.templateKey === 'table_tent_a5') {
    body = renderTableTent({
      logoHref,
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
    });
  } else {
    body = renderCounterStandee({
      logoHref,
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
    });
  }

  return `${openSvg}${body}</svg>`;
}

interface LayoutArgs {
  logoHref: string | null;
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
  const dy = logoHref ? 0 : -80;
  const programLines = wrapLines(programName, 20, 2);
  const rewardLines = wrapLines(rewardTitle, 28, 2);
  const parts: string[] = [];
  parts.push(`<rect x="0" y="0" width="1000" height="1419" fill="${escapeXml(background)}" />`);
  parts.push(`<rect x="0" y="0" width="1000" height="24" fill="${escapeXml(accent)}" />`);
  parts.push(`<rect x="0" y="1395" width="1000" height="24" fill="${escapeXml(primary)}" />`);
  parts.push(renderLogo(logoHref, 430, 90, 140, primary));
  const businessY = logoHref ? 290 : 230;
  parts.push(
    svgText(businessName, 500, businessY, {
      size: 34,
      fill: mutedColor,
      weight: 600,
      letterSpacing: 2,
      rtl,
    }),
  );
  parts.push(
    renderLines(programLines, 500, businessY + 86, 70, {
      size: 58,
      fill: textColor,
      weight: 700,
      rtl,
    }),
  );
  parts.push(
    `<rect x="430" y="${businessY + 86 + programLines.length * 70 - 20}" width="140" height="6" rx="3" fill="${escapeXml(accent)}" />`,
  );
  const rewardY = 510 + dy;
  parts.push(
    `<rect x="100" y="${rewardY}" width="800" height="160" rx="30" fill="${escapeXml(primary)}" fill-opacity="0.08" stroke="${escapeXml(primary)}" stroke-width="3" />`,
  );
  parts.push(
    svgText(localeText.rewardPrefix, 500, rewardY + 55, {
      size: 26,
      fill: mutedColor,
      weight: 600,
      rtl,
    }),
  );
  parts.push(
    renderLines(rewardLines, 500, rewardY + 110, 48, {
      size: 42,
      fill: textColor,
      weight: 700,
      rtl,
    }),
  );
  parts.push(
    svgText(localeText.stamps(target), 500, rewardY + 230, {
      size: 30,
      fill: mutedColor,
      weight: 500,
      rtl,
    }),
  );
  const panelY = 790 + dy;
  parts.push(
    `<rect x="260" y="${panelY}" width="480" height="480" rx="40" fill="#FFFFFF" stroke="${escapeXml(primary)}" stroke-width="6" />`,
  );
  parts.push(renderQr(qr, 300, panelY + 40, 400));
  parts.push(
    svgText(localeText.cta, 500, panelY + 455, {
      size: 30,
      fill: mutedColor,
      weight: 600,
      rtl,
    }),
  );
  parts.push(
    svgText(localeText.cta, 500, 1350, {
      size: 40,
      fill: primary,
      weight: 700,
      rtl,
    }),
  );
  return parts.join('');
}

function renderTableTent(args: LayoutArgs): string {
  const {
    logoHref,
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
    mutedColor,
  } = args;
  const programLines = wrapLines(programName, 20, 2);
  const rewardLines = wrapLines(rewardTitle, 30, 1);
  const parts: string[] = [];
  parts.push(`<rect x="0" y="0" width="1000" height="1419" fill="${escapeXml(background)}" />`);
  parts.push(`<rect x="0" y="0" width="1000" height="580" fill="${escapeXml(primary)}" />`);
  parts.push(`<rect x="0" y="580" width="1000" height="16" fill="${escapeXml(accent)}" />`);
  parts.push(renderLogo(logoHref, 430, 70, 140, accent));
  const businessY = logoHref ? 275 : 190;
  parts.push(
    svgText(businessName, 500, businessY, {
      size: 32,
      fill: '#FFFFFF',
      weight: 600,
      opacity: 0.88,
      letterSpacing: 2,
      rtl,
    }),
  );
  const programY = businessY + 88;
  parts.push(
    renderLines(programLines, 500, programY, 68, {
      size: 56,
      fill: '#FFFFFF',
      weight: 700,
      rtl,
    }),
  );
  const rewardY = programY + programLines.length * 68 + 22;
  parts.push(
    renderLines(rewardLines, 500, rewardY, 42, {
      size: 34,
      fill: accent,
      weight: 700,
      rtl,
    }),
  );
  parts.push(
    svgText(localeText.rewardPrefix, 500, rewardY + 50, {
      size: 24,
      fill: '#FFFFFF',
      opacity: 0.78,
      weight: 500,
      rtl,
    }),
  );
  parts.push(
    svgText(localeText.cta, 500, 675, {
      size: 42,
      fill: primary,
      weight: 700,
      rtl,
    }),
  );
  parts.push(
    `<rect x="260" y="720" width="480" height="480" rx="40" fill="#FFFFFF" stroke="${escapeXml(accent)}" stroke-width="5" />`,
  );
  parts.push(renderQr(qr, 300, 760, 400));
  parts.push(
    svgText(localeText.stamps(target), 500, 1265, {
      size: 30,
      fill: mutedColor,
      weight: 600,
      rtl,
    }),
  );
  parts.push(`<rect x="0" y="1380" width="1000" height="39" fill="${escapeXml(accent)}" />`);
  return parts.join('');
}

function renderRoundSticker(args: LayoutArgs): string {
  const {
    logoHref,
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
  const rewardLines = wrapLines(rewardTitle, 30, 1);
  const parts: string[] = [];
  parts.push(
    `<defs><clipPath id="poster-round-clip"><circle cx="500" cy="500" r="486" /></clipPath></defs>`,
  );
  parts.push(`<g clip-path="url(#poster-round-clip)">`);
  parts.push(`<rect x="0" y="0" width="1000" height="1000" fill="${escapeXml(background)}" />`);
  parts.push(
    `<circle cx="500" cy="500" r="474" fill="none" stroke="${escapeXml(primary)}" stroke-width="24" />`,
  );
  parts.push(
    `<circle cx="500" cy="500" r="432" fill="none" stroke="${escapeXml(accent)}" stroke-width="8" stroke-dasharray="14 14" />`,
  );
  parts.push(renderLogo(logoHref, 438, 105, 124, primary));
  const businessY = logoHref ? 305 : 215;
  parts.push(
    svgText(businessName, 500, businessY, {
      size: 30,
      fill: mutedColor,
      weight: 600,
      letterSpacing: 1.5,
      rtl,
    }),
  );
  parts.push(
    renderLines(programLines, 500, businessY + 68, 54, {
      size: 46,
      fill: textColor,
      weight: 700,
      rtl,
    }),
  );
  parts.push(
    `<rect x="340" y="468" width="320" height="320" rx="28" fill="#FFFFFF" stroke="${escapeXml(primary)}" stroke-width="5" />`,
  );
  parts.push(renderQr(qr, 365, 493, 270));
  parts.push(
    svgText(localeText.cta, 500, 850, {
      size: 36,
      fill: primary,
      weight: 700,
      rtl,
    }),
  );
  parts.push(
    renderLines(rewardLines, 500, 895, 34, {
      size: 26,
      fill: mutedColor,
      weight: 500,
      rtl,
    }),
  );
  parts.push(
    svgText(localeText.stamps(target), 500, 940, {
      size: 24,
      fill: mutedColor,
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
  const rewardLines = wrapLines(rewardTitle, 34, 1);
  const parts: string[] = [];
  parts.push(`<rect x="0" y="0" width="1000" height="1000" fill="${escapeXml(background)}" />`);
  parts.push(
    `<circle cx="930" cy="40" r="230" fill="${escapeXml(accent)}" fill-opacity="0.18" />`,
  );
  parts.push(
    `<circle cx="60" cy="960" r="210" fill="${escapeXml(primary)}" fill-opacity="0.10" />`,
  );
  parts.push(renderLogo(logoHref, 450, 50, 100, primary));
  const businessY = logoHref ? 200 : 130;
  parts.push(
    svgText(businessName, 500, businessY, {
      size: 30,
      fill: mutedColor,
      weight: 600,
      letterSpacing: 2,
      rtl,
    }),
  );
  parts.push(
    renderLines(programLines, 500, businessY + 72, 60, {
      size: 54,
      fill: textColor,
      weight: 700,
      rtl,
    }),
  );
  const rewardY = businessY + 72 + programLines.length * 60 + 12;
  parts.push(
    `<rect x="100" y="${rewardY}" width="800" height="140" rx="28" fill="${escapeXml(primary)}" fill-opacity="0.08" stroke="${escapeXml(primary)}" stroke-width="3" />`,
  );
  parts.push(
    svgText(localeText.rewardPrefix, 500, rewardY + 46, {
      size: 24,
      fill: mutedColor,
      weight: 600,
      rtl,
    }),
  );
  parts.push(
    renderLines(rewardLines, 500, rewardY + 100, 40, {
      size: 38,
      fill: textColor,
      weight: 700,
      rtl,
    }),
  );
  parts.push(
    `<rect x="290" y="520" width="420" height="330" rx="34" fill="#FFFFFF" stroke="${escapeXml(primary)}" stroke-width="5" />`,
  );
  parts.push(renderQr(qr, 345, 548, 274));
  parts.push(
    svgText(localeText.cta, 500, 915, {
      size: 40,
      fill: primary,
      weight: 700,
      rtl,
    }),
  );
  parts.push(
    svgText(localeText.stamps(target), 500, 960, {
      size: 26,
      fill: mutedColor,
      weight: 600,
      rtl,
    }),
  );
  return parts.join('');
}
