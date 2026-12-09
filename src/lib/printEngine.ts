import { PDFDocument, StandardFonts, degrees, rgb, type PDFFont } from 'pdf-lib';
import JSZip from 'jszip';
import { Resvg } from '@resvg/resvg-js';
import { fitTextToBox, MM_TO_PT } from './fitting';
import type {
  DesignDocument,
  DesignerElement,
  ProductConfiguration,
  ProductSpec,
} from './types';

function hexToRgbTuple(hex = '#171717') {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full || '171717', 16);
  return {
    r: ((num >> 16) & 255) / 255,
    g: ((num >> 8) & 255) / 255,
    b: (num & 255) / 255,
  };
}

function escapeXml(str: string) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Inserts a standard PNG pHYs chunk right after IHDR so RIP/print tools read exact target DPI.
 */
export function injectPngDpiMetadata(pngBytes: Uint8Array, dpi: number): Buffer {
  const src = Buffer.from(pngBytes);
  if (src.length < 33 || src.subarray(12, 16).toString('ascii') !== 'IHDR') {
    return src;
  }

  // Skip insertion if pHYs chunk already exists
  if (src.includes(Buffer.from('pHYs', 'ascii'), 33)) {
    return src;
  }

  const pixelsPerMeter = Math.max(1, Math.round(dpi / 0.0254));
  const chunk = Buffer.alloc(21);
  chunk.writeUInt32BE(9, 0); // Data length
  chunk.write('pHYs', 4, 'ascii');
  chunk.writeUInt32BE(pixelsPerMeter, 8); // X pixels per unit
  chunk.writeUInt32BE(pixelsPerMeter, 12); // Y pixels per unit
  chunk.writeUInt8(1, 16); // Unit: meter
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 17)), 17);

  // IHDR always spans bytes 8..32 (8 signature + 4 len + 4 type + 13 data + 4 crc = 33)
  return Buffer.concat([src.subarray(0, 33), chunk, src.subarray(33)]);
}

export function applyVariableSubstitution(
  elements: DesignerElement[],
  rowData?: Record<string, string>
): DesignerElement[] {
  if (!rowData) return elements;
  return elements.map((el) => {
    if (el.type !== 'text') return el;
    let resolved = el.text ?? '';
    if (el.variableKey && rowData[el.variableKey] !== undefined) {
      resolved = String(rowData[el.variableKey]);
    } else {
      for (const [key, val] of Object.entries(rowData)) {
        resolved = resolved.replaceAll(`{{${key}}}`, String(val));
      }
    }
    return { ...el, text: resolved };
  });
}

function pickStandardFont(fontFamily: DesignerElement['fontFamily'], fonts: {
  sansBold: PDFFont;
  sansRegular: PDFFont;
  serifItalic: PDFFont;
  mono: PDFFont;
}) {
  if (fontFamily === 'InstrumentSerif-Italic') return fonts.serifItalic;
  if (fontFamily === 'JetBrainsMono-Regular') return fonts.mono;
  if (fontFamily === 'PlusJakartaSans-Regular') return fonts.sansRegular;
  return fonts.sansBold;
}

function cssFontForSvg(fontFamily: DesignerElement['fontFamily']) {
  if (fontFamily === 'InstrumentSerif-Italic') {
    return '"Instrument Serif", "Liberation Serif", "DejaVu Serif", Georgia, serif';
  }
  if (fontFamily === 'JetBrainsMono-Regular') {
    return '"JetBrains Mono", "Liberation Mono", monospace';
  }
  return '"Plus Jakarta Sans", "Liberation Sans", "DejaVu Sans", sans-serif';
}

function computeTargetPngGrid(totalWmm: number, totalHmm: number, requestedDpi: number) {
  const maxDimMm = Math.max(1, totalWmm, totalHmm);
  const maxSafeDpi = Math.floor((7200 * 25.4) / maxDimMm);
  const pngDpi = Math.max(72, Math.min(requestedDpi, maxSafeDpi));
  const pngWidthPx = Math.max(1, Math.round(totalWmm * (pngDpi / 25.4)));
  const pngHeightPx = Math.max(1, Math.round(totalHmm * (pngDpi / 25.4)));
  return { pngDpi, pngWidthPx, pngHeightPx };
}

