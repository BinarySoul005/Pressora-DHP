export type UserRole = 'customer' | 'admin';

export type PipelineStatus =
  | 'QUOTE'
  | 'ORDER'
  | 'ARTWORK'
  | 'PROOF'
  | 'PRODUCTION'
  | 'COMPLETED';

export type ProofStatus = 'pending' | 'approved' | 'changes_requested' | 'superseded';

export interface UserProfile {
  id: string;
  uid?: string;
  email: string;
  passwordHash?: string;
  fullName: string;
  companyName: string;
  phone: string;
  role: UserRole;
  createdAt: string;
  updatedAt?: string;
}

export interface MaterialOption {
  id: string;
  label: string;
  multiplier: number;
  finishNote: string;
}

export interface SizePreset {
  label: string;
  widthMm: number;
  heightMm: number;
}

export interface Division {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  sortOrder: number;
  specDefaults: {
    bleedMm: number;
    dpi: number;
    punchSafetyMm?: number;
  };
}

export interface ProductSpec {
  id: string;
  divisionId: string;
  divisionSlug: string;
  slug: string;
  name: string;
  description: string;
  minWidthMm: number;
  maxWidthMm: number;
  minHeightMm: number;
  maxHeightMm: number;
  defaultWidthMm: number;
  defaultHeightMm: number;
  bleedMm: number;
  safeMarginMm: number;
  outputDpi: number;
  supportsCsvMerge: boolean;
  baseSetupFee: number;
  ratePerCm2: number;
  minUnitPrice: number;
  materials: MaterialOption[];
  sizePresets: SizePreset[];
}

export interface ProductConfiguration {
  widthMm: number;
  heightMm: number;
  orientation: 'portrait' | 'landscape';
  materialId: string;
  quantity: number;
}

export type DesignerFontFamily =
  | 'PlusJakartaSans-Bold'
  | 'PlusJakartaSans-Regular'
  | 'InstrumentSerif-Italic'
  | 'JetBrainsMono-Regular';

export interface DesignerElement {
  id: string;
  type: 'text' | 'image';
  variableKey?: string;
  text?: string;
  imageDataUrl?: string;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  fontFamily?: DesignerFontFamily;
  fontSizePt?: number;
  minFontSizePt?: number;
  maxFontSizePt?: number;
  baseTrackingEm?: number;
  minTrackingEm?: number;
  shrinkToFit?: boolean;
  color?: string;
  align?: 'left' | 'center' | 'right';
  rotation: number;
}

export interface DesignDocument {
  backgroundColor: string;
  elements: DesignerElement[];
}

export interface TemplateSpec {
  id: string;
  productId: string;
  name: string;
  category: string;
  canvasSpec: DesignDocument;
}

export interface GalleryItem {
  id: string;
  divisionId: string;
  divisionSlug: string;
  divisionName: string;
  title: string;
  clientLabel: string;
  specsSummary: string;
  imageUrl: string;
  accentHex: string;
  sortOrder: number;
}

export interface SavedDesign {
  id: string;
  userId: string;
  productId: string;
  productName: string;
  divisionSlug: string;
  title: string;
  config: ProductConfiguration;
  artworkMode: 'designer' | 'upload';
  designJson?: DesignDocument | null;
  uploadedFileName?: string | null;
  uploadedFilePath?: string | null;
  csvRows?: Record<string, string>[] | null;
  qualityScore: number;
  createdAt: string;
}

export interface OrderItem {
  id: string;
  orderId: string;
  productId: string;
  savedDesignId?: string | null;
  divisionSlug: string;
  productName: string;
  config: ProductConfiguration;
  artworkMode: 'designer' | 'upload';
  designJson?: DesignDocument | null;
  uploadedFileName?: string | null;
  uploadedFilePath?: string | null;
  csvRows?: Record<string, string>[] | null;
  unitPriceExVat: number;
  lineTotalExVat: number;
}

export interface ProofVersion {
  id: string;
  orderId: string;
  versionNumber: number;
  versionLabel: string;
  status: ProofStatus;
  previewSvg: string;
  revisionNotes?: string | null;
  createdBy: string;
  createdAt: string;
}

export interface ProofApproval {
  id: string;
  orderId: string;
  proofVersionId: string;
  userId: string;
  action: 'approved' | 'changes_requested';
  comment?: string | null;
  createdAt: string;
}

export interface PrintOutput {
  id: string;
  orderId: string;
  outputFolderName: string;
  zipFilePath: string;
  manifest: Array<{ rowIndex: number; files: string[]; widthPx?: number; heightPx?: number; pngDpi?: number }>;
  rowCount: number;
  generatedAt: string;
}

export interface EmailLog {
  id: string;
  userId?: string;
  orderId?: string | null;
  recipient: string;
  subject: string;
  eventType:
    | 'WELCOME'
    | 'ORDER_CONFIRMED'
    | 'QUOTE_SAVED'
    | 'PROOF_READY'
    | 'CHANGES_REQUESTED'
    | 'PROOF_APPROVED'
    | 'STATUS_UPDATED'
    | 'REORDER_CREATED'
    | 'TEST_EMAIL';
  status: string;
  provider?: 'smtp' | 'resend' | 'log';
  detail?: string | null;
  createdAt: string;
}

export type PaymentEnvironment = 'stripe_test' | 'stripe_live' | 'unconfigured';

export interface IntegrationStatus {
  paymentMode: 'stripe' | 'unconfigured';
  paymentEnvironment?: PaymentEnvironment;
  paymentModeLabel?: string;
  stripeWebhookConfigured: boolean;
  emailProvider: 'smtp' | 'resend' | 'log';
  emailConfigured: boolean;
  xeroConfigured: boolean;
  xeroCredentialsConfigured?: boolean;
  xeroConnected?: boolean;
  xeroConnectionName?: string | null;
}

export interface Order {
  id: string;
  orderNumber: string;
  userId: string;
  customerEmail: string;
  customerName: string;
  status: PipelineStatus;
  paymentStatus: 'unpaid' | 'paid';
  paymentGateway?: 'stripe' | 'razorpay' | 'demo' | 'none';
  paymentId?: string | null;
  razorpayOrderId?: string | null;
  razorpaySignature?: string | null;
  paymentVerificationToken?: string | null;
  currency: string;
  subtotalExVat: number;
  discountRate: number;
  discountAmount: number;
  vatRate: number;
  vatAmount: number;
  totalIncVat: number;
  xeroPayload: Record<string, unknown>;
  xeroInvoiceId?: string | null;
  xeroSyncedAt?: string | null;
  approvedProofVersionId?: string | null;
  filesUnlocked: boolean;
  reorderedFromOrderId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OrderWithDetails extends Order {
  items: OrderItem[];
  proofVersions: ProofVersion[];
  proofApprovals: ProofApproval[];
  hasProductionBundle?: boolean;
  outputFolderName?: string | null;
  outputDpi?: number | null;
  outputRowCount?: number | null;
  outputDimensionsPx?: { width: number; height: number } | null;
}

export interface QuoteBreakdown {
  effectiveWidthMm: number;
  effectiveHeightMm: number;
  areaCm2: number;
  materialLabel: string;
  quantity: number;
  rawUnitPrice: number;
  discountRate: number;
  discountLabel: string;
  discountedUnitPrice: number;
  setupFee: number;
  subtotalExVat: number;
  discountSaved: number;
  vatRate: number;
  vatAmount: number;
  totalIncVat: number;
}
