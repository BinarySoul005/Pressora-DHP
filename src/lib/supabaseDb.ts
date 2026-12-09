import { supabase } from './supabase';
import { apiFetch } from './apiClient';
import { SEED_DIVISIONS, SEED_GALLERY, SEED_PRODUCTS, SEED_TEMPLATES } from './seedData';
import { calculateQuote } from './pricing';
import { slugify, validateProductPayload } from './catalogUtils';
import { buildInitialProofPreview } from './previewSvg';
import type {
  Division,
  EmailLog,
  GalleryItem,
  OrderItem,
  OrderWithDetails,
  PipelineStatus,
  ProductConfiguration,
  ProductSpec,
  DesignDocument,
  SavedDesign,
  ProofVersion,
  TemplateSpec,
  UserProfile,
} from './types';

interface SupabaseAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  displayName?: string;
}

function throwSupabaseError(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

export async function syncUserProfile(
  authUser: SupabaseAuthUser,
  overrides?: { fullName?: string; companyName?: string; phone?: string }
): Promise<UserProfile> {
  const email = authUser.email.toLowerCase();
  const fallbackName = overrides?.fullName || authUser.displayName || email.split('@')[0] || 'Pressora Customer';
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .eq('id', authUser.uid)
    .maybeSingle();
  if (error) throwSupabaseError(error);
  if (!data) throw new Error('Supabase user profile is missing. Confirm that the auth profile trigger is installed.');

  const role = data?.role === 'admin' ? 'admin' : 'customer';
  const patch = {
    full_name: overrides?.fullName ?? data?.full_name ?? fallbackName,
    company_name: overrides?.companyName ?? data?.company_name ?? '',
    phone: overrides?.phone ?? data?.phone ?? '',
  };
  const { error: updateError } = await supabase.from('users').update(patch).eq('id', authUser.uid);
  throwSupabaseError(updateError);

  return {
    id: authUser.uid,
    uid: authUser.uid,
    email,
    fullName: patch.full_name,
    companyName: patch.company_name,
    phone: patch.phone,
    role,
    createdAt: data?.created_at || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export async function loadCatalogFromSupabase(): Promise<{
  divisions: Division[];
  products: ProductSpec[];
  templates: TemplateSpec[];
  gallery: GalleryItem[];
  fromSupabase: boolean;
}> {
  const [divisions, products, templates, gallery] = await Promise.all([
    supabase.from('divisions').select('*').order('sort_order'),
    supabase.from('products').select('*').order('name'),
    supabase.from('templates').select('*').order('name'),
    supabase.from('gallery').select('*').order('sort_order'),
  ]);
  if (divisions.error) throwSupabaseError(divisions.error);
  if (products.error) throwSupabaseError(products.error);
  if (templates.error) throwSupabaseError(templates.error);
  if (gallery.error) throwSupabaseError(gallery.error);

  if (divisions.data?.length && products.data?.length && templates.data?.length) {
    return {
      divisions: divisions.data.map((row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        tagline: row.tagline,
        sortOrder: row.sort_order,
        specDefaults: row.spec_defaults,
      })),
      products: products.data.map((row) => ({
        id: row.id,
        divisionId: row.division_id,
        divisionSlug: row.division_slug,
        slug: row.slug,
        name: row.name,
        description: row.description,
        minWidthMm: Number(row.min_width_mm),
        maxWidthMm: Number(row.max_width_mm),
        minHeightMm: Number(row.min_height_mm),
        maxHeightMm: Number(row.max_height_mm),
        defaultWidthMm: Number(row.default_width_mm),
        defaultHeightMm: Number(row.default_height_mm),
        bleedMm: Number(row.bleed_mm),
        safeMarginMm: Number(row.safe_margin_mm),
        outputDpi: row.output_dpi,
        supportsCsvMerge: row.supports_csv_merge,
        baseSetupFee: Number(row.base_setup_fee),
        ratePerCm2: Number(row.rate_per_cm2),
        minUnitPrice: Number(row.min_unit_price),
        materials: row.materials as ProductSpec['materials'],
        sizePresets: row.size_presets as ProductSpec['sizePresets'],
      })),
      templates: templates.data.map((row) => ({
        id: row.id,
        productId: row.product_id,
        name: row.name,
        category: row.category,
        canvasSpec: row.canvas_spec,
      })),
      gallery: (gallery.data || []).map((row) => ({
        id: row.id,
        divisionId: row.division_id,
        divisionSlug: row.division_slug,
        divisionName: row.division_name,
        title: row.title,
        clientLabel: row.client_label,
        specsSummary: row.specs_summary,
        imageUrl: row.image_url,
        accentHex: row.accent_hex,
        sortOrder: row.sort_order,
      })),
      fromSupabase: true,
    };
  }

  return {
    divisions: SEED_DIVISIONS,
    products: SEED_PRODUCTS,
    templates: SEED_TEMPLATES,
    gallery: SEED_GALLERY,
    fromSupabase: false,
  };
}

export async function seedStarterCatalogToSupabase(adminUid: string): Promise<void> {
  const { error: divisionError } = await supabase.from('divisions').upsert(SEED_DIVISIONS.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    tagline: row.tagline,
    sort_order: row.sortOrder,
    spec_defaults: row.specDefaults,
  })), { onConflict: 'id' });
  throwSupabaseError(divisionError);
  const { error: productError } = await supabase.from('products').upsert(SEED_PRODUCTS.map((row) => ({
    id: row.id,
    division_id: row.divisionId,
    division_slug: row.divisionSlug,
    slug: row.slug,
    name: row.name,
    description: row.description,
    min_width_mm: row.minWidthMm,
    max_width_mm: row.maxWidthMm,
    min_height_mm: row.minHeightMm,
    max_height_mm: row.maxHeightMm,
    default_width_mm: row.defaultWidthMm,
    default_height_mm: row.defaultHeightMm,
    bleed_mm: row.bleedMm,
    safe_margin_mm: row.safeMarginMm,
    output_dpi: row.outputDpi,
    supports_csv_merge: row.supportsCsvMerge,
    base_setup_fee: row.baseSetupFee,
    rate_per_cm2: row.ratePerCm2,
    min_unit_price: row.minUnitPrice,
    materials: row.materials,
    size_presets: row.sizePresets,
  })), { onConflict: 'id' });
  throwSupabaseError(productError);
  const { error: templateError } = await supabase.from('templates').upsert(SEED_TEMPLATES.map((row) => ({
    id: row.id,
    product_id: row.productId,
    name: row.name,
    category: row.category,
    canvas_spec: row.canvasSpec,
  })), { onConflict: 'id' });
  throwSupabaseError(templateError);
  const { error: galleryError } = await supabase.from('gallery').upsert(SEED_GALLERY.map((row) => ({
    id: row.id,
    division_id: row.divisionId,
    division_slug: row.divisionSlug,
    division_name: row.divisionName,
    title: row.title,
    client_label: row.clientLabel,
    specs_summary: row.specsSummary,
    image_url: row.imageUrl,
    accent_hex: row.accentHex,
    sort_order: row.sortOrder,
  })), { onConflict: 'id' });
  throwSupabaseError(galleryError);
  const { error: metaError } = await supabase.from('meta').upsert({ key: 'catalogSeed', value: { seeded: true, seededBy: adminUid } }, { onConflict: 'key' });
  throwSupabaseError(metaError);
}

