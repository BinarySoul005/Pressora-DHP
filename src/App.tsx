import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion, MotionConfig } from 'motion/react';
import { supabase } from './lib/supabase';
import { setAuthToken, setUnauthorizedHandler } from './lib/apiClient';
import { loadCatalogFromSupabase, syncUserProfile } from './lib/supabaseDb';
import { calculateQuote, formatInr } from './lib/pricing';
import { DivisionBlueprintIcon, PressoraLogo, TopNav } from './components/BrandMark';
import { InstantCalculator } from './components/InstantCalculator';
import { W2PDesigner } from './components/W2PDesigner';
import { AuthView } from './components/AuthView';
import { CustomerDashboard } from './components/CustomerDashboard';
import { AdminConsole } from './components/AdminConsole';
import { HeroPressStage } from './components/HeroPressStage';
import { useToast } from './components/ToastProvider';
import type {
  Division,
  GalleryItem,
  ProductConfiguration,
  ProductSpec,
  TemplateSpec,
  UserProfile,
} from './lib/types';

interface CatalogData {
  divisions: Division[];
  products: ProductSpec[];
  templates: TemplateSpec[];
  gallery: GalleryItem[];
  fromSupabase: boolean;
}

const PRESS_WORKFLOW_STEPS = [
  {
    step: '01',
    title: 'Configure mm Size',
    detail: 'Exact millimeter width, height, stock substrate & volume tier math.',
    dotColor: '#00AEEF',
  },
  {
    step: '02',
    title: 'Safe-Zone Designer',
    detail: 'Edit constrained print zones in-browser with bleed & crop overlays.',
    dotColor: '#EC008C',
  },
  {
    step: '03',
    title: 'Digital Proof Sign-Off',
    detail: 'Pay via VAT invoice & approve your locked digital press proof.',
    dotColor: '#FFF200',
  },
  {
    step: '04',
    title: '300–600 DPI Output',
    detail: 'Automated CSV variable merge & press-ready master ZIP bundle.',
    dotColor: '#C82D1B',
  },
];

