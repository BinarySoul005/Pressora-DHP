import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { calculateQuote, formatInr, VOLUME_TIERS } from '../lib/pricing';
import type { ProductConfiguration, ProductSpec } from '../lib/types';

interface InstantCalculatorProps {
  products: ProductSpec[];
  onStartDesign: (path: string) => void;
}

export function InstantCalculator({ products, onStartDesign }: InstantCalculatorProps) {
  const [selectedSlug, setSelectedSlug] = useState(products[0]?.slug || '');
  const product = useMemo(
    () => products.find((p) => p.slug === selectedSlug) ?? products[0],
    [products, selectedSlug]
  );

  const [config, setConfig] = useState<ProductConfiguration>(() => ({
    widthMm: product?.defaultWidthMm ?? 90,
    heightMm: product?.defaultHeightMm ?? 55,
    orientation: 'landscape',
    materialId: product?.materials[0]?.id ?? '',
    quantity: 100,
  }));

  const handleProductSwitch = (slug: string) => {
    setSelectedSlug(slug);
    const next = products.find((p) => p.slug === slug);
    if (next) {
      setConfig({
        widthMm: next.defaultWidthMm,
        heightMm: next.defaultHeightMm,
        orientation: next.defaultWidthMm >= next.defaultHeightMm ? 'landscape' : 'portrait',
        materialId: next.materials[0]?.id ?? '',
        quantity: 100,
      });
    }
  };

  if (!product) return null;
  const quote = calculateQuote(product, config);

  const aspectRatio = Math.max(
    0.45,
    Math.min(2.4, quote.effectiveWidthMm / Math.max(1, quote.effectiveHeightMm))
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-7 min-w-0 bg-white dark:bg-[#1B1B19] border border-[#141413]/10 dark:border-white/12 rounded-2xl p-5 sm:p-7 space-y-6 shadow-xs transition-colors">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="block space-y-1.5">
            <span className="eyebrow">01 · Product Range</span>
            <select
              aria-label="Product Range"
              value={product.slug}
              onChange={(e) => handleProductSwitch(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl border border-[#141413]/12 dark:border-white/12 bg-[#F5F5F3] dark:bg-[#141412] text-sm font-medium text-[#141413] dark:text-[#F4F4F0] focus:outline-none focus:border-[#C82D1B]"
            >
              {products.map((p) => (
                <option key={p.id} value={p.slug}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="eyebrow">02 · Material Stock</span>
            <select
              aria-label="Material Stock"
              value={config.materialId}
              onChange={(e) => setConfig({ ...config, materialId: e.target.value })}
              className="w-full h-11 px-3.5 rounded-xl border border-[#141413]/12 dark:border-white/12 bg-[#F5F5F3] dark:bg-[#141412] text-sm font-medium text-[#141413] dark:text-[#F4F4F0] focus:outline-none focus:border-[#C82D1B]"
            >
              {product.materials.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="space-y-2.5">
          <span className="eyebrow block">03 · Dynamic Sizing (mm)</span>
          <div className="flex flex-wrap gap-2">
            {product.sizePresets.map((preset) => {
              const isPresetActive =
                config.widthMm === preset.widthMm && config.heightMm === preset.heightMm;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() =>
                    setConfig({
                      ...config,
                      widthMm: preset.widthMm,
                      heightMm: preset.heightMm,
                      orientation: preset.widthMm >= preset.heightMm ? 'landscape' : 'portrait',
                    })
                  }
                  className={`px-3 py-1.5 text-xs font-mono-spec rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                    isPresetActive
                      ? 'bg-[#141413] dark:bg-[#D63D29] text-white border-[#141413] dark:border-[#D63D29]'
                      : 'border-[#141413]/12 dark:border-white/12 bg-[#F5F5F3] dark:bg-[#141412] text-[#141413] dark:text-[#F4F4F0] hover:border-[#C82D1B]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <label className="text-xs text-[#4A4A46] dark:text-[#B8B8B0] block">
              Width ({product.minWidthMm}–{product.maxWidthMm} mm)
              <input
                type="number"
                min={product.minWidthMm}
                max={product.maxWidthMm}
                value={config.widthMm}
                onChange={(e) => setConfig({ ...config, widthMm: Number(e.target.value) })}
                className="mt-1 w-full h-10 px-3 rounded-xl border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-[#141413] dark:text-[#F4F4F0] font-mono-spec text-sm focus:outline-none focus:border-[#C82D1B]"
              />
            </label>
            <label className="text-xs text-[#4A4A46] dark:text-[#B8B8B0] block">
              Height ({product.minHeightMm}–{product.maxHeightMm} mm)
              <input
                type="number"
                min={product.minHeightMm}
                max={product.maxHeightMm}
                value={config.heightMm}
                onChange={(e) => setConfig({ ...config, heightMm: Number(e.target.value) })}
                className="mt-1 w-full h-10 px-3 rounded-xl border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-[#141413] dark:text-[#F4F4F0] font-mono-spec text-sm focus:outline-none focus:border-[#C82D1B]"
              />
            </label>
            <label className="text-xs text-[#4A4A46] dark:text-[#B8B8B0] block">
              Orientation
              <select
                value={config.orientation}
                onChange={(e) =>
                  setConfig({ ...config, orientation: e.target.value as 'portrait' | 'landscape' })
                }
                className="mt-1 w-full h-10 px-3 rounded-xl border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-[#141413] dark:text-[#F4F4F0] text-sm focus:outline-none focus:border-[#C82D1B]"
              >
                <option value="landscape">Landscape</option>
                <option value="portrait">Portrait</option>
              </select>
            </label>
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <span className="eyebrow">04 · Quantity & Volume Tier</span>
            <span
              data-testid="calc-discount-label"
              className="text-xs font-mono-spec text-[#9E1F11] dark:text-[#FF8A78]"
            >
              {quote.discountLabel}
            </span>
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            {[25, 50, 100, 250, 500, 1000].map((qty) => (
              <button
                key={qty}
                type="button"
                onClick={() => setConfig({ ...config, quantity: qty })}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-mono-spec border transition-colors cursor-pointer ${
                  config.quantity === qty
                    ? 'bg-[#C82D1B] dark:bg-[#D63D29] border-[#C82D1B] dark:border-[#D63D29] text-white'
                    : 'bg-[#F5F5F3] dark:bg-[#141412] border-[#141413]/12 dark:border-white/12 text-[#141413] dark:text-[#F4F4F0] hover:border-[#C82D1B]'
                }`}
              >
                {qty}
              </button>
            ))}
            <input
              type="number"
              aria-label="Custom Quantity"
              min={1}
              max={50000}
              value={config.quantity}
              onChange={(e) => setConfig({ ...config, quantity: Math.max(1, Number(e.target.value)) })}
              className="w-28 h-9 px-3 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-[#141413] dark:text-[#F4F4F0] font-mono-spec text-xs focus:outline-none focus:border-[#C82D1B]"
            />
          </div>
        </div>

        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 pt-1 text-[10px] font-mono-spec text-[#6B6B65] dark:text-[#8B8B83]">
          {[...VOLUME_TIERS].reverse().map((t) => (
            <div
              key={t.minQty}
              className={`px-2 py-2 rounded-xl border text-center tabular-nums transition-colors ${
                quote.discountRate === t.rate
                  ? 'border-[#C82D1B] dark:border-[#FF6E59] bg-[#FCECE9] dark:bg-[#D63D29]/20 text-[#9E1F11] dark:text-[#FF8A78] font-semibold'
                  : 'border-[#141413]/10 dark:border-white/10 bg-[#F5F5F3]/70 dark:bg-[#141412]/70'
              }`}
            >
              <div className="whitespace-nowrap">{t.minQty}+ pcs</div>
              <div>-{Math.round(t.rate * 100)}%</div>
            </div>
          ))}
        </div>
      </div>

      {/* Live Instant Quote Breakdown */}
      <div className="lg:col-span-5 min-w-0 bg-[#181816] dark:bg-[#1B1B19] text-[#F4F4F0] rounded-2xl p-5 sm:p-7 border border-[#2C2C28] dark:border-white/12 space-y-5 shadow-xl relative overflow-hidden">
        <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-4">
          <div>
            <div className="flex items-center gap-1.5 mb-1.5">
              <span className="inline-block w-2 h-2 bg-[#00AEEF]" />
              <span className="inline-block w-2 h-2 bg-[#EC008C]" />
              <span className="inline-block w-2 h-2 bg-[#FFF200]" />
              <span className="inline-block w-2 h-2 bg-[#F4F4F0]" />
              <p className="font-mono-spec text-[10px] tracking-[0.2em] uppercase text-[#ECC269] ml-1">
                Press Spec Sheet
              </p>
            </div>
            <h3 className="text-xl font-bold text-white">{product.name}</h3>
          </div>
          <span className="font-mono-spec text-[11px] text-[#D6D6D0] whitespace-nowrap shrink-0">
            {product.outputDpi} DPI · {product.bleedMm}mm Bleed
          </span>
        </div>

        <div className="bg-white/[0.04] border border-white/10 rounded-xl p-4 flex items-center justify-between gap-4">
          <div className="relative flex items-center justify-center w-24 h-16 shrink-0">
            <div
              style={{ aspectRatio: `${aspectRatio}` }}
              className="relative max-w-full max-h-full h-11 min-w-[28px] border border-[#ECC269] bg-[#B47B18]/20 flex items-center justify-center"
            >
              <span className="absolute -top-1.5 -left-1.5 w-2 h-2 border-t border-l border-[#F4F4F0]/70" />
              <span className="absolute -top-1.5 -right-1.5 w-2 h-2 border-t border-r border-[#F4F4F0]/70" />
              <span className="absolute -bottom-1.5 -left-1.5 w-2 h-2 border-b border-l border-[#F4F4F0]/70" />
              <span className="absolute -bottom-1.5 -right-1.5 w-2 h-2 border-b border-r border-[#F4F4F0]/70" />
              <span className="font-mono-spec text-[8px] text-[#F2D593]">TRIM</span>
            </div>
          </div>
          <div className="text-right font-mono-spec text-xs space-y-0.5 tabular-nums">
            <div className="text-white font-semibold">
              {quote.effectiveWidthMm} × {quote.effectiveHeightMm} mm
            </div>
            <div className="text-[11px] text-[#ECC269]">
              {config.orientation === 'landscape' ? 'Landscape Sheet' : 'Portrait Sheet'} ·{' '}
              {quote.quantity} pcs
            </div>
          </div>
        </div>

        <dl className="space-y-2.5 text-sm tabular-nums">
          <div className="flex justify-between text-[#D6D6D0]">
            <dt>Per-Unit (after volume tier)</dt>
            <dd className="font-mono-spec">{formatInr(quote.discountedUnitPrice, 2)}</dd>
          </div>
          <div className="flex justify-between text-[#D6D6D0]">
            <dt>Press Setup</dt>
            <dd className="font-mono-spec">{formatInr(quote.setupFee)}</dd>
          </div>
          {quote.discountSaved > 0 && (
            <div className="flex justify-between text-[#ECC269]">
              <dt>Volume Savings</dt>
              <dd className="font-mono-spec">-{formatInr(quote.discountSaved)}</dd>
            </div>
          )}
          <div className="flex justify-between text-[#D6D6D0] pt-2 border-t border-white/10">
            <dt>Subtotal (ex. VAT)</dt>
            <dd className="font-mono-spec">{formatInr(quote.subtotalExVat)}</dd>
          </div>
          <div className="flex justify-between text-[#D6D6D0]">
            <dt>VAT ({Math.round(quote.vatRate * 100)}%)</dt>
            <dd className="font-mono-spec">{formatInr(quote.vatAmount)}</dd>
          </div>
          <div className="flex justify-between items-baseline pt-3 border-t border-white/15">
            <dt className="text-base font-semibold">Total (inc. VAT)</dt>
            <motion.dd
              key={quote.totalIncVat.toFixed(2)}
              initial={{ opacity: 0.5, y: 4, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.22, ease: 'easeOut' }}
              data-testid="calc-total-inc-vat"
              className="text-3xl font-bold tracking-tight text-white"
            >
              {formatInr(quote.totalIncVat)}
            </motion.dd>
          </div>
        </dl>

        <motion.button
          type="button"
          whileHover={{ y: -2 }}
          whileTap={{ scale: 0.99 }}
          onClick={() =>
            onStartDesign(
              `/configure/${product.divisionSlug}?product=${product.slug}&w=${quote.effectiveWidthMm}&h=${quote.effectiveHeightMm}&qty=${quote.quantity}&mat=${config.materialId}`
            )
          }
          className="w-full py-3.5 rounded-xl bg-[#C82D1B] hover:bg-[#D63D29] text-white font-semibold text-sm transition-colors cursor-pointer"
        >
          Open Designer & Order →
        </motion.button>
      </div>
    </div>
  );
}