export async function createProductInSupabase(params: {
  adminUid: string;
  divisionId: string;
  divisions: Division[];
  existingProducts: ProductSpec[];
  payload: Partial<ProductSpec>;
}): Promise<{ product: ProductSpec }> {
  const validated = validateProductPayload(params.payload);
  if (validated.error || !validated.normalized) throw new Error(validated.error || 'Invalid product payload');
  const payload = validated.normalized;
  const division = params.divisions.find((item) => item.id === params.divisionId);
  if (!division) throw new Error('Division record not found');
  const id = `prod-${slugify(payload.name)}-${Date.now()}`;
  const slug = slugify(payload.name);
  const product: ProductSpec = {
    id,
    divisionId: division.id,
    divisionSlug: division.slug,
    slug,
    ...payload,
  };
  const { error } = await supabase.from('products').upsert({
    id: product.id,
    division_id: division.id,
    division_slug: division.slug,
    slug: product.slug,
    name: payload.name,
    description: payload.description,
    min_width_mm: payload.minWidthMm,
    max_width_mm: payload.maxWidthMm,
    min_height_mm: payload.minHeightMm,
    max_height_mm: payload.maxHeightMm,
    default_width_mm: payload.defaultWidthMm,
    default_height_mm: payload.defaultHeightMm,
    bleed_mm: payload.bleedMm,
    safe_margin_mm: payload.safeMarginMm,
    output_dpi: payload.outputDpi,
    supports_csv_merge: payload.supportsCsvMerge,
    base_setup_fee: payload.baseSetupFee,
    rate_per_cm2: payload.ratePerCm2,
    min_unit_price: payload.minUnitPrice,
    materials: payload.materials,
    size_presets: payload.sizePresets,
  }, { onConflict: 'id' });
  throwSupabaseError(error);
  return { product };
}

