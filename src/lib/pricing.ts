import type { ProductConfiguration, ProductSpec, QuoteBreakdown } from './types';

export const VOLUME_TIERS = [
  { minQty: 500, rate: 0.3, label: '500+ units (-30%)' },
  { minQty: 250, rate: 0.22, label: '250-499 units (-22%)' },
  { minQty: 100, rate: 0.15, label: '100-249 units (-15%)' },
  { minQty: 50, rate: 0.08, label: '50-99 units (-8%)' },
  { minQty: 1, rate: 0.0, label: 'Standard (0%)' },
] as const;

export function getVolumeTier(quantity: number) {
  const safeQty = Math.max(1, Math.floor(Number.isFinite(quantity) ? quantity : 1));
  return VOLUME_TIERS.find((t) => safeQty >= t.minQty) ?? VOLUME_TIERS[VOLUME_TIERS.length - 1];
}

export const DEFAULT_VAT_RATE = 0.18;

export function formatInr(amount: number, decimals = 2): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(safe);
}

export function roundMoney(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateQuote(
  product: ProductSpec,
  config: ProductConfiguration,
  vatRate = DEFAULT_VAT_RATE
): QuoteBreakdown {
  const rawW = Number.isFinite(config.widthMm) ? config.widthMm : product.defaultWidthMm;
  const rawH = Number.isFinite(config.heightMm) ? config.heightMm : product.defaultHeightMm;

  const clampedW = Math.min(product.maxWidthMm, Math.max(product.minWidthMm, rawW));
  const clampedH = Math.min(product.maxHeightMm, Math.max(product.minHeightMm, rawH));

  const effectiveWidthMm =
    config.orientation === 'landscape' ? Math.max(clampedW, clampedH) : Math.min(clampedW, clampedH);
  const effectiveHeightMm =
    config.orientation === 'landscape' ? Math.min(clampedW, clampedH) : Math.max(clampedW, clampedH);

  const areaCm2 = (effectiveWidthMm * effectiveHeightMm) / 100;
  const material = product.materials.find((m) => m.id === config.materialId) ?? product.materials[0];

  const quantity = Math.max(1, Math.min(50000, Math.floor(Number.isFinite(config.quantity) ? config.quantity : 1)));
  const rawUnitPrice = Math.max(
    product.minUnitPrice,
    areaCm2 * product.ratePerCm2 * (material?.multiplier ?? 1)
  );

  const tier = getVolumeTier(quantity);
  const discountedUnitPrice = rawUnitPrice * (1 - tier.rate);
  const setupFee = Number(product.baseSetupFee);

  const rawSubtotal = setupFee + rawUnitPrice * quantity;
  const subtotalExVat = roundMoney(setupFee + discountedUnitPrice * quantity);
  const discountSaved = roundMoney(Math.max(0, rawSubtotal - subtotalExVat));
  const vatAmount = roundMoney(subtotalExVat * vatRate);
  const totalIncVat = roundMoney(subtotalExVat + vatAmount);

  return {
    effectiveWidthMm,
    effectiveHeightMm,
    areaCm2: roundMoney(areaCm2),
    materialLabel: material?.label ?? 'Standard',
    quantity,
    rawUnitPrice: Number(rawUnitPrice.toFixed(4)),
    discountRate: tier.rate,
    discountLabel: tier.label,
    discountedUnitPrice: Number(discountedUnitPrice.toFixed(4)),
    setupFee: roundMoney(setupFee),
    subtotalExVat,
    discountSaved,
    vatRate,
    vatAmount,
    totalIncVat,
  };
}
