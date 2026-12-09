import type { DesignerElement } from './types';

export const MM_TO_PT = 72 / 25.4;

export interface FittedTextResult {
  text: string;
  fontSizePt: number;
  trackingEm: number;
  lines: string[];
  fits: boolean;
}

/**
 * Clamp element position & size strictly inside printable safe zone
 * so unprintable artwork cannot be constructed in the browser designer.
 */
export function clampElementToPrintZone(
  el: DesignerElement,
  trimWidthMm: number,
  trimHeightMm: number,
  safeMarginMm: number
): DesignerElement {
  const minX = safeMarginMm;
  const minY = safeMarginMm;
  const maxZoneW = Math.max(10, trimWidthMm - safeMarginMm * 2);
  const maxZoneH = Math.max(8, trimHeightMm - safeMarginMm * 2);

  const widthMm = Math.min(maxZoneW, Math.max(8, Number.isFinite(el.widthMm) ? el.widthMm : 20));
  const heightMm = Math.min(maxZoneH, Math.max(6, Number.isFinite(el.heightMm) ? el.heightMm : 12));

  const rawX = Number.isFinite(el.xMm) ? el.xMm : minX;
  const rawY = Number.isFinite(el.yMm) ? el.yMm : minY;

  const xMm = Number(Math.min(minX + maxZoneW - widthMm, Math.max(minX, rawX)).toFixed(2));
  const yMm = Number(Math.min(minY + maxZoneH - heightMm, Math.max(minY, rawY)).toFixed(2));

  return { ...el, widthMm, heightMm, xMm, yMm };
}

/**
 * Deterministic placeholder fitting shared between browser canvas preview
 * and server-side PDF/SVG production output.
 */
export function fitTextToBox(params: {
  text: string;
  boxWidthMm: number;
  boxHeightMm: number;
  desiredFontSizePt: number;
  minFontSizePt: number;
  maxFontSizePt: number;
  baseTrackingEm: number;
  minTrackingEm: number;
  shrinkToFit: boolean;
  measureWidthPt: (sample: string, fontSizePt: number, trackingEm: number) => number;
}): FittedTextResult {
  const {
    text,
    boxWidthMm,
    boxHeightMm,
    desiredFontSizePt,
    minFontSizePt,
    maxFontSizePt,
    baseTrackingEm,
    minTrackingEm,
    shrinkToFit,
    measureWidthPt,
  } = params;

  const cleanText = (text || '').trim();
  if (!cleanText) {
    return { text: '', fontSizePt: desiredFontSizePt, trackingEm: baseTrackingEm, lines: [''], fits: true };
  }

  const boxWidthPt = Math.max(8, boxWidthMm * MM_TO_PT);
  const boxHeightPt = Math.max(8, boxHeightMm * MM_TO_PT);

  const startSize = Math.min(maxFontSizePt, Math.max(minFontSizePt, desiredFontSizePt));
  if (!shrinkToFit) {
    return {
      text: cleanText,
      fontSizePt: startSize,
      trackingEm: baseTrackingEm,
      lines: [cleanText],
      fits: measureWidthPt(cleanText, startSize, baseTrackingEm) <= boxWidthPt,
    };
  }

  for (let size = startSize; size >= minFontSizePt; size -= 0.5) {
    const lineHeight = size * 1.15;
    if (lineHeight > boxHeightPt && size > minFontSizePt) continue;

    for (let t = baseTrackingEm; t >= minTrackingEm; t = Number((t - 0.01).toFixed(3))) {
      if (measureWidthPt(cleanText, size, t) <= boxWidthPt && lineHeight <= boxHeightPt) {
        return { text: cleanText, fontSizePt: size, trackingEm: t, lines: [cleanText], fits: true };
      }
    }

    const words = cleanText.split(/\s+/);
    if (words.length > 1 && lineHeight * 2 <= boxHeightPt) {
      for (let idx = 1; idx < words.length; idx++) {
        const l1 = words.slice(0, idx).join(' ');
        const l2 = words.slice(idx).join(' ');
        if (
          measureWidthPt(l1, size, minTrackingEm) <= boxWidthPt &&
          measureWidthPt(l2, size, minTrackingEm) <= boxWidthPt
        ) {
          return { text: cleanText, fontSizePt: size, trackingEm: minTrackingEm, lines: [l1, l2], fits: true };
        }
      }
    }
  }

  return {
    text: cleanText,
    fontSizePt: minFontSizePt,
    trackingEm: minTrackingEm,
    lines: [cleanText],
    fits: false,
  };
}
