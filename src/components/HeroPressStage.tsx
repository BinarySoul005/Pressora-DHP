import { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { GalleryItem } from '../lib/types';

interface HeroPressStageProps {
  gallery: GalleryItem[];
  activeIndex: number;
  onSelectIndex: (idx: number) => void;
  onConfigure: (divisionSlug: string) => void;
}

const SHORT_DIVISION_LABELS: Record<string, string> = {
  'labels-stickers': 'Labels',
  'race-event-numbers': 'Race Bibs',
  'mtb-boards': 'MTB Plates',
  stamps: 'Stamps',
  trophies: 'Trophies',
  'laser-cut-work': 'Laser-Cut',
};

export function HeroPressStage({
  gallery,
  activeIndex,
  onSelectIndex,
  onConfigure,
}: HeroPressStageProps) {
  const [showGuides, setShowGuides] = useState(true);

  if (!gallery.length) return null;
  const safeIndex = activeIndex % gallery.length;
  const activeItem = gallery[safeIndex] ?? gallery[0];

  const handlePrev = () => {
    onSelectIndex((safeIndex - 1 + gallery.length) % gallery.length);
  };

  const handleNext = () => {
    onSelectIndex((safeIndex + 1) % gallery.length);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
      className="w-full min-w-0 h-full flex flex-col rounded-2xl border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#1B1B19] shadow-xl overflow-hidden"
    >
      {/* Calibrated Top Bar */}
      <div className="px-3.5 sm:px-5 py-3 border-b border-[#141413]/10 dark:border-white/10 bg-[#EAEAE6]/80 dark:bg-[#141412] flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0 flex items-center gap-1.5 text-[10px] sm:text-[11px] font-mono-spec uppercase tracking-[0.14em] sm:tracking-[0.16em] text-[#B32515] dark:text-[#FF8A78]">
          <span className="truncate">{activeItem.divisionName}</span>
          <span aria-hidden="true" className="opacity-45 shrink-0">
            ·
          </span>
          <span className="truncate text-[#4A4A46] dark:text-[#B8B8B0]">
            {activeItem.clientLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            aria-pressed={showGuides}
            onClick={() => setShowGuides((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg border font-mono-spec text-[10px] tracking-wider uppercase transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showGuides
                ? 'bg-[#C82D1B]/12 dark:bg-[#D63D29]/25 border-[#C82D1B]/40 text-[#9E1F11] dark:text-[#FF9E8F]'
                : 'bg-white dark:bg-[#1B1B19] border-[#141413]/12 dark:border-white/12 text-[#4A4A46] dark:text-[#B8B8B0]'
            }`}
          >
            {showGuides ? 'Bleed Guides On' : 'Bleed Guides Off'}
          </button>

          <button
            type="button"
            aria-label="Previous print specimen"
            onClick={handlePrev}
            className="w-7 h-7 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#1B1B19] hover:border-[#C82D1B] dark:hover:border-[#FF6E59] text-[#141413] dark:text-[#F4F4F0] text-xs font-mono-spec flex items-center justify-center transition-colors cursor-pointer"
          >
            ‹
          </button>
          <button
            type="button"
            aria-label="Next print specimen"
            onClick={handleNext}
            className="w-7 h-7 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#1B1B19] hover:border-[#C82D1B] dark:hover:border-[#FF6E59] text-[#141413] dark:text-[#F4F4F0] text-xs font-mono-spec flex items-center justify-center transition-colors cursor-pointer"
          >
            ›
          </button>
        </div>
      </div>

      {/* Main Press Proof Viewport */}
      <div className="relative w-full aspect-[16/10] sm:aspect-auto sm:min-h-[320px] lg:min-h-[340px] sm:flex-1 bg-[#111110] overflow-hidden">
        <AnimatePresence mode="wait">
          <motion.img
            key={activeItem.id}
            src={activeItem.imageUrl}
            alt={`${activeItem.title} — ${activeItem.divisionName}`}
            referrerPolicy="no-referrer"
            initial={{ opacity: 0.35, scale: 1.02 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0.35 }}
            transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
            className="absolute inset-0 w-full h-full object-cover"
          />
        </AnimatePresence>

        {/* Measured Gradient Scrim (Desktop/Tablet overlay contrast) */}
        <div
          aria-hidden="true"
          className="hidden sm:block absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-black/20 pointer-events-none"
        />

        {/* Calibrated Millimeter Ruler & Bleed/Trim Guides */}
        {showGuides && (
          <div aria-hidden="true" className="absolute inset-0 pointer-events-none">
            {/* Top Millimeter Rule */}
            <div className="absolute top-0 inset-x-0 h-5 bg-black/45 backdrop-blur-[2px] border-b border-white/15 px-3 sm:px-4 flex items-center justify-between font-mono-spec text-[9px] text-white/85 tabular-nums">
              <span>0 mm</span>
              <span>50</span>
              <span>100</span>
              <span>150</span>
              <span>200 mm · TRIM</span>
            </div>

            {/* Dashed 3mm Bleed & Corner Crop Marks */}
            <div className="absolute top-6 right-2.5 bottom-2.5 left-2.5 sm:top-7 sm:right-3.5 sm:bottom-3.5 sm:left-3.5 border border-dashed border-[#ECC269]/75">
              <span className="absolute -top-1 -left-1 w-2.5 h-2.5 sm:w-3 sm:h-3 border-t-2 border-l-2 border-white/90" />
              <span className="absolute -top-1 -right-1 w-2.5 h-2.5 sm:w-3 sm:h-3 border-t-2 border-r-2 border-white/90" />
              <span className="absolute -bottom-1 -left-1 w-2.5 h-2.5 sm:w-3 sm:h-3 border-b-2 border-l-2 border-white/90" />
              <span className="absolute -bottom-1 -right-1 w-2.5 h-2.5 sm:w-3 sm:h-3 border-b-2 border-r-2 border-white/90" />
            </div>
          </div>
        )}

        {/* Desktop/Tablet Overlay Caption & CTA */}
        <div className="hidden sm:flex absolute inset-x-0 bottom-0 p-5 sm:p-6 items-end justify-between gap-4 z-10">
          <div className="min-w-0 space-y-1">
            <h2 className="text-xl lg:text-2xl font-bold tracking-tight text-white leading-tight">
              {activeItem.title}
            </h2>
            <p className="font-mono-spec text-xs text-[#F2D593] tabular-nums">
              {activeItem.specsSummary}
            </p>
          </div>

          <button
            type="button"
            onClick={() => onConfigure(activeItem.divisionSlug)}
            className="px-4 py-2.5 rounded-xl bg-[#C82D1B] hover:bg-[#D63D29] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 shadow-md cursor-pointer"
          >
            Configure This Spec →
          </button>
        </div>
      </div>

      {/* Mobile Caption Bar Below Photo so Artwork & Guides Stay Unobstructed */}
      <div className="sm:hidden px-3.5 py-3 bg-[#161614] text-white border-t border-white/10 space-y-2.5">
        <div className="min-w-0">
          <h2 className="text-base font-bold tracking-tight text-white leading-snug">
            {activeItem.title}
          </h2>
          <p className="font-mono-spec text-[11px] text-[#F2D593] mt-0.5 tabular-nums">
            {activeItem.specsSummary}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onConfigure(activeItem.divisionSlug)}
          className="w-full py-2.5 px-4 rounded-xl bg-[#C82D1B] hover:bg-[#D63D29] text-white text-xs font-semibold transition-colors text-center cursor-pointer"
        >
          Configure This Spec →
        </button>
      </div>

      {/* 6-Division Specimen Selector Filmstrip */}
      <div className="p-2.5 sm:p-3 bg-[#EAEAE6]/80 dark:bg-[#141412] border-t border-[#141413]/10 dark:border-white/10 grid grid-cols-3 sm:grid-cols-6 gap-2">
        {gallery.slice(0, 6).map((item, idx) => {
          const isActive = idx === safeIndex;
          const shortName = SHORT_DIVISION_LABELS[item.divisionSlug] ?? item.divisionName;
          return (
            <button
              key={item.id}
              type="button"
              aria-label={`Preview ${item.title} (${item.divisionName})`}
              aria-pressed={isActive}
              onClick={() => onSelectIndex(idx)}
              className={`group min-w-0 w-full text-left rounded-xl p-1.5 border transition-all cursor-pointer ${
                isActive
                  ? 'bg-white dark:bg-[#232320] border-[#C82D1B] dark:border-[#FF6E59] shadow-xs'
                  : 'bg-white/70 dark:bg-[#1B1B19] border-[#141413]/8 dark:border-white/8 hover:border-[#C82D1B]/60 dark:hover:border-[#FF6E59]/60'
              }`}
            >
              <div className="relative aspect-[16/10] rounded-lg overflow-hidden bg-[#141413] mb-1.5">
                <img
                  src={item.imageUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  className={`w-full h-full object-cover transition-transform duration-300 ${
                    isActive ? 'scale-[1.03]' : 'opacity-80 group-hover:opacity-100 group-hover:scale-[1.03]'
                  }`}
                />
              </div>
              <div className="flex items-center justify-between gap-1 px-0.5 min-w-0">
                <span
                  className={`text-[10px] font-medium truncate ${
                    isActive
                      ? 'text-[#141413] dark:text-[#F4F4F0] font-semibold'
                      : 'text-[#4A4A46] dark:text-[#A2A29A]'
                  }`}
                >
                  {shortName}
                </span>
                <span
                  className={`font-mono-spec text-[9px] shrink-0 tabular-nums ${
                    isActive
                      ? 'text-[#C82D1B] dark:text-[#FF8A78]'
                      : 'text-[#6B6B65] dark:text-[#7A7A72]'
                  }`}
                >
                  0{idx + 1}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </motion.div>
  );
}