export async function updateProductInSupabase(params: {
  adminUid: string;
  product: ProductSpec;
  payload: Partial<ProductSpec>;
}): Promise<ProductSpec> {
  const validated = validateProductPayload(params.payload);
  if (validated.error || !validated.normalized) throw new Error(validated.error || 'Invalid product payload');
  const payload = validated.normalized;
  const product: ProductSpec = { ...params.product, ...payload };
  const { error } = await supabase.from('products').upsert({
    id: product.id,
    division_id: product.divisionId,
    division_slug: product.divisionSlug,
    slug: product.slug,
    name: product.name,
    description: product.description,
    min_width_mm: product.minWidthMm,
    max_width_mm: product.maxWidthMm,
    min_height_mm: product.minHeightMm,
    max_height_mm: product.maxHeightMm,
    default_width_mm: product.defaultWidthMm,
    default_height_mm: product.defaultHeightMm,
    bleed_mm: product.bleedMm,
    safe_margin_mm: product.safeMarginMm,
    output_dpi: product.outputDpi,
    supports_csv_merge: product.supportsCsvMerge,
    base_setup_fee: product.baseSetupFee,
    rate_per_cm2: product.ratePerCm2,
    min_unit_price: product.minUnitPrice,
    materials: product.materials,
    size_presets: product.sizePresets,
  }, { onConflict: 'id' });
  throwSupabaseError(error);
  return product;
}

export async function createTemplateInSupabase(params: {
  adminUid: string;
  product: ProductSpec;
  name: string;
  category: string;
  canvasSpec: DesignDocument;
}): Promise<TemplateSpec> {
  const template: TemplateSpec = {
    id: `tpl-${params.product.slug}-${Date.now()}`,
    productId: params.product.id,
    name: params.name,
    category: params.category,
    canvasSpec: params.canvasSpec,
  };
  const { error } = await supabase.from('templates').upsert({
    id: template.id,
    product_id: template.productId,
    name: template.name,
    category: template.category,
    canvas_spec: template.canvasSpec,
  }, { onConflict: 'id' });
  throwSupabaseError(error);
  return template;
}

export async function updateTemplateInSupabase(params: {
  adminUid: string;
  template: TemplateSpec;
  name: string;
  category: string;
  productId: string;
  canvasSpec: DesignDocument;
}): Promise<TemplateSpec> {
  const template: TemplateSpec = {
    ...params.template,
    name: params.name,
    category: params.category,
    productId: params.productId,
    canvasSpec: params.canvasSpec,
  };
  const { error } = await supabase.from('templates').upsert({
    id: template.id,
    product_id: template.productId,
    name: template.name,
    category: template.category,
    canvas_spec: template.canvasSpec,
  }, { onConflict: 'id' });
  throwSupabaseError(error);
  return template;
}

export async function deleteTemplateInSupabase(adminUid: string, templateId: string): Promise<void> {
  void adminUid;
  const { error } = await supabase.from('templates').delete().eq('id', templateId);
  throwSupabaseError(error);
}

export async function listSavedDesignsForUser(uid: string): Promise<SavedDesign[]> {
  const { data, error } = await supabase
    .from('saved_designs')
    .select('*')
    .eq('user_id', uid)
    .order('created_at', { ascending: false });
  throwSupabaseError(error);
  return (data || []).map((row) => ({
    id: row.id,
    userId: row.user_id,
    productId: row.product_id,
    productName: row.product_name,
    divisionSlug: row.division_slug,
    title: row.title,
    config: row.config,
    artworkMode: row.artwork_mode,
    designJson: row.design_json,
    uploadedFileName: row.uploaded_file_name,
    uploadedFilePath: row.uploaded_file_path,
    csvRows: row.csv_rows,
    qualityScore: row.quality_score,
    createdAt: row.created_at,
  }));
}