export default function App() {
  const { toastSuccess, toastError } = useToast();
  const [route, setRoute] = useState<string>(
    () => `${window.location.pathname}${window.location.search}`
  );
  const [catalog, setCatalog] = useState<CatalogData | null>(null);
  const [user, setUser] = useState<Omit<UserProfile, 'passwordHash'> | null>(null);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  );

  const [quickSlug, setQuickSlug] = useState<string>('');
  const [quickQty, setQuickQty] = useState<number>(250);
  const [heroSpecimenIdx, setHeroSpecimenIdx] = useState<number>(0);

  const toggleTheme = useCallback(() => {
    setIsDark((prev) => {
      const next = !prev;
      if (next) {
        document.documentElement.classList.add('dark');
        try {
          localStorage.setItem('pressora-theme', 'dark');
        } catch {
          // ignore storage unavailability
        }
      } else {
        document.documentElement.classList.remove('dark');
        try {
          localStorage.setItem('pressora-theme', 'light');
        } catch {
          // ignore storage unavailability
        }
      }
      return next;
    });
  }, []);

  const navigate = useCallback((path: string) => {
    window.history.pushState({}, '', path);
    setRoute(path);
    window.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      const current = `${window.location.pathname}${window.location.search}`;
      if (!current.startsWith('/auth')) {
        navigate(`/auth?next=${encodeURIComponent(current)}`);
      }
    });
    return () => setUnauthorizedHandler(null);
  }, [navigate]);

  useEffect(() => {
    const getCurrentRoute = () => {
      if (window.location.pathname === '/admin/xero-connected') {
        window.history.replaceState({}, '', '/admin?xero=connected');
        return '/admin?xero=connected';
      }
      return `${window.location.pathname}${window.location.search}`;
    };
    const onPop = () => setRoute(getCurrentRoute());
    onPop();
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const refreshCatalog = useCallback(async () => {
    try {
      const cat = await loadCatalogFromSupabase();
      setCatalog(cat);
      if (cat?.products?.[0]?.slug) {
        setQuickSlug((prev) => prev || cat.products[0].slug);
      }
    } catch (err) {
      toastError(
        'Failed to load catalog',
        err instanceof Error ? err.message :         'Unable to reach Supabase'
      );
    }
  }, [toastError]);

  useEffect(() => {
    void refreshCatalog();
  }, [refreshCatalog]);

  useEffect(() => {
    const { data: authSubscription } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!session?.user) {
        setAuthToken(null);
        setUser(null);
        setUnverifiedEmail(null);
        setAuthChecked(true);
        return;
      }

      const supabaseUser = session.user;
      if (!supabaseUser.confirmed_at) {
        setAuthToken(null);
        setUser(null);
        setUnverifiedEmail(supabaseUser.email || null);
        setAuthChecked(true);
        return;
      }

      try {
        setAuthToken(session.access_token);
        const profile = await syncUserProfile({
          uid: supabaseUser.id,
          email: supabaseUser.email || '',
          emailVerified: true,
          displayName: String(supabaseUser.user_metadata?.full_name || ''),
        });
        setUser(profile);
        setUnverifiedEmail(null);
      } catch (err) {
        setUser(null);
        toastError(
          'Profile sync failed',
          err instanceof Error ? err.message : 'Could not load user profile'
        );
      } finally {
        setAuthChecked(true);
      }
    });

    return () => authSubscription.subscription.unsubscribe();
  }, [toastError]);

  const handleLogout = async () => {
    try {
      await supabase.auth.signOut();
      setAuthToken(null);
      setUser(null);
      setUnverifiedEmail(null);
      toastSuccess('Signed out');
      navigate('/');
    } catch (err) {
      toastError('Sign out failed', err instanceof Error ? err.message : undefined);
    }
  };

  const quickProduct = useMemo(() => {
    if (!catalog?.products.length) return null;
    return catalog.products.find((p) => p.slug === quickSlug) ?? catalog.products[0];
  }, [catalog, quickSlug]);

  const quickQuote = useMemo(() => {
    if (!quickProduct) return null;
    return calculateQuote(quickProduct, {
      widthMm: quickProduct.defaultWidthMm,
      heightMm: quickProduct.defaultHeightMm,
      orientation:
        quickProduct.defaultWidthMm >= quickProduct.defaultHeightMm ? 'landscape' : 'portrait',
      materialId: quickProduct.materials[0]?.id ?? '',
      quantity: quickQty,
    });
  }, [quickProduct, quickQty]);

  const [pathname, search] = route.split('?');
  const searchParams = new URLSearchParams(search || '');

  const renderMain = () => {
    if (!catalog || !authChecked) {
      return (
        <div className="max-w-6xl mx-auto px-5 py-20 text-sm font-mono-spec text-[#6B6B65] dark:text-[#8B8B83]">
          Loading Pressora Workshop...
        </div>
      );
    }

    if (pathname === '/auth') {
      const next = searchParams.get('next') || '';
      return (
        <AuthView
          nextPath={next}
          unverifiedEmail={unverifiedEmail}
          onAuthSuccess={(loggedInUser, dest) => {
            setUser(loggedInUser);
            setUnverifiedEmail(null);
            navigate(dest);
          }}
        />
      );
    }

    if (pathname === '/dashboard') {
      if (!user) {
        return (
          <AuthView
            nextPath="/dashboard"
            unverifiedEmail={unverifiedEmail}
            onAuthSuccess={(loggedInUser, dest) => {
              setUser(loggedInUser);
              setUnverifiedEmail(null);
              navigate(dest);
            }}
          />
        );
      }
      return (
        <CustomerDashboard
          user={user}
          products={catalog.products}
          onNavigate={navigate}
        />
      );
    }

    if (pathname === '/admin') {
      if (!user) {
        return (
          <AuthView
            nextPath="/admin"
            unverifiedEmail={unverifiedEmail}
            onAuthSuccess={(loggedInUser, dest) => {
              setUser(loggedInUser);
              setUnverifiedEmail(null);
              navigate(dest);
            }}
          />
        );
      }
      if (user.role !== 'admin') {
        return (
          <div className="max-w-xl mx-auto px-5 py-16">
            <div className="bg-white dark:bg-[#1B1B19] border border-[#F2C2BA] dark:border-[#FF8A78]/35 rounded-2xl p-6 space-y-3">
              <p className="eyebrow text-[#9E1F11] dark:text-[#FF8A78]">Access Restricted</p>
              <h1 className="text-xl font-bold text-[#141413] dark:text-[#F4F4F0]">
                Production Console is limited to the authorized studio administrator.
              </h1>
              <button
                type="button"
                onClick={() => navigate('/dashboard')}
                className="px-4 py-2 rounded-xl bg-[#C82D1B] hover:bg-[#A92314] text-white text-xs font-semibold cursor-pointer"
              >
                Return to Customer Dashboard
              </button>
            </div>
          </div>
        );
      }
      return (
        <AdminConsole
          adminUser={user}
          catalog={catalog}
          onCatalogChange={refreshCatalog}
        />
      );
    }

    if (pathname.startsWith('/configure/')) {
      const divisionSlug = pathname.replace('/configure/', '').split('/')[0];
      const division =
        catalog.divisions.find((d) => d.slug === divisionSlug) ?? catalog.divisions[0];
      const divisionProducts = catalog.products.filter((p) => p.divisionSlug === division.slug);
      const productSlug = searchParams.get('product');
      const product =
        catalog.products.find((p) => p.slug === productSlug) ??
        divisionProducts[0] ??
        catalog.products[0];
      const productTemplates = catalog.templates.filter((t) => t.productId === product.id);
      const template = productTemplates[0] ?? catalog.templates[0];

      const widthMm = Number(searchParams.get('w')) || product.defaultWidthMm;
      const heightMm = Number(searchParams.get('h')) || product.defaultHeightMm;
      const quantity = Number(searchParams.get('qty')) || 100;
      const materialId = searchParams.get('mat') || product.materials[0]?.id || '';
      const savedDesignId = searchParams.get('designId');

      const initialConfig: ProductConfiguration = {
        widthMm,
        heightMm,
        orientation: widthMm >= heightMm ? 'landscape' : 'portrait',
        materialId,
        quantity,
      };

      return (
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-6">
          <div className="border-b border-[#141413]/10 dark:border-white/10 pb-4 flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="eyebrow">§ 06 · {division.name}</p>
              <h1 className="text-3xl font-bold tracking-tight mt-1 text-[#141413] dark:text-[#F4F4F0]">
                Configure & design{' '}
                <span className="font-serif-accent font-normal text-[#C82D1B] dark:text-[#FF6E59]">
                  {product.name}
                </span>
              </h1>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {catalog.divisions.map((div) => (
                <button
                  key={div.id}
                  type="button"
                  onClick={() => navigate(`/configure/${div.slug}`)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono-spec border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    div.slug === division.slug
                      ? 'bg-[#141413] dark:bg-[#D63D29] text-white border-[#141413] dark:border-[#D63D29]'
                      : 'bg-white dark:bg-[#1B1B19] border-[#141413]/12 dark:border-white/12 text-[#4A4A46] dark:text-[#B8B8B0] hover:border-[#C82D1B] dark:hover:border-[#FF6E59]'
                  }`}
                >
                  {div.name}
                </button>
              ))}
            </div>
          </div>

          {divisionProducts.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-[#1B1B19] border border-[#141413]/10 dark:border-white/10 rounded-xl px-4 py-2.5">
              <span className="eyebrow mr-1">Products in division:</span>
              {divisionProducts.map((dp) => (
                <button
                  key={dp.id}
                  type="button"
                  onClick={() => navigate(`/configure/${division.slug}?product=${dp.slug}`)}
                  className={`px-3 py-1 rounded-lg text-xs font-mono-spec border whitespace-nowrap shrink-0 cursor-pointer ${
                    dp.id === product.id
                      ? 'bg-[#C82D1B] dark:bg-[#D63D29] text-white border-[#C82D1B] dark:border-[#D63D29]'
                      : 'bg-[#F5F5F3] dark:bg-[#141412] border-[#141413]/12 dark:border-white/12 text-[#4A4A46] dark:text-[#B8B8B0] hover:border-[#C82D1B]'
                  }`}
                >
                  {dp.name}
                </button>
              ))}
            </div>
          )}

          <W2PDesigner
            key={product.id}
            product={product}
            initialDesign={template.canvasSpec}
            templates={productTemplates}
            initialConfig={initialConfig}
            initialSavedDesignId={savedDesignId}
            user={user}
            onNavigate={navigate}
          />
        </div>
      );
    }

    // PRESSORA EDITORIAL PRESSROOM LANDING PAGE
    return (
      <>
        {/* HERO WITH INTERACTIVE PREPRESS LIGHTBOX & 6-DIVISION SPECIMEN STAGE */}
        <section className="relative overflow-hidden bg-[#F5F5F3] dark:bg-[#111110] transition-colors">
          <div
            aria-hidden="true"
            className="hidden lg:block absolute top-0 right-0 w-[680px] h-[560px] bg-[radial-gradient(circle_at_center,rgba(200,45,27,0.06),transparent_70%)] dark:bg-[radial-gradient(circle_at_center,rgba(214,61,41,0.12),transparent_70%)] pointer-events-none"
          />

          <div className="max-w-6xl mx-auto px-5 py-10 sm:py-12 lg:py-14 relative z-10">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
              <div className="lg:col-span-5 min-w-0 flex flex-col justify-center space-y-6">
                <motion.div
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.4 }}
                  className="flex flex-wrap items-center gap-2.5 min-w-0"
                >
                  <span className="flex items-center gap-1 shrink-0" aria-hidden="true">
                    <span className="w-1.5 h-3 bg-[#00AEEF]" />
                    <span className="w-1.5 h-3 bg-[#EC008C]" />
                    <span className="w-1.5 h-3 bg-[#FFF200]" />
                    <span className="w-1.5 h-3 bg-[#141413] dark:bg-[#F4F4F0]" />
                  </span>
                  <span className="font-mono-spec text-[10px] tracking-[0.14em] sm:tracking-[0.22em] uppercase text-[#4A4A46] dark:text-[#ECC269] min-w-0">
                    Pressora Print Studio · India · Instant ₹ VAT
                  </span>
                </motion.div>

                <motion.h1
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
                  className="text-4xl sm:text-5xl lg:text-[3.55rem] font-extrabold tracking-[-0.035em] leading-[0.98] uppercase text-[#141413] dark:text-[#F4F4F0]"
                >
                  No more{' '}
                  <span className="block text-[#C82D1B] dark:text-[#FF6E59]">quote delays.</span>
                </motion.h1>

                <motion.p
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45, delay: 0.1 }}
                  className="text-[15px] sm:text-base text-[#4A4A46] dark:text-[#B8B8B0] max-w-lg leading-[1.65]"
                >
                  Live millimeter pricing across labels, race bibs, MTB boards, stamps, trophies &
                  laser-cut fabrication — configured in browser and{' '}
                  <span className="font-serif-accent text-xl text-[#B32515] dark:text-[#ECC269]">
                    printed right, first time.
                  </span>
                </motion.p>

                {quickProduct && quickQuote && (
                  <motion.div
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.45, delay: 0.15 }}
                    className="bg-white/95 dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3.5 max-w-lg"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <label className="sm:col-span-8 block">
                        <span className="sr-only">Choose Print Product</span>
                        <select
                          aria-label="Hero Print Product"
                          value={quickProduct.slug}
                          onChange={(e) => setQuickSlug(e.target.value)}
                          className="w-full h-11 px-3.5 rounded-xl border border-[#141413]/12 dark:border-white/12 bg-[#F5F5F3] dark:bg-[#141412] text-xs sm:text-[13px] font-medium text-[#141413] dark:text-[#F4F4F0] focus:outline-none focus:border-[#C82D1B]"
                        >
                          {catalog.products.map((p) => (
                            <option key={p.id} value={p.slug}>
                              {p.name} ({p.defaultWidthMm}×{p.defaultHeightMm}mm)
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="sm:col-span-4 block">
                        <span className="sr-only">Choose Quantity</span>
                        <select
                          aria-label="Hero Run Quantity"
                          value={quickQty}
                          onChange={(e) => setQuickQty(Number(e.target.value))}
                          className="w-full h-11 px-3 rounded-xl border border-[#141413]/12 dark:border-white/12 bg-[#F5F5F3] dark:bg-[#141412] font-mono-spec text-xs font-medium text-[#141413] dark:text-[#F4F4F0] focus:outline-none focus:border-[#C82D1B]"
                        >
                          {[50, 100, 250, 500, 1000].map((qty) => (
                            <option key={qty} value={qty}>
                              {qty} pcs
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                      <motion.button
                        type="button"
                        whileHover={{ y: -1 }}
                        whileTap={{ scale: 0.99 }}
                        onClick={() =>
                          navigate(
                            `/configure/${quickProduct.divisionSlug}?product=${quickProduct.slug}&w=${quickQuote.effectiveWidthMm}&h=${quickQuote.effectiveHeightMm}&qty=${quickQty}&mat=${quickProduct.materials[0]?.id || ''}`
                          )
                        }
                        className="flex-1 py-3 px-4 sm:px-5 rounded-xl bg-[#C82D1B] hover:bg-[#A92314] dark:bg-[#D63D29] dark:hover:bg-[#E64E3A] text-white text-xs sm:text-[13px] font-semibold transition-colors sm:whitespace-nowrap text-center cursor-pointer"
                      >
                        Configure & Proof ({formatInr(quickQuote.totalIncVat)}) →
                      </motion.button>
                      <button
                        type="button"
                        onClick={() =>
                          document
                            .getElementById('calculator')
                            ?.scrollIntoView({ behavior: 'smooth' })
                        }
                        className="py-3 px-4 rounded-xl border border-[#141413]/14 dark:border-white/15 bg-[#F5F5F3] dark:bg-[#141412] hover:border-[#C82D1B] dark:hover:border-[#FF6E59] text-[#141413] dark:text-[#F4F4F0] text-xs font-medium transition-colors whitespace-nowrap cursor-pointer"
                      >
                        Full Calculator ↓
                      </button>
                    </div>

                    <p className="font-mono-spec text-[10.5px] text-[#6B6B65] dark:text-[#8B8B83] tabular-nums">
                      Inc. 18% VAT · {quickProduct.outputDpi} DPI press output ·{' '}
                      {quickQuote.discountLabel}
                    </p>
                  </motion.div>
                )}
              </div>

              <div className="lg:col-span-7 min-w-0 flex">
                <HeroPressStage
                  gallery={catalog.gallery}
                  activeIndex={heroSpecimenIdx}
                  onSelectIndex={setHeroSpecimenIdx}
                  onConfigure={(slug) => navigate(`/configure/${slug}`)}
                />
              </div>
            </div>
          </div>
        </section>

        {/* 4-COLUMN KPI STRIP */}
        <section className="border-y border-[#141413]/10 dark:border-white/10 bg-white/80 dark:bg-[#1B1B19]/75 transition-colors">
          <div className="max-w-6xl mx-auto px-5 grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-[#141413]/10 dark:divide-white/10 tabular-nums">
            <div className="py-4 sm:py-5 pr-3 sm:px-5 pl-0">
              <div className="text-xl sm:text-[1.85rem] font-extrabold tracking-tight text-[#141413] dark:text-[#F4F4F0]">
                6
              </div>
              <div className="font-mono-spec text-[9.5px] sm:text-[10px] tracking-[0.12em] sm:tracking-[0.2em] uppercase text-[#6B6B65] dark:text-[#8B8B83] mt-1">
                Specialist Divisions
              </div>
            </div>
            <div className="py-4 sm:py-5 pl-4 pr-0 sm:px-5">
              <div className="text-xl sm:text-[1.85rem] font-extrabold tracking-tight text-[#141413] dark:text-[#F4F4F0]">
                300–600
              </div>
              <div className="font-mono-spec text-[9.5px] sm:text-[10px] tracking-[0.12em] sm:tracking-[0.2em] uppercase text-[#6B6B65] dark:text-[#8B8B83] mt-1">
                Press DPI Output
              </div>
            </div>
            <div className="py-4 sm:py-5 pr-3 pl-0 sm:px-5">
              <div className="text-xl sm:text-[1.85rem] font-extrabold tracking-tight text-[#141413] dark:text-[#F4F4F0]">
                ₹ + 18% VAT
              </div>
              <div className="font-mono-spec text-[9.5px] sm:text-[10px] tracking-[0.12em] sm:tracking-[0.2em] uppercase text-[#6B6B65] dark:text-[#8B8B83] mt-1">
                Instant Indian Math
              </div>
            </div>
            <div className="py-4 sm:py-5 pl-4 pr-0 sm:px-5 lg:pr-0">
              <div className="text-xl sm:text-[1.85rem] font-extrabold tracking-tight text-[#141413] dark:text-[#F4F4F0]">
                1-Click
              </div>
              <div className="font-mono-spec text-[9.5px] sm:text-[10px] tracking-[0.12em] sm:tracking-[0.2em] uppercase text-[#6B6B65] dark:text-[#8B8B83] mt-1">
                Proof-Gated Reorder
              </div>
            </div>
          </div>
        </section>

        {/* § 01 — PRINT DIVISIONS */}
        <section id="divisions" className="scroll-mt-24 max-w-6xl mx-auto px-5 py-16 lg:py-20 w-full">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-4 min-w-0 lg:sticky lg:top-24 space-y-4">
              <p className="eyebrow">§ 01 · Product Hub · Zero SKU Bloat</p>
              <h2 className="text-3xl sm:text-[2.35rem] font-extrabold tracking-[-0.03em] leading-[1.05] text-[#141413] dark:text-[#F4F4F0]">
                Built the way{' '}
                <span className="font-serif-accent font-normal text-[#C82D1B] dark:text-[#FF6E59] text-[2.6rem] sm:text-[2.75rem]">
                  modern
                </span>{' '}
                print runs work.
              </h2>
              <p className="text-sm text-[#4A4A46] dark:text-[#B8B8B0] leading-relaxed">
                Six specialist production lines unified in one browser workspace—configure exact
                millimeter dimensions, enforce safe-zone artwork bounds, and download press-ready
                files after proof approval.
              </p>
              <div className="pt-2 flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    document.getElementById('calculator')?.scrollIntoView({ behavior: 'smooth' })
                  }
                  className="px-4 py-2.5 rounded-full bg-[#C82D1B] hover:bg-[#A92314] dark:bg-[#D63D29] dark:hover:bg-[#E64E3A] text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  Estimate Quote →
                </button>
                <button
                  type="button"
                  onClick={() =>
                    document.getElementById('gallery')?.scrollIntoView({ behavior: 'smooth' })
                  }
                  className="px-4 py-2.5 rounded-full border border-[#141413]/15 dark:border-white/15 bg-white dark:bg-[#1B1B19] hover:border-[#C82D1B] dark:hover:border-[#FF6E59] text-[#141413] dark:text-[#F4F4F0] text-xs font-medium transition-colors cursor-pointer"
                >
                  View Output ↓
                </button>
              </div>
            </div>

            <div className="lg:col-span-8 min-w-0 grid grid-cols-1 sm:grid-cols-2 gap-5">
              {catalog.divisions.map((div, idx) => (
                <motion.button
                  key={div.id}
                  type="button"
                  initial={{ opacity: 0, y: 14 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true, amount: 0.05 }}
                  transition={{ duration: 0.35, delay: idx * 0.03, ease: [0.22, 1, 0.36, 1] }}
                  whileHover={{ y: -4 }}
                  whileTap={{ scale: 0.99 }}
                  onClick={() => navigate(`/configure/${div.slug}`)}
                  className="group relative min-w-0 w-full text-left bg-white dark:bg-[#1B1B19] border border-[#141413]/10 dark:border-white/12 hover:border-[#C82D1B] dark:hover:border-[#FF6E59] hover:shadow-lg rounded-2xl p-6 flex flex-col justify-between transition-all cursor-pointer"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <span className="font-mono-spec text-[10px] font-medium tracking-[0.16em] text-[#855E10] dark:text-[#ECC269]">
                          0{idx + 1}
                        </span>
                        <div className="text-[10px] font-mono-spec tracking-[0.16em] text-[#6B6B65] dark:text-[#8B8B83] mt-0.5">
                          {div.specDefaults.dpi} DPI · {div.specDefaults.bleedMm}MM BLEED
                        </div>
                      </div>
                      <DivisionBlueprintIcon
                        slug={div.slug}
                        className="w-7 h-7 text-[#C82D1B] dark:text-[#FF6E59] group-hover:text-[#9E1F11] dark:group-hover:text-[#FF9E8F] group-hover:scale-110 transition-all shrink-0"
                      />
                    </div>
                    <h3 className="text-lg font-bold tracking-[-0.015em] mt-4 text-[#141413] dark:text-[#F4F4F0] group-hover:text-[#B32515] dark:group-hover:text-[#FF8A78] transition-colors">
                      {div.name}
                    </h3>
                    <p className="text-[13px] text-[#4A4A46] dark:text-[#B8B8B0] mt-1.5 leading-relaxed">
                      {div.tagline}
                    </p>
                  </div>

                  <div className="mt-6 pt-3.5 border-t border-[#141413]/8 dark:border-white/10 flex items-center justify-between font-mono-spec text-[10px] tracking-[0.18em] uppercase text-[#855E10] dark:text-[#ECC269]">
                    <span>Configure Custom Size</span>
                    <span className="inline-block group-hover:translate-x-1 transition-transform">
                      →
                    </span>
                  </div>
                </motion.button>
              ))}
            </div>
          </div>
        </section>

        {/* PRESSROOM 4-STEP WORKFLOW STRIP */}
        <section className="border-y border-[#141413]/10 dark:border-white/10 bg-[#EAEAE6]/65 dark:bg-[#161614] py-10 transition-colors">
          <div className="max-w-6xl mx-auto px-5">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-6">
              <p className="eyebrow">Pressroom Pipeline · Bleed to Dispatch</p>
              <span className="font-mono-spec text-[10px] tracking-[0.18em] uppercase text-[#B32515] dark:text-[#FF8A78]">
                CMYK Verified · VAT Invoiced
              </span>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {PRESS_WORKFLOW_STEPS.map((w) => (
                <div
                  key={w.step}
                  className="bg-white dark:bg-[#1B1B19] border border-[#141413]/8 dark:border-white/12 rounded-2xl p-4 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono-spec text-[11px] font-semibold text-[#141413] dark:text-[#F4F4F0]">
                      {w.step}
                    </span>
                    <span
                      style={{ backgroundColor: w.dotColor }}
                      className="w-2.5 h-2.5 rounded-full border border-[#141413]/15 dark:border-white/25"
                      aria-hidden="true"
                    />
                  </div>
                  <h3 className="text-sm font-bold text-[#141413] dark:text-[#F4F4F0]">{w.title}</h3>
                  <p className="text-xs text-[#4A4A46] dark:text-[#B8B8B0] leading-relaxed">
                    {w.detail}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* § 02 — LIVE INSTANT PRICE CALCULATOR */}
        <section id="calculator" className="scroll-mt-24 max-w-6xl mx-auto px-5 py-16 w-full">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.05 }}
            transition={{ duration: 0.4 }}
            className="border-b border-[#141413]/10 dark:border-white/10 pb-4 mb-8 flex items-end justify-between gap-4"
          >
            <div>
              <p className="eyebrow">§ 02 · Zero Quote Delays · Transparent Math</p>
              <h2 className="text-3xl sm:text-[2.2rem] font-extrabold tracking-[-0.025em] mt-1.5 text-[#141413] dark:text-[#F4F4F0]">
                Instant{' '}
                <span className="font-serif-accent font-normal text-[#C82D1B] dark:text-[#FF6E59]">
                  calculator.
                </span>
              </h2>
            </div>
            <span className="section-numeral text-5xl sm:text-6xl" aria-hidden="true">
              02
            </span>
          </motion.div>
          <InstantCalculator products={catalog.products} onStartDesign={navigate} />
        </section>

        {/* § 03 — LIVE WORK GALLERY */}
        <section id="gallery" className="scroll-mt-24 max-w-6xl mx-auto px-5 pb-20 pt-6 w-full">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.05 }}
            transition={{ duration: 0.4 }}
            className="border-b border-[#141413]/10 dark:border-white/10 pb-4 mb-8 flex items-end justify-between gap-4"
          >
            <div>
              <p className="eyebrow">§ 03 · Workshop Archive · Real Print Output</p>
              <h2 className="text-3xl sm:text-[2.2rem] font-extrabold tracking-[-0.025em] mt-1.5 text-[#141413] dark:text-[#F4F4F0]">
                Live work{' '}
                <span className="font-serif-accent font-normal text-[#C82D1B] dark:text-[#FF6E59]">
                  gallery.
                </span>
              </h2>
            </div>
            <span className="section-numeral text-5xl sm:text-6xl" aria-hidden="true">
              03
            </span>
          </motion.div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {catalog.gallery.map((item, idx) => (
              <motion.button
                key={item.id}
                type="button"
                aria-label={`Configure ${item.title} (${item.divisionName})`}
                initial={{ opacity: 0, y: 14 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.05 }}
                transition={{ duration: 0.35, delay: idx * 0.03, ease: [0.22, 1, 0.36, 1] }}
                whileHover={{ y: -4 }}
                whileTap={{ scale: 0.99 }}
                onClick={() => navigate(`/configure/${item.divisionSlug}`)}
                className="group min-w-0 w-full text-left bg-white dark:bg-[#1B1B19] border border-[#141413]/10 dark:border-white/12 hover:border-[#C82D1B] dark:hover:border-[#FF6E59] hover:shadow-lg transition-all rounded-2xl overflow-hidden flex flex-col cursor-pointer"
              >
                <div className="aspect-[4/3] bg-[#EAEAE6] dark:bg-[#232320] overflow-hidden border-b border-[#141413]/8 dark:border-white/10 w-full relative">
                  <img
                    src={item.imageUrl}
                    alt={`${item.title} — ${item.divisionName}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-500 ease-out"
                  />
                </div>
                <div className="p-5 flex-1 w-full flex flex-col justify-between gap-3">
                  <div>
                    <div className="text-[10px] font-mono-spec uppercase tracking-[0.18em] text-[#6B6B65] dark:text-[#8B8B83]">
                      {item.divisionName} · {item.clientLabel}
                    </div>
                    <h3 className="font-bold tracking-[-0.015em] text-[15px] mt-1 text-[#141413] dark:text-[#F4F4F0] group-hover:text-[#B32515] dark:group-hover:text-[#FF8A78] transition-colors">
                      {item.title}
                    </h3>
                    <p className="font-mono-spec text-xs text-[#4A4A46] dark:text-[#B8B8B0] mt-1.5 tabular-nums">
                      {item.specsSummary}
                    </p>
                  </div>
                  <div className="pt-3 border-t border-[#141413]/8 dark:border-white/10 flex items-center justify-between font-mono-spec text-[10px] uppercase tracking-[0.18em] text-[#9E1F11] dark:text-[#FF8A78]">
                    <span className="text-[#6B6B65] dark:text-[#8B8B83] group-hover:text-[#9E1F11] dark:group-hover:text-[#FF8A78] transition-colors">
                      Open division spec
                    </span>
                    <span className="inline-block group-hover:translate-x-1 transition-transform">
                      →
                    </span>
                  </div>
                </div>
              </motion.button>
            ))}
          </div>
        </section>
      </>
    );
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-[#F5F5F3] dark:bg-[#111110] text-[#141413] dark:text-[#F4F4F0] transition-colors">
        <TopNav
          user={user}
          currentPath={pathname}
          isDark={isDark}
          onToggleTheme={toggleTheme}
          onNavigate={navigate}
          onLogout={handleLogout}
        />
        <main className="flex-1">
          <motion.div
            key={pathname}
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
          >
            {renderMain()}
          </motion.div>
        </main>
        <footer className="mt-auto bg-[#141413] dark:bg-[#0B0B0A] text-[#A2A29A] border-t border-[#2C2C29] dark:border-white/10">
          <div className="max-w-6xl mx-auto px-5 py-10 space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 border-b border-white/10 pb-6">
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  navigate('/');
                }}
                className="inline-flex items-center w-fit"
                aria-label="Pressora Home"
              >
                <PressoraLogo invert />
              </a>
              <div className="flex flex-wrap gap-x-6 gap-y-2 text-xs text-[#D6D6D0]">
                {(catalog?.divisions || []).map((div) => (
                  <a
                    key={div.id}
                    href={`/configure/${div.slug}`}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(`/configure/${div.slug}`);
                    }}
                    className="hover:text-white transition-colors"
                  >
                    {div.name}
                  </a>
                ))}
              </div>
            </div>
            <div className="flex flex-col sm:flex-row justify-between items-center gap-4 text-[10px] font-mono-spec tracking-[0.2em] uppercase">
              <span>© 2026 Pressora Print Studio</span>
              <span>300–600 DPI · INR ₹ · 18% VAT Compliant</span>
              <span className="text-[#ECC269]">Built for Production Print</span>
            </div>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
