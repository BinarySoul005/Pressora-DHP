import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { SEED_DIVISIONS, SEED_GALLERY, SEED_PRODUCTS, SEED_TEMPLATES } from '../lib/seedData';
import { calculateQuote } from '../lib/pricing';
import { buildXeroInvoicePayload } from '../lib/xero';
import { buildOrderProductionBundle, renderSingleArtworkFiles } from '../lib/printEngine';
import type {
  Division,
  EmailLog,
  GalleryItem,
  Order,
  OrderItem,
  OrderWithDetails,
  PrintOutput,
  ProductSpec,
  ProofApproval,
  ProofVersion,
  SavedDesign,
  TemplateSpec,
  UserProfile,
} from '../lib/types';

export const DATA_DIR = path.join(process.cwd(), '.data');
export const DB_PATH = path.join(DATA_DIR, 'db.json');
export const CUSTOMER_ASSETS_DIR = path.join(DATA_DIR, 'storage', 'customer-assets');
export const PRODUCTION_FILES_DIR = path.join(DATA_DIR, 'storage', 'production-files');

export interface DatabaseState {
  seq: number;
  users: UserProfile[];
  divisions: Division[];
  products: ProductSpec[];
  templates: TemplateSpec[];
  gallery: GalleryItem[];
  savedDesigns: SavedDesign[];
  orders: Order[];
  orderItems: OrderItem[];
  proofVersions: ProofVersion[];
  proofApprovals: ProofApproval[];
  printOutputs: PrintOutput[];
  emailLogs: EmailLog[];
}

let dbCache: DatabaseState | null = null;
let writeQueue = Promise.resolve();

async function ensureDirs() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.mkdir(CUSTOMER_ASSETS_DIR, { recursive: true });
  await fs.mkdir(PRODUCTION_FILES_DIR, { recursive: true });
}

