import React, { useEffect, useMemo, useRef, useState } from 'react';
import Papa from 'papaparse';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { apiFetch } from '../lib/apiClient';
import { dispatchAndLogEmail } from '../lib/emailClient';
import {
  createOrderInSupabase,
  createSavedDesignInSupabase,
  getSavedDesignByIdFromSupabase,
} from '../lib/supabaseDb';
import { calculateQuote, formatInr } from '../lib/pricing';
import { clampElementToPrintZone, fitTextToBox } from '../lib/fitting';
import { renderClientProofSvg } from '../lib/previewSvg';
import { useToast } from './ToastProvider';
import type {
  DesignDocument,
  DesignerElement,
  DesignerFontFamily,
  PaymentEnvironment,
  ProductConfiguration,
  ProductSpec,
  TemplateSpec,
  UserProfile,
} from '../lib/types';

interface W2PDesignerProps {
  product: ProductSpec;
  initialDesign: DesignDocument;
  templates?: TemplateSpec[];
  initialConfig: ProductConfiguration;
  initialSavedDesignId?: string | null;
  user: Omit<UserProfile, 'passwordHash'> | null;
  onNavigate: (path: string) => void;
}

interface SliderNumberFieldProps {
  label: string;
  unit: string;
  ariaLabel: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  actionLabel?: string;
  onAction?: () => void;
  onChange: (nextVal: number) => void;
}

