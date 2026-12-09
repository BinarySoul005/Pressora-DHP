import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { calculateQuote, formatInr, getVolumeTier } from './pricing';
import { clampElementToPrintZone, fitTextToBox } from './fitting';
import { buildXeroInvoicePayload, getXeroInvoicePayload } from './xero';
import { SEED_PRODUCTS, SEED_TEMPLATES } from './seedData';
import { buildOrderProductionBundle } from './printEngine';
import { buildDefaultTemplateForProduct, validateProductPayload } from './catalogUtils';
import {
  buildInitialProofPreview,
  isArtworkProofPlaceholder,
  renderClientProofSvg,
} from './previewSvg';
import { resolveUserRole } from './adminConfig';
import {
  matchesOrderProductType,
  parseAdminCustomerProfileUpdate,
} from './adminUtils';
import {
  isValidDocId,
  sanitizeCsvRows,
  sanitizeDocId,
  stripUndefinedDeep,
} from './dataValidation';
import { normalizeSmtpPass } from '../server/mailer';
import { resolveConfinedPath } from '../server/store';
import {
  detectStripeEnvironment,
  getPaymentConfig,
  getStripeAmountInMinorUnits,
} from '../server/payments';
import { buildXeroAuthorizationUrl, getXeroApiErrorMessage } from '../server/xeroClient';
import path from 'node:path';

test('volume tier thresholds apply progressive discounts accurately', () => {
  assert.equal(getVolumeTier(49).rate, 0);
  assert.equal(getVolumeTier(50).rate, 0.08);
  assert.equal(getVolumeTier(100).rate, 0.15);
  assert.equal(getVolumeTier(250).rate, 0.22);
  assert.equal(getVolumeTier(500).rate, 0.3);
});

test('calculateQuote clamps oversized dimensions and calculates 18% VAT + INR formatting', () => {
  const sticker = SEED_PRODUCTS.find((p) => p.slug === 'custom-vinyl-sticker')!;
  const q = calculateQuote(sticker, {
    widthMm: 9999,
    heightMm: 10,
    orientation: 'landscape',
    materialId: 'vinyl-matte',
    quantity: 100,
  });

  assert.equal(q.effectiveWidthMm, 450);
  assert.equal(q.effectiveHeightMm, 25);
  assert.equal(q.discountRate, 0.15);
  assert.equal(q.vatRate, 0.18);
  assert.ok(q.discountSaved > 0);
  assert.equal(Number((q.subtotalExVat + q.vatAmount).toFixed(2)), q.totalIncVat);
  assert.ok(formatInr(125000.5).startsWith('₹'));
});

test('clampElementToPrintZone prevents unprintable negative or out-of-bounds coordinates', () => {
  const clamped = clampElementToPrintZone(
    {
      id: 'layer-1',
      type: 'text',
      text: 'TEST',
      xMm: -50,
      yMm: 500,
      widthMm: 80,
      heightMm: 20,
      rotation: 0,
    },
    210,
    148,
    8
  );

  assert.equal(clamped.xMm, 8);
  assert.equal(clamped.yMm, 120); // 148 - 8 - 20
});

test('fitTextToBox shrinks font size and wraps when text exceeds box width', () => {
  const res = fitTextToBox({
    text: 'ALEKSANDRA CONSTANCE MONTGOMERY',
    boxWidthMm: 45,
    boxHeightMm: 20,
    desiredFontSizePt: 22,
    minFontSizePt: 7,
    maxFontSizePt: 40,
    baseTrackingEm: 0.04,
    minTrackingEm: -0.04,
    shrinkToFit: true,
    measureWidthPt: (s, sizePt, trackEm) => s.length * sizePt * (0.56 + trackEm),
  });

  assert.ok(res.fontSizePt < 22);
  assert.ok(res.fontSizePt >= 7);
});

test('buildXeroInvoicePayload uses the account default tax rate for ACCREC invoices', () => {
  const payload = buildXeroInvoicePayload({
    orderNumber: 'PR-2026-1001',
    customerName: 'Aarav Sharma',
    customerEmail: 'aarav@example.in',
    currency: 'INR',
    issueDateIso: '2026-12-07T10:00:00Z',
    lineItems: [
      { description: 'Race Bibs', quantity: 100, unitAmountExVat: 90 },
    ],
  });

  assert.equal(payload.Type, 'ACCREC');
  assert.equal(payload.CurrencyCode, 'INR');
  assert.equal(payload.Reference, 'PR-2026-1001');
  assert.equal(payload.LineItems[0].AccountCode, '200');
  assert.equal('TaxType' in payload.LineItems[0], false);
  assert.equal('TaxAmount' in payload.LineItems[0], false);
});

