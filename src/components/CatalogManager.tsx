import React, { useState } from 'react';
import {
  createProductInSupabase,
  createTemplateInSupabase,
  deleteTemplateInSupabase,
  updateProductInSupabase,
  updateTemplateInSupabase,
} from '../lib/supabaseDb';
import { formatInr } from '../lib/pricing';
import { buildDefaultTemplateForProduct } from '../lib/catalogUtils';
import { useToast } from './ToastProvider';
import type {
  DesignDocument,
  DesignerElement,
  DesignerFontFamily,
  Division,
  MaterialOption,
  ProductSpec,
  SizePreset,
  TemplateSpec,
} from '../lib/types';

interface CatalogManagerProps {
  adminUid: string;
  divisions: Division[];
  products: ProductSpec[];
  templates: TemplateSpec[];
  onChanged: (bannerMessage: string) => Promise<void>;
}

const FONT_OPTIONS: { value: DesignerFontFamily; label: string }[] = [
  { value: 'PlusJakartaSans-Bold', label: 'Plus Jakarta Bold' },
  { value: 'PlusJakartaSans-Regular', label: 'Plus Jakarta Regular' },
  { value: 'InstrumentSerif-Italic', label: 'Instrument Serif Italic' },
  { value: 'JetBrainsMono-Regular', label: 'JetBrains Mono' },
];

const BG_SWATCHES = ['#FFFFFF', '#F5F5F3', '#141413', '#232320', '#FCECE9', '#FAF3E2'];