function SliderNumberField({
  label,
  unit,
  ariaLabel,
  value,
  min,
  max,
  step = 1,
  actionLabel,
  onAction,
  onChange,
}: SliderNumberFieldProps) {
  const clampedMax = Math.max(min, max);
  const clampedValue = Math.min(clampedMax, Math.max(min, value));

  return (
    <div className="space-y-1.5 rounded-xl border border-[#141413]/10 dark:border-white/10 bg-[#EAEAE6]/75 dark:bg-[#141412] px-3 py-2">
      <div className="flex items-center justify-between gap-2 text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
        <div className="flex items-center gap-2 min-w-0">
          <span className="truncate font-medium text-[#141413] dark:text-[#F4F4F0]">{label}</span>
          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              className="px-1.5 py-0.5 rounded border border-[#141413]/12 dark:border-white/15 bg-white dark:bg-[#1B1B19] hover:border-[#C82D1B] text-[10px] text-[#B32515] dark:text-[#FF8A78] cursor-pointer"
            >
              {actionLabel}
            </button>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <input
            type="number"
            aria-label={ariaLabel}
            min={min}
            max={clampedMax}
            step={step}
            value={Math.round(value)}
            onChange={(e) => {
              const num = Number(e.target.value);
              if (Number.isFinite(num)) onChange(num);
            }}
            className="w-16 h-7 px-2 rounded-md border border-[#141413]/15 dark:border-white/15 bg-white dark:bg-[#1B1B19] text-[#141413] dark:text-[#F4F4F0] text-xs font-mono-spec text-right tabular-nums focus:outline-none focus:border-[#C82D1B]"
          />
          <span className="text-[10px] text-[#6B6B65] dark:text-[#8B8B83] w-5">{unit}</span>
        </div>
      </div>
      <input
        type="range"
        aria-label={`${ariaLabel} slider`}
        min={min}
        max={clampedMax}
        step={step}
        value={clampedValue}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full h-2 rounded-lg appearance-none bg-[#D6D6D0] dark:bg-white/15 accent-[#C82D1B] dark:accent-[#D63D29] cursor-pointer"
      />
    </div>
  );
}

export function W2PDesigner({
  product,
  initialDesign,
  templates = [],
  initialConfig,
  initialSavedDesignId,
  user,
  onNavigate,
}: W2PDesignerProps) {
  const { toastSuccess, toastError, toastInfo } = useToast();
  const [config, setConfig] = useState<ProductConfiguration>(initialConfig);
  const [artworkMode, setArtworkMode] = useState<'designer' | 'upload'>('designer');
  const [activeTemplateId, setActiveTemplateId] = useState<string>(templates[0]?.id ?? '');
  const [design, setDesign] = useState<DesignDocument>(initialDesign);
  const [selectedId, setSelectedId] = useState<string>(initialDesign.elements[0]?.id ?? '');
  const [showProofModal, setShowProofModal] = useState(false);
  const [mobileCanvasExpanded, setMobileCanvasExpanded] = useState(true);

  const [uploadedFilePath, setUploadedFilePath] = useState<string | null>(null);
  const [uploadedFileName, setUploadedFileName] = useState<string>('');
  const [uploadedPreviewSvg, setUploadedPreviewSvg] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const [csvRows, setCsvRows] = useState<Record<string, string>[]>([]);
  const [previewRowIdx, setPreviewRowIdx] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [paymentMode, setPaymentMode] = useState<'stripe' | 'unconfigured'>('unconfigured');
  const [paymentEnvironment, setPaymentEnvironment] = useState<PaymentEnvironment>('unconfigured');

  useEffect(() => {
    apiFetch('/api/payments/config', { skipAuthRedirect: true })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.mode === 'stripe' || data?.mode === 'unconfigured') {
          setPaymentMode(data.mode);
        }
        if (
          data?.environment === 'stripe_test' ||
          data?.environment === 'stripe_live' ||
          data?.environment === 'unconfigured'
        ) {
          setPaymentEnvironment(data.environment);
        }
      })
      .catch(() => {
        // Keep checkout disabled if the server config cannot be loaded.
      });
  }, []);

  useEffect(() => {
    if (!initialSavedDesignId || !user) return;
    let cancelled = false;
    getSavedDesignByIdFromSupabase(initialSavedDesignId)
      .then((saved) => {
        if (cancelled || !saved) return;
        setConfig(saved.config);
        setArtworkMode(saved.artworkMode);
        if (saved.designJson) {
          setDesign(saved.designJson);
          setSelectedId(saved.designJson.elements[0]?.id ?? '');
        }
        if (saved.uploadedFileName) setUploadedFileName(saved.uploadedFileName);
        if (saved.uploadedFilePath) setUploadedFilePath(saved.uploadedFilePath);
        if (Array.isArray(saved.csvRows) && saved.csvRows.length > 0) {
          setCsvRows(saved.csvRows);
          setPreviewRowIdx(0);
        }
        toastInfo('Saved design loaded', saved.title);
      })
      .catch(() => {
        // ignore unavailable saved design
      });
    return () => {
      cancelled = true;
    };
  }, [initialSavedDesignId, user, toastInfo]);

  const dragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    origXMm: number;
    origYMm: number;
  } | null>(null);

  const mobileCanvasContainerRef = useRef<HTMLDivElement | null>(null);
  const desktopCanvasContainerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(640);
  const [containerHeight, setContainerHeight] = useState<number>(470);
  const [canvasZoom, setCanvasZoom] = useState<number>(1);
  const [showGuides, setShowGuides] = useState<boolean>(true);

  useEffect(() => {
    const measure = () => {
      const isDesktop = window.matchMedia('(min-width: 1024px)').matches;
      const el = isDesktop ? desktopCanvasContainerRef.current : mobileCanvasContainerRef.current;
      if (!el) return;
      if (el.clientWidth > 0) setContainerWidth(el.clientWidth);
      if (el.clientHeight > 0) setContainerHeight(el.clientHeight);
    };
    measure();
    const mediaQuery = window.matchMedia('(min-width: 1024px)');
    mediaQuery.addEventListener('change', measure);
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(measure);
      if (mobileCanvasContainerRef.current) ro.observe(mobileCanvasContainerRef.current);
      if (desktopCanvasContainerRef.current) ro.observe(desktopCanvasContainerRef.current);
      return () => {
        ro.disconnect();
        mediaQuery.removeEventListener('change', measure);
      };
    }
    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
      mediaQuery.removeEventListener('change', measure);
    };
  }, [artworkMode, mobileCanvasExpanded]);

  const quote = useMemo(() => calculateQuote(product, config), [product, config]);
  const trimW = quote.effectiveWidthMm;
  const trimH = quote.effectiveHeightMm;
  const safeMm = Number(product.safeMarginMm);
  const bleedMm = Number(product.bleedMm);

  const pxPerMm = useMemo(() => {
    const totalW = Math.max(10, trimW + bleedMm * 2);
    const totalH = Math.max(10, trimH + bleedMm * 2);
    const availW = Math.max(220, containerWidth - 56);
    const fitW = Math.min(680, availW) / totalW;
    const fitH = Math.max(100, containerHeight - 32) / totalH;
    const baseFit = Math.max(1.2, Math.min(7.5, Math.min(fitW, fitH)));
    return baseFit * canvasZoom;
  }, [trimW, trimH, bleedMm, containerWidth, containerHeight, canvasZoom]);
  const activeRow = csvRows[previewRowIdx] || undefined;

  const liveProofSvg = useMemo(
    () =>
      showProofModal
        ? renderClientProofSvg({ product, config, design, rowData: activeRow })
        : '',
    [showProofModal, product, config, design, activeRow]
  );

  const updateElement = (id: string, patch: Partial<DesignerElement>) => {
    setDesign((prev) => ({
      ...prev,
      elements: prev.elements.map((el) => {
        if (el.id !== id) return el;
        return clampElementToPrintZone({ ...el, ...patch }, trimW, trimH, safeMm);
      }),
    }));
  };

  const deleteElement = (id: string) => {
    setDesign((prev) => {
      if (prev.elements.length <= 1) return prev;
      const remaining = prev.elements.filter((el) => el.id !== id);
      if (selectedId === id) {
        setSelectedId(remaining[0]?.id ?? '');
      }
      return { ...prev, elements: remaining };
    });
  };

  const addTextElement = () => {
    const newEl = clampElementToPrintZone(
      {
        id: `txt-${Date.now()}`,
        type: 'text',
        text: 'CUSTOM TEXT',
        xMm: safeMm + 4,
        yMm: safeMm + 4,
        widthMm: Math.max(30, trimW * 0.5),
        heightMm: 16,
        fontFamily: 'PlusJakartaSans-Bold',
        fontSizePt: 16,
        minFontSizePt: 7,
        maxFontSizePt: 60,
        baseTrackingEm: 0,
        minTrackingEm: -0.05,
        shrinkToFit: true,
        color: '#141413',
        align: 'center',
        rotation: 0,
      },
      trimW,
      trimH,
      safeMm
    );
    setDesign((prev) => ({ ...prev, elements: [...prev.elements, newEl] }));
    setSelectedId(newEl.id);
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const logoEl = clampElementToPrintZone(
        {
          id: `img-${Date.now()}`,
          type: 'image',
          imageDataUrl: String(reader.result),
          xMm: safeMm + 4,
          yMm: safeMm + 4,
          widthMm: Math.min(40, trimW * 0.35),
          heightMm: Math.min(30, trimH * 0.35),
          rotation: 0,
        },
        trimW,
        trimH,
        safeMm
      );
      setDesign((prev) => ({ ...prev, elements: [...prev.elements, logoEl] }));
      setSelectedId(logoEl.id);
      toastSuccess('Logo placed on canvas', file.name);
    };
    reader.onerror = () => {
      toastError('Failed to read logo file');
    };
    reader.readAsDataURL(file);
  };

  const handleFinishedArtworkUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    const allowed = ['.pdf', '.svg', '.ai', '.png'];
    if (!allowed.some((ext) => file.name.toLowerCase().endsWith(ext))) {
      const msg = 'Accepted finished artwork formats: PDF, SVG, AI, PNG.';
      setErrorMsg(msg);
      toastError('Invalid file format', msg);
      return;
    }

    if (!user) {
      const msg = 'Please sign in to upload finished production artwork.';
      setErrorMsg(msg);
      toastError('Sign-in required', msg);
      return;
    }

    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch('/api/upload', {
        method: 'POST',
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Upload failed');
      setUploadedFilePath(data.filePath);
      setUploadedFileName(data.fileName);
      setUploadedPreviewSvg(data.previewSvg || null);
      toastSuccess('Artwork uploaded', data.fileName);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      setErrorMsg(msg);
      toastError('Upload failed', msg);
    } finally {
      setUploading(false);
    }
  };

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      complete: (res) => {
        if (!res.data || res.data.length === 0) {
          toastError('CSV file has no data rows');
          return;
        }
        setCsvRows(res.data);
        setPreviewRowIdx(0);
        setConfig((prev) => ({ ...prev, quantity: res.data.length }));
        toastSuccess('CSV data loaded', `${res.data.length} rows synced to print quantity.`);
      },
      error: (err) => {
        toastError('CSV parse failed', err.message);
      },
    });
  };

  const loadSampleCsvRoster = () => {
    const sample = [
      { bib_number: '101', athlete_name: 'MAYA LIN · PRO' },
      { bib_number: '102', athlete_name: 'LIAM SCOTT · ELITE' },
      { bib_number: '103', athlete_name: 'ALEKSANDRA MONTGOMERY · VET' },
    ];
    setCsvRows(sample);
    setPreviewRowIdx(0);
    setConfig((prev) => ({ ...prev, quantity: sample.length }));
    toastSuccess('Sample CSV roster loaded', '3 variable rows synced.');
  };

  const handleSaveDesign = async () => {
    setErrorMsg(null);
    setStatusMessage(null);
    if (!user) {
      onNavigate(`/auth?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
      return;
    }
    try {
      await createSavedDesignInSupabase({
        userId: user.id,
        product,
        config,
        artworkMode,
        designJson: artworkMode === 'designer' ? design : null,
        uploadedFileName: artworkMode === 'upload' ? uploadedFileName : null,
        uploadedFilePath: artworkMode === 'upload' ? uploadedFilePath : null,
        csvRows: csvRows.length > 0 ? csvRows : null,
      });
      setStatusMessage('Design saved to your Customer Dashboard.');
      toastSuccess('Saved', 'Design stored in your Customer Dashboard.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save design';
      setErrorMsg(msg);
      toastError('Failed to save', msg);
    }
  };

  const handleCheckout = async (asQuote = false) => {
    setErrorMsg(null);
    setStatusMessage(null);
    if (!user) {
      onNavigate(`/auth?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
      return;
    }
    if (artworkMode === 'upload' && !uploadedFilePath) {
      const msg = 'Please upload a finished artwork file (PDF, SVG, AI, or PNG) first.';
      setErrorMsg(msg);
      toastError('Artwork missing', msg);
      return;
    }
    if (!asQuote && paymentMode !== 'stripe') {
      const msg = 'Stripe is not configured. You can save a quote and pay after setup.';
      setErrorMsg(msg);
      toastError('Payment unavailable', msg);
      return;
    }

    setSubmitting(true);
    try {
      const created = await createOrderInSupabase({
        user,
        product,
        config,
        artworkMode,
        designJson: artworkMode === 'designer' ? design : null,
        uploadedFileName: artworkMode === 'upload' ? uploadedFileName : null,
        uploadedFilePath: artworkMode === 'upload' ? uploadedFilePath : null,
        csvRows: csvRows.length > 0 ? csvRows : null,
        asQuote: true,
        uploadedPreviewSvg,
      });
      if (!asQuote) {
        const response = await apiFetch('/api/payments/stripe/checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId: created.orderId }),
        });
        const payload = (await response.json()) as { checkoutUrl?: string; error?: string };
        if (!response.ok || !payload.checkoutUrl) {
          throw new Error(payload.error || 'Could not start Stripe Checkout.');
        }
        window.location.assign(payload.checkoutUrl);
        return;
      }

      void dispatchAndLogEmail({
        userId: user.id,
        orderId: created.orderId,
        to: user.email,
        subject: `Pressora Quote Saved — ${created.orderNumber}`,
        text: `Hi ${user.fullName},\n\nYour quote ${created.orderNumber} for ${product.name} (${quote.quantity} units, ${formatInr(quote.totalIncVat)} inc. VAT) is saved in your Pressora dashboard.\n`,
        eventType: 'QUOTE_SAVED',
      });

      toastSuccess(`Quote ${created.orderNumber} saved`, 'Saved in your Customer Dashboard.');
      onNavigate(`/dashboard?created=${created.orderNumber}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Order submission failed';
      setErrorMsg(msg);
      toastError(asQuote ? 'Failed to save quote' : 'Order submission failed', msg);
      setSubmitting(false);
    }
  };

  const selectedEl = design.elements.find((e) => e.id === selectedId);
  const renderCanvas = (
    containerRef: React.RefObject<HTMLDivElement | null>,
    isMobile = false
  ) => (
    <div
      ref={containerRef}
      className={`flex ${
        isMobile ? 'h-full min-h-0 p-2' : 'min-h-[300px] sm:min-h-[400px] lg:min-h-[470px] p-4 sm:p-6'
      } bg-[#E6E6E1] dark:bg-[#0D0D0C] bg-[radial-gradient(rgba(20,20,19,0.12)_1px,transparent_1px)] dark:bg-[radial-gradient(rgba(244,244,240,0.09)_1px,transparent_1px)] [background-size:18px_18px] rounded-xl border border-[#141413]/10 dark:border-white/12 overflow-auto`}
    >
      <div
        data-testid={isMobile ? 'w2p-canvas-mobile' : 'w2p-canvas'}
        className="relative m-auto shadow-lg border border-[#C82D1B] shrink-0"
        style={{
          width: (trimW + bleedMm * 2) * pxPerMm,
          height: (trimH + bleedMm * 2) * pxPerMm,
          backgroundColor: design.backgroundColor,
        }}
      >
        {showGuides && (
          <div
            className="absolute border border-dashed border-[#141413]/65 pointer-events-none"
            style={{
              left: bleedMm * pxPerMm,
              top: bleedMm * pxPerMm,
              width: trimW * pxPerMm,
              height: trimH * pxPerMm,
            }}
          />
        )}
        {showGuides && (
          <div
            className="absolute border border-dashed border-[#B47B18] pointer-events-none"
            style={{
              left: (bleedMm + safeMm) * pxPerMm,
              top: (bleedMm + safeMm) * pxPerMm,
              width: Math.max(20, (trimW - safeMm * 2) * pxPerMm),
              height: Math.max(20, (trimH - safeMm * 2) * pxPerMm),
            }}
          />
        )}

        {design.elements.map((el, elIdx) => {
          const displayText =
            el.type === 'text' && activeRow && el.variableKey && activeRow[el.variableKey]
              ? activeRow[el.variableKey]
              : el.text || '';

          const fitted =
            el.type === 'text'
              ? fitTextToBox({
                  text: displayText,
                  boxWidthMm: el.widthMm,
                  boxHeightMm: el.heightMm,
                  desiredFontSizePt: el.fontSizePt ?? 16,
                  minFontSizePt: el.minFontSizePt ?? 7,
                  maxFontSizePt: el.maxFontSizePt ?? 96,
                  baseTrackingEm: el.baseTrackingEm ?? 0,
                  minTrackingEm: el.minTrackingEm ?? -0.05,
                  shrinkToFit: el.shrinkToFit ?? true,
                  measureWidthPt: (s, sizePt, trackEm) => s.length * sizePt * (0.56 + trackEm),
                })
              : null;

          const fontClass =
            el.fontFamily === 'InstrumentSerif-Italic'
              ? 'font-serif-accent font-normal'
              : el.fontFamily === 'JetBrainsMono-Regular'
                ? 'font-mono-spec font-medium'
                : 'font-bold';

          return (
            <button
              key={el.id}
              type="button"
              aria-label={`Select layer ${elIdx + 1}: ${
                el.type === 'image' ? 'Uploaded logo' : displayText || 'Text'
              }`}
              onClick={() => setSelectedId(el.id)}
              onKeyDown={(e) => {
                const stepMm = e.shiftKey ? 5 : 1;
                if (e.key === 'ArrowLeft') {
                  e.preventDefault();
                  updateElement(el.id, { xMm: el.xMm - stepMm });
                } else if (e.key === 'ArrowRight') {
                  e.preventDefault();
                  updateElement(el.id, { xMm: el.xMm + stepMm });
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  updateElement(el.id, { yMm: el.yMm - stepMm });
                } else if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  updateElement(el.id, { yMm: el.yMm + stepMm });
                }
              }}
              onPointerDown={(e) => {
                setSelectedId(el.id);
                e.currentTarget.setPointerCapture(e.pointerId);
                dragRef.current = {
                  id: el.id,
                  startX: e.clientX,
                  startY: e.clientY,
                  origXMm: el.xMm,
                  origYMm: el.yMm,
                };
              }}
              onPointerMove={(e) => {
                if (!dragRef.current || dragRef.current.id !== el.id) return;
                const dxMm = (e.clientX - dragRef.current.startX) / pxPerMm;
                const dyMm = (e.clientY - dragRef.current.startY) / pxPerMm;
                updateElement(el.id, {
                  xMm: dragRef.current.origXMm + dxMm,
                  yMm: dragRef.current.origYMm + dyMm,
                });
              }}
              onPointerUp={() => {
                dragRef.current = null;
              }}
              onPointerCancel={() => {
                dragRef.current = null;
              }}
              style={{
                position: 'absolute',
                left: (bleedMm + el.xMm) * pxPerMm,
                top: (bleedMm + el.yMm) * pxPerMm,
                width: el.widthMm * pxPerMm,
                height: el.heightMm * pxPerMm,
                transform: `rotate(${el.rotation || 0}deg)`,
                touchAction: 'none',
              }}
              className={`flex items-center justify-center overflow-hidden cursor-move focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C82D1B] ${
                selectedId === el.id
                  ? 'ring-2 ring-[#C82D1B] bg-[#C82D1B]/5'
                  : 'hover:ring-1 hover:ring-[#C82D1B]/50'
              }`}
            >
              {el.type === 'text' && fitted ? (
                <span
                  style={{
                    color: el.color,
                    fontSize: `${fitted.fontSizePt * (pxPerMm / 2.8346)}px`,
                    letterSpacing: `${fitted.trackingEm}em`,
                    textAlign: el.align || 'center',
                    lineHeight: 1.15,
                  }}
                  className={`w-full whitespace-pre-line select-none ${fontClass}`}
                >
                  {fitted.lines.join('\n')}
                </span>
              ) : el.imageDataUrl ? (
                <img
                  src={el.imageDataUrl}
                  alt="Uploaded logo"
                  className="w-full h-full object-contain pointer-events-none"
                />
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="h-[calc(100dvh-4rem)] min-h-[400px] flex flex-col gap-3 lg:h-auto lg:min-h-0 lg:grid lg:grid-cols-12 lg:gap-6">
      {artworkMode === 'designer' && (
        <section className="lg:hidden shrink-0 rounded-2xl border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#1B1B19] p-2">
          <button
            type="button"
            onClick={() => setMobileCanvasExpanded((expanded) => !expanded)}
            aria-label={mobileCanvasExpanded ? 'Collapse canvas' : 'Expand canvas'}
            aria-expanded={mobileCanvasExpanded}
            aria-controls="mobile-canvas-panel"
            className="w-full flex items-center justify-between gap-3 px-2 py-1 text-left cursor-pointer"
          >
            <span>
              <span className="block text-xs font-semibold text-[#141413] dark:text-[#F4F4F0]">
                Live editable canvas
              </span>
              <span className="block mt-0.5 text-[10px] text-[#6B6B65] dark:text-[#B8B8B0]">
                Drag artwork here · controls scroll below
              </span>
            </span>
            {mobileCanvasExpanded ? (
              <ChevronUp size={18} aria-hidden="true" />
            ) : (
              <ChevronDown size={18} aria-hidden="true" />
            )}
          </button>
          <div
            id="mobile-canvas-panel"
            hidden={!mobileCanvasExpanded}
            className="h-[34dvh] min-h-[220px] max-h-[360px]"
          >
            {renderCanvas(mobileCanvasContainerRef, true)}
          </div>
        </section>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain flex flex-col gap-3 lg:contents">
      {/* LEFT: CONSTRAINED PRINT-ZONE WORKSPACE */}
      <div className="lg:col-span-7 min-w-0 bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#141413]/10 dark:border-white/10 pb-3">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setArtworkMode('designer')}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono-spec uppercase transition-colors cursor-pointer ${
                artworkMode === 'designer'
                  ? 'bg-[#C82D1B] dark:bg-[#D63D29] text-white'
                  : 'bg-[#EAEAE6] dark:bg-[#141412] text-[#4A4A46] dark:text-[#B8B8B0] hover:text-[#141413] dark:hover:text-[#F4F4F0]'
              }`}
            >
              In-Browser Designer
            </button>
            <button
              type="button"
              onClick={() => setArtworkMode('upload')}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono-spec uppercase transition-colors cursor-pointer ${
                artworkMode === 'upload'
                  ? 'bg-[#C82D1B] dark:bg-[#D63D29] text-white'
                  : 'bg-[#EAEAE6] dark:bg-[#141412] text-[#4A4A46] dark:text-[#B8B8B0] hover:text-[#141413] dark:hover:text-[#F4F4F0]'
              }`}
            >
              Upload PDF/SVG/AI/PNG
            </button>
          </div>
          <span className="font-mono-spec text-[11px] text-[#6B6B65] dark:text-[#8B8B83]">
            Trim {trimW}×{trimH}mm · Bleed {bleedMm}mm · Safe {safeMm}mm
          </span>
        </div>

        {artworkMode === 'designer' ? (
          <>
            {templates.length > 1 && (
              <div className="flex flex-wrap items-center gap-2 bg-[#EAEAE6] dark:bg-[#141412] border border-[#141413]/12 dark:border-white/12 rounded-xl px-3 py-2">
                <span className="eyebrow">Template:</span>
                {templates.map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => {
                      setActiveTemplateId(tpl.id);
                      setDesign(tpl.canvasSpec);
                      setSelectedId(tpl.canvasSpec.elements[0]?.id ?? '');
                    }}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-mono-spec border cursor-pointer ${
                      activeTemplateId === tpl.id
                        ? 'bg-[#141413] dark:bg-[#D63D29] text-white border-[#141413] dark:border-[#D63D29]'
                        : 'bg-white dark:bg-[#1B1B19] border-[#141413]/12 dark:border-white/12 text-[#4A4A46] dark:text-[#B8B8B0]'
                    }`}
                  >
                    {tpl.name}
                  </button>
                ))}
              </div>
            )}
            {/* Accessible Layer Selector & Canvas Zoom / Guides Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#EAEAE6] dark:bg-[#141412] border border-[#141413]/10 dark:border-white/10 rounded-xl px-3 py-2">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="font-mono-spec text-[10px] uppercase tracking-[0.14em] text-[#6B6B65] dark:text-[#8B8B83] mr-1">
                  Layers:
                </span>
                {design.elements.map((layer, idx) => {
                  const isSel = layer.id === selectedId;
                  const shortText =
                    layer.type === 'image'
                      ? 'Logo'
                      : (layer.text || `Text ${idx + 1}`).trim().slice(0, 14);
                  return (
                    <button
                      key={layer.id}
                      type="button"
                      aria-pressed={isSel}
                      onClick={() => setSelectedId(layer.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-mono-spec border transition-colors cursor-pointer max-w-[140px] truncate ${
                        isSel
                          ? 'bg-[#C82D1B] dark:bg-[#D63D29] text-white border-[#C82D1B] dark:border-[#D63D29]'
                          : 'bg-white dark:bg-[#1B1B19] border-[#141413]/12 dark:border-white/12 text-[#4A4A46] dark:text-[#B8B8B0] hover:border-[#C82D1B]'
                      }`}
                    >
                      {idx + 1}. {shortText || 'Layer'}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5 shrink-0 font-mono-spec text-[11px]">
                <button
                  type="button"
                  aria-pressed={showGuides}
                  onClick={() => setShowGuides((g) => !g)}
                  className={`px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                    showGuides
                      ? 'bg-[#FAF3E2] dark:bg-[#B47B18]/25 border-[#E5CF9E] dark:border-[#ECC269]/40 text-[#855E10] dark:text-[#ECC269]'
                      : 'bg-white dark:bg-[#1B1B19] border-[#141413]/12 dark:border-white/12 text-[#4A4A46] dark:text-[#B8B8B0]'
                  }`}
                >
                  {showGuides ? 'Guides On' : 'Guides Off'}
                </button>
                <div className="inline-flex items-center rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#1B1B19] overflow-hidden">
                  <button
                    type="button"
                    aria-label="Zoom out canvas"
                    onClick={() => setCanvasZoom((z) => Math.max(0.75, Number((z - 0.15).toFixed(2))))}
                    className="px-2 py-1 hover:bg-[#EAEAE6] dark:hover:bg-[#232320] text-[#141413] dark:text-[#F4F4F0] cursor-pointer"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    aria-label="Reset canvas zoom"
                    onClick={() => setCanvasZoom(1)}
                    className="px-2 py-1 border-x border-[#141413]/10 dark:border-white/10 text-[10px] text-[#4A4A46] dark:text-[#B8B8B0] tabular-nums cursor-pointer"
                  >
                    {Math.round(canvasZoom * 100)}%
                  </button>
                  <button
                    type="button"
                    aria-label="Zoom in canvas"
                    onClick={() => setCanvasZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
                    className="px-2 py-1 hover:bg-[#EAEAE6] dark:hover:bg-[#232320] text-[#141413] dark:text-[#F4F4F0] cursor-pointer"
                  >
                    +
                  </button>
                </div>
              </div>
            </div>

            <div className="hidden lg:block">
              {renderCanvas(desktopCanvasContainerRef)}
            </div>

            {/* Canvas Guide Legend & Keyboard Tip */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-spec text-[#6B6B65] dark:text-[#8B8B83] px-1">
              <span>Outer border: {bleedMm}mm Bleed · Dark dash: Trim · Brass dash: Safe zone</span>
              <span>Tip: Drag layers or use Arrow keys (Shift = 5mm)</span>
            </div>

            <div className="flex flex-wrap gap-2 text-xs items-center">
              <button
                type="button"
                onClick={addTextElement}
                className="px-3 py-1.5 rounded-lg bg-[#FCECE9] dark:bg-[#D63D29]/20 border border-[#F2C2BA] dark:border-[#FF8A78]/35 text-[#9E1F11] dark:text-[#FF8A78] font-medium hover:bg-[#F9DDD7] dark:hover:bg-[#D63D29]/30 cursor-pointer"
              >
                + Add Text Layer
              </button>
              <label className="px-3 py-1.5 rounded-lg bg-[#EAEAE6] dark:bg-[#141412] border border-[#141413]/12 dark:border-white/12 text-[#141413] dark:text-[#F4F4F0] cursor-pointer font-medium hover:border-[#C82D1B]">
                + Upload Logo
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/svg+xml"
                  onChange={handleLogoUpload}
                  className="hidden"
                />
              </label>
              <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#EAEAE6] dark:bg-[#141412] border border-[#141413]/12 dark:border-white/12 text-[#141413] dark:text-[#F4F4F0]">
                <span>Background</span>
                <input
                  type="color"
                  aria-label="Canvas Background Color"
                  value={design.backgroundColor}
                  onChange={(e) => setDesign({ ...design, backgroundColor: e.target.value })}
                  className="w-5 h-5 border-0 bg-transparent cursor-pointer"
                />
              </label>
              <button
                type="button"
                onClick={() => setShowProofModal(true)}
                className="ml-auto px-3 py-1.5 rounded-lg bg-[#141413] dark:bg-[#D63D29] text-white font-mono-spec hover:bg-[#232320] dark:hover:bg-[#E64E3A] cursor-pointer"
              >
                Real-Time Proof Preview
              </button>
            </div>
          </>
        ) : (
          <div className="p-8 border-2 border-dashed border-[#141413]/15 dark:border-white/15 rounded-xl text-center space-y-3 bg-[#EAEAE6] dark:bg-[#141412]">
            <p className="font-medium text-[#141413] dark:text-[#F4F4F0]">Upload Print-Ready Artwork (PDF, SVG, AI, PNG)</p>
            <p className="text-xs font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
              Include {bleedMm}mm bleed around {trimW}×{trimH}mm trim at {product.outputDpi} DPI.
            </p>
            <label className="inline-flex items-center px-4 py-2 rounded-lg bg-[#141413] dark:bg-[#D63D29] hover:bg-[#232320] dark:hover:bg-[#E64E3A] text-white text-xs font-mono-spec cursor-pointer transition-colors">
              Choose Print File
              <input
                type="file"
                aria-label="Upload Finished Artwork"
                accept=".pdf,.svg,.ai,.png"
                onChange={handleFinishedArtworkUpload}
                className="sr-only"
              />
            </label>
            {uploading && <p className="text-xs font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">Uploading & preflighting...</p>}
            {uploadedFileName && (
              <p className="text-xs font-mono-spec text-[#855E10] dark:text-[#ECC269]">
                Uploaded: {uploadedFileName}
              </p>
            )}
          </div>
        )}

        {/* CSV Variable-Data Merge Panel */}
        {product.supportsCsvMerge && artworkMode === 'designer' && (
          <div className="p-4 rounded-xl bg-[#FAF3E2]/80 dark:bg-[#B47B18]/18 border border-[#E5CF9E] dark:border-[#ECC269]/35 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="eyebrow text-[#855E10] dark:text-[#ECC269]">
                CSV Variable-Data Merge ({product.outputDpi} DPI Batch)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={loadSampleCsvRoster}
                  className="px-2.5 py-1 rounded-lg bg-white dark:bg-[#1B1B19] border border-[#E5CF9E] dark:border-[#ECC269]/35 text-[11px] font-mono-spec text-[#855E10] dark:text-[#ECC269] hover:bg-[#F5F5F3] cursor-pointer"
                >
                  Load 3-Row Sample CSV
                </button>
                <label className="px-2.5 py-1 rounded-lg bg-[#C82D1B] hover:bg-[#A92314] text-white text-[11px] font-mono-spec cursor-pointer whitespace-nowrap transition-colors">
                  Upload .CSV File
                  <input
                    type="file"
                    aria-label="Upload CSV Variable Data"
                    accept=".csv"
                    onChange={handleCsvUpload}
                    className="sr-only"
                  />
                </label>
              </div>
            </div>
            {csvRows.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-spec text-[#855E10] dark:text-[#ECC269] pt-1">
                <span>
                  Loaded {csvRows.length} rows — Quantity auto-synced to {csvRows.length}
                </span>
                <div className="flex gap-1 items-center">
                  <button
                    type="button"
                    onClick={() => setPreviewRowIdx((i) => Math.max(0, i - 1))}
                    className="px-2.5 py-1 border border-[#E5CF9E] dark:border-[#ECC269]/35 rounded bg-white dark:bg-[#1B1B19] cursor-pointer"
                  >
                    Prev
                  </button>
                  <span className="px-2 py-0.5">
                    Row {previewRowIdx + 1}/{csvRows.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPreviewRowIdx((i) => Math.min(csvRows.length - 1, i + 1))}
                    className="px-2.5 py-1 border border-[#E5CF9E] dark:border-[#ECC269]/35 rounded bg-white dark:bg-[#1B1B19] cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* RIGHT: LAYER INSPECTOR + SPEC SUMMARY + CHECKOUT */}
      <div className="lg:col-span-5 min-w-0 space-y-5">
        {artworkMode === 'designer' && selectedEl && (
          <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-5 space-y-3">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div>
                <p className="eyebrow">Selected Layer (Drag or Edit)</p>
                <span className="font-mono-spec text-[10px] text-[#6B6B65] dark:text-[#8B8B83]">
                  Safe ≥ {safeMm}mm · {design.elements.length} layers
                </span>
              </div>
              <button
                type="button"
                disabled={design.elements.length <= 1}
                onClick={() => deleteElement(selectedEl.id)}
                className="px-2.5 py-1 rounded-lg border border-[#F2C2BA] dark:border-[#FF8A78]/35 bg-[#FCECE9] dark:bg-[#D63D29]/20 text-[#9E1F11] dark:text-[#FF8A78] text-[11px] font-mono-spec cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Remove Layer
              </button>
            </div>
            {selectedEl.type === 'text' && (
              <>
                <input
                  type="text"
                  aria-label="Layer Text Content"
                  value={selectedEl.text || ''}
                  onChange={(e) => updateElement(selectedEl.id, { text: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-[#141413] dark:text-[#F4F4F0] text-sm"
                />
                <div className="grid grid-cols-2 gap-2 text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                  <label>
                    Font
                    <select
                      value={selectedEl.fontFamily}
                      onChange={(e) =>
                        updateElement(selectedEl.id, { fontFamily: e.target.value as DesignerFontFamily })
                      }
                      className="mt-1 w-full h-9 px-2 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-[#141413] dark:text-[#F4F4F0]"
                    >
                      <option value="PlusJakartaSans-Bold">Jakarta Bold</option>
                      <option value="PlusJakartaSans-Regular">Jakarta Regular</option>
                      <option value="InstrumentSerif-Italic">Instrument Serif Italic</option>
                      <option value="JetBrainsMono-Regular">JetBrains Mono</option>
                    </select>
                  </label>
                  <label>
                    Colour
                    <input
                      type="color"
                      aria-label="Layer Text Color"
                      value={selectedEl.color || '#141413'}
                      onChange={(e) => updateElement(selectedEl.id, { color: e.target.value })}
                      className="mt-1 w-full h-9 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] cursor-pointer"
                    />
                  </label>
                </div>
                <div className="space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[#4A4A46] dark:text-[#B8B8B0]">Alignment</span>
                      <div className="inline-flex rounded-lg border border-[#141413]/12 dark:border-white/12 overflow-hidden">
                        {(['left', 'center', 'right'] as const).map((al) => (
                          <button
                            key={al}
                            type="button"
                            onClick={() => updateElement(selectedEl.id, { align: al })}
                            className={`px-2.5 h-8 font-mono-spec text-[11px] uppercase cursor-pointer transition-colors ${
                              (selectedEl.align || 'center') === al
                                ? 'bg-[#141413] dark:bg-[#D63D29] text-white'
                                : 'bg-white dark:bg-[#141412] text-[#4A4A46] dark:text-[#B8B8B0]'
                            }`}
                          >
                            {al}
                          </button>
                        ))}
                      </div>
                    </div>
                    <label className="flex items-center gap-1.5 h-8 text-[11px] font-mono-spec text-[#B32515] dark:text-[#FF8A78] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedEl.shrinkToFit ?? true}
                        onChange={(e) =>
                          updateElement(selectedEl.id, { shrinkToFit: e.target.checked })
                        }
                        className="accent-[#C82D1B] dark:accent-[#D63D29]"
                      />
                      Auto-Fit Text
                    </label>
                  </div>

                  <SliderNumberField
                    label="Font Size"
                    unit="pt"
                    ariaLabel="Layer Font Size (pt)"
                    value={selectedEl.fontSizePt ?? 16}
                    min={6}
                    max={120}
                    step={1}
                    onChange={(val) => updateElement(selectedEl.id, { fontSizePt: val })}
                  />
                </div>
              </>
            )}

            {/* Quick Centering Shortcuts */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="eyebrow">Position & Transform</span>
              <div className="flex items-center gap-1.5 font-mono-spec text-[10px]">
                <button
                  type="button"
                  onClick={() =>
                    updateElement(selectedEl.id, { xMm: (trimW - selectedEl.widthMm) / 2 })
                  }
                  className="px-2 py-1 rounded-md border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] hover:border-[#C82D1B] text-[#141413] dark:text-[#F4F4F0] cursor-pointer"
                >
                  Center H
                </button>
                <button
                  type="button"
                  onClick={() =>
                    updateElement(selectedEl.id, { yMm: (trimH - selectedEl.heightMm) / 2 })
                  }
                  className="px-2 py-1 rounded-md border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] hover:border-[#C82D1B] text-[#141413] dark:text-[#F4F4F0] cursor-pointer"
                >
                  Center V
                </button>
              </div>
            </div>

            {/* Interactive Slider + Number Adjustment Pairs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <SliderNumberField
                label="Horizontal X"
                unit="mm"
                ariaLabel="Layer X (mm)"
                value={selectedEl.xMm}
                min={safeMm}
                max={Math.max(safeMm, Math.round(trimW - safeMm - selectedEl.widthMm))}
                step={1}
                onChange={(val) => updateElement(selectedEl.id, { xMm: val })}
              />
              <SliderNumberField
                label="Vertical Y"
                unit="mm"
                ariaLabel="Layer Y (mm)"
                value={selectedEl.yMm}
                min={safeMm}
                max={Math.max(safeMm, Math.round(trimH - safeMm - selectedEl.heightMm))}
                step={1}
                onChange={(val) => updateElement(selectedEl.id, { yMm: val })}
              />
              <SliderNumberField
                label="Box Width"
                unit="mm"
                ariaLabel="Layer Width (mm)"
                value={selectedEl.widthMm}
                min={8}
                max={Math.max(10, Math.round(trimW - safeMm * 2))}
                step={1}
                onChange={(val) => updateElement(selectedEl.id, { widthMm: val })}
              />
              <SliderNumberField
                label="Box Height"
                unit="mm"
                ariaLabel="Layer Height (mm)"
                value={selectedEl.heightMm}
                min={6}
                max={Math.max(8, Math.round(trimH - safeMm * 2))}
                step={1}
                onChange={(val) => updateElement(selectedEl.id, { heightMm: val })}
              />
            </div>

            <SliderNumberField
              label="Rotation"
              unit="°"
              ariaLabel="Layer Rotation"
              value={selectedEl.rotation || 0}
              min={-180}
              max={180}
              step={1}
              actionLabel={selectedEl.rotation !== 0 ? 'Reset 0°' : undefined}
              onAction={() => updateElement(selectedEl.id, { rotation: 0 })}
              onChange={(val) => updateElement(selectedEl.id, { rotation: val })}
            />
          </div>
        )}

        {/* Live Spec & Order Capture Card */}
        <div className="bg-[#181816] dark:bg-[#1B1B19] text-[#F4F4F0] rounded-2xl p-6 border border-[#2C2C28] dark:border-white/12 space-y-4 shadow-xl">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-mono-spec text-[10px] tracking-[0.2em] uppercase text-[#ECC269]">
              Configuration & Order Total
            </p>
            <div className="flex rounded overflow-hidden border border-white/20 text-[10px] font-mono-spec shrink-0">
              {(['landscape', 'portrait'] as const).map((ori) => (
                <button
                  key={ori}
                  type="button"
                  onClick={() => setConfig({ ...config, orientation: ori })}
                  className={`px-2 py-0.5 uppercase cursor-pointer ${
                    config.orientation === ori ? 'bg-[#C82D1B] dark:bg-[#D63D29] text-white' : 'text-[#C8C8C0]'
                  }`}
                >
                  {ori}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <label>
              Width (mm)
              <input
                type="number"
                min={product.minWidthMm}
                max={product.maxWidthMm}
                value={config.widthMm}
                onChange={(e) => setConfig({ ...config, widthMm: Number(e.target.value) })}
                className="mt-1 w-full h-9 px-2.5 rounded bg-[#232320] text-[#F4F4F0] font-mono-spec"
              />
            </label>
            <label>
              Height (mm)
              <input
                type="number"
                min={product.minHeightMm}
                max={product.maxHeightMm}
                value={config.heightMm}
                onChange={(e) => setConfig({ ...config, heightMm: Number(e.target.value) })}
                className="mt-1 w-full h-9 px-2.5 rounded bg-[#232320] text-[#F4F4F0] font-mono-spec"
              />
            </label>
            <label>
              Material
              <select
                value={config.materialId}
                onChange={(e) => setConfig({ ...config, materialId: e.target.value })}
                className="mt-1 w-full h-9 px-2 rounded bg-[#232320] text-[#F4F4F0]"
              >
                {product.materials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Quantity
              <input
                type="number"
                min={1}
                value={config.quantity}
                onChange={(e) =>
                  setConfig({ ...config, quantity: Math.max(1, Number(e.target.value)) })
                }
                className="mt-1 w-full h-9 px-2.5 rounded bg-[#232320] text-[#F4F4F0] font-mono-spec"
              />
            </label>
          </div>

          <div className="border-t border-white/10 pt-4 space-y-1 text-sm tabular-nums">
            <div className="flex justify-between text-[#ECC269]">
              <span>Volume Tier</span>
              <span className="font-mono-spec">{quote.discountLabel}</span>
            </div>
            <div className="flex justify-between text-[#C8C8C0]">
              <span>Subtotal ex. VAT</span>
              <span className="font-mono-spec">{formatInr(quote.subtotalExVat)}</span>
            </div>
            <div className="flex justify-between text-[#C8C8C0]">
              <span>VAT ({Math.round(quote.vatRate * 100)}%)</span>
              <span className="font-mono-spec">{formatInr(quote.vatAmount)}</span>
            </div>
            <div className="flex justify-between text-xl font-bold pt-2">
              <span>Total (inc. VAT)</span>
              <span>{formatInr(quote.totalIncVat)}</span>
            </div>
          </div>

          {errorMsg && (
            <p className="text-xs bg-[#FCECE9] text-[#9E1F11] px-3 py-2 rounded">{errorMsg}</p>
          )}
          {statusMessage && (
            <p className="text-xs bg-[#FAF3E2] text-[#855E10] px-3 py-2 rounded">{statusMessage}</p>
          )}

          <div className="space-y-2 pt-1">
            <button
              type="button"
              disabled={submitting || paymentMode !== 'stripe'}
              onClick={() => handleCheckout(false)}
              className="w-full py-3.5 rounded bg-[#C82D1B] hover:bg-[#A92314] dark:bg-[#D63D29] dark:hover:bg-[#E64E3A] text-white disabled:opacity-50 font-semibold text-sm transition-colors cursor-pointer"
            >
              {submitting
                ? 'Preparing Stripe Checkout...'
                : paymentMode !== 'stripe'
                  ? 'Stripe not configured'
                  : 'Pay with Stripe & Generate Proof v1 →'}
            </button>
            <p className="text-[10.5px] font-mono-spec text-[#A2A29A] text-center">
              {paymentEnvironment === 'stripe_test'
                ? 'Stripe Test Mode · INR Checkout'
                : paymentEnvironment === 'stripe_live'
                  ? 'Stripe Live Mode · INR Checkout'
                  : 'Add STRIPE_SECRET_KEY to enable Stripe Checkout'}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={handleSaveDesign}
                className="py-2 rounded border border-white/20 hover:border-[#ECC269] text-xs font-mono-spec text-[#C8C8C0] cursor-pointer"
              >
                Save Design
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => handleCheckout(true)}
                className="py-2 rounded border border-white/20 hover:border-[#ECC269] text-xs font-mono-spec text-[#C8C8C0] cursor-pointer"
              >
                Save as Quote
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Real-time Proof Modal */}
      {showProofModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 max-w-2xl w-full rounded-2xl p-6 space-y-4">
            <div className="flex justify-between items-center border-b border-[#141413]/10 dark:border-white/10 pb-3">
              <div>
                <p className="eyebrow">Live SVG Proof & Trim Overlay</p>
                <h3 className="font-bold text-lg text-[#141413] dark:text-[#F4F4F0]">
                  Real-Time Proof Preflight
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowProofModal(false)}
                className="text-xs font-mono-spec px-3 py-1 rounded-lg border border-[#141413]/12 dark:border-white/15 text-[#141413] dark:text-[#F4F4F0] cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="bg-[#E6E6E1] dark:bg-[#0D0D0C] border border-[#141413]/10 dark:border-white/10 rounded-xl p-4 flex items-center justify-center max-h-[55vh] overflow-auto">
              <img
                src={`data:image/svg+xml;utf8,${encodeURIComponent(liveProofSvg)}`}
                alt="Live proof preflight SVG"
                className="max-h-[45vh] w-auto shadow-md border border-[#C82D1B]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
              <div className="space-y-0.5">
                <p>
                  Trim {trimW} × {trimH} mm ({config.orientation}) · Bleed {bleedMm} mm · Safe {safeMm} mm
                </p>
                <p>Output: {product.outputDpi} DPI Vector PDF + Print SVG</p>
              </div>
              {csvRows.length > 0 && (
                <div className="flex items-center gap-2 text-[#855E10] dark:text-[#ECC269] bg-[#FAF3E2] dark:bg-[#B47B18]/20 border border-[#E5CF9E] dark:border-[#ECC269]/35 px-2.5 py-1 rounded-lg">
                  <span>
                    CSV Row {previewRowIdx + 1}/{csvRows.length}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPreviewRowIdx((i) => Math.max(0, i - 1))}
                    className="px-1.5 py-0.5 bg-white dark:bg-[#1B1B19] border border-[#E5CF9E] dark:border-[#ECC269]/35 rounded cursor-pointer"
                  >
                    Prev
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewRowIdx((i) => Math.min(csvRows.length - 1, i + 1))}
                    className="px-1.5 py-0.5 bg-white dark:bg-[#1B1B19] border border-[#E5CF9E] dark:border-[#ECC269]/35 rounded cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