async function buildInitialDatabase(): Promise<DatabaseState> {
  const customerId = 'usr-demo-customer';
  const adminId = 'usr-demo-admin';

  const customerHash = await bcrypt.hash('printdemo123', 10);
  const adminHash = await bcrypt.hash('adminprint123', 10);

  const users: UserProfile[] = [
    {
      id: customerId,
      email: 'customer@pressora.in',
      passwordHash: customerHash,
      fullName: 'Elena Vance',
      companyName: 'Peak Trail Collective',
      phone: '+91 22 4890 1120',
      role: 'customer',
      createdAt: '2026-12-01T09:00:00.000Z',
    },
    {
      id: adminId,
      email: 'admin@pressora.in',
      passwordHash: adminHash,
      fullName: 'Marcus Reid',
      companyName: 'Pressora Print Studio',
      phone: '+91 22 4890 0110',
      role: 'admin',
      createdAt: '2026-12-01T08:00:00.000Z',
    },
  ];

  const bibProd = SEED_PRODUCTS.find((p) => p.slug === 'tyvek-race-bib')!;
  const bibTpl = SEED_TEMPLATES.find((t) => t.productId === bibProd.id)!;
  const stickerProd = SEED_PRODUCTS.find((p) => p.slug === 'custom-vinyl-sticker')!;
  const stickerTpl = SEED_TEMPLATES.find((t) => t.productId === stickerProd.id)!;
  const mtbProd = SEED_PRODUCTS.find((p) => p.slug === 'enduro-mtb-plate')!;
  const mtbTpl = SEED_TEMPLATES.find((t) => t.productId === mtbProd.id)!;

  // Order 1: Awaiting Proof v1 Approval (Approval Gate locked)
  const cfg1 = {
    widthMm: 210,
    heightMm: 148,
    orientation: 'landscape' as const,
    materialId: 'tyvek-105g',
    quantity: 120,
  };
  const q1 = calculateQuote(bibProd, cfg1, 0.18);
  const { svgString: svg1 } = await renderSingleArtworkFiles({
    product: bibProd,
    config: cfg1,
    design: bibTpl.canvasSpec,
    rowData: { bib_number: '042', athlete_name: 'ELENA VANCE · ELITE' },
  });

  // Order 2: Approved & in PRODUCTION with real ZIP generated
  const cfg2 = {
    widthMm: 90,
    heightMm: 55,
    orientation: 'landscape' as const,
    materialId: 'vinyl-matte',
    quantity: 250,
  };
  const q2 = calculateQuote(stickerProd, cfg2, 0.18);
  const { svgString: svg2 } = await renderSingleArtworkFiles({
    product: stickerProd,
    config: cfg2,
    design: stickerTpl.canvasSpec,
  });
  const bundle2 = await buildOrderProductionBundle({
    orderNumber: 'PR-2026-1002',
    divisionSlug: 'labels-stickers',
    product: stickerProd,
    config: cfg2,
    artworkMode: 'designer',
    design: stickerTpl.canvasSpec,
  });
  const zipPath2 = path.join(PRODUCTION_FILES_DIR, `${bundle2.folderName}.zip`);
  await fs.writeFile(zipPath2, bundle2.zipBuffer);

  // Order 3: COMPLETED with real ZIP generated
  const cfg3 = {
    widthMm: 195,
    heightMm: 175,
    orientation: 'landscape' as const,
    materialId: 'polyprop-1mm',
    quantity: 60,
  };
  const q3 = calculateQuote(mtbProd, cfg3, 0.18);
  const { svgString: svg3 } = await renderSingleArtworkFiles({
    product: mtbProd,
    config: cfg3,
    design: mtbTpl.canvasSpec,
    rowData: { bib_number: '118', athlete_name: 'NORTHSHORE GRAVITY' },
  });
  const bundle3 = await buildOrderProductionBundle({
    orderNumber: 'PR-2026-1001',
    divisionSlug: 'mtb-boards',
    product: mtbProd,
    config: cfg3,
    artworkMode: 'designer',
    design: mtbTpl.canvasSpec,
  });
  const zipPath3 = path.join(PRODUCTION_FILES_DIR, `${bundle3.folderName}.zip`);
  await fs.writeFile(zipPath3, bundle3.zipBuffer);

  const savedDesigns: SavedDesign[] = [
    {
      id: 'des-seed-1',
      userId: customerId,
      productId: bibProd.id,
      productName: bibProd.name,
      divisionSlug: 'race-event-numbers',
      title: 'Wild Peak 42K Tyvek Bib',
      config: cfg1,
      artworkMode: 'designer',
      designJson: bibTpl.canvasSpec,
      csvRows: [
        { bib_number: '042', athlete_name: 'ELENA VANCE · ELITE' },
        { bib_number: '043', athlete_name: 'LIAM MERCER · OPEN' },
      ],
      qualityScore: 100,
      createdAt: '2026-12-05T14:20:00.000Z',
    },
    {
      id: 'des-seed-2',
      userId: customerId,
      productId: stickerProd.id,
      productName: stickerProd.name,
      divisionSlug: 'labels-stickers',
      title: 'Field & Fern Pouch Seal',
      config: cfg2,
      artworkMode: 'designer',
      designJson: stickerTpl.canvasSpec,
      qualityScore: 100,
      createdAt: '2026-12-03T11:10:00.000Z',
    },
  ];

  const orders: Order[] = [
    {
      id: 'ord-seed-1003',
      orderNumber: 'PR-2026-1003',
      userId: customerId,
      customerEmail: 'customer@pressora.in',
      customerName: 'Elena Vance',
      status: 'PROOF',
      paymentStatus: 'paid',
      paymentGateway: 'demo',
      currency: 'INR',
      subtotalExVat: q1.subtotalExVat,
      discountRate: q1.discountRate,
      discountAmount: q1.discountSaved,
      vatRate: q1.vatRate,
      vatAmount: q1.vatAmount,
      totalIncVat: q1.totalIncVat,
      xeroPayload: buildXeroInvoicePayload({
        orderNumber: 'PR-2026-1003',
        customerName: 'Elena Vance',
        customerEmail: 'customer@pressora.in',
        currency: 'INR',
        issueDateIso: '2026-12-06T10:30:00.000Z',
        lineItems: [{ description: `${bibProd.name} (210x148mm)`, quantity: 120, unitAmountExVat: q1.subtotalExVat / 120 }],
      }),
      approvedProofVersionId: null,
      filesUnlocked: false,
      createdAt: '2026-12-06T10:30:00.000Z',
      updatedAt: '2026-12-06T10:30:00.000Z',
    },
    {
      id: 'ord-seed-1002',
      orderNumber: 'PR-2026-1002',
      userId: customerId,
      customerEmail: 'customer@pressora.in',
      customerName: 'Elena Vance',
      status: 'PRODUCTION',
      paymentStatus: 'paid',
      paymentGateway: 'demo',
      currency: 'INR',
      subtotalExVat: q2.subtotalExVat,
      discountRate: q2.discountRate,
      discountAmount: q2.discountSaved,
      vatRate: q2.vatRate,
      vatAmount: q2.vatAmount,
      totalIncVat: q2.totalIncVat,
      xeroPayload: buildXeroInvoicePayload({
        orderNumber: 'PR-2026-1002',
        customerName: 'Elena Vance',
        customerEmail: 'customer@pressora.in',
        currency: 'INR',
        issueDateIso: '2026-12-04T15:00:00.000Z',
        lineItems: [{ description: `${stickerProd.name} (90x55mm)`, quantity: 250, unitAmountExVat: q2.subtotalExVat / 250 }],
      }),
      approvedProofVersionId: 'prf-seed-1002-v1',
      filesUnlocked: true,
      createdAt: '2026-12-04T15:00:00.000Z',
      updatedAt: '2026-12-04T16:12:00.000Z',
    },
    {
      id: 'ord-seed-1001',
      orderNumber: 'PR-2026-1001',
      userId: customerId,
      customerEmail: 'customer@pressora.in',
      customerName: 'Elena Vance',
      status: 'COMPLETED',
      paymentStatus: 'paid',
      paymentGateway: 'demo',
      currency: 'INR',
      subtotalExVat: q3.subtotalExVat,
      discountRate: q3.discountRate,
      discountAmount: q3.discountSaved,
      vatRate: q3.vatRate,
      vatAmount: q3.vatAmount,
      totalIncVat: q3.totalIncVat,
      xeroPayload: buildXeroInvoicePayload({
        orderNumber: 'PR-2026-1001',
        customerName: 'Elena Vance',
        customerEmail: 'customer@pressora.in',
        currency: 'INR',
        issueDateIso: '2026-12-01T11:20:00.000Z',
        lineItems: [{ description: `${mtbProd.name} (195x175mm)`, quantity: 60, unitAmountExVat: q3.subtotalExVat / 60 }],
      }),
      approvedProofVersionId: 'prf-seed-1001-v1',
      filesUnlocked: true,
      createdAt: '2026-12-01T11:20:00.000Z',
      updatedAt: '2026-12-02T17:45:00.000Z',
    },
  ];

  const orderItems: OrderItem[] = [
    {
      id: 'oi-1003',
      orderId: 'ord-seed-1003',
      productId: bibProd.id,
      savedDesignId: 'des-seed-1',
      divisionSlug: 'race-event-numbers',
      productName: bibProd.name,
      config: cfg1,
      artworkMode: 'designer',
      designJson: bibTpl.canvasSpec,
      csvRows: savedDesigns[0].csvRows,
      unitPriceExVat: q1.discountedUnitPrice,
      lineTotalExVat: q1.subtotalExVat,
    },
    {
      id: 'oi-1002',
      orderId: 'ord-seed-1002',
      productId: stickerProd.id,
      savedDesignId: 'des-seed-2',
      divisionSlug: 'labels-stickers',
      productName: stickerProd.name,
      config: cfg2,
      artworkMode: 'designer',
      designJson: stickerTpl.canvasSpec,
      unitPriceExVat: q2.discountedUnitPrice,
      lineTotalExVat: q2.subtotalExVat,
    },
    {
      id: 'oi-1001',
      orderId: 'ord-seed-1001',
      productId: mtbProd.id,
      divisionSlug: 'mtb-boards',
      productName: mtbProd.name,
      config: cfg3,
      artworkMode: 'designer',
      designJson: mtbTpl.canvasSpec,
      unitPriceExVat: q3.discountedUnitPrice,
      lineTotalExVat: q3.subtotalExVat,
    },
  ];

  const proofVersions: ProofVersion[] = [
    {
      id: 'prf-seed-1003-v1',
      orderId: 'ord-seed-1003',
      versionNumber: 1,
      versionLabel: 'v1',
      status: 'pending',
      previewSvg: svg1,
      revisionNotes: 'Initial proof generated automatically from CSV roster (2 rows previewed).',
      createdBy: customerId,
      createdAt: '2026-12-06T10:30:05.000Z',
    },
    {
      id: 'prf-seed-1002-v1',
      orderId: 'ord-seed-1002',
      versionNumber: 1,
      versionLabel: 'v1',
      status: 'approved',
      previewSvg: svg2,
      createdBy: customerId,
      createdAt: '2026-12-04T15:00:05.000Z',
    },
    {
      id: 'prf-seed-1001-v1',
      orderId: 'ord-seed-1001',
      versionNumber: 1,
      versionLabel: 'v1',
      status: 'approved',
      previewSvg: svg3,
      createdBy: customerId,
      createdAt: '2026-12-01T11:20:05.000Z',
    },
  ];

  const proofApprovals: ProofApproval[] = [
    {
      id: 'pa-1002',
      orderId: 'ord-seed-1002',
      proofVersionId: 'prf-seed-1002-v1',
      userId: customerId,
      action: 'approved',
      comment: 'Colors and trim crop verified.',
      createdAt: '2026-12-04T16:12:00.000Z',
    },
    {
      id: 'pa-1001',
      orderId: 'ord-seed-1001',
      proofVersionId: 'prf-seed-1001-v1',
      userId: customerId,
      action: 'approved',
      comment: 'Approved for fork-mount press run.',
      createdAt: '2026-12-01T12:05:00.000Z',
    },
  ];

  const printOutputs: PrintOutput[] = [
    {
      id: 'po-1002',
      orderId: 'ord-seed-1002',
      outputFolderName: bundle2.folderName,
      zipFilePath: zipPath2,
      manifest: bundle2.manifest,
      rowCount: bundle2.rowCount,
      generatedAt: '2026-12-04T16:12:02.000Z',
    },
    {
      id: 'po-1001',
      orderId: 'ord-seed-1001',
      outputFolderName: bundle3.folderName,
      zipFilePath: zipPath3,
      manifest: bundle3.manifest,
      rowCount: bundle3.rowCount,
      generatedAt: '2026-12-01T12:05:04.000Z',
    },
  ];

  const emailLogs: EmailLog[] = [
    {
      id: 'eml-1',
      orderId: 'ord-seed-1003',
      recipient: 'customer@pressora.in',
      subject: 'Order PR-2026-1003 received — Proof v1 ready for review',
      eventType: 'PROOF_READY',
      status: 'logged_only',
      provider: 'log',
      createdAt: '2026-12-06T10:30:06.000Z',
    },
    {
      id: 'eml-2',
      orderId: 'ord-seed-1002',
      recipient: 'customer@pressora.in',
      subject: 'PR-2026-1002 — v1 approved & queued for production',
      eventType: 'PROOF_APPROVED',
      status: 'logged_only',
      provider: 'log',
      createdAt: '2026-12-04T16:12:03.000Z',
    },
  ];

  return {
    seq: 1004,
    users,
    divisions: SEED_DIVISIONS,
    products: SEED_PRODUCTS,
    templates: SEED_TEMPLATES,
    gallery: SEED_GALLERY,
    savedDesigns,
    orders,
    orderItems,
    proofVersions,
    proofApprovals,
    printOutputs,
    emailLogs,
  };
}