test('getXeroInvoicePayload builds a complete invoice from saved order line items', () => {
  const payload = getXeroInvoicePayload({
    orderNumber: 'PR-2026-1010',
    customerName: 'Aarav Sharma',
    customerEmail: 'aarav@example.in',
    currency: 'INR',
    createdAt: '2026-12-07T10:00:00Z',
    subtotalExVat: 200,
    items: [{
      productName: 'Race Bibs',
      config: {
        widthMm: 210,
        heightMm: 148,
        orientation: 'landscape',
        materialId: 'tyvek-105g',
        quantity: 2,
      },
      lineTotalExVat: 200,
    }],
  });

  assert.equal(payload.Type, 'ACCREC');
  assert.equal(payload.Contact.Name, 'Aarav Sharma');
  assert.equal(payload.Reference, 'PR-2026-1010');
  assert.deepEqual(payload.LineItems, [{
    Description: 'Race Bibs (210x148mm)',
    Quantity: 2,
    UnitAmount: 100,
    AccountCode: '200',
  }]);
});

test('getXeroInvoicePayload rejects orders whose line items do not match the order subtotal', () => {
  assert.throws(
    () => getXeroInvoicePayload({
      orderNumber: 'PR-2026-1011',
      customerName: 'Aarav Sharma',
      customerEmail: 'aarav@example.in',
      currency: 'INR',
      createdAt: '2026-12-07T10:00:00Z',
      subtotalExVat: 200,
      items: [{
        productName: 'Race Bibs',
        config: {
          widthMm: 210,
          heightMm: 148,
          orientation: 'landscape',
          materialId: 'tyvek-105g',
          quantity: 2,
        },
        lineTotalExVat: 180,
      }],
    }),
    /line items do not match its subtotal/
  );
});

