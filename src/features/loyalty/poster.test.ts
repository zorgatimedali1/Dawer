import { describe, expect, it } from 'vitest';
import {
  buildPosterSvg,
  escapeXml,
  posterDimensions,
  safeColor,
  sanitizeLogoHref,
} from './poster';

const baseInput = {
  templateKey: 'counter_standee_a5',
  locale: 'fr' as const,
  businessName: 'Salon Yasmine',
  businessLogo: null,
  programName: 'Carte fidélité',
  rewardTitle: 'Une boisson offerte',
  targetStamps: 8,
  primaryColor: '#0F766E',
  accentColor: '#F59E0B',
  background: '#F0FDFA',
  textColor: '#134E4A',
  mutedColor: '#5F8F8A',
  qrSvg:
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 21 21"><rect width="21" height="21"/></svg>',
};

describe('loyalty poster helpers', () => {
  it('escapes XML and strips control characters', () => {
    expect(escapeXml(`<A & "B" 'C'>`)).toBe('&lt;A &amp; &quot;B&quot; &apos;C&apos;&gt;');
    expect(escapeXml('A\u0000B\u0007C')).toBe('ABC');
    expect(escapeXml('line\nbreak')).toBe('line\nbreak');
  });

  it('validates colors and logo URLs', () => {
    expect(safeColor(' #aabbcc ', '#000000')).toBe('#aabbcc');
    expect(safeColor('red', '#000000')).toBe('#000000');
    expect(safeColor(null, '#123456')).toBe('#123456');

    expect(sanitizeLogoHref('https://example.com/logo.png')).toBe('https://example.com/logo.png');
    expect(sanitizeLogoHref('/uploads/logo.png')).toBe('/uploads/logo.png');
    expect(sanitizeLogoHref('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(sanitizeLogoHref('javascript:alert(1)')).toBeNull();
    expect(sanitizeLogoHref('data:text/html;base64,AAAA')).toBeNull();
  });

  it('returns the expected dimensions for every poster template', () => {
    expect(posterDimensions('counter_standee_a5')).toMatchObject({ width: 148, height: 210, unit: 'mm' });
    expect(posterDimensions('table_tent_a5')).toMatchObject({ width: 148, height: 210, unit: 'mm' });
    expect(posterDimensions('round_sticker')).toMatchObject({ width: 100, height: 100, unit: 'mm' });
    expect(posterDimensions('social_square')).toMatchObject({ width: 1080, height: 1080, unit: 'px' });
    expect(posterDimensions('unknown')).toMatchObject({ width: 148, height: 210 });
  });

  it('renders all four poster formats with localized content and sanitized input', () => {
    for (const templateKey of [
      'counter_standee_a5',
      'table_tent_a5',
      'round_sticker',
      'social_square',
    ]) {
      const svg = buildPosterSvg({
        ...baseInput,
        templateKey,
        businessName: '<Salon> & Co',
        businessLogo: 'javascript:alert(1)',
        qrSvg: baseInput.qrSvg,
      });
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg.endsWith('</svg>')).toBe(true);
      expect(svg).toContain('&lt;Salon&gt; &amp; Co');
      expect(svg).not.toContain('<Salon>');
      expect(svg).not.toContain('javascript:');
      expect(svg).toContain('<rect');
    }
  });

  it('embeds a sanitized poster photo in every template and rejects unsafe URLs', () => {
    const photo = 'data:image/jpeg;base64,AAAA';
    for (const templateKey of [
      'counter_standee_a5',
      'table_tent_a5',
      'round_sticker',
      'social_square',
    ]) {
      const svg = buildPosterSvg({ ...baseInput, templateKey, photoHref: photo });
      expect(svg).toContain(`href="${photo}"`);
    }

    const unsafe = buildPosterSvg({
      ...baseInput,
      photoHref: 'javascript:alert(1)',
    });
    expect(unsafe).not.toContain('javascript:');
  });

  it('renders right-to-left Arabic posters and English posters', () => {
    const arabic = buildPosterSvg({ ...baseInput, locale: 'ar-TN' });
    expect(arabic).toContain('direction="rtl"');
    expect(arabic).toContain('امسح للبدء');

    const english = buildPosterSvg({ ...baseInput, locale: 'en' });
    expect(english).not.toContain('direction="rtl"');
    expect(english).toContain('Scan to start');
  });
});