export async function getDb(): Promise<DatabaseState> {
  if (dbCache) return dbCache;
  await ensureDirs();
  try {
    const raw = await fs.readFile(DB_PATH, 'utf8');
    const loaded = JSON.parse(raw) as DatabaseState;
    let migrated = false;

    for (const prod of loaded.products) {
      const seed = SEED_PRODUCTS.find((sp) => sp.id === prod.id);
      if (seed && prod.baseSetupFee < 100) {
        prod.baseSetupFee = seed.baseSetupFee;
        prod.ratePerCm2 = seed.ratePerCm2;
        prod.minUnitPrice = seed.minUnitPrice;
        migrated = true;
      }
    }

    for (const order of loaded.orders) {
      if (order.currency === 'GBP') {
        const firstItem = loaded.orderItems.find((oi) => oi.orderId === order.id);
        const prod = firstItem ? loaded.products.find((p) => p.id === firstItem.productId) : null;
        if (firstItem && prod) {
          const q = calculateQuote(prod, firstItem.config, 0.18);
          order.currency = 'INR';
          order.subtotalExVat = q.subtotalExVat;
          order.discountRate = q.discountRate;
          order.discountAmount = q.discountSaved;
          order.vatRate = q.vatRate;
          order.vatAmount = q.vatAmount;
          order.totalIncVat = q.totalIncVat;
          firstItem.unitPriceExVat = q.discountedUnitPrice;
          firstItem.lineTotalExVat = q.subtotalExVat;
          order.xeroPayload = buildXeroInvoicePayload({
            orderNumber: order.orderNumber,
            customerName: order.customerName,
            customerEmail: order.customerEmail,
            currency: 'INR',
            issueDateIso: order.createdAt,
            lineItems: [
              {
                description: `${prod.name} (${q.effectiveWidthMm}x${q.effectiveHeightMm}mm)`,
                quantity: q.quantity,
                unitAmountExVat: q.subtotalExVat / q.quantity,
              },
            ],
          });
          migrated = true;
        }
      }
    }

    for (const u of loaded.users) {
      if (u.email === 'customer@digitalheroes.io') {
        u.email = 'customer@pressora.in';
        migrated = true;
      }
      if (u.email === 'admin@digitalheroes.io') {
        u.email = 'admin@pressora.in';
        migrated = true;
      }
      if (u.companyName === 'Digital Heroes Workshop') {
        u.companyName = 'Pressora Print Studio';
        migrated = true;
      }
    }
    for (const o of loaded.orders) {
      if (o.customerEmail === 'customer@digitalheroes.io') {
        o.customerEmail = 'customer@pressora.in';
        migrated = true;
      }
      if (o.orderNumber.startsWith('DH-')) {
        o.orderNumber = o.orderNumber.replace(/^DH-/, 'PR-');
        if (o.xeroPayload && typeof o.xeroPayload.Reference === 'string') {
          o.xeroPayload.Reference = String(o.xeroPayload.Reference).replace(/^DH-/, 'PR-');
        }
        migrated = true;
      }
    }
    for (const log of loaded.emailLogs) {
      if (log.recipient === 'customer@digitalheroes.io') {
        log.recipient = 'customer@pressora.in';
        migrated = true;
      }
      if (log.recipient === 'workshop@digitalheroes.io') {
        log.recipient = 'workshop@pressora.in';
        migrated = true;
      }
      if (log.subject.includes('DH-2026-')) {
        log.subject = log.subject.replaceAll('DH-2026-', 'PR-2026-');
        migrated = true;
      }
    }
    for (const po of loaded.printOutputs) {
      if (po.outputFolderName.startsWith('DH-')) {
        const nextFolder = po.outputFolderName.replace(/^DH-/, 'PR-');
        const nextZip = path.join(PRODUCTION_FILES_DIR, `${nextFolder}.zip`);
        try {
          await fs.rename(po.zipFilePath, nextZip);
          po.outputFolderName = nextFolder;
          po.zipFilePath = nextZip;
          migrated = true;
        } catch {
          // Keep existing valid path if already renamed or missing
        }
      }
    }

    const colorMap: Record<string, string> = {
      '#FAF7F2': '#FFFFFF',
      '#1B2E2E': '#141413',
      '#E3EDE4': '#ECC269',
      '#467351': '#C82D1B',
      '#B87D4B': '#B47B18',
      '#8A5E2F': '#855E10',
      '#171717': '#141413',
      '#0F0E18': '#232320',
      '#0B1220': '#141413',
      '#152036': '#232320',
      '#F4F7FB': '#F4F4F0',
      '#82ACFF': '#ECC269',
      '#2558D9': '#C82D1B',
      '#D9532F': '#B47B18',
      '#9E3418': '#855E10',
    };
    for (const tpl of loaded.templates) {
      if (tpl.id.startsWith('tpl-')) {
        const nextBg = colorMap[tpl.canvasSpec.backgroundColor.toUpperCase()];
        if (nextBg) {
          tpl.canvasSpec.backgroundColor = nextBg;
          migrated = true;
        }
        for (const el of tpl.canvasSpec.elements) {
          if (el.color) {
            const nextElColor = colorMap[el.color.toUpperCase()];
            if (nextElColor) {
              el.color = nextElColor;
              migrated = true;
            }
          }
        }
      }
    }
    for (const gal of loaded.gallery) {
      const nextHex = colorMap[gal.accentHex.toUpperCase()];
      if (nextHex) {
        gal.accentHex = nextHex;
        migrated = true;
      }
    }

    dbCache = loaded;
    if (migrated) {
      await fs.writeFile(DB_PATH, JSON.stringify(dbCache, null, 2), 'utf8');
    }
    return dbCache;
  } catch {
    dbCache = await buildInitialDatabase();
    await fs.writeFile(DB_PATH, JSON.stringify(dbCache, null, 2), 'utf8');
    return dbCache;
  }
}

