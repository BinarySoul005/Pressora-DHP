import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type Stripe from 'stripe';
import { supabaseAdmin } from './src/server/supabaseAdmin';
import {
  CUSTOMER_ASSETS_DIR,
  resolveConfinedPath,
} from './src/server/store';
import {
  getStripeAmountInMinorUnits,
  getStripeClient,
  getStripeWebhookSecret,
  getPaymentConfig,
} from './src/server/payments';
import { getEmailConfig, sendTransactionalEmail } from './src/server/mailer';
import {
  buildXeroAuthorizationUrl,
  completeXeroAuthorization,
  getXeroConfig,
  getXeroConnectionStatus,
  pushInvoicesToXero,
} from './src/server/xeroClient';
import { resolveUserRole } from './src/lib/adminConfig';
import { parseAdminCustomerProfileUpdate } from './src/lib/adminUtils';
import { calculateQuote } from './src/lib/pricing';
import {
  buildInvoicePdf,
  buildOrderProductionBundle,
  renderSingleArtworkFiles,
} from './src/lib/printEngine';
import type {
  DesignDocument,
  OrderItem,
  ProductConfiguration,
  ProductSpec,
  UserRole,
} from './src/lib/types';

const PORT = 3000;
const adminEmail = process.env.SUPABASE_ADMIN_EMAIL?.trim().toLowerCase() || '';
const rawVat = process.env.VAT_RATE?.trim() || '';
const parsedVat = rawVat ? Number(rawVat) : NaN;
const VAT_RATE = Number.isFinite(parsedVat) && parsedVat >= 0 ? parsedVat : 0.18;
const XERO_CALLBACK_PATH = '/api/xero/callback';

function getXeroRedirectUri(): string | null {
  const redirectUri = process.env.XERO_REDIRECT_URI?.trim();
  if (!redirectUri) return null;

  try {
    const url = new URL(redirectUri);
    const isLocalHttp =
      url.protocol === 'http:' &&
      (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
    if (
      (url.protocol !== 'https:' && !isLocalHttp) ||
      url.pathname !== XERO_CALLBACK_PATH ||
      url.search ||
      url.hash
    ) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

function getXeroAdminReturnUrl(result: 'connected' | 'cancelled' | 'failed'): string {
  const appUrl = (process.env.APP_URL?.trim() || 'https://pressora-dhp.vercel.app').replace(/\/+$/, '');
  return `${appUrl}/admin?xero=${result}`;
}

interface VerifiedSupabaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  role: UserRole;
}

interface AuthedRequest extends Request {
  user?: VerifiedSupabaseUser;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
});
const ARTWORK_BUCKET = 'pressora-artwork';

async function uploadArtwork(
  objectPath: string,
  bytes: Buffer,
  contentType: string
): Promise<void> {
  if (!supabaseAdmin) throw new Error('Supabase server credentials are not configured.');
  const { error } = await supabaseAdmin.storage
    .from(ARTWORK_BUCKET)
    .upload(objectPath, bytes, { contentType, upsert: false });
  if (error) throw error;
}

async function downloadArtwork(objectPath: string): Promise<Buffer> {
  if (!supabaseAdmin) throw new Error('Supabase server credentials are not configured.');
  const { data, error } = await supabaseAdmin.storage.from(ARTWORK_BUCKET).download(objectPath);
  if (!error && data) return Buffer.from(await data.arrayBuffer());

  const legacyPath = resolveConfinedPath(CUSTOMER_ASSETS_DIR, objectPath);
  if (legacyPath) {
    try {
      return await fs.readFile(legacyPath);
    } catch (legacyError) {
      if ((legacyError as NodeJS.ErrnoException).code !== 'ENOENT') throw legacyError;
    }
  }
  throw error || new Error('Artwork file was not found in cloud storage or legacy local storage.');
}

function isProductConfiguration(value: unknown): value is ProductConfiguration {
  if (!value || typeof value !== 'object') return false;
  const config = value as Record<string, unknown>;
  return (
    typeof config.widthMm === 'number' &&
    Number.isFinite(config.widthMm) &&
    typeof config.heightMm === 'number' &&
    Number.isFinite(config.heightMm) &&
    (config.orientation === 'portrait' || config.orientation === 'landscape') &&
    typeof config.materialId === 'string' &&
    typeof config.quantity === 'number' &&
    Number.isFinite(config.quantity)
  );
}

async function completeStripeCheckout(
  session: Stripe.Checkout.Session,
  expectedUserId?: string
): Promise<{ orderId: string; orderNumber: string; status: string }> {
  if (!supabaseAdmin) throw new Error('Supabase server credentials are not configured.');
  if (
    session.mode !== 'payment' ||
    session.payment_status !== 'paid' ||
    session.currency?.toLowerCase() !== 'inr'
  ) {
    throw new Error('Stripe Checkout session is not a paid INR payment.');
  }

  const orderId = session.metadata?.orderId;
  const userId = session.metadata?.userId;
  if (!orderId || !userId || (expectedUserId && userId !== expectedUserId)) {
    throw new Error('Stripe Checkout session does not match the signed-in customer.');
  }

  const { data: order, error: orderError } = await supabaseAdmin
    .from('orders')
    .select('id,order_number,user_id,status,payment_status,total_inc_vat')
    .eq('id', orderId)
    .maybeSingle();
  if (orderError) throw orderError;
  if (!order || order.user_id !== userId || session.client_reference_id !== order.id) {
    throw new Error('Stripe Checkout session does not match an order.');
  }
  if (session.amount_total !== getStripeAmountInMinorUnits(Number(order.total_inc_vat))) {
    throw new Error('Stripe Checkout amount does not match the order total.');
  }
  if (order.payment_status === 'paid') {
    return { orderId: order.id, orderNumber: order.order_number, status: order.status };
  }

  const paymentIntentId =
    typeof session.payment_intent === 'string'
      ? session.payment_intent
      : session.payment_intent?.id || session.id;
  const { data: updatedOrder, error: updateError } = await supabaseAdmin
    .from('orders')
    .update({
      payment_status: 'paid',
      payment_provider: 'stripe',
      payment_id: paymentIntentId,
      status: 'PROOF',
    })
    .eq('id', order.id)
    .eq('payment_status', 'unpaid')
    .select('id,order_number,status')
    .maybeSingle();
  if (updateError) throw updateError;
  if (updatedOrder) {
    return {
      orderId: updatedOrder.id,
      orderNumber: updatedOrder.order_number,
      status: updatedOrder.status,
    };
  }

  const { data: latestOrder, error: latestError } = await supabaseAdmin
    .from('orders')
    .select('id,order_number,status,payment_status')
    .eq('id', order.id)
    .maybeSingle();
  if (latestError) throw latestError;
  if (latestOrder?.payment_status === 'paid') {
    return {
      orderId: latestOrder.id,
      orderNumber: latestOrder.order_number,
      status: latestOrder.status,
    };
  }
  throw new Error('Could not record Stripe payment confirmation.');
}

async function attachUser(req: AuthedRequest, _res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  if (typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    next();
    return;
  }

  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    next();
    return;
  }

  try {
    if (!supabaseAdmin) throw new Error('Supabase server authentication is not configured');
    if (!supabaseAdmin) throw new Error('Supabase authentication is not configured');
    const { data, error } = await supabaseAdmin.auth.getUser(idToken);
    if (error || !data.user) throw error || new Error('Invalid Supabase session');
    const email = String(data.user.email || '').trim().toLowerCase();
    const emailVerified = Boolean(data.user.confirmed_at);
    const { data: profile, error: profileError } = await supabaseAdmin
      .from('users')
      .select('role')
      .eq('id', data.user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    req.user = {
      uid: data.user.id,
      email,
      emailVerified,
      name: String(data.user.user_metadata?.full_name || email.split('@')[0] || 'Pressora User'),
      role: resolveUserRole(profile?.role),
    };
  } catch {
    req.user = undefined;
  }
  next();
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required. Please sign in again.' });
    return;
  }
  if (!req.user.emailVerified) {
    res.status(403).json({ error: 'Please verify your email address before performing this action.' });
    return;
  }
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  if (!req.user.emailVerified || req.user.role !== 'admin') {
    res.status(403).json({
      error: 'Administrator privileges are restricted to the designated admin account.',
    });
    return;
  }
  next();
}