function rasterizeSvgToHighDpiPng(svg: string, targetWidthPx: number, dpi: number) {
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: targetWidthPx },
    font: {
      loadSystemFonts: true,
      defaultFontFamily: 'Liberation Sans',
    },
  });
  const rendered = resvg.render();
  const pngBytes = injectPngDpiMetadata(rendered.asPng(), dpi);
  return {
    pngBytes,
    pngWidthPx: rendered.width,
    pngHeightPx: rendered.height,
  };
}

/**
 * Renders one exact-mm production PDF (with bleed + trim marks + embedded graphics),
 * one deterministic print-resolution SVG proof/output, and one true high-DPI PNG raster.
 */
export async function renderSingleArtworkFiles(params: {
  product: ProductSpec;
  config: ProductConfiguration;
  design: DesignDocument;
  rowData?: Record<string, string>;
}): Promise<{
  pdfBytes: Uint8Array;
  svgString: string;
  pngBytes: Buffer;
  pngWidthPx: number;
  pngHeightPx: number;
  pngDpi: number;
}> {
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
  const totalWmm = trimW + bleedMm * 2;
  const totalHmm = trimH + bleedMm * 2;
  const totalWpt = totalWmm * MM_TO_PT;
  const totalHpt = totalHmm * MM_TO_PT;

  const pdfDoc = await PDFDocument.create();
  const fonts = {
    sansBold: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
    sansRegular: await pdfDoc.embedFont(StandardFonts.Helvetica),
    serifItalic: await pdfDoc.embedFont(StandardFonts.TimesRomanItalic),
    mono: await pdfDoc.embedFont(StandardFonts.Courier),
  };

  const page = pdfDoc.addPage([totalWpt, totalHpt]);
  const bg = hexToRgbTuple(design.backgroundColor || '#FFFFFF');
  page.drawRectangle({
    x: 0,
    y: 0,
    width: totalWpt,
    height: totalHpt,
    color: rgb(bg.r, bg.g, bg.b),
  });

  if (bleedMm > 0) {
    const bPt = bleedMm * MM_TO_PT;
    const markLen = Math.min(bPt * 0.85, 8);
    const markColor = rgb(0.12, 0.12, 0.12);
    const corners = [
      [bPt, bPt],
      [totalWpt - bPt, bPt],
      [bPt, totalHpt - bPt],
      [totalWpt - bPt, totalHpt - bPt],
    ];
    for (const [cx, cy] of corners) {
      page.drawLine({ start: { x: cx - markLen, y: cy }, end: { x: cx - 1.5, y: cy }, thickness: 0.4, color: markColor });
      page.drawLine({ start: { x: cx + 1.5, y: cy }, end: { x: cx + markLen, y: cy }, thickness: 0.4, color: markColor });
      page.drawLine({ start: { x: cx, y: cy - markLen }, end: { x: cx, y: cy - 1.5 }, thickness: 0.4, color: markColor });
      page.drawLine({ start: { x: cx, y: cy + 1.5 }, end: { x: cx, y: cy + markLen }, thickness: 0.4, color: markColor });
    }
  }

  const resolvedElements = applyVariableSubstitution(design.elements, rowData);
  const pxPerMm = product.outputDpi / 25.4;
  const svgWidthPx = Math.round(totalWmm * pxPerMm);
  const svgHeightPx = Math.round(totalHmm * pxPerMm);
  const svgParts: string[] = [];

  for (const el of resolvedElements) {
    const absXmm = bleedMm + el.xMm;
    const absYmm = bleedMm + el.yMm;

    if (el.type === 'text') {
      const pdfFont = pickStandardFont(el.fontFamily, fonts);

      const fitted = fitTextToBox({
        text: el.text ?? '',
        boxWidthMm: el.widthMm,
        boxHeightMm: el.heightMm,
        desiredFontSizePt: el.fontSizePt ?? 16,
        minFontSizePt: el.minFontSizePt ?? 7,
        maxFontSizePt: el.maxFontSizePt ?? 96,
        baseTrackingEm: el.baseTrackingEm ?? 0,
        minTrackingEm: el.minTrackingEm ?? -0.05,
        shrinkToFit: el.shrinkToFit ?? true,
        measureWidthPt: (sample, sizePt, trackEm) => {
          const base = pdfFont.widthOfTextAtSize(sample, sizePt);
          const extraTracking = Math.max(0, sample.length - 1) * trackEm * sizePt;
          return base + extraTracking;
        },
      });

      const tc = hexToRgbTuple(el.color || '#171717');
      const boxLeftPt = absXmm * MM_TO_PT;
      const boxTopFromBottomPt = totalHpt - absYmm * MM_TO_PT;
      const boxWidthPt = el.widthMm * MM_TO_PT;
      const lineHeightPt = fitted.fontSizePt * 1.15;

      fitted.lines.forEach((line, idx) => {
        const lineW = pdfFont.widthOfTextAtSize(line, fitted.fontSizePt);
        let drawX = boxLeftPt;
        if (el.align === 'center') drawX = boxLeftPt + (boxWidthPt - lineW) / 2;
        else if (el.align === 'right') drawX = boxLeftPt + (boxWidthPt - lineW);

        const drawY = boxTopFromBottomPt - fitted.fontSizePt * (idx + 1) - idx * (lineHeightPt - fitted.fontSizePt);
        page.drawText(line, {
          x: drawX,
          y: drawY,
          size: fitted.fontSizePt,
          font: pdfFont,
          color: rgb(tc.r, tc.g, tc.b),
          rotate: degrees(-el.rotation || 0),
        });
      });

      const fontPx = (fitted.fontSizePt / MM_TO_PT) * pxPerMm;
      const boxCenterX = (absXmm + el.widthMm / 2) * pxPerMm;
      const boxCenterY = (absYmm + el.heightMm / 2) * pxPerMm;
      const anchor = el.align === 'left' ? 'start' : el.align === 'right' ? 'end' : 'middle';
      const svgX =
        el.align === 'left'
          ? absXmm * pxPerMm
          : el.align === 'right'
          ? (absXmm + el.widthMm) * pxPerMm
          : boxCenterX;

      const fontStyle = el.fontFamily === 'InstrumentSerif-Italic' ? 'italic' : 'normal';
      const fontWeight = el.fontFamily === 'PlusJakartaSans-Bold' ? '700' : '500';

      fitted.lines.forEach((line, idx) => {
        const yOffset = absYmm * pxPerMm + fontPx * (idx + 0.92);
        svgParts.push(
          `<text x="${svgX.toFixed(2)}" y="${yOffset.toFixed(2)}" text-anchor="${anchor}" ` +
            `font-family="${escapeXml(cssFontForSvg(el.fontFamily))}" font-style="${fontStyle}" font-weight="${fontWeight}" ` +
            `font-size="${fontPx.toFixed(2)}" fill="${escapeXml(el.color || '#171717')}" ` +
            `letter-spacing="${fitted.trackingEm}em" ` +
            `transform="rotate(${el.rotation || 0} ${boxCenterX.toFixed(2)} ${boxCenterY.toFixed(2)})">${escapeXml(line)}</text>`
        );
      });
    } else if (el.type === 'image' && el.imageDataUrl?.startsWith('data:image/')) {
      const base64 = el.imageDataUrl.split(',')[1];
      if (base64) {
        const bytes = Buffer.from(base64, 'base64');
        try {
          const embeddedImg = el.imageDataUrl.includes('image/png')
            ? await pdfDoc.embedPng(bytes)
            : el.imageDataUrl.includes('image/jpeg') || el.imageDataUrl.includes('image/jpg')
            ? await pdfDoc.embedJpg(bytes)
            : null;
          if (embeddedImg) {
            const imgX = absXmm * MM_TO_PT;
            const imgW = el.widthMm * MM_TO_PT;
            const imgH = el.heightMm * MM_TO_PT;
            const imgY = totalHpt - absYmm * MM_TO_PT - imgH;
            page.drawImage(embeddedImg, { x: imgX, y: imgY, width: imgW, height: imgH, rotate: degrees(-el.rotation || 0) });
          }
        } catch {
          // Non-raster image embedded cleanly in SVG output
        }

        const cx = (absXmm + el.widthMm / 2) * pxPerMm;
        const cy = (absYmm + el.heightMm / 2) * pxPerMm;
        svgParts.push(
          `<image href="${escapeXml(el.imageDataUrl)}" x="${(absXmm * pxPerMm).toFixed(2)}" y="${(absYmm * pxPerMm).toFixed(2)}" ` +
            `width="${(el.widthMm * pxPerMm).toFixed(2)}" height="${(el.heightMm * pxPerMm).toFixed(2)}" ` +
            `transform="rotate(${el.rotation || 0} ${cx.toFixed(2)} ${cy.toFixed(2)})" />`
        );
      }
    }
  }

  const trimOverlay =
    bleedMm > 0
      ? `<rect x="${(bleedMm * pxPerMm).toFixed(2)}" y="${(bleedMm * pxPerMm).toFixed(2)}" ` +
        `width="${(trimW * pxPerMm).toFixed(2)}" height="${(trimH * pxPerMm).toFixed(2)}" ` +
        `fill="none" stroke="#171717" stroke-opacity="0.25" stroke-dasharray="6 4" stroke-width="1.5" />`
      : '';

  // Subtle corner crop ticks outside the trim area for press-ready raster PNG output
  let cropMarksSvg = '';
  if (bleedMm > 0) {
    const bx = bleedMm * pxPerMm;
    const by = bleedMm * pxPerMm;
    const tx = svgWidthPx - bx;
    const ty = svgHeightPx - by;
    const len = Math.max(8, bx * 0.7);
    cropMarksSvg =
      `<g stroke="#171717" stroke-opacity="0.55" stroke-width="1.5">` +
      `<line x1="${(bx - len).toFixed(1)}" y1="${by.toFixed(1)}" x2="${(bx - 3).toFixed(1)}" y2="${by.toFixed(1)}"/>` +
      `<line x1="${bx.toFixed(1)}" y1="${(by - len).toFixed(1)}" x2="${bx.toFixed(1)}" y2="${(by - 3).toFixed(1)}"/>` +
      `<line x1="${(tx + 3).toFixed(1)}" y1="${by.toFixed(1)}" x2="${(tx + len).toFixed(1)}" y2="${by.toFixed(1)}"/>` +
      `<line x1="${tx.toFixed(1)}" y1="${(by - len).toFixed(1)}" x2="${tx.toFixed(1)}" y2="${(by - 3).toFixed(1)}"/>` +
      `<line x1="${(bx - len).toFixed(1)}" y1="${ty.toFixed(1)}" x2="${(bx - 3).toFixed(1)}" y2="${ty.toFixed(1)}"/>` +
      `<line x1="${bx.toFixed(1)}" y1="${(ty + 3).toFixed(1)}" x2="${bx.toFixed(1)}" y2="${(ty + len).toFixed(1)}"/>` +
      `<line x1="${(tx + 3).toFixed(1)}" y1="${ty.toFixed(1)}" x2="${(tx + len).toFixed(1)}" y2="${ty.toFixed(1)}"/>` +
      `<line x1="${tx.toFixed(1)}" y1="${(ty + 3).toFixed(1)}" x2="${tx.toFixed(1)}" y2="${(ty + len).toFixed(1)}"/>` +
      `</g>`;
  }

  const pdfBytes = await pdfDoc.save();
  const bgColor = escapeXml(design.backgroundColor || '#FFFFFF');
  const svgString = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidthPx}" height="${svgHeightPx}" viewBox="0 0 ${svgWidthPx} ${svgHeightPx}">
  <rect width="100%" height="100%" fill="${bgColor}" />
  ${svgParts.join('\n  ')}
  ${trimOverlay}