export async function saveDb(db: DatabaseState): Promise<void> {
  dbCache = db;
  writeQueue = writeQueue.then(async () => {
    await ensureDirs();
    await fs.writeFile(DB_PATH, JSON.stringify(db, null, 2), 'utf8');
  });
  await writeQueue;
}

export function hydrateOrders(db: DatabaseState, orders: Order[], includeAdminOutputMeta: boolean): OrderWithDetails[] {
  return orders.map((o) => {
    const items = db.orderItems.filter((i) => i.orderId === o.id);
    const proofVersions = db.proofVersions
      .filter((p) => p.orderId === o.id)
      .sort((a, b) => b.versionNumber - a.versionNumber);
    const proofApprovals = db.proofApprovals
      .filter((a) => a.orderId === o.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    if (!includeAdminOutputMeta) {
      // Strictly strip server print output paths from customer-facing objects
      return { ...o, items, proofVersions, proofApprovals };
    }

    const latestOutput = db.printOutputs
      .filter((po) => po.orderId === o.id)
      .sort((a, b) => b.generatedAt.localeCompare(a.generatedAt))[0];

    const firstManifest = latestOutput?.manifest?.[0];
    const orderItem = items[0];
    const linkedProduct = orderItem ? db.products.find((p) => p.id === orderItem.productId) : null;

    return {
      ...o,
      items,
      proofVersions,
      proofApprovals,
      hasProductionBundle: Boolean(latestOutput),
      outputFolderName: latestOutput?.outputFolderName ?? null,
      outputDpi: firstManifest?.pngDpi ?? linkedProduct?.outputDpi ?? null,
      outputRowCount: latestOutput?.rowCount ?? null,
      outputDimensionsPx:
        firstManifest?.widthPx && firstManifest?.heightPx
          ? { width: firstManifest.widthPx, height: firstManifest.heightPx }
          : null,
    };
  });
}

// HMAC-signed session token helper
const SESSION_SECRET =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function signSessionToken(userId: string): string {
  const exp = (Date.now() + SESSION_TTL_MS).toString(36);
  const payload = `${userId}.${exp}`;
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token?: string): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [userId, exp, sig] = parts;
  if (!userId || !exp || !sig) return null;

  const expMs = Number.parseInt(exp, 36);
  if (!Number.isFinite(expMs) || Date.now() > expMs) return null;

  const payload = `${userId}.${exp}`;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('hex');
  if (sig.length !== expected.length) return null;
  return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)) ? userId : null;
}

export function resolveConfinedPath(baseDir: string, relativePath: string): string | null {
  if (!relativePath) return null;
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, relativePath);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return null;
  }
  return resolvedTarget;
}

