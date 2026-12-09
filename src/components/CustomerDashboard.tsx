import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, downloadAuthenticatedFile } from '../lib/apiClient';
import { dispatchAndLogEmail } from '../lib/emailClient';
import { isArtworkProofPlaceholder, renderClientProofSvg } from '../lib/previewSvg';
import {
  actOnProofInSupabase,
  confirmStripeCheckoutInServer,
  deleteSavedDesignInSupabase,
  listOrdersForCustomer,
  listSavedDesignsForUser,
  reorderInSupabase,
} from '../lib/supabaseDb';
import { formatInr } from '../lib/pricing';
import { PipelineStatusBadge } from './BrandMark';
import { useToast } from './ToastProvider';
import type {
  OrderWithDetails,
  PaymentEnvironment,
  ProductSpec,
  ProofVersion,
  SavedDesign,
  UserProfile,
} from '../lib/types';

interface CustomerDashboardProps {
  user: Omit<UserProfile, 'passwordHash'>;
  products: ProductSpec[];
  onNavigate: (path: string) => void;
}

export function CustomerDashboard({ user, products, onNavigate }: CustomerDashboardProps) {
  const { toastSuccess, toastError, toastInfo } = useToast();
  const [orders, setOrders] = useState<OrderWithDetails[]>([]);
  const [savedDesigns, setSavedDesigns] = useState<SavedDesign[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [activeProofModal, setActiveProofModal] = useState<{
    orderNumber: string;
    order: OrderWithDetails;
    proof: ProofVersion;
  } | null>(null);
  const [originalArtworkUrl, setOriginalArtworkUrl] = useState<string | null>(null);
  const [originalArtworkMime, setOriginalArtworkMime] = useState('');
  const [originalArtworkError, setOriginalArtworkError] = useState<string | null>(null);
  const [revisionTargetId, setRevisionTargetId] = useState<string | null>(null);
  const [revisionComment, setRevisionComment] = useState('');
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);
  const [paymentMode, setPaymentMode] = useState<'stripe' | 'unconfigured'>('unconfigured');
  const [paymentEnvironment, setPaymentEnvironment] = useState<PaymentEnvironment>('unconfigured');
  const activeProofSvg = useMemo(() => {
    if (!activeProofModal) return '';
    const storedSvg = activeProofModal.proof.previewSvg || '';
    if (storedSvg && !isArtworkProofPlaceholder(storedSvg)) return storedSvg;

    const item = activeProofModal.order.items[0];
    const product = item && products.find((candidate) => candidate.id === item.productId);
    if (item?.artworkMode !== 'designer' || !item.designJson || !product) return '';
    return renderClientProofSvg({
      product,
      config: item.config,
      design: item.designJson,
      rowData: item.csvRows?.[0],
    });
  }, [activeProofModal, products]);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setOriginalArtworkUrl(null);
    setOriginalArtworkMime('');
    setOriginalArtworkError(null);

    if (!activeProofModal || activeProofSvg) return;
    const item = activeProofModal.order.items.find(
      (candidate) => candidate.artworkMode === 'upload' && candidate.uploadedFilePath
    );
    if (!item) return;

    void apiFetch(
      `/api/orders/${encodeURIComponent(activeProofModal.order.id)}/items/${encodeURIComponent(item.id)}/artwork`
    )
      .then(async (response) => {
        if (!response.ok) {
          const payload = (await response.json()) as { error?: string };
          throw new Error(payload.error || 'Could not load the original artwork.');
        }
        const artworkBlob = await response.blob();
        objectUrl = URL.createObjectURL(artworkBlob);
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        setOriginalArtworkUrl(objectUrl);
        setOriginalArtworkMime(artworkBlob.type);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setOriginalArtworkError(
            error instanceof Error ? error.message : 'Could not load the original artwork.'
          );
        }
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [activeProofModal, activeProofSvg]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ordList, desList, payCfgRes] = await Promise.all([
        listOrdersForCustomer(user.id),
        listSavedDesignsForUser(user.id),
        apiFetch('/api/payments/config', { skipAuthRedirect: true }),
      ]);
      setOrders(ordList);
      setSavedDesigns(desList);
      if (payCfgRes.ok) {
        const payCfg = await payCfgRes.json();
        if (payCfg?.mode === 'stripe' || payCfg?.mode === 'unconfigured') {
          setPaymentMode(payCfg.mode);
        }
        if (
          payCfg?.environment === 'stripe_test' ||
          payCfg?.environment === 'stripe_live' ||
          payCfg?.environment === 'unconfigured'
        ) {
          setPaymentEnvironment(payCfg.environment);
        }
      }
    } catch (err) {
      toastError(
        'Failed to load dashboard',
        err instanceof Error ? err.message : 'Unable to fetch orders or designs'
      );
    } finally {
      setLoading(false);
    }
  }, [user.id, toastError]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const sessionId = url.searchParams.get('stripe_session_id');
    if (!sessionId) {
      if (url.searchParams.get('payment') === 'cancelled') {
        toastInfo('Payment cancelled', 'Your order is still unpaid and can be paid from the dashboard.');
        url.searchParams.delete('payment');
        url.searchParams.delete('order_id');
        window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
      }
      return;
    }

    let cancelled = false;
    void (async () => {
      try {
        const order = await confirmStripeCheckoutInServer(sessionId);
        if (cancelled) return;
        void dispatchAndLogEmail({
          userId: user.id,
          orderId: order.orderId,
          to: user.email,
          subject: `Payment Confirmed & Proof Ready — ${order.orderNumber}`,
          text: `Hi ${user.fullName},\n\nStripe confirms payment for ${order.orderNumber}. Proof v1 is ready for sign-off in your Customer Dashboard.\n`,
          eventType: 'PROOF_READY',
        });
        void dispatchAndLogEmail({
          userId: user.id,
          orderId: order.orderId,
          to: '__WORKSHOP_ALERT__',
          subject: `New Paid Print Order — ${order.orderNumber}`,
          text: `Customer: ${user.fullName} (${user.email})\nOrder: ${order.orderNumber}\nPayment confirmed by Stripe.\n`,
          eventType: 'ORDER_CONFIRMED',
        });
        await loadData();
        toastSuccess(
          'Payment confirmed',
          `Payment confirmed for ${order.orderNumber}. Proof v1 is ready for sign-off.`
        );
      } catch (error) {
        if (!cancelled) {
          toastError(
            'Payment confirmation failed',
            error instanceof Error ? error.message : 'Unable to verify Stripe payment.'
          );
        }
      } finally {
        if (!cancelled) {
          url.searchParams.delete('stripe_session_id');
          window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [loadData, toastError, toastInfo, toastSuccess]);

  const actOnProof = async (
    order: OrderWithDetails,
    proof: ProofVersion,
    action: 'approved' | 'changes_requested',
    comment?: string
  ) => {
    setBusyId(proof.id);
    setFeedbackMsg(null);
    try {
      const result = await actOnProofInSupabase({
        order,
        proof,
        userId: user.id,
        action,
        comment,
      });

      const msg =
        action === 'approved'
          ? `Proof ${proof.versionLabel} approved — order queued for production.`
          : `Revision requested — order moved to ARTWORK while workshop prepares Proof v${result.nextVersion}.`;
      setFeedbackMsg(msg);
      toastSuccess(
        action === 'approved' ? 'Proof approved' : 'Revision requested',
        msg
      );

      if (action === 'changes_requested') {
        void dispatchAndLogEmail({
          userId: user.id,
          orderId: order.id,
          to: '__WORKSHOP_ALERT__',
          subject: `Proof Revision Requested — ${order.orderNumber} (${proof.versionLabel})`,
          text: `Customer ${user.fullName} (${user.email}) requested changes on ${order.orderNumber} (${proof.versionLabel}):\n\n"${comment || 'See dashboard notes'}"\n\nPlease push Proof v${result.nextVersion} in the Workshop Console.\n`,
          eventType: 'CHANGES_REQUESTED',
        });
      } else {
        void dispatchAndLogEmail({
          userId: user.id,
          orderId: order.id,
          to: order.customerEmail,
          subject: `Pressora Proof Approved — ${order.orderNumber} Moving to Production`,
          text: `Hi ${order.customerName},\n\nThank you for approving Proof ${proof.versionLabel} for order ${order.orderNumber}. Your press-ready files are now unlocked and queued for production.\n`,
          eventType: 'PROOF_APPROVED',
        });
        void dispatchAndLogEmail({
          userId: user.id,
          orderId: order.id,
          to: '__WORKSHOP_ALERT__',
          subject: `Proof Approved — ${order.orderNumber} Ready for Production`,
          text: `Order ${order.orderNumber} (${order.customerName}) approved ${proof.versionLabel}. Output ZIP unlocked.\n`,
          eventType: 'PROOF_APPROVED',
        });
      }

      setRevisionTargetId(null);
      setRevisionComment('');
      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update proof';
      setFeedbackMsg(msg);
      toastError('Proof action failed', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleReorder = async (order: OrderWithDetails) => {
    setBusyId(order.id);
    setFeedbackMsg(null);
    try {
      const sourceItem = order.items[0];
      const product =
        products.find((p) => p.id === sourceItem?.productId) ||
        products.find((p) => p.divisionSlug === sourceItem?.divisionSlug) ||
        products[0];
      if (!product) {
        throw new Error('Matching product specification is unavailable in catalog.');
      }

      const created = await reorderInSupabase({
        source: order,
        product,
        user,
        asUnpaidQuote: true,
      });

      const msg = created.asUnpaidQuote
        ? `Reorder quote ${created.orderNumber} created — complete payment to send to production.`
        : `1-Click Reorder created: ${created.orderNumber} (Proof v1 ready).`;
      setFeedbackMsg(msg);
      toastSuccess(created.asUnpaidQuote ? 'Reorder quote ready' : 'Reorder placed', msg);

      void dispatchAndLogEmail({
        userId: user.id,
        orderId: created.newOrderId,
        to: user.email,
        subject: created.asUnpaidQuote
          ? `Pressora Reorder Quote Ready — ${created.orderNumber}`
          : `Pressora Reorder Confirmed — ${created.orderNumber}`,
        text: created.asUnpaidQuote
          ? `Hi ${user.fullName},\n\nYour reorder quote ${created.orderNumber} (cloned from ${order.orderNumber}) is saved in your Customer Dashboard. Complete payment there to start production.\n`
          : `Hi ${user.fullName},\n\nYour 1-Click Reorder ${created.orderNumber} (cloned from ${order.orderNumber}) is ready with Proof v1 in your Customer Dashboard.\n`,
        eventType: created.asUnpaidQuote ? 'QUOTE_SAVED' : 'REORDER_CREATED',
      });

      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Reorder failed';
      setFeedbackMsg(msg);
      toastError('Reorder failed', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handlePayQuote = async (order: OrderWithDetails) => {
    setBusyId(order.id);
    setFeedbackMsg(null);
    try {
      if (paymentMode !== 'stripe') {
        throw new Error('Stripe payments are not configured yet.');
      }
      const response = await apiFetch('/api/payments/stripe/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: order.id }),
      });
      const payload = (await response.json()) as { checkoutUrl?: string; error?: string };
      if (!response.ok || !payload.checkoutUrl) {
        throw new Error(payload.error || 'Could not start Stripe Checkout.');
      }
      window.location.assign(payload.checkoutUrl);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Payment could not be completed';
      setFeedbackMsg(msg);
      toastError('Payment failed', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteSavedDesign = async (design: SavedDesign) => {
    setBusyId(design.id);
    try {
      await deleteSavedDesignInSupabase(design.id);
      setSavedDesigns((prev) => prev.filter((item) => item.id !== design.id));
      toastSuccess('Deleted', `Removed "${design.title}" from saved designs.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete saved design';
      toastError('Failed to delete', msg);
    } finally {
      setBusyId(null);
    }
  };

  const handleDownloadInvoice = async (order: OrderWithDetails) => {
    try {
      await downloadAuthenticatedFile(
        `/api/orders/${order.id}/invoice`,
        `Invoice_${order.orderNumber}.pdf`,
        { method: 'POST' }
      );
      toastSuccess('Invoice PDF exported', `Invoice_${order.orderNumber}.pdf`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Invoice download failed';
      setFeedbackMsg(msg);
      toastError('Export failed', msg);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-5 py-10 space-y-10">
      {/* 1. Account & Profile Status */}
      <section className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-6 flex flex-wrap justify-between items-center gap-4">
        <div>
          <p className="eyebrow">§ 10 · Customer View · Account & Order Portal</p>
          <h1 className="text-2xl sm:text-[1.7rem] font-bold tracking-[-0.025em] mt-1 text-[#141413] dark:text-[#F4F4F0]">
            Welcome,{' '}
            <span className="font-serif-accent font-normal text-[#C82D1B] dark:text-[#FF6E59]">
              {user.fullName}.
            </span>
          </h1>
          <p className="text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0] mt-1">
            {user.email} · {user.companyName || 'Personal Account'} · Role: {user.role.toUpperCase()}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="px-3 py-1 rounded-full bg-[#FAF3E2] dark:bg-[#B47B18]/20 border border-[#E5CF9E] dark:border-[#ECC269]/35 text-xs font-mono-spec text-[#855E10] dark:text-[#ECC269] whitespace-nowrap">
            ACTIVE ACCOUNT
          </span>
          <button
            type="button"
            onClick={() => onNavigate('/configure/labels-stickers')}
            className="px-4 py-2 rounded-xl bg-[#C82D1B] hover:bg-[#A92314] dark:bg-[#D63D29] dark:hover:bg-[#E64E3A] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            + New Print Job
          </button>
        </div>
      </section>

      {feedbackMsg && (
        <div className="bg-[#FAF3E2] dark:bg-[#B47B18]/20 border border-[#E5CF9E] dark:border-[#ECC269]/35 text-[#855E10] dark:text-[#ECC269] px-4 py-3 rounded-xl text-sm font-medium">
          {feedbackMsg}
        </div>
      )}

      {/* 2, 4, 5, 6. Order History, Versioned Proofs, 1-Click Reorder, Downloadable Invoices */}
      <section className="space-y-4">
        <div className="flex justify-between items-end border-b border-[#141413]/12 dark:border-white/12 pb-2">
          <h2 className="text-xl font-bold text-[#141413] dark:text-[#F4F4F0]">
            Order History & Active Proofs
          </h2>
          <span className="font-mono-spec text-xs text-[#6B6B65] dark:text-[#8B8B83]">
            {orders.length} {orders.length === 1 ? 'order' : 'orders'}
          </span>
        </div>

        {loading ? (
          <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-8 text-sm text-[#4A4A46] dark:text-[#B8B8B0]">
            Loading your orders...
          </div>
        ) : orders.length === 0 ? (
          <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-8 text-center space-y-3">
            <p className="text-sm text-[#4A4A46] dark:text-[#B8B8B0]">
              No orders yet. Configure a product to generate Proof v1.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="px-4 py-2 rounded-xl bg-[#C82D1B] dark:bg-[#D63D29] text-white text-xs font-semibold cursor-pointer"
            >
              Browse 6 Print Divisions
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {orders.map((order) => {
              const firstItem = order.items[0];
              return (
                <article
                  key={order.id}
                  className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="font-mono-spec font-bold text-sm text-[#141413] dark:text-[#F4F4F0]">
                        {order.orderNumber}
                      </span>
                      <span className="ml-3 text-sm text-[#4A4A46] dark:text-[#B8B8B0]">
                        {firstItem?.productName} · {firstItem?.config.widthMm}×{firstItem?.config.heightMm}mm ·{' '}
                        {firstItem?.config.quantity} units
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5 tabular-nums">
                      <span className="font-mono-spec text-sm font-semibold text-[#141413] dark:text-[#F4F4F0]">
                        {formatInr(Number(order.totalIncVat))}
                      </span>
                      {order.paymentStatus === 'unpaid' && (
                        <span className="px-2 py-0.5 rounded bg-[#FAF3E2] dark:bg-[#B47B18]/20 border border-[#E5CF9E] dark:border-[#ECC269]/35 text-[10px] font-mono-spec uppercase text-[#855E10] dark:text-[#ECC269]">
                          Unpaid
                        </span>
                      )}
                      <PipelineStatusBadge status={order.status} />
                    </div>
                  </div>

                  {/* Versioned Proofs & Approval Gate */}
                  <div className="border-t border-[#141413]/10 dark:border-white/10 pt-3 space-y-2">
                    <p className="eyebrow">Versioned Proofs</p>
                    {order.proofVersions.map((p) => (
                      <div
                        key={p.id}
                        className="bg-[#EAEAE6]/75 dark:bg-[#141412] p-3 rounded-xl border border-[#141413]/10 dark:border-white/10 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="space-y-0.5">
                            <div>
                              <span className="font-mono-spec font-bold text-[#141413] dark:text-[#F4F4F0]">
                                Proof {p.versionLabel}
                              </span>
                              <span className="ml-2 uppercase font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                                ({p.status.replace('_', ' ')})
                              </span>
                            </div>
                            {p.revisionNotes && (
                              <p className="text-[#4A4A46] dark:text-[#B8B8B0]">{p.revisionNotes}</p>
                            )}
                          </div>

                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setActiveProofModal({ orderNumber: order.orderNumber, order, proof: p })
                              }
                              className="px-3 py-1.5 rounded-lg border border-[#141413]/12 dark:border-white/15 bg-white dark:bg-[#1B1B19] text-[#141413] dark:text-[#F4F4F0] font-mono-spec hover:border-[#C82D1B] cursor-pointer"
                            >
                              Inspect Proof
                            </button>

                            {p.status === 'pending' && (
                              <>
                                {order.paymentStatus === 'paid' ? (
                                  <button
                                    type="button"
                                    disabled={busyId === p.id}
                                    onClick={() => actOnProof(order, p, 'approved')}
                                    className="px-3 py-1.5 rounded-lg bg-[#C82D1B] hover:bg-[#A92314] dark:bg-[#D63D29] dark:hover:bg-[#E64E3A] text-white font-mono-spec cursor-pointer"
                                  >
                                    Approve Proof
                                  </button>
                                ) : (
                                  <span className="px-3 py-1.5 rounded-lg border border-[#141413]/12 dark:border-white/15 bg-white dark:bg-[#1B1B19] text-[#6B6B65] dark:text-[#8B8B83] font-mono-spec">
                                    Pay Quote First to Approve
                                  </span>
                                )}
                                <button
                                  type="button"
                                  disabled={busyId === p.id}
                                  onClick={() => {
                                    setRevisionTargetId(revisionTargetId === p.id ? null : p.id);
                                    setRevisionComment('');
                                  }}
                                  className="px-3 py-1.5 rounded-lg border border-[#B47B18] bg-[#FAF3E2] dark:bg-[#B47B18]/20 text-[#855E10] dark:text-[#ECC269] font-mono-spec cursor-pointer"
                                >
                                  Request Changes
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {revisionTargetId === p.id && (
                          <div className="flex flex-wrap gap-2 pt-2 border-t border-[#141413]/10 dark:border-white/10">
                            <input
                              type="text"
                              value={revisionComment}
                              onChange={(e) => setRevisionComment(e.target.value)}
                              placeholder="Describe requested artwork or sizing changes..."
                              className="flex-1 min-w-[220px] h-9 px-3 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#1B1B19] text-[#141413] dark:text-[#F4F4F0] text-xs"
                            />
                            <button
                              type="button"
                              disabled={busyId === p.id || !revisionComment.trim()}
                              onClick={() =>
                                actOnProof(order, p, 'changes_requested', revisionComment.trim())
                              }
                              className="px-3 py-1.5 rounded-lg bg-[#141413] dark:bg-[#D63D29] text-white text-xs font-mono-spec disabled:opacity-50"
                            >
                              Submit Revision Request
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                    {order.status === 'ARTWORK' &&
                      !order.proofVersions.some((p) => p.status === 'pending') && (
                        <p className="text-xs font-mono-spec text-[#9E1F11] dark:text-[#FF8A78] bg-[#FCECE9] dark:bg-[#D63D29]/20 border border-[#F2C2BA] dark:border-[#FF8A78]/35 px-3 py-2 rounded-lg">
                          Revision requested — awaiting updated proof from the workshop.
                        </p>
                      )}
                  </div>

                  {/* Approval Audit Log & Order Footer Controls */}
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="text-[11px] font-mono-spec text-[#6B6B65] dark:text-[#8B8B83]">
                      {order.proofApprovals.length > 0
                        ? `Last action: ${order.proofApprovals[0].action} on ${order.proofApprovals[0].createdAt.slice(0, 10)}`
                        : 'Awaiting customer proof sign-off'}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {order.paymentStatus === 'unpaid' && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === order.id || paymentMode !== 'stripe'}
                            onClick={() => handlePayQuote(order)}
                            className="px-3 py-1.5 rounded-lg bg-[#C82D1B] hover:bg-[#A92314] dark:bg-[#D63D29] dark:hover:bg-[#E64E3A] text-white text-xs font-mono-spec cursor-pointer disabled:opacity-50"
                          >
                            {busyId === order.id
                              ? 'Processing...'
                              : paymentMode !== 'stripe'
                                ? 'Stripe not configured'
                                : paymentEnvironment === 'stripe_test'
                                  ? 'Pay Quote via Stripe (Test Mode) →'
                                  : 'Pay Quote via Stripe →'}
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        disabled={busyId === order.id}
                        onClick={() => handleReorder(order)}
                        className="px-3 py-1.5 rounded-lg bg-[#141413] dark:bg-[#D63D29] hover:bg-[#232320] dark:hover:bg-[#E64E3A] text-white text-xs font-mono-spec cursor-pointer"
                      >
                        1-Click Reorder
                      </button>
                      {order.paymentStatus === 'paid' && (
                        <button
                          type="button"
                          onClick={() => handleDownloadInvoice(order)}
                          className="px-3 py-1.5 rounded-lg border border-[#141413]/12 dark:border-white/15 bg-white dark:bg-[#141412] text-[#141413] dark:text-[#F4F4F0] text-xs font-mono-spec hover:border-[#C82D1B] cursor-pointer"
                        >
                          Download Receipt PDF
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Saved Designs & Configuration Spec */}
      <section className="space-y-4">
        <h2 className="text-xl font-bold border-b border-[#141413]/12 dark:border-white/12 pb-2 text-[#141413] dark:text-[#F4F4F0]">
          Saved Designs & Spec Archive
        </h2>
        {savedDesigns.length === 0 ? (
          <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-6 text-xs font-mono-spec text-[#6B6B65] dark:text-[#8B8B83]">
            No saved designs yet. Click “Save Design” inside the configurator to store specs here.
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {savedDesigns.map((d) => {
              const matchedProduct = products.find((p) => p.id === d.productId);
              const prodQuery = matchedProduct ? `&product=${encodeURIComponent(matchedProduct.slug)}` : '';
              return (
                <div
                  key={d.id}
                  className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-4 space-y-2.5"
                >
                  <div className="flex justify-between items-start gap-2">
                    <h3 className="font-semibold text-sm text-[#141413] dark:text-[#F4F4F0]">
                      {d.title}
                    </h3>
                    <span className="font-mono-spec text-[11px] text-[#855E10] dark:text-[#ECC269] whitespace-nowrap">
                      Preflight {d.qualityScore}/100
                    </span>
                  </div>
                  <p className="text-xs font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                    {d.config.widthMm}×{d.config.heightMm}mm · {d.config.quantity} units · {d.artworkMode}
                  </p>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        onNavigate(
                          `/configure/${d.divisionSlug}?w=${d.config.widthMm}&h=${d.config.heightMm}&qty=${d.config.quantity}&mat=${d.config.materialId}${prodQuery}&designId=${encodeURIComponent(d.id)}`
                        )
                      }
                      className="text-xs font-mono-spec text-[#B32515] dark:text-[#FF8A78] hover:underline cursor-pointer"
                    >
                      Re-open in Designer →
                    </button>
                    <button
                      type="button"
                      disabled={busyId === d.id}
                      onClick={() => handleDeleteSavedDesign(d)}
                      className="text-[11px] font-mono-spec text-[#6B6B65] hover:text-[#9E1F11] dark:text-[#8B8B83] dark:hover:text-[#FF8A78] cursor-pointer disabled:opacity-40"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Visual SVG Proof Inspection Modal */}
      {activeProofModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 max-w-2xl w-full rounded-2xl p-6 space-y-4">
            <div className="flex justify-between items-center border-b border-[#141413]/10 dark:border-white/10 pb-3">
              <div>
                <p className="eyebrow">Digital Proof Inspection</p>
                <h3 className="font-bold text-lg text-[#141413] dark:text-[#F4F4F0]">
                  {activeProofModal.orderNumber} · {activeProofModal.proof.versionLabel}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setActiveProofModal(null)}
                className="px-3 py-1 rounded-lg border border-[#141413]/12 dark:border-white/15 text-xs font-mono-spec text-[#141413] dark:text-[#F4F4F0] cursor-pointer"
              >
                Close
              </button>
            </div>
            <div className="bg-[#E6E6E1] dark:bg-[#0D0D0C] border border-[#141413]/10 dark:border-white/10 rounded-xl p-4 flex justify-center items-center max-h-[60vh] overflow-auto">
              {activeProofSvg ? (
                <img
                  src={`data:image/svg+xml;utf8,${encodeURIComponent(activeProofSvg)}`}
                  alt={`Digital proof ${activeProofModal.orderNumber} ${activeProofModal.proof.versionLabel}`}
                  className="max-h-[50vh] w-auto shadow-md border border-[#C82D1B]/30 bg-white"
                />
              ) : originalArtworkUrl && originalArtworkMime === 'application/pdf' ? (
                <iframe
                  src={originalArtworkUrl}
                  title={`Original artwork for ${activeProofModal.orderNumber}`}
                  className="w-full h-[50vh] bg-white"
                />
              ) : originalArtworkUrl && originalArtworkMime.startsWith('image/') ? (
                <img
                  src={originalArtworkUrl}
                  alt={`Original artwork for ${activeProofModal.orderNumber}`}
                  className="max-h-[50vh] max-w-full shadow-md border border-[#C82D1B]/30 bg-white"
                />
              ) : originalArtworkUrl ? (
                <a
                  href={originalArtworkUrl}
                  download={activeProofModal.order.items[0]?.uploadedFileName || 'artwork'}
                  className="text-sm underline text-[#C82D1B] dark:text-[#FF8A78]"
                >
                  This format cannot be previewed in the browser. Download the original artwork.
                </a>
              ) : originalArtworkError ? (
                <p role="alert" className="text-sm text-[#9E1F11] dark:text-[#FF8A78]">
                  {originalArtworkError}
                </p>
              ) : (
                <p className="text-sm text-[#4A4A46] dark:text-[#B8B8B0]">
                  Loading original artwork…
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