export async function createSavedDesignInSupabase(params: {
  userId: string;
  product: ProductSpec;
  title?: string;
  config: ProductConfiguration;
  artworkMode: 'designer' | 'upload';
  designJson?: DesignDocument | null;
  uploadedFileName?: string | null;
  uploadedFilePath?: string | null;
  csvRows?: Record<string, string>[] | null;
}): Promise<SavedDesign> {
  const id = `des-${crypto.randomUUID()}`;
  const row = {
    id,
    user_id: params.userId,
    product_id: params.product.id,
    product_name: params.product.name,
    division_slug: params.product.divisionSlug,
    title: params.title || `${params.product.name} (${params.config.widthMm}x${params.config.heightMm}mm)`,
    config: params.config,
    artwork_mode: params.artworkMode,
    design_json: params.designJson || null,
    uploaded_file_name: params.uploadedFileName || null,
    uploaded_file_path: params.uploadedFilePath || null,
    csv_rows: params.csvRows || null,
    quality_score: 100,
  };
  const { error } = await supabase.from('saved_designs').insert(row);
  throwSupabaseError(error);
  return {
    id,
    userId: row.user_id,
    productId: row.product_id,
    productName: row.product_name,
    divisionSlug: row.division_slug,
    title: row.title,
    config: row.config,
    artworkMode: row.artwork_mode,
    designJson: row.design_json,
    uploadedFileName: row.uploaded_file_name,
    uploadedFilePath: row.uploaded_file_path,
    csvRows: row.csv_rows,
    qualityScore: row.quality_score,
    createdAt: new Date().toISOString(),
  };
}

export async function getSavedDesignByIdFromSupabase(designId: string): Promise<SavedDesign | null> {
  const { data, error } = await supabase
    .from('saved_designs')
    .select('*')
    .eq('id', designId)
    .maybeSingle();
  throwSupabaseError(error);
  if (!data) return null;
  return {
    id: data.id,
    userId: data.user_id,
    productId: data.product_id,
    productName: data.product_name,
    divisionSlug: data.division_slug,
    title: data.title,
    config: data.config,
    artworkMode: data.artwork_mode,
    designJson: data.design_json,
    uploadedFileName: data.uploaded_file_name,
    uploadedFilePath: data.uploaded_file_path,
    csvRows: data.csv_rows,
    qualityScore: data.quality_score,
    createdAt: data.created_at,
  };
}

export async function deleteSavedDesignInSupabase(designId: string): Promise<void> {
  const { error } = await supabase.from('saved_designs').delete().eq('id', designId);
  throwSupabaseError(error);
}