</svg>`;

  const printSvgForRaster = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${svgWidthPx}" height="${svgHeightPx}" viewBox="0 0 ${svgWidthPx} ${svgHeightPx}">
  <rect width="100%" height="100%" fill="${bgColor}" />
  ${svgParts.join('\n  ')}
  ${cropMarksSvg}
</svg>`;

  const { pngDpi, pngWidthPx } = computeTargetPngGrid(totalWmm, totalHmm, product.outputDpi);
  const raster = rasterizeSvgToHighDpiPng(printSvgForRaster, pngWidthPx, pngDpi);

  return {
    pdfBytes,
    svgString,
    pngBytes: raster.pngBytes,
    pngWidthPx: raster.pngWidthPx,
    pngHeightPx: raster.pngHeightPx,
    pngDpi,
  };
}

export async function buildOrderProductionBundle(params: {
  orderNumber: string;
  divisionSlug: string;
  product: ProductSpec;
  config: ProductConfiguration;
  artworkMode: 'designer' | 'upload';
  design?: DesignDocument | null;
  uploadedBytes?: Buffer | null;
  uploadedExtension?: string;
  csvRows?: Record<string, string>[] | null;
}) {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const folderName = `${params.orderNumber}_${params.divisionSlug}_${dateStamp}_Output`;
  const zip = new JSZip();
  const rootFolder = zip.folder(folderName)!;
  const manifest: Array<{ rowIndex: number; files: string[]; widthPx?: number; heightPx?: number; pngDpi?: number }> = [];

  if (params.artworkMode === 'upload' && params.uploadedBytes) {
    const ext = (params.uploadedExtension || 'pdf').toLowerCase();
    const filename = `${params.orderNumber}_CUSTOMER_ARTWORK.${ext}`;
    rootFolder.file(filename, params.uploadedBytes);
    const files = [filename];
    let widthPx: number | undefined;
    let heightPx: number | undefined;
    let pngDpi: number | undefined;

    if (ext === 'svg') {
      try {
        const trimW =
          params.config.orientation === 'landscape'
            ? Math.max(params.config.widthMm, params.config.heightMm)
            : Math.min(params.config.widthMm, params.config.heightMm);
        const trimH =
          params.config.orientation === 'landscape'
            ? Math.min(params.config.widthMm, params.config.heightMm)
            : Math.max(params.config.widthMm, params.config.heightMm);
        const bleedMm = Number(params.product.bleedMm);
        const grid = computeTargetPngGrid(trimW + bleedMm * 2, trimH + bleedMm * 2, params.product.outputDpi);
        const raster = rasterizeSvgToHighDpiPng(params.uploadedBytes.toString('utf8'), grid.pngWidthPx, grid.pngDpi);
        const pngName = `${params.orderNumber}_CUSTOMER_ARTWORK_${grid.pngDpi}DPI.png`;
        rootFolder.file(pngName, raster.pngBytes);
        files.push(pngName);
        widthPx = raster.pngWidthPx;
        heightPx = raster.pngHeightPx;
        pngDpi = grid.pngDpi;
      } catch {
        // Keep original uploaded SVG if custom external references fail rasterization
      }
    }

    manifest.push({ rowIndex: 1, files, widthPx, heightPx, pngDpi });
  } else if (params.design) {
    const rows = params.csvRows && params.csvRows.length > 0 ? params.csvRows : [undefined];

    for (let i = 0; i < rows.length; i++) {
      const suffix = rows.length > 1 ? `_ROW_${String(i + 1).padStart(4, '0')}` : '';
      const { pdfBytes, svgString, pngBytes, pngWidthPx, pngHeightPx, pngDpi } =
        await renderSingleArtworkFiles({
          product: params.product,
          config: params.config,
          design: params.design,
          rowData: rows[i],
        });

      const pdfName = `${params.orderNumber}${suffix}_${params.product.outputDpi}DPI.pdf`;
      const svgName = `${params.orderNumber}${suffix}_${params.product.outputDpi}DPI.svg`;
      const pngName = `${params.orderNumber}${suffix}_${pngDpi}DPI.png`;
      rootFolder.file(pdfName, pdfBytes);
      rootFolder.file(svgName, svgString);
      rootFolder.file(pngName, pngBytes);
      manifest.push({
        rowIndex: i + 1,
        files: [pdfName, svgName, pngName],
        widthPx: pngWidthPx,
        heightPx: pngHeightPx,
        pngDpi,
      });
    }
  }

  const firstEntry = manifest[0];
  rootFolder.file(
    'manifest.json',
    JSON.stringify(
      {
        orderNumber: params.orderNumber,
        division: params.divisionSlug,
        generatedAt: new Date().toISOString(),
        dpi: params.product.outputDpi,
        pngDpi: firstEntry?.pngDpi ?? params.product.outputDpi,
        dimensionsPx:
          firstEntry?.widthPx && firstEntry?.heightPx
            ? { width: firstEntry.widthPx, height: firstEntry.heightPx }
            : undefined,
        bleedMm: params.product.bleedMm,
        rowCount: manifest.length,
        outputs: manifest,
      },
      null,
      2
    )
  );

  const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { folderName, zipBuffer, manifest, rowCount: manifest.length };
}