test('buildOrderProductionBundle packages multi-row CSV variable data into Output ZIP', async () => {
  const bib = SEED_PRODUCTS.find((p) => p.slug === 'tyvek-race-bib')!;
  const tpl = SEED_TEMPLATES.find((t) => t.productId === bib.id)!;

  const bundle = await buildOrderProductionBundle({
    orderNumber: 'PR-2026-1099',
    divisionSlug: 'race-event-numbers',
    product: bib,
    config: {
      widthMm: 210,
      heightMm: 148,
      orientation: 'landscape',
      materialId: 'tyvek-105g',
      quantity: 2,
    },
    artworkMode: 'designer',
    design: tpl.canvasSpec,
    csvRows: [
      { bib_number: '101', athlete_name: 'MAYA LIN' },
      { bib_number: '102', athlete_name: 'LIAM SCOTT' },
    ],
  });

  assert.equal(bundle.rowCount, 2);
  assert.ok(bundle.folderName.startsWith('PR-2026-1099_race-event-numbers_'));
  const loaded = await JSZip.loadAsync(bundle.zipBuffer);
  const files = Object.keys(loaded.files);
  assert.ok(files.some((f) => f.endsWith('_ROW_0001_300DPI.pdf')));
  assert.ok(files.some((f) => f.endsWith('_ROW_0002_300DPI.svg')));
  assert.ok(files.some((f) => f.endsWith('_ROW_0001_300DPI.png')));
  assert.ok(files.some((f) => f.endsWith('_ROW_0002_300DPI.png')));
  assert.ok(files.some((f) => f.endsWith('manifest.json')));

  const pngFile = files.find((f) => f.endsWith('_ROW_0001_300DPI.png'))!;
  const pngBuf = await loaded.files[pngFile].async('nodebuffer');
  assert.equal(pngBuf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const physIdx = pngBuf.indexOf(Buffer.from('pHYs', 'ascii'));
  assert.ok(physIdx > 0);
  // 300 DPI = round(300 / 0.0254) = 11811 pixels per meter
  assert.equal(pngBuf.readUInt32BE(physIdx + 4), 11811);
  assert.equal(pngBuf.readUInt32BE(physIdx + 8), 11811);
});

test('validateProductPayload enforces bounds and builds default template cleanly', () => {
  const invalid = validateProductPayload({
    name: 'Bad Range Sticker',
    minWidthMm: 200,
    maxWidthMm: 100,
    minHeightMm: 20,
    maxHeightMm: 100,
    defaultWidthMm: 150,
    defaultHeightMm: 50,
    materials: [{ id: 'vinyl', label: 'Matte Vinyl', multiplier: 1, finishNote: 'Outdoor' }],
  });
  assert.ok(invalid.error);

  const sticker = SEED_PRODUCTS[0];
  const valid = validateProductPayload({
    ...sticker,
    baseSetupFee: 14.5,
    bleedMm: 4,
  });
  assert.equal(valid.error, undefined);
  assert.equal(valid.normalized?.baseSetupFee, 14.5);
  assert.equal(valid.normalized?.bleedMm, 4);

  const tpl = buildDefaultTemplateForProduct(sticker);
  assert.equal(tpl.productId, sticker.id);
  assert.ok(tpl.canvasSpec.elements.length >= 2);
});

test('renderClientProofSvg substitutes CSV variables and includes trim/safe outlines', () => {
  const bib = SEED_PRODUCTS.find((p) => p.slug === 'tyvek-race-bib')!;
  const tpl = SEED_TEMPLATES.find((t) => t.productId === bib.id)!;
  const svg = renderClientProofSvg({
    product: bib,
    config: {
      widthMm: 210,
      heightMm: 148,
      orientation: 'landscape',
      materialId: 'tyvek-105g',
      quantity: 100,
    },
    design: tpl.canvasSpec,
    rowData: { bib_number: '777', athlete_name: 'KAI PARK · ELITE' },
  });

  assert.ok(svg.includes('viewBox="0 0 864 616"'));
  assert.ok(svg.includes('777'));
  assert.ok(svg.includes('KAI PARK · ELITE'));
  assert.ok(svg.includes('#B47B18'));
});

test('initial designer proof renders saved artwork rather than a placeholder', () => {
  const product = SEED_PRODUCTS.find((p) => p.slug === 'tyvek-race-bib')!;
  const template = SEED_TEMPLATES.find((entry) => entry.productId === product.id)!;
  const config = {
    widthMm: 210,
    heightMm: 148,
    orientation: 'landscape' as const,
    materialId: 'tyvek-105g',
    quantity: 100,
  };
  const preview = buildInitialProofPreview({
    product,
    config,
    artworkMode: 'designer',
    design: template.canvasSpec,
    rowData: { bib_number: '777', athlete_name: 'KAI PARK' },
  });

  assert.ok(preview.includes('777'));
  assert.equal(isArtworkProofPlaceholder(preview), false);
});

test('stamp 600 DPI PNG rasterization outputs true high-res pixel grid', async () => {
  const stamp = SEED_PRODUCTS.find((p) => p.slug === 'custom-rubber-stamp')!;
  const tpl = SEED_TEMPLATES.find((t) => t.productId === stamp.id)!;
  const bundle = await buildOrderProductionBundle({
    orderNumber: 'PR-2026-0600',
    divisionSlug: 'stamps',
    product: stamp,
    config: {
      widthMm: 70,
      heightMm: 35,
      orientation: 'landscape',
      materialId: 'self-inking',
      quantity: 5,
    },
    artworkMode: 'designer',
    design: tpl.canvasSpec,
  });

  const entry = bundle.manifest[0];
  assert.equal(entry.pngDpi, 600);
  // 70 * 600 / 25.4 = 1654px wide
  assert.ok((entry.widthPx ?? 0) >= 1650 && (entry.widthPx ?? 0) <= 1658);
  assert.ok(entry.files.some((f) => f.endsWith('_600DPI.png')));
});

test('resolveConfinedPath allows nested asset paths and blocks directory traversal', () => {
  const baseDir = path.resolve('/tmp/pressora-assets');
  const inside = resolveConfinedPath(baseDir, 'usr-1/file.pdf');
  assert.equal(inside, path.join(baseDir, 'usr-1', 'file.pdf'));
  assert.equal(resolveConfinedPath(baseDir, '../etc/passwd'), null);
  assert.equal(resolveConfinedPath(baseDir, '../../secret.json'), null);
});

test('resolveUserRole only honors the role assigned in Supabase', () => {
  assert.equal(resolveUserRole('admin'), 'admin');
  assert.equal(resolveUserRole('customer'), 'customer');
  assert.equal(resolveUserRole(undefined), 'customer');
  assert.equal(resolveUserRole('admin@example.com'), 'customer');
});

test('admin product-type filter matches any order item in the selected division', () => {
  const items = [{ divisionSlug: 'labels-stickers' }, { divisionSlug: 'mtb-boards' }];
  assert.equal(matchesOrderProductType(items, 'mtb-boards'), true);
  assert.equal(matchesOrderProductType(items, 'trophies'), false);
  assert.equal(matchesOrderProductType(items, 'ALL'), true);
});

test('admin customer profile updates accept only valid editable fields', () => {
  assert.deepEqual(
    parseAdminCustomerProfileUpdate({
      fullName: '  Sam Customer ',
      companyName: ' Example Co ',
      phone: ' 12345 ',
    }),
    { fullName: 'Sam Customer', companyName: 'Example Co', phone: '12345' }
  );
  assert.equal(
    parseAdminCustomerProfileUpdate({
      fullName: 'Sam Customer',
      companyName: '',
      phone: '',
      role: 'admin',
    }),
    null
  );
  assert.equal(
    parseAdminCustomerProfileUpdate({ fullName: ' ', companyName: '', phone: '' }),
    null
  );
});

test('normalizeSmtpPass strips spaces for Gmail App Passwords only', () => {
  assert.equal(normalizeSmtpPass('smtp.gmail.com', 'ab cd ef gh ij kl mn op'), 'abcdefghijklmnop');
  assert.equal(normalizeSmtpPass('smtp.sendgrid.net', 'pass word 123'), 'pass word 123');
});

test('dataValidation sanitizes IDs, CSV rows, and undefined keys', () => {
  assert.equal(isValidDocId('ord-123_abc'), true);
  assert.equal(isValidDocId('../bad'), false);
  assert.equal(sanitizeDocId('Bad / ID!!', 'doc'), 'Bad-ID');

  const cleaned = stripUndefinedDeep({
    a: 1,
    b: undefined,
    nested: { ok: 'yes', drop: undefined },
    arr: [{ keep: true, nope: undefined }],
  });
  assert.deepEqual(cleaned, {
    a: 1,
    nested: { ok: 'yes' },
    arr: [{ keep: true }],
  });

  const csv = sanitizeCsvRows([
    { bib_number: ' 101 ', athlete_name: 'Maya Lin' },
  ]);
  assert.deepEqual(csv, [{ bib_number: '101', athlete_name: 'Maya Lin' }]);
});

test('Stripe config detects test/live keys and fails closed for missing keys', () => {
  assert.equal(detectStripeEnvironment('sk_test_example'), 'stripe_test');
  assert.equal(detectStripeEnvironment('sk_live_example'), 'stripe_live');
  assert.equal(detectStripeEnvironment(''), 'unconfigured');
  assert.equal(detectStripeEnvironment('not-a-stripe-secret'), 'unconfigured');
  assert.equal(getPaymentConfig().modeLabel.length > 0, true);
});

test('Stripe converts INR amounts into paise and rejects invalid amounts', () => {
  assert.equal(getStripeAmountInMinorUnits(100.25), 10025);
  assert.throws(() => getStripeAmountInMinorUnits(0), /positive INR amount/);
  assert.throws(() => getStripeAmountInMinorUnits(Number.POSITIVE_INFINITY), /positive INR amount/);
});

test('Xero authorization uses the registered callback, state, and offline invoice scope', () => {
  const previousClientId = process.env.XERO_CLIENT_ID;
  const previousClientSecret = process.env.XERO_CLIENT_SECRET;
  process.env.XERO_CLIENT_ID = 'xero-client-test';
  process.env.XERO_CLIENT_SECRET = 'xero-secret-test';
  try {
    const url = new URL(
      buildXeroAuthorizationUrl(
        'state-test',
        'https://pressora-dhp.vercel.app/api/xero/callback'
      )
    );

    assert.equal(url.origin, 'https://login.xero.com');
    assert.equal(url.pathname, '/identity/connect/authorize');
    assert.equal(url.searchParams.get('client_id'), 'xero-client-test');
    assert.equal(
      url.searchParams.get('redirect_uri'),
      'https://pressora-dhp.vercel.app/api/xero/callback'
    );
    assert.equal(url.searchParams.get('state'), 'state-test');
    assert.equal(url.searchParams.get('scope'), 'offline_access accounting.invoices');
  } finally {
    if (previousClientId === undefined) delete process.env.XERO_CLIENT_ID;
    else process.env.XERO_CLIENT_ID = previousClientId;
    if (previousClientSecret === undefined) delete process.env.XERO_CLIENT_SECRET;
    else process.env.XERO_CLIENT_SECRET = previousClientSecret;
  }
});

test('Xero API errors include invoice and nested line-item validation details', () => {
  const message = getXeroApiErrorMessage({
    Message: 'A validation exception occurred',
    Elements: [{
      ValidationErrors: [{ Message: 'Invoice date is invalid.' }],
      LineItems: [{
        ValidationErrors: [{ Message: "TaxType 'VAT' is not valid." }],
      }],
    }],
  }, 400);

  assert.equal(
    message,
    "A validation exception occurred: Invoice date is invalid.; TaxType 'VAT' is not valid."
  );
});