async function hydrateOrders(userId?: string): Promise<OrderWithDetails[]> {
  let query = supabase.from('orders').select('*').order('created_at', { ascending: false }).limit(200);
  if (userId) query = query.eq('user_id', userId);
  const { data: orders, error } = await query;
  throwSupabaseError(error);
  if (!orders?.length) return [];

  const orderIds = orders.map((row) => row.id);
  const [items, proofs, approvals] = await Promise.all([
    supabase.from('order_items').select('*').in('order_id', orderIds),
    supabase.from('proof_versions').select('*').in('order_id', orderIds),
    supabase.from('proof_approvals').select('*').in('order_id', orderIds),
  ]);
  throwSupabaseError(items.error);
  throwSupabaseError(proofs.error);
  throwSupabaseError(approvals.error);

  return orders.map((row) => ({
    id: row.id,
    orderNumber: row.order_number,
    userId: row.user_id,
    customerEmail: row.customer_email,
    customerName: row.customer_name,
    status: row.status,
    paymentStatus: row.payment_status,
    paymentGateway: row.payment_provider,
    paymentId: row.payment_id,
    currency: 'INR',
    subtotalExVat: Number(row.subtotal_ex_vat),
    vatRate: Number(row.vat_rate),
    vatAmount: Number(row.vat_amount),
    totalIncVat: Number(row.total_inc_vat),
    discountRate: Number(row.discount_rate),
    discountAmount: Number(row.discount_amount),
    items: (items.data || []).filter((item) => item.order_id === row.id).map((item) => ({
      id: item.id,
      orderId: item.order_id,
      productId: item.product_id,
      savedDesignId: item.saved_design_id,
      divisionSlug: item.division_slug,
      productName: item.product_name,
      config: item.config,
      artworkMode: item.artwork_mode,
      designJson: item.design_json,
      uploadedFileName: item.uploaded_file_name,
      uploadedFilePath: item.uploaded_file_path,
      csvRows: item.csv_rows,
      unitPriceExVat: Number(item.unit_price_ex_vat),
      lineTotalExVat: Number(item.line_total_ex_vat),
    })),
    proofVersions: (proofs.data || []).filter((proof) => proof.order_id === row.id).map((proof) => ({
      id: proof.id,
      orderId: proof.order_id,
      versionNumber: proof.version_number,
      versionLabel: proof.version_label,
      status: proof.status,
      previewSvg: proof.preview_svg,
      revisionNotes: proof.revision_notes,
      createdBy: proof.created_by,
      createdAt: proof.created_at,
    })),
    proofApprovals: (approvals.data || []).filter((approval) => approval.order_id === row.id).map((approval) => ({
      id: approval.id,
      orderId: approval.order_id,
      proofVersionId: approval.proof_version_id,
      userId: approval.user_id,
      action: approval.action,
      comment: approval.comment,
      createdAt: approval.created_at,
    })),
    xeroPayload: {},
    xeroInvoiceId: row.xero_invoice_id,
    xeroSyncedAt: row.xero_synced_at,
    approvedProofVersionId: row.approved_proof_version_id,
    filesUnlocked: row.production_files_unlocked,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  })) as unknown as OrderWithDetails[];
}

export async function listOrdersForCustomer(uid: string): Promise<OrderWithDetails[]> {
  return hydrateOrders(uid);
}

export async function listAllOrdersForAdmin(): Promise<OrderWithDetails[]> {
  return hydrateOrders();
}

export async function listCustomersForAdmin(): Promise<UserProfile[]> {
  const { data, error } = await supabase
    .from('users')
    .select('*')
    .eq('role', 'customer')
    .order('created_at', { ascending: false });
  throwSupabaseError(error);
  return (data || []).map((row) => ({
    id: row.id,
    uid: row.id,
    email: row.email,
    fullName: row.full_name,
    companyName: row.company_name,
    phone: row.phone,
    role: 'customer',
    createdAt: row.created_at,
  }));
}