export function CatalogManager({
  adminUid,
  divisions,
  products,
  templates,
  onChanged,
}: CatalogManagerProps) {
  const { toastSuccess, toastError } = useToast();
  const [section, setSection] = useState<'products' | 'templates'>('products');

  // Product modal state (editing or creating)
  const [editingProductId, setEditingProductId] = useState<string | 'NEW' | null>(null);
  const [prodDivisionId, setProdDivisionId] = useState(divisions[0]?.id ?? '');
  const [prodName, setProdName] = useState('');
  const [prodDesc, setProdDesc] = useState('');
  const [minW, setMinW] = useState(25);
  const [maxW, setMaxW] = useState(400);
  const [minH, setMinH] = useState(25);
  const [maxH, setMaxH] = useState(300);
  const [defW, setDefW] = useState(90);
  const [defH, setDefH] = useState(55);
  const [bleedMm, setBleedMm] = useState(3);
  const [safeMarginMm, setSafeMarginMm] = useState(4);
  const [outputDpi, setOutputDpi] = useState(300);
  const [supportsCsvMerge, setSupportsCsvMerge] = useState(false);
  const [baseSetupFee, setBaseSetupFee] = useState(750);
  const [ratePerCm2, setRatePerCm2] = useState(0.8);
  const [minUnitPrice, setMinUnitPrice] = useState(35);
  const [materials, setMaterials] = useState<MaterialOption[]>([]);
  const [sizePresets, setSizePresets] = useState<SizePreset[]>([]);
  const [prodError, setProdError] = useState<string | null>(null);
  const [prodSaving, setProdSaving] = useState(false);

  // Template modal state
  const [editingTemplateId, setEditingTemplateId] = useState<string | 'NEW' | null>(null);
  const [tplProductId, setTplProductId] = useState(products[0]?.id ?? '');
  const [tplName, setTplName] = useState('');
  const [tplCategory, setTplCategory] = useState('Custom');
  const [tplBg, setTplBg] = useState('#FFFFFF');
  const [tplElements, setTplElements] = useState<DesignerElement[]>([]);
  const [tplError, setTplError] = useState<string | null>(null);
  const [tplSaving, setTplSaving] = useState(false);

  const openEditProduct = (p: ProductSpec) => {
    setEditingProductId(p.id);
    setProdDivisionId(p.divisionId);
    setProdName(p.name);
    setProdDesc(p.description);
    setMinW(p.minWidthMm);
    setMaxW(p.maxWidthMm);
    setMinH(p.minHeightMm);
    setMaxH(p.maxHeightMm);
    setDefW(p.defaultWidthMm);
    setDefH(p.defaultHeightMm);
    setBleedMm(p.bleedMm);
    setSafeMarginMm(p.safeMarginMm);
    setOutputDpi(p.outputDpi);
    setSupportsCsvMerge(p.supportsCsvMerge);
    setBaseSetupFee(p.baseSetupFee);
    setRatePerCm2(p.ratePerCm2);
    setMinUnitPrice(p.minUnitPrice);
    setMaterials(p.materials.map((m) => ({ ...m })));
    setSizePresets(p.sizePresets.map((s) => ({ ...s })));
    setProdError(null);
  };

  const openNewProduct = () => {
    setEditingProductId('NEW');
    setProdDivisionId(divisions[0]?.id ?? '');
    setProdName('');
    setProdDesc('');
    setMinW(30);
    setMaxW(350);
    setMinH(30);
    setMaxH(250);
    setDefW(120);
    setDefH(80);
    setBleedMm(3);
    setSafeMarginMm(5);
    setOutputDpi(300);
    setSupportsCsvMerge(false);
    setBaseSetupFee(750);
    setRatePerCm2(0.8);
    setMinUnitPrice(35);
    setMaterials([
      { id: 'std-stock', label: 'Standard Workshop Stock', multiplier: 1.0, finishNote: 'Production finish' },
    ]);
    setSizePresets([{ label: '120 x 80 mm', widthMm: 120, heightMm: 80 }]);
    setProdError(null);
  };

  const saveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setProdError(null);
    setProdSaving(true);
    try {
      const payload = {
        divisionId: prodDivisionId,
        name: prodName,
        description: prodDesc,
        minWidthMm: minW,
        maxWidthMm: maxW,
        minHeightMm: minH,
        maxHeightMm: maxH,
        defaultWidthMm: defW,
        defaultHeightMm: defH,
        bleedMm,
        safeMarginMm,
        outputDpi,
        supportsCsvMerge,
        baseSetupFee,
        ratePerCm2,
        minUnitPrice,
        materials,
        sizePresets,
      };

      const isNew = editingProductId === 'NEW';
      let msg = '';
      if (isNew) {
        const created = await createProductInSupabase({
          adminUid,
          divisionId: prodDivisionId,
          divisions,
          existingProducts: products,
          payload,
        });
        msg = `Created product "${created.product.name}" with default template.`;
      } else {
        const target = products.find((p) => p.id === editingProductId);
        if (!target) throw new Error('Product record not found.');
        const updated = await updateProductInSupabase({
          adminUid,
          product: target,
          payload,
        });
        msg = `Updated specification & pricing rules for "${updated.name}".`;
      }

      setEditingProductId(null);
      toastSuccess('Saved', msg);
      await onChanged(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save product spec';
      setProdError(msg);
      toastError('Failed to save', msg);
    } finally {
      setProdSaving(false);
    }
  };

  const openEditTemplate = (tpl: TemplateSpec) => {
    setEditingTemplateId(tpl.id);
    setTplProductId(tpl.productId);
    setTplName(tpl.name);
    setTplCategory(tpl.category);
    setTplBg(tpl.canvasSpec.backgroundColor);
    setTplElements(tpl.canvasSpec.elements.map((el) => ({ ...el })));
    setTplError(null);
  };

  const openNewTemplate = () => {
    const baseProd = products[0];
    if (!baseProd) return;
    const starter = buildDefaultTemplateForProduct(baseProd);
    setEditingTemplateId('NEW');
    setTplProductId(baseProd.id);
    setTplName('');
    setTplCategory('Custom');
    setTplBg(starter.canvasSpec.backgroundColor);
    setTplElements(starter.canvasSpec.elements.map((el) => ({ ...el })));
    setTplError(null);
  };

  const updateTemplateElement = (idx: number, patch: Partial<DesignerElement>) => {
    setTplElements((prev) => prev.map((el, i) => (i === idx ? { ...el, ...patch } : el)));
  };

  const saveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setTplError(null);
    setTplSaving(true);
    try {
      const isNew = editingTemplateId === 'NEW';
      const canvasSpec: DesignDocument = {
        backgroundColor: tplBg,
        elements: tplElements,
      };
      let msg = '';
      if (isNew) {
        const linked = products.find((p) => p.id === tplProductId) ?? products[0];
        if (!linked) throw new Error('Select a linked product first.');
        const created = await createTemplateInSupabase({
          adminUid,
          product: linked,
          name: tplName,
          category: tplCategory,
          canvasSpec,
        });
        msg = `Added template "${created.name}".`;
      } else {
        const existingTpl = templates.find((t) => t.id === editingTemplateId);
        if (!existingTpl) throw new Error('Template record not found.');
        const updated = await updateTemplateInSupabase({
          adminUid,
          template: existingTpl,
          name: tplName,
          category: tplCategory,
          productId: tplProductId,
          canvasSpec,
        });
        msg = `Updated template "${updated.name}".`;
      }

      setEditingTemplateId(null);
      toastSuccess('Saved', msg);
      await onChanged(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save template';
      setTplError(msg);
      toastError('Failed to save', msg);
    } finally {
      setTplSaving(false);
    }
  };

  const deleteTemplate = async (tpl: TemplateSpec) => {
    const countForProduct = templates.filter((t) => t.productId === tpl.productId).length;
    if (countForProduct <= 1) {
      toastError('Cannot delete template', 'Each product must keep at least one template.');
      return;
    }
    try {
      await deleteTemplateInSupabase(adminUid, tpl.id);
      const msg = `Deleted template "${tpl.name}".`;
      toastSuccess('Deleted', msg);
      await onChanged(msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cannot delete template';
      setTplError(msg);
      toastError('Failed to delete', msg);
    }
  };

  const linkedProduct = products.find((p) => p.id === tplProductId) ?? products[0];

  return (
    <div className="space-y-5">
      {/* Sub-view Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setSection('products')}
            className={`px-3 py-1.5 rounded-lg text-xs font-mono-spec uppercase cursor-pointer ${
              section === 'products' ? 'bg-[#C82D1B] dark:bg-[#D63D29] text-white' : 'bg-white dark:bg-[#141412] border border-[#141413]/12 dark:border-white/12 text-[#141413] dark:text-[#F4F4F0]'
            }`}
          >
            Print Products & Rules ({products.length})
          </button>
          <button
            type="button"
            onClick={() => setSection('templates')}
            className={`px-3 py-1.5 rounded-lg text-xs font-mono-spec uppercase cursor-pointer ${
              section === 'templates' ? 'bg-[#C82D1B] dark:bg-[#D63D29] text-white' : 'bg-white dark:bg-[#141412] border border-[#141413]/12 dark:border-white/12 text-[#141413] dark:text-[#F4F4F0]'
            }`}
          >
            Templates & Presets ({templates.length})
          </button>
        </div>
        {section === 'products' ? (
          <button
            type="button"
            onClick={openNewProduct}
            className="px-3 py-1.5 rounded-lg bg-[#141413] dark:bg-[#D63D29] hover:bg-[#232320] text-white text-xs font-mono-spec cursor-pointer"
          >
            + Add Product
          </button>
        ) : (
          <button
            type="button"
            onClick={openNewTemplate}
            className="px-3 py-1.5 rounded-lg bg-[#141413] dark:bg-[#D63D29] hover:bg-[#232320] text-white text-xs font-mono-spec cursor-pointer"
          >
            + New Template
          </button>
        )}
      </div>

      {/* PRODUCTS LIST */}
      {section === 'products' && (
        <div className="space-y-3">
          {products.map((p) => {
            const divName = divisions.find((d) => d.id === p.divisionId)?.name || p.divisionSlug;
            return (
              <div
                key={p.id}
                className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="space-y-1 max-w-2xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-sm text-[#141413] dark:text-[#F4F4F0]">{p.name}</span>
                    <span className="px-2 py-0.5 rounded bg-[#FAF3E2] dark:bg-[#B47B18]/20 text-[#855E10] dark:text-[#ECC269] font-mono-spec text-[10px]">
                      {divName}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#FCECE9] dark:bg-[#D63D29]/20 text-[#9E1F11] dark:text-[#FF8A78] font-mono-spec text-[10px]">
                      {p.outputDpi} DPI · Bleed {p.bleedMm}mm · Safe {p.safeMarginMm}mm
                    </span>
                    {p.supportsCsvMerge && (
                      <span className="px-2 py-0.5 rounded border border-[#141413]/12 dark:border-white/15 font-mono-spec text-[10px] text-[#141413] dark:text-[#F4F4F0]">
                        CSV MERGE
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#4A4A46] dark:text-[#B8B8B0]">{p.description}</p>
                  <div className="font-mono-spec text-[11px] text-[#6B6B65] dark:text-[#8B8B83] tabular-nums">
                    Range: {p.minWidthMm}–{p.maxWidthMm} × {p.minHeightMm}–{p.maxHeightMm}mm (Default{' '}
                    {p.defaultWidthMm}×{p.defaultHeightMm}mm) · Setup {formatInr(Number(p.baseSetupFee))} ·
                    Rate {formatInr(Number(p.ratePerCm2))}/cm² · Min {formatInr(Number(p.minUnitPrice))}/pc ·{' '}
                    {p.materials.length} materials
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openEditProduct(p)}
                  aria-label={`Edit Spec for ${p.name}`}
                  className="px-3 py-1.5 rounded-lg bg-[#141413] dark:bg-[#D63D29] hover:bg-[#232320] text-white text-xs font-mono-spec cursor-pointer"
                >
                  Edit Spec
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* TEMPLATES LIST */}
      {section === 'templates' && (
        <div className="grid md:grid-cols-2 gap-4">
          {templates.map((tpl) => {
            const prod = products.find((p) => p.id === tpl.productId);
            const countForProduct = templates.filter((t) => t.productId === tpl.productId).length;
            return (
              <div
                key={tpl.id}
                className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-4 flex flex-col justify-between gap-3"
              >
                <div className="flex items-start gap-3.5">
                  <div
                    className="w-16 h-12 rounded-lg border border-[#141413]/12 dark:border-white/15 shrink-0 flex flex-col items-center justify-center p-1 overflow-hidden text-center"
                    style={{ backgroundColor: tpl.canvasSpec.backgroundColor }}
                  >
                    <span
                      className="text-[10px] font-bold leading-tight truncate w-full"
                      style={{ color: tpl.canvasSpec.elements[0]?.color || '#141413' }}
                    >
                      {tpl.canvasSpec.elements[0]?.text || 'TITLE'}
                    </span>
                    {tpl.canvasSpec.elements[1] && (
                      <span
                        className="text-[7px] font-mono-spec truncate w-full"
                        style={{ color: tpl.canvasSpec.elements[1]?.color || '#C82D1B' }}
                      >
                        {tpl.canvasSpec.elements[1].text}
                      </span>
                    )}
                  </div>
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm truncate text-[#141413] dark:text-[#F4F4F0]">{tpl.name}</span>
                      <span className="px-2 py-0.5 rounded bg-[#FAF3E2] dark:bg-[#B47B18]/20 text-[#855E10] dark:text-[#ECC269] font-mono-spec text-[10px]">
                        {tpl.category}
                      </span>
                    </div>
                    <p className="text-xs font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0] truncate">
                      Product: {prod?.name || tpl.productId} · {tpl.canvasSpec.elements.length} layers
                    </p>
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-[#141413]/10 dark:border-white/10">
                  <button
                    type="button"
                    disabled={countForProduct <= 1}
                    onClick={() => deleteTemplate(tpl)}
                    aria-label={`Delete template ${tpl.name}`}
                    className="px-2.5 py-1 rounded-lg border border-[#141413]/12 dark:border-white/12 text-xs font-mono-spec text-[#9E1F11] dark:text-[#FF8A78] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditTemplate(tpl)}
                    aria-label={`Edit template ${tpl.name}`}
                    className="px-3 py-1 rounded-lg bg-[#141413] dark:bg-[#D63D29] hover:bg-[#232320] text-white text-xs font-mono-spec cursor-pointer"
                  >
                    Edit Template
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* PRODUCT EDIT / CREATE MODAL */}
      {editingProductId && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={saveProduct}
            className="bg-white dark:bg-[#1B1B19] text-[#141413] dark:text-[#F4F4F0] border border-[#141413]/12 dark:border-white/12 max-w-2xl w-full max-h-[90vh] overflow-y-auto rounded-2xl p-6 space-y-4"
          >
            <div className="flex justify-between items-center border-b border-[#141413]/10 dark:border-white/10 pb-3">
              <div>
                <p className="eyebrow">Catalogue Rule Engine</p>
                <h3 className="font-bold text-lg">
                  {editingProductId === 'NEW' ? 'Add Print Product' : `Edit Spec · ${prodName}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingProductId(null)}
                className="px-3 py-1 rounded-lg border border-[#141413]/12 dark:border-white/15 text-xs font-mono-spec cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <label className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                Product Name
                <input
                  type="text"
                  required
                  value={prodName}
                  onChange={(e) => setProdName(e.target.value)}
                  className="mt-1 w-full h-9 px-2.5 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
              <label className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                Division
                <select
                  value={prodDivisionId}
                  disabled={editingProductId !== 'NEW'}
                  onChange={(e) => setProdDivisionId(e.target.value)}
                  className="mt-1 w-full h-9 px-2.5 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0] disabled:opacity-60"
                >
                  {divisions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
              Specification Description
              <input
                type="text"
                value={prodDesc}
                onChange={(e) => setProdDesc(e.target.value)}
                className="mt-1 w-full h-9 px-2.5 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
              />
            </label>

            {/* Dimensions & Production Margins */}
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
              <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                Min W (mm)
                <input
                  type="number"
                  value={minW}
                  onChange={(e) => setMinW(Number(e.target.value))}
                  className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
              <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                Max W (mm)
                <input
                  type="number"
                  value={maxW}
                  onChange={(e) => setMaxW(Number(e.target.value))}
                  className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
              <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                Def W (mm)
                <input
                  type="number"
                  value={defW}
                  onChange={(e) => setDefW(Number(e.target.value))}
                  className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
              <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                Min H (mm)
                <input
                  type="number"
                  value={minH}
                  onChange={(e) => setMinH(Number(e.target.value))}
                  className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
              <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                Max H (mm)
                <input
                  type="number"
                  value={maxH}
                  onChange={(e) => setMaxH(Number(e.target.value))}
                  className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
              <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                Def H (mm)
                <input
                  type="number"
                  value={defH}
                  onChange={(e) => setDefH(Number(e.target.value))}
                  className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end">
              <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                Bleed (mm)
                <input
                  type="number"
                  step="0.5"
                  value={bleedMm}
                  onChange={(e) => setBleedMm(Number(e.target.value))}
                  className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
              <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                Safe (mm)
                <input
                  type="number"
                  step="0.5"
                  value={safeMarginMm}
                  onChange={(e) => setSafeMarginMm(Number(e.target.value))}
                  className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
              <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                Output DPI
                <input
                  type="number"
                  value={outputDpi}
                  onChange={(e) => setOutputDpi(Number(e.target.value))}
                  className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
              <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                Setup Fee (₹)
                <input
                  type="number"
                  step="10"
                  value={baseSetupFee}
                  onChange={(e) => setBaseSetupFee(Number(e.target.value))}
                  className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
              <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                Rate (₹/cm²)
                <input
                  type="number"
                  step="0.05"
                  value={ratePerCm2}
                  onChange={(e) => setRatePerCm2(Number(e.target.value))}
                  className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
              <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                Min Unit (₹)
                <input
                  type="number"
                  step="1"
                  value={minUnitPrice}
                  onChange={(e) => setMinUnitPrice(Number(e.target.value))}
                  className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
            </div>

            <label className="flex items-center gap-2 text-xs font-medium text-[#141413] dark:text-[#F4F4F0]">
              <input
                type="checkbox"
                checked={supportsCsvMerge}
                onChange={(e) => setSupportsCsvMerge(e.target.checked)}
                className="accent-[#C82D1B] dark:accent-[#D63D29]"
              />
              Enable CSV Variable-Data Merge for this product
            </label>

            {/* Materials Editor */}
            <div className="space-y-2 border-t border-[#D6D6D0] dark:border-white/10 pt-3">
              <div className="flex justify-between items-center">
                <span className="eyebrow">Materials & Price Multipliers</span>
                <button
                  type="button"
                  onClick={() =>
                    setMaterials((prev) => [
                      ...prev,
                      {
                        id: `mat-${Date.now()}`,
                        label: 'New Material',
                        multiplier: 1.1,
                        finishNote: 'Workshop finish',
                      },
                    ])
                  }
                  className="px-2 py-1 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-[#141413] dark:text-[#F4F4F0] text-[11px] font-mono-spec cursor-pointer"
                >
                  + Add Material
                </button>
              </div>
              {materials.map((m, idx) => (
                <div key={m.id} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    type="text"
                    aria-label={`Material ${idx + 1} label`}
                    value={m.label}
                    onChange={(e) =>
                      setMaterials((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item))
                      )
                    }
                    className="col-span-5 h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                  />
                  <input
                    type="number"
                    step="0.05"
                    aria-label={`Material ${idx + 1} multiplier`}
                    value={m.multiplier}
                    onChange={(e) =>
                      setMaterials((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, multiplier: Number(e.target.value) } : item
                        )
                      )
                    }
                    className="col-span-2 h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0] font-mono-spec"
                  />
                  <input
                    type="text"
                    aria-label={`Material ${idx + 1} note`}
                    value={m.finishNote}
                    onChange={(e) =>
                      setMaterials((prev) =>
                        prev.map((item, i) =>
                          i === idx ? { ...item, finishNote: e.target.value } : item
                        )
                      )
                    }
                    className="col-span-4 h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                  />
                  <button
                    type="button"
                    disabled={materials.length <= 1}
                    onClick={() => setMaterials((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 h-8 rounded border border-[#D6D6D0] dark:border-white/15 text-xs text-[#141413] dark:text-[#F4F4F0] disabled:opacity-40 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>

            {prodError && (
              <p className="text-xs bg-[#FCECE9] dark:bg-[#D63D29]/20 text-[#9E1F11] dark:text-[#FF8A78] px-3 py-2 rounded">{prodError}</p>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-[#D6D6D0] dark:border-white/10">
              <button
                type="button"
                onClick={() => setEditingProductId(null)}
                className="px-4 py-2 rounded border border-[#D6D6D0] dark:border-white/15 text-xs font-mono-spec cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={prodSaving}
                className="px-4 py-2 rounded bg-[#C82D1B] hover:bg-[#A92314] dark:bg-[#D63D29] dark:hover:bg-[#E64E3A] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {prodSaving ? 'Saving Spec...' : 'Save Product Spec →'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TEMPLATE EDIT / CREATE MODAL */}
      {editingTemplateId && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={saveTemplate}
            className="bg-white dark:bg-[#1B1B19] text-[#141413] dark:text-[#F4F4F0] border border-[#141413]/12 dark:border-white/12 max-w-2xl w-full max-h-[90vh] overflow-y-auto rounded-2xl p-6 space-y-4"
          >
            <div className="flex justify-between items-center border-b border-[#141413]/10 dark:border-white/10 pb-3">
              <div>
                <p className="eyebrow">Design Template Manager</p>
                <h3 className="font-bold text-lg">
                  {editingTemplateId === 'NEW' ? 'Create Artwork Template' : `Edit Template · ${tplName}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingTemplateId(null)}
                className="px-3 py-1 rounded-lg border border-[#141413]/12 dark:border-white/15 text-xs font-mono-spec cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <label className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                Template Name
                <input
                  type="text"
                  required
                  value={tplName}
                  onChange={(e) => setTplName(e.target.value)}
                  placeholder="e.g. Trail Neon High-Contrast"
                  className="mt-1 w-full h-9 px-2.5 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
              <label className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                Category Tag
                <input
                  type="text"
                  value={tplCategory}
                  onChange={(e) => setTplCategory(e.target.value)}
                  className="mt-1 w-full h-9 px-2.5 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                />
              </label>
              <label className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                Linked Product
                <select
                  value={tplProductId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setTplProductId(nextId);
                    if (editingTemplateId === 'NEW') {
                      const prod = products.find((p) => p.id === nextId);
                      if (prod) {
                        const starter = buildDefaultTemplateForProduct(prod);
                        setTplBg(starter.canvasSpec.backgroundColor);
                        setTplElements(starter.canvasSpec.elements);
                      }
                    }
                  }}
                  className="mt-1 w-full h-9 px-2.5 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Live Miniature Preview + Background Swatch */}
            <div className="grid sm:grid-cols-2 gap-4 items-center bg-[#E6E6E1] dark:bg-[#232320] border border-[#D6D6D0] dark:border-white/12 rounded p-3">
              <div
                className="h-28 rounded border border-[#C82D1B] flex flex-col items-center justify-center p-3 text-center"
                style={{ backgroundColor: tplBg }}
              >
                {tplElements.slice(0, 2).map((el, i) => (
                  <div
                    key={el.id}
                    className={i === 0 ? 'font-bold text-lg truncate max-w-full' : 'font-mono-spec text-[11px] truncate max-w-full'}
                    style={{ color: el.color || '#141413' }}
                  >
                    {el.text}
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <span className="eyebrow block">Canvas Background ({linkedProduct?.defaultWidthMm}×{linkedProduct?.defaultHeightMm}mm)</span>
                <div className="flex flex-wrap gap-1.5 items-center">
                  {BG_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setTplBg(hex)}
                      aria-label={`Background ${hex}`}
                      className={`w-6 h-6 rounded border cursor-pointer ${
                        tplBg === hex ? 'ring-2 ring-[#C82D1B] border-[#C82D1B]' : 'border-[#D6D6D0] dark:border-white/20'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                  <input
                    type="color"
                    aria-label="Custom background hex"
                    value={tplBg}
                    onChange={(e) => setTplBg(e.target.value)}
                    className="w-8 h-6 p-0 border border-[#D6D6D0] dark:border-white/20 rounded bg-white dark:bg-[#141412]"
                  />
                </div>
              </div>
            </div>

            {/* Text Elements Editor */}
            <div className="space-y-3">
              {tplElements.map((el, idx) => {
                if (el.type !== 'text') return null;
                return (
                  <div key={el.id} className="border border-[#D6D6D0] dark:border-white/12 rounded bg-white dark:bg-[#141412] p-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="eyebrow">Text Layer #{idx + 1}</span>
                      <label className="flex items-center gap-1.5 text-[11px] font-mono-spec text-[#B32515] dark:text-[#FF8A78]">
                        <input
                          type="checkbox"
                          checked={el.shrinkToFit ?? true}
                          onChange={(e) => updateTemplateElement(idx, { shrinkToFit: e.target.checked })}
                          className="accent-[#C82D1B] dark:accent-[#D63D29]"
                        />
                        Shrink-to-Fit
                      </label>
                    </div>
                    <div className="grid sm:grid-cols-3 gap-2.5">
                      <label className="block text-[11px] text-[#4A4A46] dark:text-[#B8B8B0]">
                        Default Text
                        <input
                          type="text"
                          value={el.text || ''}
                          onChange={(e) => updateTemplateElement(idx, { text: e.target.value })}
                          className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#1B1B19] text-xs text-[#141413] dark:text-[#F4F4F0]"
                        />
                      </label>
                      <label className="block text-[11px] text-[#4A4A46] dark:text-[#B8B8B0]">
                        CSV Variable Key
                        <input
                          type="text"
                          value={el.variableKey || ''}
                          onChange={(e) => updateTemplateElement(idx, { variableKey: e.target.value })}
                          placeholder="e.g. bib_number"
                          className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#1B1B19] text-xs text-[#141413] dark:text-[#F4F4F0] font-mono-spec"
                        />
                      </label>
                      <label className="block text-[11px] text-[#4A4A46] dark:text-[#B8B8B0]">
                        Font Family
                        <select
                          value={el.fontFamily || 'PlusJakartaSans-Bold'}
                          onChange={(e) =>
                            updateTemplateElement(idx, {
                              fontFamily: e.target.value as DesignerFontFamily,
                            })
                          }
                          className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#1B1B19] text-xs text-[#141413] dark:text-[#F4F4F0]"
                        >
                          {FONT_OPTIONS.map((f) => (
                            <option key={f.value} value={f.value}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="grid grid-cols-4 gap-2.5">
                      <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                        Size (pt)
                        <input
                          type="number"
                          value={el.fontSizePt ?? 16}
                          onChange={(e) =>
                            updateTemplateElement(idx, { fontSizePt: Number(e.target.value) })
                          }
                          className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#1B1B19] text-xs text-[#141413] dark:text-[#F4F4F0]"
                        />
                      </label>
                      <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                        Min (pt)
                        <input
                          type="number"
                          value={el.minFontSizePt ?? 7}
                          onChange={(e) =>
                            updateTemplateElement(idx, { minFontSizePt: Number(e.target.value) })
                          }
                          className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#1B1B19] text-xs text-[#141413] dark:text-[#F4F4F0]"
                        />
                      </label>
                      <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                        Max (pt)
                        <input
                          type="number"
                          value={el.maxFontSizePt ?? 72}
                          onChange={(e) =>
                            updateTemplateElement(idx, { maxFontSizePt: Number(e.target.value) })
                          }
                          className="mt-1 w-full h-8 px-2 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#1B1B19] text-xs text-[#141413] dark:text-[#F4F4F0]"
                        />
                      </label>
                      <label className="block text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                        Ink Hex
                        <input
                          type="color"
                          value={el.color || '#141413'}
                          onChange={(e) => updateTemplateElement(idx, { color: e.target.value })}
                          className="mt-1 w-full h-8 p-0.5 rounded border border-[#D6D6D0] dark:border-white/15 bg-white dark:bg-[#1B1B19]"
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>

            {tplError && (
              <p className="text-xs bg-[#FCECE9] dark:bg-[#D63D29]/20 text-[#9E1F11] dark:text-[#FF8A78] px-3 py-2 rounded">{tplError}</p>
            )}

            <div className="flex justify-end gap-2 pt-3 border-t border-[#D6D6D0] dark:border-white/10">
              <button
                type="button"
                onClick={() => setEditingTemplateId(null)}
                className="px-4 py-2 rounded border border-[#D6D6D0] dark:border-white/15 text-xs font-mono-spec cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={tplSaving}
                className="px-4 py-2 rounded bg-[#C82D1B] hover:bg-[#A92314] dark:bg-[#D63D29] dark:hover:bg-[#E64E3A] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {tplSaving ? 'Saving Template...' : 'Save Template →'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