export async function buildInvoicePdf(order: {
  orderNumber: string;
  createdAt: string;
  customerName: string;
  customerEmail: string;
  items: Array<{
    productName: string;
    config: ProductConfiguration;
    lineTotalExVat: number;
  }>;
  subtotalExVat: number;
  discountAmount: number;
  vatRate: number;
  vatAmount: number;
  totalIncVat: number;
}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const mono = await pdf.embedFont(StandardFonts.Courier);

  page.drawRectangle({ x: 0, y: 730, width: 595, height: 112, color: rgb(0.059, 0.055, 0.094) });
  page.drawText('PRESSORA — VAT TAX INVOICE', {
    x: 42,
    y: 792,
    size: 16,
    font: bold,
    color: rgb(0.96, 0.94, 0.9),
  });
  page.drawText(`ORDER: ${order.orderNumber}   DATE: ${order.createdAt.slice(0, 10)}`, {
    x: 42,
    y: 766,
    size: 10,
    font: mono,
    color: rgb(0.76, 0.84, 0.77),
  });
  page.drawText(`CUSTOMER: ${order.customerName} (${order.customerEmail})`, {
    x: 42,
    y: 748,
    size: 9,
    font: mono,
    color: rgb(0.87, 0.84, 0.79),
  });

  let y = 685;
  for (const item of order.items) {
    page.drawText(
      `${item.productName} (${item.config.widthMm}x${item.config.heightMm}mm, ${item.config.quantity} units)`,
      { x: 42, y, size: 11, font: bold, color: rgb(0.09, 0.09, 0.09) }
    );
    page.drawText(`INR ${Number(item.lineTotalExVat).toFixed(2)} ex VAT`, {
      x: 405,
      y,
      size: 10,
      font: mono,
      color: rgb(0.09, 0.09, 0.09),
    });
    y -= 26;
  }

  y -= 18;
  page.drawLine({ start: { x: 42, y: y + 12 }, end: { x: 553, y: y + 12 }, thickness: 0.75, color: rgb(0.86, 0.84, 0.79) });
  page.drawText(`Subtotal ex VAT: INR ${Number(order.subtotalExVat).toFixed(2)}`, { x: 330, y, size: 10, font: mono });
  page.drawText(`Volume Discount: -INR ${Number(order.discountAmount).toFixed(2)}`, { x: 330, y: y - 18, size: 10, font: mono });
  page.drawText(`VAT (${Math.round(order.vatRate * 100)}%): INR ${Number(order.vatAmount).toFixed(2)}`, { x: 330, y: y - 36, size: 10, font: mono });
  page.drawText(`Total Paid: INR ${Number(order.totalIncVat).toFixed(2)}`, { x: 330, y: y - 58, size: 12, font: bold });

  return pdf.save();
}