export async function listEmailLogsForAdmin(): Promise<EmailLog[]> {
  const { data, error } = await supabase
    .from('email_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);
  throwSupabaseError(error);
  return (data || []).map((row) => ({
    id: row.id,
    userId: row.user_id,
    orderId: row.order_id,
    recipient: row.recipient,
    subject: row.subject,
    eventType: row.event_type,
    status: row.status,
    createdAt: row.created_at,
  }));
}

export async function recordEmailLogInSupabase(params: {
  userId: string;
  orderId?: string | null;
  recipient: string;
  subject: string;
  eventType: EmailLog['eventType'];
  status: 'sent' | 'failed' | 'logged_only';
  provider: 'smtp' | 'resend' | 'log';
  detail?: string | null;
}): Promise<EmailLog> {
  const id = `eml-${crypto.randomUUID()}`;
  const row = {
    id,
    user_id: params.userId,
    order_id: params.orderId || null,
    recipient: params.recipient,
    subject: params.subject,
    event_type: params.eventType,
    status: params.status,
  };
  const { error } = await supabase.from('email_logs').insert(row);
  throwSupabaseError(error);
  return {
    id,
    userId: row.user_id,
    orderId: row.order_id,
    recipient: row.recipient,
    subject: row.subject,
    eventType: row.event_type,
    status: row.status,
    createdAt: new Date().toISOString(),
  };
}

export async function createOrderInSupabase(params: {
  user: UserProfile;
  product: ProductSpec;
  config: ProductConfiguration;
  artworkMode: 'designer' | 'upload';
  designJson?: DesignDocument | null;
  uploadedFileName?: string | null;
  uploadedFilePath?: string | null;
  csvRows?: Record<string, string>[] | null;
  asQuote: boolean;
  uploadedPreviewSvg?: string | null;
}): Promise<{ orderId: string; orderNumber: string; status: PipelineStatus }> {
  const quote = calculateQuote(params.product, params.config);
  const orderId = `ord-${crypto.randomUUID()}`;
  const orderNumber = `PR-2026-${Date.now().toString().slice(-8)}`;
  const status: PipelineStatus = params.asQuote ? 'QUOTE' : 'ORDER';
  const itemId = `oi-${crypto.randomUUID()}`;
  const proofId = `prf-${crypto.randomUUID()}`;

  const { error: orderError } = await supabase.from('orders').insert({
    id: orderId,
    order_number: orderNumber,
    user_id: params.user.id,
    customer_email: params.user.email,
    customer_name: params.user.fullName,
    company_name: params.user.companyName,
    phone: params.user.phone,
    status: params.asQuote ? 'QUOTE' : 'ORDER',
    subtotal_ex_vat: quote.subtotalExVat,
    vat_rate: quote.vatRate,
    vat_amount: quote.vatAmount,
    total_inc_vat: quote.totalIncVat,
    payment_provider: null,
    payment_id: null,
    payment_status: 'unpaid',
    production_files_unlocked: false,
  });
  throwSupabaseError(orderError);

  const { error: itemError } = await supabase.from('order_items').insert({
    id: itemId,
    order_id: orderId,
    product_id: params.product.id,
    division_slug: params.product.divisionSlug,
    product_name: params.product.name,
    config: params.config,
    artwork_mode: params.artworkMode,
    design_json: params.designJson || null,
    uploaded_file_name: params.uploadedFileName || null,
    uploaded_file_path: params.uploadedFilePath || null,
    csv_rows: params.csvRows || null,
    unit_price_ex_vat: quote.discountedUnitPrice,
    line_total_ex_vat: quote.subtotalExVat,
  });
  throwSupabaseError(itemError);

  const previewSvg = buildInitialProofPreview({
    product: params.product,
    config: params.config,
    artworkMode: params.artworkMode,
    design: params.designJson,
    uploadedPreviewSvg: params.uploadedPreviewSvg,
    rowData: params.csvRows?.[0],
  });
  const { error: proofError } = await supabase.from('proof_versions').insert({
    id: proofId,
    order_id: orderId,
    version_number: 1,
    version_label: 'v1',
    status: 'pending',
    preview_svg: previewSvg,
    revision_notes: 'Initial digital proof ready for sign-off.',
    created_by: params.user.id,
  });
  throwSupabaseError(proofError);
  return { orderId, orderNumber, status };
}

export async function confirmStripeCheckoutInServer(
  sessionId: string
): Promise<{ orderId: string; orderNumber: string; status: PipelineStatus }> {
  const response = await apiFetch('/api/payments/stripe/confirm', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sessionId,
    }),
  });
  const payload = (await response.json()) as {
    orderId?: string;
    orderNumber?: string;
    status?: PipelineStatus;
    error?: string;
  };
  if (!response.ok) throw new Error(payload.error || 'Unable to confirm Stripe payment');
  if (!payload.orderId || !payload.orderNumber || !payload.status) {
    throw new Error('Stripe payment confirmation response was incomplete');
  }
  return {
    orderId: payload.orderId,
    orderNumber: payload.orderNumber,
    status: payload.status,
  };
}

export async function actOnProofInSupabase(params: {
  order: OrderWithDetails;
  proof: ProofVersion;
  userId: string;
  action: 'approved' | 'changes_requested';
  comment?: string;
}): Promise<{ nextVersion?: number }> {
  const response = await apiFetch(
    `/api/orders/${encodeURIComponent(params.order.id)}/proofs/${encodeURIComponent(params.proof.id)}/action`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: params.action, comment: params.comment || null }),
    }
  );
  const result = (await response.json()) as { error?: string };
  if (!response.ok) throw new Error(result.error || 'Unable to update proof status');
  return {};
}

