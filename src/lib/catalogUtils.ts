import type { MaterialOption, ProductSpec, SizePreset, TemplateSpec } from './types';

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'custom-product';
}

export function validateProductPayload(raw: Partial<ProductSpec>): {
  error?: string;
  normalized?: Omit<ProductSpec, 'id' | 'divisionId' | 'divisionSlug' | 'slug'>;
} {
  const name = String(raw.name || '').trim();
  if (!name) return { error: 'Product name is required.' };

  const minWidthMm = Number(raw.minWidthMm);
  const maxWidthMm = Number(raw.maxWidthMm);
  const minHeightMm = Number(raw.minHeightMm);
  const maxHeightMm = Number(raw.maxHeightMm);
  const defaultWidthMm = Number(raw.defaultWidthMm);
  const defaultHeightMm = Number(raw.defaultHeightMm);
  const bleedMm = Number(raw.bleedMm ?? 0);
  const safeMarginMm = Number(raw.safeMarginMm ?? 4);
  const outputDpi = Number(raw.outputDpi ?? 300);
  const baseSetupFee = Number(raw.baseSetupFee ?? 0);
  const ratePerCm2 = Number(raw.ratePerCm2 ?? 0);
  const minUnitPrice = Number(raw.minUnitPrice ?? 0);

  if (
    [minWidthMm, maxWidthMm, minHeightMm, maxHeightMm, defaultWidthMm, defaultHeightMm].some(
      (n) => !Number.isFinite(n) || n <= 0
    )
  ) {
    return { error: 'All product dimensions must be positive numbers in mm.' };
  }
  if (minWidthMm > maxWidthMm || minHeightMm > maxHeightMm) {
    return { error: 'Minimum dimension cannot exceed maximum dimension.' };
  }
  if (
    defaultWidthMm < minWidthMm ||
    defaultWidthMm > maxWidthMm ||
    defaultHeightMm < minHeightMm ||
    defaultHeightMm > maxHeightMm
  ) {
    return { error: 'Default dimensions must sit within min/max bounds.' };
  }
  if ([bleedMm, safeMarginMm, baseSetupFee, ratePerCm2, minUnitPrice].some((n) => !Number.isFinite(n) || n < 0)) {
    return { error: 'Bleed, safe margin, and pricing values must be zero or positive.' };
  }
  if (!Number.isFinite(outputDpi) || outputDpi < 72 || outputDpi > 2400) {
    return { error: 'Output DPI must be between 72 and 2400.' };
  }

  const materials: MaterialOption[] = Array.isArray(raw.materials)
    ? raw.materials
        .map((m, idx) => ({
          id: String(m.id || '').trim() || `mat-${idx + 1}`,
          label: String(m.label || '').trim(),
          multiplier: Number(m.multiplier || 1),
          finishNote: String(m.finishNote || '').trim() || 'Standard press stock',
        }))
        .filter((m) => m.label.length > 0 && Number.isFinite(m.multiplier) && m.multiplier > 0)
    : [];

  if (materials.length === 0) {
    return { error: 'At least one valid material option is required.' };
  }

  const sizePresets: SizePreset[] = Array.isArray(raw.sizePresets)
    ? raw.sizePresets
        .map((s) => ({
          label: String(s.label || '').trim(),
          widthMm: Number(s.widthMm),
          heightMm: Number(s.heightMm),
        }))
        .filter(
          (s) =>
            s.label.length > 0 &&
            Number.isFinite(s.widthMm) &&
            s.widthMm >= minWidthMm &&
            s.widthMm <= maxWidthMm &&
            Number.isFinite(s.heightMm) &&
            s.heightMm >= minHeightMm &&
            s.heightMm <= maxHeightMm
        )
    : [];

  if (sizePresets.length === 0) {
    sizePresets.push({
      label: `${defaultWidthMm} x ${defaultHeightMm} mm (Default)`,
      widthMm: defaultWidthMm,
      heightMm: defaultHeightMm,
    });
  }

  return {
    normalized: {
      name,
      description: String(raw.description || '').trim() || 'Custom parameterized print specification.',
      minWidthMm,
      maxWidthMm,
      minHeightMm,
      maxHeightMm,
      defaultWidthMm,
      defaultHeightMm,
      bleedMm,
      safeMarginMm,
      outputDpi,
      supportsCsvMerge: Boolean(raw.supportsCsvMerge),
      baseSetupFee,
      ratePerCm2,
      minUnitPrice,
      materials,
      sizePresets,
    },
  };
}

export function buildDefaultTemplateForProduct(product: ProductSpec): TemplateSpec {
  const darkBg = product.divisionSlug === 'mtb-boards';
  return {
    id: `tpl-${product.slug}-${Date.now()}`,
    productId: product.id,
    name: `${product.name} Standard`,
    category: 'Default',
    canvasSpec: {
      backgroundColor: darkBg ? '#141413' : '#FFFFFF',
      elements: [
        {
          id: 'el-title',
          type: 'text',
          variableKey: product.supportsCsvMerge ? 'bib_number' : 'headline',
          text: product.supportsCsvMerge ? '042' : product.name.toUpperCase(),
          xMm: product.safeMarginMm + 4,
          yMm: product.safeMarginMm + 4,
          widthMm: Math.max(20, product.defaultWidthMm - product.safeMarginMm * 2 - 8),
          heightMm: Number((product.defaultHeightMm * 0.44).toFixed(1)),
          fontFamily: 'PlusJakartaSans-Bold',
          fontSizePt: product.supportsCsvMerge ? 56 : 20,
          minFontSizePt: 8,
          maxFontSizePt: product.supportsCsvMerge ? 96 : 44,
          baseTrackingEm: 0,
          minTrackingEm: -0.05,
          shrinkToFit: true,
          color: darkBg ? '#F4F4F0' : '#141413',
          align: 'center',
          rotation: 0,
        },
        {
          id: 'el-sub',
          type: 'text',
          variableKey: product.supportsCsvMerge ? 'athlete_name' : 'subtitle',
          text: product.supportsCsvMerge ? 'RIDER NAME · CLASS' : 'PRESSORA PRINT STUDIO',
          xMm: product.safeMarginMm + 4,
          yMm: Number((product.defaultHeightMm * 0.6).toFixed(1)),
          widthMm: Math.max(20, product.defaultWidthMm - product.safeMarginMm * 2 - 8),
          heightMm: Number((product.defaultHeightMm * 0.22).toFixed(1)),
          fontFamily: 'JetBrainsMono-Regular',
          fontSizePt: 11,
          minFontSizePt: 7,
          maxFontSizePt: 18,
          baseTrackingEm: 0.08,
          minTrackingEm: 0.0,
          shrinkToFit: true,
          color: darkBg ? '#ECC269' : '#C82D1B',
          align: 'center',
          rotation: 0,
        },
      ],
    },
  };
}
