import { fitTextToBox, MM_TO_PT } from './fitting';
import type {
  DesignDocument,
  DesignerElement,
  ProductConfiguration,
  ProductSpec,
} from './types';

function escapeXml(str: string) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function cssFontForSvg(fontFamily?: DesignerElement['fontFamily']) {
  if (fontFamily === 'InstrumentSerif-Italic') return '"Instrument Serif", Georgia, serif';
  if (fontFamily === 'JetBrainsMono-Regular') return '"JetBrains Mono", monospace';
  return '"Plus Jakarta Sans", system-ui, sans-serif';
}

export function renderClientProofSvg(params: {
  product: ProductSpec;
  config: ProductConfiguration;
  design: DesignDocument;
  rowData?: Record<string, string>;
}): string {
  const { product, config, design, rowData } = params;
  const trimW =
    config.orientation === 'landscape'
      ? Math.max(config.widthMm, config.heightMm)
      : Math.min(config.widthMm, config.heightMm);
  const trimH =
    config.orientation === 'landscape'
      ? Math.min(config.widthMm, config.heightMm)
      : Math.max(config.widthMm, config.heightMm);

  const bleedMm = Number(product.bleedMm);
  const safeMm = Number(product.safeMarginMm);
  const totalW = trimW + bleedMm * 2;
  const totalH = trimH + bleedMm * 2;
  const scale = 4; // 4 user units per mm for crisp proof preview
  const svgW = Math.round(totalW * scale);
  const svgH = Math.round(totalH * scale);

  const parts: string[] = [];

  for (const rawEl of design.elements) {
    const absX = bleedMm + rawEl.xMm;
    const absY = bleedMm + rawEl.yMm;

    if (rawEl.type === 'text') {
      let resolved = rawEl.text ?? '';
      if (rowData) {
        if (rawEl.variableKey && rowData[rawEl.variableKey] !== undefined) {
          resolved = String(rowData[rawEl.variableKey]);
        } else {
          for (const [k, v] of Object.entries(rowData)) {
            resolved = resolved.replaceAll(`{{${k}}}`, String(v));
          }
        }
      }

      const fitted = fitTextToBox({
        text: resolved,
        boxWidthMm: rawEl.widthMm,
        boxHeightMm: rawEl.heightMm,
        desiredFontSizePt: rawEl.fontSizePt ?? 16,
        minFontSizePt: rawEl.minFontSizePt ?? 7,
        maxFontSizePt: rawEl.maxFontSizePt ?? 96,
        baseTrackingEm: rawEl.baseTrackingEm ?? 0,
        minTrackingEm: rawEl.minTrackingEm ?? -0.05,
        shrinkToFit: rawEl.shrinkToFit ?? true,
        measureWidthPt: (s, sizePt, trackEm) => s.length * sizePt * (0.56 + trackEm),
      });

      const fontUnits = (fitted.fontSizePt / MM_TO_PT) * scale;
      const cx = (absX + rawEl.widthMm / 2) * scale;
      const cy = (absY + rawEl.heightMm / 2) * scale;
      const anchor = rawEl.align === 'left' ? 'start' : rawEl.align === 'right' ? 'end' : 'middle';
      const svgX =
        rawEl.align === 'left'
          ? absX * scale
          : rawEl.align === 'right'
          ? (absX + rawEl.widthMm) * scale
          : cx;

      const fontStyle = rawEl.fontFamily === 'InstrumentSerif-Italic' ? 'italic' : 'normal';
      const fontWeight = rawEl.fontFamily === 'PlusJakartaSans-Bold' ? '700' : '500';
      const totalLinesH = fitted.lines.length * fontUnits * 1.15;
      const startY = absY * scale + (rawEl.heightMm * scale - totalLinesH) / 2 + fontUnits * 0.88;

      fitted.lines.forEach((line, idx) => {
        const yPos = startY + idx * fontUnits * 1.15;
        parts.push(
          `<text x="${svgX.toFixed(2)}" y="${yPos.toFixed(2)}" text-anchor="${anchor}" ` +
            `font-family="${escapeXml(cssFontForSvg(rawEl.fontFamily))}" font-style="${fontStyle}" font-weight="${fontWeight}" ` +
            `font-size="${fontUnits.toFixed(2)}" fill="${escapeXml(rawEl.color || '#141413')}" ` +
            `letter-spacing="${fitted.trackingEm}em" ` +
            `transform="rotate(${rawEl.rotation || 0} ${cx.toFixed(2)} ${cy.toFixed(2)})">${escapeXml(line)}</text>`
        );
      });
    } else if (rawEl.type === 'image' && rawEl.imageDataUrl) {
      const cx = (absX + rawEl.widthMm / 2) * scale;
      const cy = (absY + rawEl.heightMm / 2) * scale;
      parts.push(
        `<image href="${escapeXml(rawEl.imageDataUrl)}" x="${(absX * scale).toFixed(2)}" y="${(absY * scale).toFixed(2)}" ` +
          `width="${(rawEl.widthMm * scale).toFixed(2)}" height="${(rawEl.heightMm * scale).toFixed(2)}" ` +
          `preserveAspectRatio="xMidYMid meet" transform="rotate(${rawEl.rotation || 0} ${cx.toFixed(2)} ${cy.toFixed(2)})" />`
      );
    }
  }

  const trimOverlay =
    bleedMm > 0
      ? `<rect x="${(bleedMm * scale).toFixed(2)}" y="${(bleedMm * scale).toFixed(2)}" ` +
        `width="${(trimW * scale).toFixed(2)}" height="${(trimH * scale).toFixed(2)}" ` +
        `fill="none" stroke="#141413" stroke-opacity="0.35" stroke-dasharray="5 3" stroke-width="1" />`
      : '';
  const safeOverlay = `<rect x="${((bleedMm + safeMm) * scale).toFixed(2)}" y="${((bleedMm + safeMm) * scale).toFixed(2)}" ` +
    `width="${Math.max(4, (trimW - safeMm * 2) * scale).toFixed(2)}" height="${Math.max(4, (trimH - safeMm * 2) * scale).toFixed(2)}" ` +
    `fill="none" stroke="#B47B18" stroke-opacity="0.6" stroke-dasharray="3 3" stroke-width="0.9" />`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" class="w-full h-auto">
  <rect width="100%" height="100%" fill="${escapeXml(design.backgroundColor || '#FFFFFF')}" />
  ${parts.join('\n  ')}
  ${trimOverlay}
  ${safeOverlay}
</svg>`;
}

export function buildInitialProofPreview(params: {
  product: ProductSpec;
  config: ProductConfiguration;
  artworkMode: 'designer' | 'upload';
  design?: DesignDocument | null;
  uploadedPreviewSvg?: string | null;
  rowData?: Record<string, string>;
}): string {
  if (params.uploadedPreviewSvg) return params.uploadedPreviewSvg;
  if (params.artworkMode === 'designer' && params.design) {
    return renderClientProofSvg({
      product: params.product,
      config: params.config,
      design: params.design,
      rowData: params.rowData,
    });
  }
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 460 280"><rect width="460" height="280" fill="#fff"/><text x="230" y="140" text-anchor="middle">ARTWORK PROOF</text></svg>';
}

export function isArtworkProofPlaceholder(svg: string): boolean {
  return /<text\b[^>]*>\s*ARTWORK PROOF\s*<\/text>/i.test(svg);
}