export async function reorderInSupabase(params: {
  user: UserProfile;
  source: OrderWithDetails;
  product: ProductSpec;
  asUnpaidQuote: boolean;
}): Promise<{ orderId: string; orderNumber: string; status: PipelineStatus; newOrderId: string; asUnpaidQuote: boolean }> {
  const asUnpaidQuote = true;
  const sourceItem = params.source.items[0];
  const orderId = `ord-${crypto.randomUUID()}`;
  const orderNumber = `PR-2026-${Date.now().toString().slice(-8)}`;
  const { error: orderError } = await supabase.from('orders').insert({
    id: orderId,
    order_number: orderNumber,
    user_id: params.user.id,
    customer_email: params.user.email,
    customer_name: params.user.fullName,
    company_name: params.user.companyName,
    phone: params.user.phone,
    subtotal_ex_vat: params.source.subtotalExVat,
    vat_rate: params.source.vatRate,
    vat_amount: params.source.vatAmount,
    total_inc_vat: params.source.totalIncVat,
    payment_status: 'unpaid',
    status: 'QUOTE',
  });
  throwSupabaseError(orderError);
  if (sourceItem) {
    const { error: itemError } = await supabase.from('order_items').insert({
      id: `oi-${crypto.randomUUID()}`,
      order_id: orderId,
      product_id: sourceItem.productId,
      saved_design_id: sourceItem.savedDesignId || null,
      division_slug: sourceItem.divisionSlug,
      product_name: sourceItem.productName,
      config: sourceItem.config,
      artwork_mode: sourceItem.artworkMode,
      design_json: sourceItem.designJson || null,
      uploaded_file_name: sourceItem.uploadedFileName || null,
      uploaded_file_path: sourceItem.uploadedFilePath || null,
      csv_rows: sourceItem.csvRows || null,
      unit_price_ex_vat: sourceItem.unitPriceExVat,
      line_total_ex_vat: sourceItem.lineTotalExVat,
    });
    throwSupabaseError(itemError);
  }
  return {
    orderId,
    newOrderId: orderId,
    orderNumber,
    status: 'QUOTE',
    asUnpaidQuote,
  };
}

export async function updateOrderStageInSupabase(orderId: string, status: PipelineStatus): Promise<void> {
  const { error } = await supabase.from('orders').update({ status }).eq('id', orderId);
  throwSupabaseError(error);
}

export async function pushRevisedProofInSupabase(params: {
  order: OrderWithDetails;
  adminUid: string;
  previewSvg: string;
  revisionNotes: string;
  updatedItem?: OrderItem;
}): Promise<ProofVersion> {
  const { error: supersedeError } = await supabase.from('proof_versions').update({ status: 'superseded' })
    .eq('order_id', params.order.id)
    .eq('status', 'pending');
  throwSupabaseError(supersedeError);
  const proof: ProofVersion = {
    id: `prf-${crypto.randomUUID()}`,
    orderId: params.order.id,
    versionNumber: (params.order.proofVersions?.length || 0) + 1,
    versionLabel: `v${(params.order.proofVersions?.length || 0) + 1}`,
    status: 'pending',
    previewSvg: params.previewSvg,
    revisionNotes: params.revisionNotes,
    createdBy: params.adminUid,
    createdAt: new Date().toISOString(),
  };
  const { error } = await supabase.from('proof_versions').insert({
    id: proof.id,
    order_id: proof.orderId,
    version_number: proof.versionNumber,
    version_label: proof.versionLabel,
    status: proof.status,
    preview_svg: proof.previewSvg,
    revision_notes: proof.revisionNotes,
    created_by: proof.createdBy,
  });
  throwSupabaseError(error);
  const { error: updateError } = await supabase.from('orders').update({
    status: 'PROOF',
    production_files_unlocked: false,
    approved_proof_version_id: null,
  }).eq('id', params.order.id);
  throwSupabaseError(updateError);
  return proof;
}

export async function markOrdersXeroSyncedInSupabase(synced: Array<{ orderId: string; invoiceId: string }>): Promise<void> {
  for (const entry of synced) {
    const { error } = await supabase.from('orders').update({
      xero_invoice_id: entry.invoiceId,
      xero_synced_at: new Date().toISOString(),
    }).eq('id', entry.orderId);
    throwSupabaseError(error);
  }
}