export async function createServerApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.post(
    '/api/webhooks/stripe',
    express.raw({ type: 'application/json' }),
    async (req, res) => {
      let stripe: Stripe | null;
      try {
        stripe = getStripeClient();
      } catch (error) {
        console.error('Invalid Stripe secret key configuration:', error);
        res.status(503).json({ error: 'Stripe secret key configuration is invalid.' });
        return;
      }
      const webhookSecret = getStripeWebhookSecret();
      const signature = req.headers['stripe-signature'];
      if (!stripe || !webhookSecret) {
        res.status(503).json({ error: 'Stripe webhook credentials are not configured.' });
        return;
      }
      if (typeof signature !== 'string' || !Buffer.isBuffer(req.body)) {
        res.status(400).json({ error: 'Invalid Stripe webhook request.' });
        return;
      }

      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(req.body, signature, webhookSecret);
      } catch {
        res.status(400).json({ error: 'Stripe webhook signature verification failed.' });
        return;
      }

      if (
        event.type === 'checkout.session.completed' ||
        event.type === 'checkout.session.async_payment_succeeded'
      ) {
        try {
          const checkoutSession = await stripe.checkout.sessions.retrieve(
            (event.data.object as Stripe.Checkout.Session).id
          );
          if (checkoutSession.payment_status === 'paid') {
            await completeStripeCheckout(checkoutSession);
          }
        } catch (error) {
          console.error('Could not process Stripe Checkout webhook:', error);
          res.status(500).json({ error: 'Could not process Stripe payment event.' });
          return;
        }
      }

      res.json({ received: true });
    }
  );
  app.use(express.json({ limit: '15mb' }));
  app.use(cookieParser());
  app.use(attachUser);

  app.get('/api/orders/:id/items/:itemId/artwork', requireAuth, async (req: AuthedRequest, res) => {
    if (!supabaseAdmin) {
      res.status(503).json({ error: 'Supabase server credentials are not configured.' });
      return;
    }

    const { data: order, error: orderError } = await supabaseAdmin
      .from('orders')
      .select('id,user_id')
      .eq('id', req.params.id)
      .maybeSingle();
    if (orderError) {
      res.status(500).json({ error: 'Could not load the order.' });
      return;
    }
    if (!order || (req.user!.role !== 'admin' && order.user_id !== req.user!.uid)) {
      res.status(404).json({ error: 'Artwork not found.' });
      return;
    }

    const { data: item, error: itemError } = await supabaseAdmin
      .from('order_items')
      .select('artwork_mode,uploaded_file_path,uploaded_file_name')
      .eq('id', req.params.itemId)
      .eq('order_id', order.id)
      .maybeSingle();
    if (itemError) {
      res.status(500).json({ error: 'Could not load the artwork record.' });
      return;
    }
    if (item?.artwork_mode !== 'upload' || !item.uploaded_file_path) {
      res.status(404).json({ error: 'Uploaded artwork not found.' });
      return;
    }

    const extension = path.extname(item.uploaded_file_name || '').toLowerCase();
    const contentTypeByExtension: Record<string, string> = {
      '.pdf': 'application/pdf',
      '.svg': 'image/svg+xml',
      '.ai': 'application/postscript',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
    };
    const contentType = contentTypeByExtension[extension];
    if (!contentType) {
      res.status(415).json({ error: 'This artwork format cannot be previewed.' });
      return;
    }

    try {
      const artwork = await downloadArtwork(item.uploaded_file_path);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `inline; filename="artwork${extension}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(artwork);
    } catch (error) {
      console.error('Could not load customer artwork preview:', error);
      res.status(502).json({ error: 'Could not load the original artwork.' });
    }
  });

  // ---------------------------------------------------------------------------
  // AUTH VERIFICATION & INTEGRATIONS CONFIG
  // ---------------------------------------------------------------------------
  app.get('/api/auth/me', (req: AuthedRequest, res) => {
    res.json({ user: req.user ?? null });
  });

  app.get('/api/payments/config', (_req, res) => {
    const payment = getPaymentConfig();
    res.json({
      mode: payment.mode,
      environment: payment.environment,
      isTestMode: payment.isTestMode,
      modeLabel: payment.modeLabel,
      webhookConfigured: payment.webhookConfigured,
    });
  });

  // ---------------------------------------------------------------------------
  // STRIPE CHECKOUT
  // ---------------------------------------------------------------------------
  app.post('/api/payments/stripe/checkout', requireAuth, async (req: AuthedRequest, res) => {
    let stripe: Stripe | null;
    try {
      stripe = getStripeClient();
    } catch (error) {
      console.error('Invalid Stripe secret key configuration:', error);
      res.status(503).json({ error: 'Stripe secret key configuration is invalid.' });
      return;
    }
    if (!stripe || !supabaseAdmin) {
      res.status(503).json({ error: 'Stripe or Supabase server credentials are not configured.' });
      return;
    }
    if (process.env.NODE_ENV === 'production' && !getStripeWebhookSecret()) {
      res.status(503).json({ error: 'Stripe webhook verification must be configured in production.' });
      return;
    }

    const orderId = typeof req.body?.orderId === 'string' ? req.body.orderId.trim() : '';
    if (!orderId) {
      res.status(400).json({ error: 'An order ID is required for Stripe Checkout.' });
      return;
    }

    try {
      const { data: order, error } = await supabaseAdmin
        .from('orders')
        .select('id,order_number,user_id,status,payment_status,total_inc_vat,customer_email')
        .eq('id', orderId)
        .maybeSingle();
      if (error) throw error;
      if (!order || order.user_id !== req.user!.uid) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (order.payment_status === 'paid') {
        res.status(409).json({ error: 'This order has already been paid.' });
        return;
      }

      const { data: item, error: itemError } = await supabaseAdmin
        .from('order_items')
        .select('product_id,config')
        .eq('order_id', order.id)
        .maybeSingle();
      if (itemError) throw itemError;
      if (!item || !isProductConfiguration(item.config)) {
        res.status(400).json({ error: 'Order product configuration is invalid.' });
        return;
      }

      const { data: productRow, error: productError } = await supabaseAdmin
        .from('products')
        .select('*')
        .eq('id', item.product_id)
        .maybeSingle();
      if (productError) throw productError;
      if (!productRow) {
        res.status(400).json({ error: 'The order product is no longer available in the catalog.' });
        return;
      }
      const product: ProductSpec = {
        id: productRow.id,
        divisionId: productRow.division_id,
        divisionSlug: productRow.division_slug,
        slug: productRow.slug,
        name: productRow.name,
        description: productRow.description,
        minWidthMm: Number(productRow.min_width_mm),
        maxWidthMm: Number(productRow.max_width_mm),
        minHeightMm: Number(productRow.min_height_mm),
        maxHeightMm: Number(productRow.max_height_mm),
        defaultWidthMm: Number(productRow.default_width_mm),
        defaultHeightMm: Number(productRow.default_height_mm),
        bleedMm: Number(productRow.bleed_mm),
        safeMarginMm: Number(productRow.safe_margin_mm),
        outputDpi: productRow.output_dpi,
        supportsCsvMerge: productRow.supports_csv_merge,
        baseSetupFee: Number(productRow.base_setup_fee),
        ratePerCm2: Number(productRow.rate_per_cm2),
        minUnitPrice: Number(productRow.min_unit_price),
        materials: productRow.materials,
        sizePresets: productRow.size_presets,
      };
      const expectedTotal = calculateQuote(product, item.config, VAT_RATE).totalIncVat;
      if (
        getStripeAmountInMinorUnits(Number(order.total_inc_vat)) !==
        getStripeAmountInMinorUnits(expectedTotal)
      ) {
        res.status(400).json({ error: 'Order total does not match the current catalog price.' });
        return;
      }

      const rawAppUrl =
        process.env.APP_URL?.trim() ||
        (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:3000');
      if (!rawAppUrl) throw new Error('APP_URL must be configured before accepting payments.');
      const appUrl = new URL(rawAppUrl);
      if (process.env.NODE_ENV === 'production' && appUrl.protocol !== 'https:') {
        throw new Error('APP_URL must use HTTPS in production.');
      }

      const amount = getStripeAmountInMinorUnits(Number(order.total_inc_vat));
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        customer_email: order.customer_email,
        client_reference_id: order.id,
        metadata: { orderId: order.id, userId: order.user_id },
        payment_intent_data: {
          metadata: { orderId: order.id, userId: order.user_id },
        },
        line_items: [
          {
            price_data: {
              currency: 'inr',
              product_data: { name: `Pressora Order ${order.order_number}` },
              unit_amount: amount,
            },
            quantity: 1,
          },
        ],
        success_url: `${appUrl.origin}/dashboard?stripe_session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${appUrl.origin}/dashboard?payment=cancelled&order_id=${encodeURIComponent(order.id)}`,
      });
      if (!session.url) throw new Error('Stripe did not return a Checkout URL.');
      res.json({ sessionId: session.id, checkoutUrl: session.url });
    } catch (error) {
      res.status(502).json({
        error: error instanceof Error ? error.message : 'Could not create Stripe Checkout session.',
      });
    }
  });

  app.post('/api/payments/stripe/confirm', requireAuth, async (req: AuthedRequest, res) => {
    let stripe: Stripe | null;
    try {
      stripe = getStripeClient();
    } catch (error) {
      console.error('Invalid Stripe secret key configuration:', error);
      res.status(503).json({ error: 'Stripe secret key configuration is invalid.' });
      return;
    }
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
    if (!stripe) {
      res.status(503).json({ error: 'Stripe is not configured on the server.' });
      return;
    }
    if (!sessionId.startsWith('cs_')) {
      res.status(400).json({ error: 'A valid Stripe Checkout session ID is required.' });
      return;
    }

    try {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      const order = await completeStripeCheckout(session, req.user!.uid);
      res.json(order);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Could not verify Stripe payment.',
      });
    }
  });

  app.post(
    '/api/orders/:id/proofs/:proofId/action',
    requireAuth,
    async (req: AuthedRequest, res) => {
      if (!supabaseAdmin) {
        res.status(503).json({ error: 'Supabase server credentials are not configured.' });
        return;
      }
      const action = req.body?.action;
      if (action !== 'approved' && action !== 'changes_requested') {
        res.status(400).json({ error: 'Action must be approved or changes_requested.' });
        return;
      }

      const { data: order, error: orderError } = await supabaseAdmin
        .from('orders')
        .select('id,user_id,payment_status')
        .eq('id', req.params.id)
        .maybeSingle();
      if (orderError) {
        res.status(500).json({ error: 'Could not load the order.' });
        return;
      }
      if (!order || order.user_id !== req.user!.uid) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (action === 'approved' && order.payment_status !== 'paid') {
        res.status(400).json({ error: 'Payment must be complete before approving a proof.' });
        return;
      }

      const { data: proof, error: proofError } = await supabaseAdmin
        .from('proof_versions')
        .select('id,status')
        .eq('id', req.params.proofId)
        .eq('order_id', order.id)
        .maybeSingle();
      if (proofError) {
        res.status(500).json({ error: 'Could not load the proof.' });
        return;
      }
      if (!proof || proof.status !== 'pending') {
        res.status(404).json({ error: 'Pending proof not found.' });
        return;
      }

      const comment =
        typeof req.body?.comment === 'string' ? req.body.comment.slice(0, 1000) : null;
      const { error: approvalError } = await supabaseAdmin.from('proof_approvals').insert({
        id: `pa-${crypto.randomUUID()}`,
        order_id: order.id,
        proof_version_id: proof.id,
        user_id: req.user!.uid,
        action,
        comment,
      });
      if (approvalError) {
        res.status(500).json({ error: 'Could not record the proof decision.' });
        return;
      }

      const { error: updateProofError } = await supabaseAdmin
        .from('proof_versions')
        .update({
          status: action,
          revision_notes: action === 'changes_requested' ? comment || 'Revision requested by customer' : undefined,
        })
        .eq('id', proof.id);
      if (updateProofError) {
        res.status(500).json({ error: 'Could not update proof status.' });
        return;
      }
      if (action === 'approved') {
        const { error: updateOrderError } = await supabaseAdmin
          .from('orders')
          .update({
            status: 'PRODUCTION',
            production_files_unlocked: true,
            approved_proof_version_id: proof.id,
          })
          .eq('id', order.id);
        if (updateOrderError) {
          res.status(500).json({ error: 'Could not advance the approved order.' });
          return;
        }
      }
      res.json({ success: true });
    }
  );

  // ---------------------------------------------------------------------------
  // CUSTOMER ARTWORK UPLOAD (UID-CONFINED)
  // ---------------------------------------------------------------------------
  app.post('/api/upload', requireAuth, upload.single('file'), async (req: AuthedRequest, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No artwork file uploaded' });
      return;
    }
    const ext = path.extname(file.originalname).toLowerCase();
    const allowed = ['.pdf', '.svg', '.ai', '.png', '.jpg', '.jpeg'];
    if (!allowed.includes(ext)) {
      res.status(400).json({ error: 'Accepted formats: PDF, SVG, AI, PNG, JPG.' });
      return;
    }

    const safeName = `${crypto.randomUUID()}_${file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const objectPath = `${req.user!.uid}/${safeName}`;
    const contentTypeByExtension: Record<string, string> = {
      '.pdf': 'application/pdf',
      '.svg': 'image/svg+xml',
      '.ai': 'application/postscript',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
    };
    try {
      await uploadArtwork(objectPath, file.buffer, contentTypeByExtension[ext]);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? `Artwork storage failed: ${err.message}` : 'Artwork storage failed.',
      });
      return;
    }

    let previewSvg: string | null = null;
    if (ext === '.svg') {
      previewSvg = file.buffer.toString('utf8').slice(0, 240000);
    } else if (['.png', '.jpg', '.jpeg'].includes(ext) && file.buffer.length <= 160000) {
      const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
      const b64 = file.buffer.toString('base64');
      previewSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 420"><rect width="600" height="420" fill="#FFFFFF"/><image href="data:${mime};base64,${b64}" x="24" y="24" width="552" height="372" preserveAspectRatio="xMidYMid meet"/></svg>`;
    }

    res.json({
      fileName: file.originalname,
      filePath: objectPath,
      previewSvg,
      sizeBytes: file.size,
    });
  });

  // ---------------------------------------------------------------------------
  // TRANSACTIONAL EMAIL DISPATCH (OPEN-RELAY GUARDED)
  // ---------------------------------------------------------------------------
  app.post('/api/emails/dispatch', requireAuth, async (req: AuthedRequest, res) => {
    const { to, subject, text, eventType } = req.body ?? {};
    const recipientRaw = String(to || '').trim();
    const workshopEmail = (process.env.WORKSHOP_ALERT_EMAIL?.trim() || adminEmail).toLowerCase();
    const resolvedRecipient =
      recipientRaw === '__WORKSHOP_ALERT__' ? workshopEmail : recipientRaw;

    if (!resolvedRecipient || !resolvedRecipient.includes('@')) {
      res.status(400).json({ error: 'Valid recipient email address is required.' });
      return;
    }

    const isAdmin = req.user!.role === 'admin';
    const recipientLower = resolvedRecipient.toLowerCase();
    if (
      !isAdmin &&
      recipientLower !== req.user!.email &&
      recipientLower !== workshopEmail
    ) {
      res.status(403).json({
        error: 'Customers can only trigger notifications to their own verified email or the workshop inbox.',
      });
      return;
    }

    const result = await sendTransactionalEmail({
      to: resolvedRecipient,
      subject: String(subject || 'Pressora Notification').slice(0, 240),
      text: String(text || '').slice(0, 8000),
    });

    res.json({
      ...result,
      recipient: resolvedRecipient,
      eventType: eventType || 'TEST_EMAIL',
      createdAt: new Date().toISOString(),
    });
  });

  // ---------------------------------------------------------------------------
  // VAT PDF INVOICE & PROOF-GATED PRODUCTION BUNDLE GENERATION
  // ---------------------------------------------------------------------------
  app.post('/api/orders/:id/invoice', requireAuth, async (req: AuthedRequest, res) => {
    if (!supabaseAdmin) {
      res.status(503).json({ error: 'Supabase server credentials are not configured.' });
      return;
    }
    const { data: order, error: orderError } = await supabaseAdmin
      .from('orders')
      .select('id,order_number,user_id,customer_email,customer_name,subtotal_ex_vat,discount_amount,vat_rate,vat_amount,total_inc_vat,created_at,payment_status')
      .eq('id', req.params.id)
      .maybeSingle();
    if (orderError) {
      res.status(500).json({ error: 'Could not load the order from Supabase.' });
      return;
    }
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (req.user!.role !== 'admin' && order.user_id !== req.user!.uid) {
      res.status(403).json({ error: 'You do not have permission to download this invoice.' });
      return;
    }
    if (order.payment_status !== 'paid') {
      res.status(403).json({ error: 'A receipt is available after payment is confirmed.' });
      return;
    }
    const { data: items, error: itemsError } = await supabaseAdmin
      .from('order_items')
      .select('product_name,config,line_total_ex_vat')
      .eq('order_id', order.id);
    if (itemsError) {
      res.status(500).json({ error: 'Could not load the order items.' });
      return;
    }
    if (!items?.length) {
      res.status(400).json({ error: 'Order line item missing.' });
      return;
    }

    const pdfBytes = await buildInvoicePdf({
      orderNumber: order.order_number,
      createdAt: order.created_at,
      customerName: order.customer_name,
      customerEmail: order.customer_email,
      items: items.map((item) => ({
        productName: item.product_name,
        config: item.config as ProductConfiguration,
        lineTotalExVat: Number(item.line_total_ex_vat),
      })),
      subtotalExVat: Number(order.subtotal_ex_vat),
      discountAmount: Number(order.discount_amount),
      vatRate: Number(order.vat_rate),
      vatAmount: Number(order.vat_amount),
      totalIncVat: Number(order.total_inc_vat),
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Invoice_${order.order_number}.pdf"`);
    res.send(Buffer.from(pdfBytes));
  });

  app.post('/api/orders/:id/production-files', requireAdmin, async (req: AuthedRequest, res) => {
    if (!supabaseAdmin) {
      res.status(503).json({ error: 'Supabase server credentials are not configured.' });
      return;
    }
    const { data: order, error: orderError } = await supabaseAdmin
      .from('orders')
      .select('id,order_number,payment_status,production_files_unlocked,approved_proof_version_id')
      .eq('id', req.params.id)
      .maybeSingle();
    if (orderError) {
      res.status(500).json({ error: 'Could not load the order from Supabase.' });
      return;
    }
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.payment_status !== 'paid') {
      res.status(403).json({
        error: 'A paid order is required before releasing production files.',
      });
      return;
    }
    if (!order.production_files_unlocked || !order.approved_proof_version_id) {
      res.status(403).json({
        error: 'Production files are locked until the customer approves a proof.',
      });
      return;
    }

    const { data: approvedProof, error: proofError } = await supabaseAdmin
      .from('proof_versions')
      .select('id,status')
      .eq('id', order.approved_proof_version_id)
      .eq('order_id', order.id)
      .maybeSingle();
    if (proofError) {
      res.status(500).json({ error: 'Could not verify the approved proof.' });
      return;
    }
    if (approvedProof?.status !== 'approved') {
      res.status(403).json({ error: 'Production files require an approved proof version.' });
      return;
    }

    const { data: itemRow, error: itemError } = await supabaseAdmin
      .from('order_items')
      .select('*')
      .eq('order_id', order.id)
      .limit(1)
      .maybeSingle();
    if (itemError) {
      res.status(500).json({ error: 'Could not load the order artwork.' });
      return;
    }
    if (!itemRow) {
      res.status(400).json({ error: 'Order line item missing.' });
      return;
    }

    const { data: productRow, error: productError } = await supabaseAdmin
      .from('products')
      .select('*')
      .eq('id', itemRow.product_id)
      .maybeSingle();
    if (productError) {
      res.status(500).json({ error: 'Could not load the product specification.' });
      return;
    }
    if (!productRow) {
      res.status(404).json({ error: 'Product specification not found.' });
      return;
    }

    const item: OrderItem = {
      id: itemRow.id,
      orderId: itemRow.order_id,
      productId: itemRow.product_id,
      savedDesignId: itemRow.saved_design_id,
      divisionSlug: itemRow.division_slug,
      productName: itemRow.product_name,
      config: itemRow.config as ProductConfiguration,
      artworkMode: itemRow.artwork_mode,
      designJson: itemRow.design_json as DesignDocument | null,
      uploadedFileName: itemRow.uploaded_file_name,
      uploadedFilePath: itemRow.uploaded_file_path,
      csvRows: itemRow.csv_rows as Record<string, string>[] | null,
      unitPriceExVat: Number(itemRow.unit_price_ex_vat),
      lineTotalExVat: Number(itemRow.line_total_ex_vat),
    };
    const product: ProductSpec = {
      id: productRow.id,
      divisionId: productRow.division_id,
      divisionSlug: productRow.division_slug,
      slug: productRow.slug,
      name: productRow.name,
      description: productRow.description,
      minWidthMm: Number(productRow.min_width_mm),
      maxWidthMm: Number(productRow.max_width_mm),
      minHeightMm: Number(productRow.min_height_mm),
      maxHeightMm: Number(productRow.max_height_mm),
      defaultWidthMm: Number(productRow.default_width_mm),
      defaultHeightMm: Number(productRow.default_height_mm),
      bleedMm: Number(productRow.bleed_mm),
      safeMarginMm: Number(productRow.safe_margin_mm),
      outputDpi: productRow.output_dpi,
      supportsCsvMerge: productRow.supports_csv_merge,
      baseSetupFee: Number(productRow.base_setup_fee),
      ratePerCm2: Number(productRow.rate_per_cm2),
      minUnitPrice: Number(productRow.min_unit_price),
      materials: productRow.materials,
      sizePresets: productRow.size_presets,
    };

    let uploadedBytes: Buffer | null = null;
    if (item.artworkMode === 'upload') {
      if (!item.uploadedFilePath) {
        res.status(400).json({ error: 'The order is missing its uploaded artwork file.' });
        return;
      }
      try {
        uploadedBytes = await downloadArtwork(item.uploadedFilePath);
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? `Could not retrieve artwork: ${err.message}` : 'Could not retrieve artwork.',
        });
        return;
      }
    } else if (!item.designJson) {
      res.status(400).json({ error: 'The order is missing its saved designer artwork.' });
      return;
    }

    const bundle = await buildOrderProductionBundle({
      orderNumber: order.order_number,
      divisionSlug: item.divisionSlug,
      product,
      config: item.config,
      artworkMode: item.artworkMode,
      design: item.designJson,
      uploadedBytes,
      uploadedExtension: item.uploadedFileName?.split('.').pop() || 'pdf',
      csvRows: item.csvRows,
    });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${bundle.folderName}.zip"`);
    res.send(bundle.zipBuffer);
  });

  // ---------------------------------------------------------------------------
  // ADMIN-ONLY HELPERS (REVISED PROOF RENDER, INTEGRATIONS, XERO API SYNC)
  // ---------------------------------------------------------------------------
  app.post('/api/admin/xero/connect', requireAdmin, async (_req: AuthedRequest, res) => {
    const config = getXeroConfig();
    if (!config.configured) {
      res.status(503).json({
        error: 'Set XERO_CLIENT_ID and XERO_CLIENT_SECRET in the server environment first.',
      });
      return;
    }

    const redirectUri = getXeroRedirectUri();
    if (!redirectUri) {
      res.status(503).json({
        error: `Set XERO_REDIRECT_URI to the exact callback URL ending in ${XERO_CALLBACK_PATH}.`,
      });
      return;
    }
    if (!supabaseAdmin) {
      res.status(503).json({ error: 'Supabase server credentials are not configured.' });
      return;
    }

    const state = crypto.randomBytes(32).toString('hex');
    const stateHash = crypto.createHash('sha256').update(state).digest('hex');
    try {
      const authorizationUrl = buildXeroAuthorizationUrl(state, redirectUri);
      const { error } = await supabaseAdmin.from('xero_oauth_states').insert({
        state_hash: stateHash,
        initiated_by: _req.user!.uid,
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      });
      if (error) {
        console.error('Could not store Xero OAuth state:', error);
        res.status(500).json({
          error: 'Could not start Xero authorization. Apply the Xero OAuth migration and retry.',
        });
        return;
      }
      res.json({ authorizationUrl });
    } catch (error) {
      console.error('Could not start Xero authorization:', error);
      res.status(500).json({ error: 'Could not start Xero authorization.' });
    }
  });

  app.get('/api/xero/callback', async (req, res) => {
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    if (!/^[0-9a-f]{64}$/i.test(state)) {
      res.status(400).json({ error: 'Invalid Xero authorization state.' });
      return;
    }
    if (!supabaseAdmin) {
      res.status(503).json({ error: 'Supabase server credentials are not configured.' });
      return;
    }

    const stateHash = crypto.createHash('sha256').update(state).digest('hex');
    const now = new Date().toISOString();
    try {
      const { data: stateRecord, error: stateError } = await supabaseAdmin
        .from('xero_oauth_states')
        .update({ consumed_at: now })
        .eq('state_hash', stateHash)
        .is('consumed_at', null)
        .gt('expires_at', now)
        .select('initiated_by')
        .maybeSingle();
      if (stateError) {
        console.error('Could not validate Xero OAuth state:', stateError);
        res.status(500).json({
          error: 'Could not validate Xero authorization. Apply the Xero OAuth migration and retry.',
        });
        return;
      }
      if (!stateRecord) {
        res.redirect(303, getXeroAdminReturnUrl('failed'));
        return;
      }

      if (typeof req.query.error === 'string') {
        res.redirect(303, getXeroAdminReturnUrl('cancelled'));
        return;
      }

      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const redirectUri = getXeroRedirectUri();
      if (!code || !redirectUri) {
        res.redirect(303, getXeroAdminReturnUrl('failed'));
        return;
      }

      await completeXeroAuthorization(code, redirectUri, stateRecord.initiated_by);
      res.redirect(303, getXeroAdminReturnUrl('connected'));
    } catch (error) {
      console.error('Xero authorization callback failed:', error);
      res.redirect(303, getXeroAdminReturnUrl('failed'));
    }
  });

  app.get('/api/admin/integrations', requireAdmin, async (_req, res) => {
    const paymentCfg = getPaymentConfig();
    const emailCfg = getEmailConfig();
    const xeroCfg = getXeroConfig();
    let xeroConnection: Awaited<ReturnType<typeof getXeroConnectionStatus>>;
    try {
      xeroConnection = await getXeroConnectionStatus();
    } catch (error) {
      console.error('Could not load Xero connection status:', error);
      res.status(503).json({ error: 'Could not load Xero status. Apply the Xero OAuth migration and retry.' });
      return;
    }
    res.json({
      paymentMode: paymentCfg.mode,
      paymentEnvironment: paymentCfg.environment,
      paymentModeLabel: paymentCfg.modeLabel,
      stripeWebhookConfigured: paymentCfg.webhookConfigured,
      emailProvider: emailCfg.provider,
      emailConfigured: emailCfg.configured,
      xeroConfigured: xeroCfg.configured && xeroConnection.connected,
      xeroCredentialsConfigured: xeroConnection.credentialsConfigured,
      xeroConnected: xeroConnection.connected,
      xeroConnectionName: xeroConnection.tenantName,
      workshopAlertEmail: process.env.WORKSHOP_ALERT_EMAIL?.trim() || adminEmail,
    });
  });

  app.patch('/api/admin/users/:userId', requireAdmin, async (req: AuthedRequest, res) => {
    if (!supabaseAdmin) {
      res.status(503).json({ error: 'Supabase server credentials are not configured.' });
      return;
    }

    const { userId } = req.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
      res.status(400).json({ error: 'A valid customer ID is required.' });
      return;
    }

    const profile = parseAdminCustomerProfileUpdate(req.body);
    if (!profile) {
      res.status(400).json({
        error: 'Provide a name (up to 120 characters), company (up to 160), and phone (up to 40).',
      });
      return;
    }

    try {
      const { data, error } = await supabaseAdmin
        .from('users')
        .update({
          full_name: profile.fullName,
          company_name: profile.companyName,
          phone: profile.phone,
          updated_at: new Date().toISOString(),
        })
        .eq('id', userId)
        .eq('role', 'customer')
        .select('id')
        .maybeSingle();

      if (error) {
        console.error('Could not update customer profile:', error);
        res.status(500).json({ error: 'Could not save the customer profile.' });
        return;
      }
      if (!data) {
        res.status(404).json({ error: 'Customer profile not found.' });
        return;
      }

      res.json({ success: true });
    } catch (error) {
      console.error('Could not update customer profile:', error);
      res.status(500).json({ error: 'Could not save the customer profile.' });
    }
  });

  app.post(
    '/api/admin/render/revised-proof',
    requireAdmin,
    upload.single('file'),
    async (req, res) => {
      const file = req.file;
      const orderUserId = String(req.body?.orderUserId || 'admin').replace(/[^a-zA-Z0-9_-]/g, '');
      const nextLabel = String(req.body?.nextLabel || 'v2').slice(0, 16);
      const product = req.body?.productJson ? (JSON.parse(String(req.body.productJson)) as ProductSpec) : null;
      const item = req.body?.itemJson ? (JSON.parse(String(req.body.itemJson)) as OrderItem) : null;
      const headlineOverride =
        typeof req.body?.headline === 'string' ? req.body.headline : undefined;
      const subtextOverride =
        typeof req.body?.subtext === 'string' ? req.body.subtext : undefined;

      if (!product || !item) {
        res.status(400).json({ error: 'Order item and product specification are required.' });
        return;
      }

      if (file) {
        const ext = path.extname(file.originalname).toLowerCase();
        if (!['.pdf', '.svg', '.png', '.jpg', '.jpeg'].includes(ext)) {
          res.status(400).json({ error: 'Accepted revised proof formats: PDF, SVG, PNG, JPG.' });
          return;
        }
        const safeName = `${crypto.randomUUID()}_${nextLabel}_${file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
        const objectPath = `${orderUserId}/${safeName}`;
        const contentTypeByExtension: Record<string, string> = {
          '.pdf': 'application/pdf',
          '.svg': 'image/svg+xml',
          '.png': 'image/png',
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
        };
        try {
          await uploadArtwork(objectPath, file.buffer, contentTypeByExtension[ext]);
        } catch (err) {
          res.status(502).json({
            error: err instanceof Error ? `Proof storage failed: ${err.message}` : 'Proof storage failed.',
          });
          return;
        }

        const updatedItem: OrderItem = {
          ...item,
          artworkMode: 'upload',
          uploadedFileName: file.originalname,
          uploadedFilePath: objectPath,
        };

        let previewSvg = '';
        if (ext === '.svg') {
          previewSvg = file.buffer.toString('utf8').slice(0, 240000);
        } else if (['.png', '.jpg', '.jpeg'].includes(ext) && file.buffer.length <= 160000) {
          const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
          const b64 = file.buffer.toString('base64');
          previewSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 420"><rect width="600" height="420" fill="#FFFFFF"/><image href="data:${mime};base64,${b64}" x="24" y="24" width="552" height="372" preserveAspectRatio="xMidYMid meet"/></svg>`;
        } else {
          const escapedName = file.originalname
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
          previewSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 460 280"><rect width="460" height="280" fill="#FFFFFF"/><rect x="20" y="20" width="420" height="240" fill="none" stroke="#C82D1B" stroke-dasharray="6 4" stroke-width="2"/><text x="230" y="122" text-anchor="middle" font-family="monospace" font-size="14" fill="#141413">REVISED PROOF ${nextLabel.toUpperCase()} READY</text><text x="230" y="150" text-anchor="middle" font-family="monospace" font-size="12" fill="#C82D1B">${escapedName}</text></svg>`;
        }

        res.json({ previewSvg, updatedItem });
        return;
      }

      if (item.artworkMode === 'designer' && item.designJson) {
        let textIdx = 0;
        const firstCsvRow =
          Array.isArray(item.csvRows) && item.csvRows.length > 0 ? { ...item.csvRows[0] } : null;

        const updatedElements = item.designJson.elements.map((el) => {
          if (el.type !== 'text') return el;
          const currentIdx = textIdx++;
          if (currentIdx === 0 && headlineOverride !== undefined) {
            if (firstCsvRow && el.variableKey) firstCsvRow[el.variableKey] = headlineOverride;
            return { ...el, text: headlineOverride };
          }
          if (currentIdx === 1 && subtextOverride !== undefined) {
            if (firstCsvRow && el.variableKey) firstCsvRow[el.variableKey] = subtextOverride;
            return { ...el, text: subtextOverride };
          }
          return el;
        });

        const updatedDesign: DesignDocument = {
          ...item.designJson,
          elements: updatedElements,
        };
        const updatedCsvRows =
          firstCsvRow && Array.isArray(item.csvRows) && item.csvRows.length > 0
            ? [firstCsvRow, ...item.csvRows.slice(1)]
            : item.csvRows;

        const rendered = await renderSingleArtworkFiles({
          product,
          config: item.config,
          design: updatedDesign,
          rowData: updatedCsvRows && updatedCsvRows.length > 0 ? updatedCsvRows[0] : undefined,
        });

        res.json({
          previewSvg: rendered.svgString,
          updatedItem: {
            ...item,
            designJson: updatedDesign,
            csvRows: updatedCsvRows,
          },
        });
        return;
      }

      res.json({ previewSvg: String(req.body?.fallbackSvg || ''), updatedItem: item });
    }
  );

  app.post('/api/admin/exports/xero/sync', requireAdmin, async (req, res) => {
    const xeroCfg = getXeroConfig();
    if (!xeroCfg.configured) {
      res.status(400).json({
        error: 'Xero API credentials are missing. Set XERO_CLIENT_ID and XERO_CLIENT_SECRET.',
      });
      return;
    }

    const { orders } = (req.body ?? {}) as {
      orders?: Array<{ id: string; orderNumber: string; xeroPayload: Record<string, unknown> }>;
    };
    if (!Array.isArray(orders) || orders.length === 0) {
      res.json({ syncedCount: 0, synced: [], message: 'All paid orders are already synced to Xero.' });
      return;
    }

    try {
      const xeroConnection = await getXeroConnectionStatus();
      if (!xeroConnection.connected) {
        res.status(400).json({ error: 'Connect Xero from the Admin Console before syncing invoices.' });
        return;
      }
      const synced = await pushInvoicesToXero(orders.map((o) => o.xeroPayload));
      const mapped = synced
        .map((item) => {
          const match = orders.find((o) => o.orderNumber === item.reference);
          return match ? { orderId: match.id, invoiceId: item.invoiceId } : null;
        })
        .filter((x): x is { orderId: string; invoiceId: string } => Boolean(x));

      res.json({
        syncedCount: mapped.length,
        synced: mapped,
        message: `Synced ${mapped.length} invoice(s) to Xero.`,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Xero API sync failed',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // VITE / STATIC SERVING
  // ---------------------------------------------------------------------------
  if (!process.env.VERCEL && process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (!process.env.VERCEL) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

if (!process.env.VERCEL) {
  void createServerApp()
    .then((app) => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(`Pressora Web-to-Print server listening on http://localhost:${PORT}`);
      });
    })
    .catch((error: unknown) => {
      console.error('Failed to start Pressora server:', error);
      process.exitCode = 1;
    });
}
