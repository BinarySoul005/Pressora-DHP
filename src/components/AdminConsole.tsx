import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, downloadAuthenticatedFile } from '../lib/apiClient';
import { dispatchAndLogEmail } from '../lib/emailClient';
import {
  listAllOrdersForAdmin,
  listCustomersForAdmin,
  listEmailLogsForAdmin,
  markOrdersXeroSyncedInSupabase,
  pushRevisedProofInSupabase,
  seedStarterCatalogToSupabase,
  updateOrderStageInSupabase,
} from '../lib/supabaseDb';
import { formatInr } from '../lib/pricing';
import { getXeroInvoicePayload } from '../lib/xero';
import {
  matchesOrderProductType,
  parseAdminCustomerProfileUpdate,
  type AdminCustomerProfileUpdate,
} from '../lib/adminUtils';
import { PipelineStatusBadge } from './BrandMark';
import { CatalogManager } from './CatalogManager';
import { useToast } from './ToastProvider';
import type {
  Division,
  EmailLog,
  IntegrationStatus,
  OrderWithDetails,
  PipelineStatus,
  ProductSpec,
  TemplateSpec,
  UserProfile,
} from '../lib/types';

const STAGES: PipelineStatus[] = [
  'QUOTE',
  'ORDER',
  'ARTWORK',
  'PROOF',
  'PRODUCTION',
  'COMPLETED',
];

interface AdminConsoleProps {
  adminUser: Omit<UserProfile, 'passwordHash'>;
  catalog: {
    divisions: Division[];
    products: ProductSpec[];
    templates: TemplateSpec[];
    fromSupabase: boolean;
  };
  onCatalogChange?: () => Promise<void> | void;
}

export function AdminConsole({ adminUser, catalog, onCatalogChange }: AdminConsoleProps) {
  const { toastSuccess, toastError, toastInfo } = useToast();
  const [orders, setOrders] = useState<OrderWithDetails[]>([]);
  const [customers, setCustomers] = useState<Omit<UserProfile, 'passwordHash'>[]>([]);
  const [emailLogs, setEmailLogs] = useState<EmailLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [productTypeFilter, setProductTypeFilter] = useState('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [activeTab, setActiveTab] = useState<'pipeline' | 'catalog' | 'customers' | 'emails'>('pipeline');
  const [customerQuery, setCustomerQuery] = useState('');
  const [editingCustomerId, setEditingCustomerId] = useState<string | null>(null);
  const [customerDraft, setCustomerDraft] = useState<AdminCustomerProfileUpdate>({
    fullName: '',
    companyName: '',
    phone: '',
  });
  const [savingCustomerId, setSavingCustomerId] = useState<string | null>(null);
  const [xeroJson, setXeroJson] = useState<string | null>(null);
  const [xeroModalMsg, setXeroModalMsg] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);
  const [integrations, setIntegrations] = useState<IntegrationStatus | null>(null);
  const [testEmailAddress, setTestEmailAddress] = useState('');
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [syncingXero, setSyncingXero] = useState(false);
  const [connectingXero, setConnectingXero] = useState(false);
  const [seedingCatalog, setSeedingCatalog] = useState(false);

  // Revised Proof Modal State
  const [proofModalOrder, setProofModalOrder] = useState<OrderWithDetails | null>(null);
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [revisionNotes, setRevisionNotes] = useState('');
  const [headlineOverride, setHeadlineOverride] = useState('');
  const [subtextOverride, setSubtextOverride] = useState('');
  const [proofSubmitting, setProofSubmitting] = useState(false);
  const [proofError, setProofError] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    try {
      const [ordList, custList, logList, intRes] = await Promise.all([
        listAllOrdersForAdmin(),
        listCustomersForAdmin(),
        listEmailLogsForAdmin(),
        apiFetch('/api/admin/integrations', { skipAuthRedirect: true }),
      ]);
      setOrders(ordList);
      setCustomers(custList);
      setEmailLogs(logList);
      if (intRes.ok) {
        setIntegrations(await intRes.json());
      }
    } catch (err) {
      toastError(
        'Failed to load workshop queue',
        err instanceof Error ? err.message : 'Unable to fetch Supabase admin records'
      );
    } finally {
      setLoading(false);
    }
  }, [toastError]);

  useEffect(() => {
    void loadAdminData();
  }, [loadAdminData]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const result = url.searchParams.get('xero');
    if (!result) return;

    url.searchParams.delete('xero');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    if (result === 'connected') {
      toastSuccess('Xero connected', 'Invoice sync is ready for your Xero organisation.');
      void loadAdminData();
    } else if (result === 'cancelled') {
      toastInfo('Xero connection cancelled', 'No Xero authorization changes were made.');
    } else {
      toastError('Xero connection failed', 'Check the Xero app settings and try connecting again.');
    }
  }, [loadAdminData, toastError, toastInfo, toastSuccess]);

  const filtered = useMemo(() => {
    return orders.filter((o) => {
      const matchesStage = stageFilter === 'ALL' || o.status === stageFilter;
      const itemSearch = o.items
        .map((item) => `${item.productName} ${item.divisionSlug}`)
        .join(' ');
      const hay = `${o.orderNumber} ${o.customerEmail} ${o.customerName} ${itemSearch}`.toLowerCase();
      const orderDate = o.createdAt.slice(0, 10);
      const matchesDate = (!startDate || orderDate >= startDate) && (!endDate || orderDate <= endDate);
      const matchesQuery = hay.includes(query.trim().toLowerCase());
      const matchesProductType = matchesOrderProductType(o.items, productTypeFilter);
      return matchesStage && matchesDate && matchesQuery && matchesProductType;
    });
  }, [orders, query, stageFilter, productTypeFilter, startDate, endDate]);

  const filteredCustomers = useMemo(() => {
    const needle = customerQuery.trim().toLowerCase();
    return customers.filter((customer) =>
      `${customer.fullName} ${customer.email} ${customer.companyName}`.toLowerCase().includes(needle)
    );
  }, [customers, customerQuery]);

  const startEditingCustomer = (customer: UserProfile) => {
    setEditingCustomerId(customer.id);
    setCustomerDraft({
      fullName: customer.fullName,
      companyName: customer.companyName,
      phone: customer.phone,
    });
  };

  const saveCustomerProfile = async (customerId: string) => {
    const profile = parseAdminCustomerProfileUpdate(customerDraft);
    if (!profile) {
      toastError('Could not update customer', 'Enter a name and keep the profile fields within their limits.');
      return;
    }

    setSavingCustomerId(customerId);
    try {
      const response = await apiFetch(`/api/admin/users/${encodeURIComponent(customerId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(profile),
      });
      const result: unknown = await response.json();
      if (!response.ok) {
        const message =
          result &&
          typeof result === 'object' &&
          'error' in result &&
          typeof result.error === 'string'
            ? result.error
            : `Request failed with status ${response.status}.`;
        throw new Error(message);
      }

      setCustomers((current) =>
        current.map((customer) =>
          customer.id === customerId ? { ...customer, ...profile } : customer
        )
      );
      setEditingCustomerId(null);
      toastSuccess('Customer updated', 'The customer profile has been saved.');
    } catch (error) {
      toastError(
        'Could not update customer',
        error instanceof Error ? error.message : 'The customer profile could not be saved.'
      );
    } finally {
      setSavingCustomerId(null);
    }
  };

  const paidRevenue = useMemo(
    () => orders
      .filter((order) => order.paymentStatus === 'paid')
      .reduce((sum, order) => sum + Number(order.totalIncVat || 0), 0),
    [orders]
  );
  const divisionThroughput = useMemo(
    () => catalog.divisions.map((division) => ({
      name: division.name,
      jobs: orders.filter((order) =>
        order.items.some((item) => item.divisionSlug === division.slug)
      ).length,
    })),
    [catalog.divisions, orders]
  );

  const handleSeedCatalog = async () => {
    setSeedingCatalog(true);
    try {
      await seedStarterCatalogToSupabase(adminUser.id);
      await onCatalogChange?.();
      const msg = 'Starter catalog & templates synced to Supabase.';
      setBannerMsg(msg);
      toastSuccess('Catalog synced', msg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to sync starter catalog';
      setBannerMsg(msg);
      toastError('Sync failed', msg);
    } finally {
      setSeedingCatalog(false);
    }
  };

  const advanceStage = async (order: OrderWithDetails, status: PipelineStatus) => {
    try {
      await updateOrderStageInSupabase(order.id, status);
      toastSuccess('Stage updated', `${order.orderNumber} moved to ${status}.`);

      void dispatchAndLogEmail({
        userId: adminUser.id,
        orderId: order.id,
        to: order.customerEmail,
        subject: `Pressora Order Status Updated — ${order.orderNumber} (${status})`,
        text: `Hi ${order.customerName},\n\nYour print order ${order.orderNumber} is now in stage: ${status}.\n`,
        eventType: 'STATUS_UPDATED',
      });

      await loadAdminData();
    } catch (err) {
      toastError(
        'Failed to update stage',
        err instanceof Error ? err.message : 'Supabase write failed'
      );
    }
  };

  const buildXeroBatchJson = useCallback((sourceOrders: OrderWithDetails[]) => {
    const paidOrders = sourceOrders.filter((o) => o.paymentStatus === 'paid');
    return JSON.stringify(
      {
        Invoices: paidOrders.map(getXeroInvoicePayload),
        GeneratedAt: new Date().toISOString(),
        Count: paidOrders.length,
      },
      null,
      2
    );
  }, []);

  const openXeroExport = () => {
    setXeroModalMsg(null);
    const paidCount = orders.filter((o) => o.paymentStatus === 'paid').length;
    try {
      setXeroJson(buildXeroBatchJson(orders));
      if (paidCount === 0) {
        toastInfo('Xero export preview ready', 'No paid invoices to include yet.');
      } else {
        toastSuccess('Xero export ready', `Prepared ${paidCount} paid ACCREC invoice(s).`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Xero export could not be prepared.';
      setXeroJson(null);
      toastError('Xero export failed', message);
    }
  };

  const downloadXeroJson = () => {
    if (!xeroJson) return;
    const blob = new Blob([xeroJson], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pressora-xero-invoices-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setXeroModalMsg('Downloaded Xero ACCREC JSON file.');
    toastSuccess('Exported', 'Xero ACCREC JSON downloaded.');
  };

  const handleXeroSync = async () => {
    setSyncingXero(true);
    setXeroModalMsg(null);
    try {
      const unsynced = orders.filter((o) => o.paymentStatus === 'paid' && !o.xeroSyncedAt);
      const res = await apiFetch('/api/admin/exports/xero/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orders: unsynced.map((o) => ({
            id: o.id,
            orderNumber: o.orderNumber,
            xeroPayload: getXeroInvoicePayload(o),
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        const msg = data.error || 'Xero sync could not run.';
        setXeroModalMsg(msg);
        toastError('Xero sync failed', msg);
      } else {
        if (Array.isArray(data.synced) && data.synced.length > 0) {
          await markOrdersXeroSyncedInSupabase(data.synced);
        }
        const msg = data.message || 'Xero sync finished.';
        setXeroModalMsg(msg);
        setBannerMsg(msg);
        toastSuccess('Xero synced', msg);
        const refreshedOrders = await listAllOrdersForAdmin();
        setOrders(refreshedOrders);
        setXeroJson(buildXeroBatchJson(refreshedOrders));
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Xero sync error';
      setXeroModalMsg(msg);
      toastError('Xero sync failed', msg);
    } finally {
      setSyncingXero(false);
    }
  };

  const handleConnectXero = async () => {
    setConnectingXero(true);
    try {
      const response = await apiFetch('/api/admin/xero/connect', { method: 'POST' });
      const payload = (await response.json()) as {
        authorizationUrl?: string;
        error?: string;
      };
      if (!response.ok || !payload.authorizationUrl) {
        throw new Error(payload.error || 'Could not start Xero authorization.');
      }
      window.location.assign(payload.authorizationUrl);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not start Xero authorization.';
      setXeroModalMsg(message);
      toastError('Xero connection failed', message);
      setConnectingXero(false);
    }
  };

  const handleSendTestEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingTestEmail(true);
    setBannerMsg(null);
    try {
      const recipient = testEmailAddress.trim() || adminUser.email;
      const result = await dispatchAndLogEmail({
        userId: adminUser.id,
        to: recipient,
        subject: 'Pressora Transactional Email Verification',
        text: `Hello,\n\nThis is a live test email from Pressora Print Studio dispatched at ${new Date().toISOString()}.\n`,
        eventType: 'TEST_EMAIL',
      });

      const summary = `Email check (${result.provider}): ${result.status}${
        result.detail ? ` — ${result.detail}` : ''
      }`;
      setBannerMsg(summary);

      if (result.status === 'sent') {
        toastSuccess('Test email sent', `Delivered to ${recipient}`);
      } else if (result.status === 'logged_only') {
        toastInfo('Recorded in log only', result.detail || 'Configure SMTP_* or RESEND_API_KEY');
      } else {
        toastError('Email delivery failed', result.detail || 'SMTP/Resend error');
      }

      const freshLogs = await listEmailLogsForAdmin();
      setEmailLogs(freshLogs);
    } finally {
      setSendingTestEmail(false);
    }
  };

  const openProofModal = (order: OrderWithDetails) => {
    const item = order.items[0];
    const textEls = item?.designJson?.elements.filter((el) => el.type === 'text') || [];
    const firstRow = item?.csvRows?.[0];
    const resolveField = (el?: (typeof textEls)[number]) => {
      if (!el) return '';
      if (firstRow && el.variableKey && firstRow[el.variableKey] !== undefined) {
        return String(firstRow[el.variableKey]);
      }
      return el.text || '';
    };
    setProofModalOrder(order);
    setProofFile(null);
    setRevisionNotes('');
    setHeadlineOverride(resolveField(textEls[0]));
    setSubtextOverride(resolveField(textEls[1]));
    setProofError(null);
  };

  const submitRevisedProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proofModalOrder) return;
    setProofError(null);
    setProofSubmitting(true);
    try {
      const item = proofModalOrder.items[0];
      const product =
        catalog.products.find((p) => p.id === item?.productId) ||
        catalog.products.find((p) => p.divisionSlug === item?.divisionSlug) ||
        catalog.products[0];
      if (!item || !product) {
        throw new Error('Matching order item or product specification is missing.');
      }

      const nextVer = (proofModalOrder.proofVersions[0]?.versionNumber ?? 0) + 1;
      const nextLabel = `v${nextVer}`;
      const formData = new FormData();
      if (proofFile) {
        formData.append('file', proofFile);
      }
      formData.append('orderUserId', proofModalOrder.userId);
      formData.append('nextLabel', nextLabel);
      formData.append('productJson', JSON.stringify(product));
      formData.append('itemJson', JSON.stringify(item));
      formData.append('fallbackSvg', proofModalOrder.proofVersions[0]?.previewSvg || '');
      if (item.artworkMode === 'designer' && !proofFile) {
        formData.append('headline', headlineOverride);
        formData.append('subtext', subtextOverride);
      }

      const renderRes = await apiFetch('/api/admin/render/revised-proof', {
        method: 'POST',
        body: formData,
      });
      const renderData = await renderRes.json();
      if (!renderRes.ok) {
        throw new Error(renderData.error || 'Failed to render revised proof');
      }

      const savedProof = await pushRevisedProofInSupabase({
        order: proofModalOrder,
        adminUid: adminUser.id,
        previewSvg: renderData.previewSvg || proofModalOrder.proofVersions[0]?.previewSvg || '',
        revisionNotes: revisionNotes.trim() || `Revised proof ${nextLabel} ready for review.`,
        updatedItem: renderData.updatedItem,
      });

      const msg = `Proof ${savedProof.versionLabel} sent to ${proofModalOrder.customerEmail} for ${proofModalOrder.orderNumber}.`;
      setBannerMsg(msg);
      toastSuccess('Revised proof pushed', msg);

      void dispatchAndLogEmail({
        userId: adminUser.id,
        orderId: proofModalOrder.id,
        to: proofModalOrder.customerEmail,
        subject: `Pressora Revised Proof ${savedProof.versionLabel} Ready — ${proofModalOrder.orderNumber}`,
        text: `Hi ${proofModalOrder.customerName},\n\nWe have uploaded revised Proof ${savedProof.versionLabel} for ${proofModalOrder.orderNumber}.\n\nWorkshop notes: ${savedProof.revisionNotes || 'Ready for sign-off.'}\n`,
        eventType: 'PROOF_READY',
      });

      setProofModalOrder(null);
      await loadAdminData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to push revised proof';
      setProofError(msg);
      toastError('Proof upload failed', msg);
    } finally {
      setProofSubmitting(false);
    }
  };

  const handleDownloadOutputZip = async (o: OrderWithDetails) => {
    try {
      await downloadAuthenticatedFile(
        `/api/orders/${o.id}/production-files`,
        `${o.outputFolderName || o.orderNumber}.zip`,
        { method: 'POST' }
      );
      toastSuccess('Output ZIP exported', `${o.orderNumber} production files downloaded.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ZIP export failed';
      setBannerMsg(msg);
      toastError('Export failed', msg);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-5 py-10 space-y-8">
      <div className="flex flex-wrap justify-between items-end gap-4 border-b border-[#141413]/12 dark:border-white/12 pb-4">
        <div>
          <p className="eyebrow">§ 11 · Production Console · One Queue, Quote to Done</p>
          <h1 className="text-3xl sm:text-[2.1rem] font-bold tracking-[-0.025em] mt-1 text-[#141413] dark:text-[#F4F4F0]">
            Workshop{' '}
            <span className="font-serif-accent font-normal text-[#C82D1B] dark:text-[#FF6E59]">production queue.</span>
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {!catalog.fromSupabase && (
            <button
              type="button"
              disabled={seedingCatalog}
              onClick={handleSeedCatalog}
              className="px-4 py-2 rounded-xl border border-[#B47B18] bg-[#FAF3E2] dark:bg-[#B47B18]/20 text-[#855E10] dark:text-[#ECC269] text-xs font-mono-spec cursor-pointer disabled:opacity-50 whitespace-nowrap"
            >
              {seedingCatalog ? 'Syncing Catalog...' : 'Seed Starter Catalog in Supabase'}
            </button>
          )}
          <button
            type="button"
            onClick={openXeroExport}
            className="px-4 py-2 rounded-xl bg-[#141413] dark:bg-[#D63D29] hover:bg-[#232320] dark:hover:bg-[#E64E3A] text-white text-xs font-mono-spec cursor-pointer whitespace-nowrap"
          >
            Export Xero JSON
          </button>
        </div>
      </div>

      {bannerMsg && (
        <div className="bg-[#FAF3E2] dark:bg-[#B47B18]/20 border border-[#E5CF9E] dark:border-[#ECC269]/35 text-[#855E10] dark:text-[#ECC269] px-4 py-3 rounded-xl text-sm font-medium">
          {bannerMsg}
        </div>
      )}

      {/* Reports & Analytics */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 tabular-nums">
        <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 p-4 rounded-2xl">
          <div className="eyebrow">Total Jobs</div>
          <div className="text-2xl font-bold mt-1 text-[#141413] dark:text-[#F4F4F0]">{orders.length}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 p-4 rounded-2xl">
          <div className="eyebrow">Paid revenue (inc. VAT)</div>
          <div className="text-2xl font-bold mt-1 text-[#141413] dark:text-[#F4F4F0]">{formatInr(paidRevenue)}</div>
        </div>
        <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 p-4 rounded-2xl">
          <div className="eyebrow">Files Unlocked</div>
          <div className="text-2xl font-bold mt-1 text-[#C82D1B] dark:text-[#FF6E59]">
            {orders.filter((o) => o.filesUnlocked).length}
          </div>
        </div>
        <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 p-4 rounded-2xl">
          <div className="eyebrow">Completed</div>
          <div className="text-2xl font-bold mt-1 text-[#855E10] dark:text-[#ECC269]">
            {orders.filter((o) => o.status === 'COMPLETED').length}
          </div>
        </div>
      </div>

      <section className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-4">
        <h2 className="eyebrow mb-3">Product-family throughput</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {divisionThroughput.map((division) => (
            <div key={division.name} className="rounded-xl bg-[#F5F5F3] dark:bg-[#232320] px-3 py-2">
              <div className="text-[10px] text-[#6B6B65] dark:text-[#B8B8B0]">{division.name}</div>
              <div className="font-mono-spec font-semibold mt-1 text-[#141413] dark:text-[#F4F4F0]">
                {division.jobs} {division.jobs === 1 ? 'job' : 'jobs'}
              </div>
            </div>
          ))}
        </div>
      </section>

      {integrations && (
        <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-mono-spec bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-xl px-4 py-2.5">
          <span className="eyebrow mr-1">Connected Services:</span>
          <span className="px-2.5 py-0.5 rounded bg-[#EAEAE6] dark:bg-[#232320] text-[#141413] dark:text-[#F4F4F0]">
            Payments:{' '}
            {integrations.paymentModeLabel ||
              (integrations.paymentMode === 'stripe' ? 'Stripe Enabled' : 'Stripe Not Configured')}
            {integrations.paymentMode === 'stripe' &&
              (integrations.stripeWebhookConfigured ? ' · Webhook ready' : ' · Webhook not configured')}
          </span>
          <span className="px-2.5 py-0.5 rounded bg-[#EAEAE6] dark:bg-[#232320] text-[#141413] dark:text-[#F4F4F0]">
            Email: {integrations.emailConfigured ? `${integrations.emailProvider.toUpperCase()} Live` : 'Log-only (set SMTP_* or RESEND_API_KEY)'}
          </span>
          <span className="px-2.5 py-0.5 rounded bg-[#EAEAE6] dark:bg-[#232320] text-[#141413] dark:text-[#F4F4F0]">
            Xero:{' '}
            {!integrations.xeroCredentialsConfigured
              ? 'Add server XERO_CLIENT_ID/SECRET'
              : integrations.xeroConnected
                ? `API Sync Ready${integrations.xeroConnectionName ? ` · ${integrations.xeroConnectionName}` : ''}`
                : 'Authorization required'}
          </span>
        </div>
      )}

      {/* Module Switcher */}
      <div className="flex flex-wrap gap-2 border-b border-[#141413]/12 dark:border-white/12 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('pipeline')}
          className={`px-3 py-1.5 rounded-lg text-xs font-mono-spec uppercase cursor-pointer ${
            activeTab === 'pipeline' ? 'bg-[#141413] dark:bg-[#D63D29] text-white' : 'bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 text-[#141413] dark:text-[#F4F4F0]'
          }`}
        >
          Pipeline & Jobs ({orders.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('catalog')}
          className={`px-3 py-1.5 rounded-lg text-xs font-mono-spec uppercase cursor-pointer ${
            activeTab === 'catalog' ? 'bg-[#141413] dark:bg-[#D63D29] text-white' : 'bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 text-[#141413] dark:text-[#F4F4F0]'
          }`}
        >
          Catalogue & Templates ({catalog.products.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('customers')}
          className={`px-3 py-1.5 rounded-lg text-xs font-mono-spec uppercase cursor-pointer ${
            activeTab === 'customers' ? 'bg-[#141413] dark:bg-[#D63D29] text-white' : 'bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 text-[#141413] dark:text-[#F4F4F0]'
          }`}
        >
          Customers ({customers.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('emails')}
          className={`px-3 py-1.5 rounded-lg text-xs font-mono-spec uppercase cursor-pointer ${
            activeTab === 'emails' ? 'bg-[#141413] dark:bg-[#D63D29] text-white' : 'bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 text-[#141413] dark:text-[#F4F4F0]'
          }`}
        >
          Email Log ({emailLogs.length})
        </button>
      </div>

      {activeTab === 'catalog' && (
        <CatalogManager
          adminUid={adminUser.id}
          divisions={catalog.divisions}
          products={catalog.products}
          templates={catalog.templates}
          onChanged={async (msg) => {
            setBannerMsg(msg);
            await onCatalogChange?.();
            await loadAdminData();
          }}
        />
      )}

      {activeTab === 'pipeline' && (
        <>
          <div className="flex flex-wrap gap-3 items-center justify-between">
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setStageFilter('ALL')}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-mono-spec border cursor-pointer ${
                  stageFilter === 'ALL'
                    ? 'bg-[#141413] dark:bg-[#D63D29] text-white border-[#141413] dark:border-[#D63D29]'
                    : 'bg-white dark:bg-[#1B1B19] border-[#141413]/12 dark:border-white/12 text-[#141413] dark:text-[#F4F4F0]'
                }`}
              >
                ALL
              </button>
              {STAGES.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStageFilter(st)}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-mono-spec border cursor-pointer ${
                    stageFilter === st
                      ? 'bg-[#C82D1B] dark:bg-[#D63D29] text-white border-[#C82D1B] dark:border-[#D63D29]'
                      : 'bg-white dark:bg-[#1B1B19] border-[#141413]/12 dark:border-white/12 text-[#141413] dark:text-[#F4F4F0]'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <input
              type="search"
              aria-label="Search Orders"
              placeholder="Search order, customer, product..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-9 px-3 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#1B1B19] text-[#141413] dark:text-[#F4F4F0] text-xs w-64"
            />
            <select
              aria-label="Filter jobs by product type"
              value={productTypeFilter}
              onChange={(event) => setProductTypeFilter(event.target.value)}
              className="h-9 px-2 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#1B1B19] text-[#141413] dark:text-[#F4F4F0] text-xs"
            >
              <option value="ALL">All product types</option>
              {catalog.divisions.map((division) => (
                <option key={division.slug} value={division.slug}>
                  {division.name}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor="orders-start-date">Orders from date</label>
            <input
              id="orders-start-date"
              type="date"
              aria-label="Orders from date"
              value={startDate}
              onChange={(event) => setStartDate(event.target.value)}
              className="h-9 px-2 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#1B1B19] text-[#141413] dark:text-[#F4F4F0] text-xs"
            />
            <label className="sr-only" htmlFor="orders-end-date">Orders through date</label>
            <input
              id="orders-end-date"
              type="date"
              aria-label="Orders through date"
              value={endDate}
              onChange={(event) => setEndDate(event.target.value)}
              className="h-9 px-2 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#1B1B19] text-[#141413] dark:text-[#F4F4F0] text-xs"
            />
          </div>

          {loading ? (
            <p className="text-sm text-[#4A4A46] dark:text-[#B8B8B0]">Loading production queue...</p>
          ) : filtered.length === 0 ? (
            <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-8 text-center text-xs font-mono-spec text-[#6B6B65] dark:text-[#8B8B83]">
              No matching print jobs in the queue yet.
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map((o) => {
                const latestProof = o.proofVersions[0];
                const nextVersionNumber = (latestProof?.versionNumber ?? 0) + 1;
                return (
                  <div
                    key={o.id}
                    className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono-spec font-bold text-sm text-[#141413] dark:text-[#F4F4F0]">{o.orderNumber}</span>
                        <PipelineStatusBadge status={o.status} />
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-mono-spec ${
                            o.filesUnlocked
                              ? 'bg-[#FAF3E2] dark:bg-[#B47B18]/20 text-[#855E10] dark:text-[#ECC269]'
                              : 'bg-[#FCECE9] dark:bg-[#D63D29]/20 text-[#9E1F11] dark:text-[#FF8A78]'
                          }`}
                        >
                          {o.filesUnlocked ? 'READY FOR PRODUCTION' : 'LOCKED (PROOF PENDING)'}
                        </span>
                        {latestProof && (
                          <span className="text-[11px] font-mono-spec text-[#6B6B65] dark:text-[#8B8B83]">
                            Latest: {latestProof.versionLabel} ({latestProof.status.replace('_', ' ')})
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                        {o.customerName} ({o.customerEmail}) · {o.items[0]?.productName} ·{' '}
                        {o.items[0]?.config.quantity} units · {formatInr(Number(o.totalIncVat))}
                      </p>
                      {latestProof?.status === 'changes_requested' && latestProof.revisionNotes && (
                        <p className="text-xs font-mono-spec text-[#9E1F11] dark:text-[#FF8A78] bg-[#FCECE9] dark:bg-[#D63D29]/20 border border-[#F2C2BA] dark:border-[#FF8A78]/35 px-2.5 py-1 rounded inline-block">
                          Customer note ({latestProof.versionLabel}): {latestProof.revisionNotes}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label={`Pipeline stage for ${o.orderNumber}`}
                        value={o.status}
                        onChange={(e) => advanceStage(o, e.target.value as PipelineStatus)}
                        className="h-8 px-2 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-[#141413] dark:text-[#F4F4F0] text-xs font-mono-spec"
                      >
                        {STAGES.map((st) => (
                          <option key={st} value={st}>
                            {st}
                          </option>
                        ))}
                      </select>
                      {!o.filesUnlocked && (
                        <button
                          type="button"
                          onClick={() => openProofModal(o)}
                          className="px-3 py-1.5 rounded-lg bg-[#141413] dark:bg-[#D63D29] hover:bg-[#232320] dark:hover:bg-[#E64E3A] text-white text-xs font-mono-spec cursor-pointer"
                        >
                          Push Proof v{nextVersionNumber}
                        </button>
                      )}
                      {o.filesUnlocked ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                            PDF · SVG · {o.outputDpi || 300} DPI PNG
                          </span>
                          <button
                            type="button"
                            onClick={() => handleDownloadOutputZip(o)}
                            className="px-3 py-1.5 rounded-lg bg-[#C82D1B] hover:bg-[#A92314] dark:bg-[#D63D29] dark:hover:bg-[#E64E3A] text-white text-xs font-mono-spec cursor-pointer"
                          >
                            Download Output ZIP
                          </button>
                        </div>
                      ) : (
                        <span className="px-3 py-1.5 rounded-lg border border-[#141413]/12 dark:border-white/12 text-[#6B6B65] dark:text-[#8B8B83] text-xs font-mono-spec">
                          Awaiting Proof Gate
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {activeTab === 'customers' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
              Update customer contact details. Sign-in credentials and administrator access stay protected.
            </p>
            <input
              type="search"
              aria-label="Search customers"
              placeholder="Search name, email, company..."
              value={customerQuery}
              onChange={(event) => setCustomerQuery(event.target.value)}
              className="h-9 px-3 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#1B1B19] text-[#141413] dark:text-[#F4F4F0] text-xs w-64"
            />
          </div>
          <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl divide-y divide-[#141413]/10 dark:divide-white/10">
            {filteredCustomers.length === 0 ? (
              <div className="p-6 text-xs font-mono-spec text-[#6B6B65] dark:text-[#8B8B83]">
                {customers.length === 0 ? 'No customer profiles synced yet.' : 'No customers match your search.'}
              </div>
            ) : (
              filteredCustomers.map((customer) => {
                const isEditing = editingCustomerId === customer.id;
                const isSaving = savingCustomerId === customer.id;
                return (
                  <div key={customer.id} className="p-4 space-y-3 text-sm">
                    <div className="flex flex-wrap justify-between items-center gap-3">
                      <div>
                        <div className="font-semibold text-[#141413] dark:text-[#F4F4F0]">
                          {customer.fullName}
                        </div>
                        <div className="text-xs font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                          {customer.email} · {customer.companyName || 'Direct'}
                          {customer.phone ? ` · ${customer.phone}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-xs font-mono-spec text-[#6B6B65] dark:text-[#8B8B83]">
                          Joined {customer.createdAt.slice(0, 10)}
                        </span>
                        {!isEditing && (
                          <button
                            type="button"
                            onClick={() => startEditingCustomer(customer)}
                            disabled={savingCustomerId !== null}
                            className="px-3 py-1.5 rounded-lg border border-[#141413]/12 dark:border-white/12 text-xs font-mono-spec text-[#141413] dark:text-[#F4F4F0] disabled:opacity-50 cursor-pointer"
                          >
                            Edit profile
                          </button>
                        )}
                      </div>
                    </div>
                    {isEditing && (
                      <form
                        onSubmit={(event) => {
                          event.preventDefault();
                          void saveCustomerProfile(customer.id);
                        }}
                        className="grid gap-3 sm:grid-cols-3"
                      >
                        <label className="grid gap-1 text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                          Full name
                          <input
                            required
                            maxLength={120}
                            value={customerDraft.fullName}
                            onChange={(event) =>
                              setCustomerDraft((draft) => ({ ...draft, fullName: event.target.value }))
                            }
                            className="h-9 px-3 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-[#141413] dark:text-[#F4F4F0]"
                          />
                        </label>
                        <label className="grid gap-1 text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                          Company
                          <input
                            maxLength={160}
                            value={customerDraft.companyName}
                            onChange={(event) =>
                              setCustomerDraft((draft) => ({ ...draft, companyName: event.target.value }))
                            }
                            className="h-9 px-3 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-[#141413] dark:text-[#F4F4F0]"
                          />
                        </label>
                        <label className="grid gap-1 text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                          Phone
                          <input
                            type="tel"
                            maxLength={40}
                            value={customerDraft.phone}
                            onChange={(event) =>
                              setCustomerDraft((draft) => ({ ...draft, phone: event.target.value }))
                            }
                            className="h-9 px-3 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-[#141413] dark:text-[#F4F4F0]"
                          />
                        </label>
                        <div className="sm:col-span-3 flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingCustomerId(null)}
                            disabled={isSaving}
                            className="px-3 py-1.5 rounded-lg border border-[#141413]/12 dark:border-white/12 text-xs font-mono-spec text-[#141413] dark:text-[#F4F4F0] disabled:opacity-50 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={isSaving}
                            className="px-3 py-1.5 rounded-lg bg-[#141413] dark:bg-[#D63D29] text-white text-xs font-mono-spec disabled:opacity-50 cursor-pointer"
                          >
                            {isSaving ? 'Saving...' : 'Save profile'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {activeTab === 'emails' && (
        <div className="space-y-3">
          <form
            onSubmit={handleSendTestEmail}
            className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
              <strong className="text-[#141413] dark:text-[#F4F4F0] block">Email Dispatch Verification</strong>
              <span>
                {integrations?.emailConfigured
                  ? `Active provider: ${integrations.emailProvider.toUpperCase()}`
                  : 'Log-only mode: add RESEND_API_KEY or SMTP_* env variables to deliver live emails.'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="email"
                placeholder={`Recipient (default ${adminUser.email})`}
                value={testEmailAddress}
                onChange={(e) => setTestEmailAddress(e.target.value)}
                className="h-9 px-3 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0] w-64"
              />
              <button
                type="submit"
                disabled={sendingTestEmail}
                className="px-3.5 py-2 rounded-lg bg-[#141413] dark:bg-[#D63D29] text-white text-xs font-mono-spec cursor-pointer disabled:opacity-50"
              >
                {sendingTestEmail ? 'Testing...' : 'Send Test Email'}
              </button>
            </div>
          </form>

          <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 rounded-2xl divide-y divide-[#141413]/10 dark:divide-white/10">
            {emailLogs.length === 0 ? (
              <div className="p-6 text-xs font-mono-spec text-[#6B6B65] dark:text-[#8B8B83]">
                No transactional email logs recorded yet.
              </div>
            ) : (
              emailLogs.map((log) => {
                const badgeStyle =
                  log.status === 'sent'
                    ? 'bg-[#ECFDF3] dark:bg-[#102A1C] border-[#86EFAC] dark:border-[#22C55E]/40 text-[#14532D] dark:text-[#86EFAC]'
                    : log.status === 'failed'
                    ? 'bg-[#FEF2F2] dark:bg-[#2F1412] border-[#FCA5A5] dark:border-[#EF4444]/40 text-[#991B1B] dark:text-[#FCA5A5]'
                    : 'bg-[#FAF3E2] dark:bg-[#261E0F] border-[#E5CF9E] dark:border-[#ECC269]/40 text-[#855E10] dark:text-[#FDE68A]';
                return (
                  <div key={log.id} className="p-4 flex flex-wrap justify-between items-center gap-3 text-xs">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-spec text-[#855E10] dark:text-[#ECC269]">[{log.eventType}]</span>
                        <span className="font-semibold text-[#141413] dark:text-[#F4F4F0]">{log.subject}</span>
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-mono-spec uppercase ${badgeStyle}`}>
                          {log.status} · {log.provider}
                        </span>
                      </div>
                      <div className="font-mono-spec text-[#4A4A46] dark:text-[#B8B8B0]">
                        To: {log.recipient}
                      </div>
                      {log.detail && (
                        <div className="text-[11px] text-[#6B6B65] dark:text-[#8B8B83]">{log.detail}</div>
                      )}
                    </div>
                    <span className="font-mono-spec text-[#6B6B65] dark:text-[#8B8B83]">
                      {log.createdAt.slice(0, 16).replace('T', ' ')}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* Push Revised Proof Modal */}
      {proofModalOrder && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={submitRevisedProof}
            className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 max-w-lg w-full rounded-2xl p-6 space-y-4"
          >
            <div className="flex justify-between items-center border-b border-[#141413]/10 dark:border-white/10 pb-3">
              <div>
                <p className="eyebrow">Workshop Proof Revision</p>
                <h3 className="font-bold text-lg text-[#141413] dark:text-[#F4F4F0]">
                  {proofModalOrder.orderNumber} · Push Proof v
                  {(proofModalOrder.proofVersions[0]?.versionNumber ?? 0) + 1}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setProofModalOrder(null)}
                className="px-3 py-1 rounded-lg border border-[#141413]/12 dark:border-white/15 text-xs font-mono-spec text-[#141413] dark:text-[#F4F4F0]"
              >
                Close
              </button>
            </div>

            {proofModalOrder.proofVersions[0]?.revisionNotes && (
              <div className="p-3 rounded-lg bg-[#FCECE9] dark:bg-[#D63D29]/20 border border-[#F2C2BA] dark:border-[#FF8A78]/35 text-xs text-[#9E1F11] dark:text-[#FF8A78]">
                <span className="font-mono-spec uppercase block text-[10px] mb-1">
                  Latest Proof Feedback ({proofModalOrder.proofVersions[0].versionLabel})
                </span>
                {proofModalOrder.proofVersions[0].revisionNotes}
              </div>
            )}

            <label className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
              Upload Revised Artwork File (Optional: SVG, PNG, JPG, PDF)
              <input
                type="file"
                accept=".svg,.png,.jpg,.jpeg,.pdf"
                onChange={(e) => setProofFile(e.target.files?.[0] || null)}
                className="mt-1.5 block w-full text-xs"
              />
            </label>

            {proofModalOrder.items[0]?.artworkMode === 'designer' && !proofFile && (
              <div className="grid grid-cols-2 gap-3 pt-1">
                <label className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                  Adjust Primary Headline
                  <input
                    type="text"
                    value={headlineOverride}
                    onChange={(e) => setHeadlineOverride(e.target.value)}
                    className="mt-1 w-full h-9 px-2.5 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                  />
                </label>
                <label className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
                  Adjust Secondary Text
                  <input
                    type="text"
                    value={subtextOverride}
                    onChange={(e) => setSubtextOverride(e.target.value)}
                    className="mt-1 w-full h-9 px-2.5 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
                  />
                </label>
              </div>
            )}

            <label className="block text-xs text-[#4A4A46] dark:text-[#B8B8B0]">
              Workshop Notes for Customer
              <textarea
                rows={3}
                value={revisionNotes}
                onChange={(e) => setRevisionNotes(e.target.value)}
                placeholder="e.g. Updated font sizing and bleed clearance per your feedback."
                className="mt-1 w-full p-2.5 rounded-lg border border-[#141413]/12 dark:border-white/12 bg-white dark:bg-[#141412] text-xs text-[#141413] dark:text-[#F4F4F0]"
              />
            </label>

            {proofError && (
              <p className="text-xs bg-[#FCECE9] dark:bg-[#D63D29]/20 text-[#9E1F11] dark:text-[#FF8A78] px-3 py-2 rounded-lg">{proofError}</p>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-[#141413]/10 dark:border-white/10">
              <button
                type="button"
                onClick={() => setProofModalOrder(null)}
                className="px-4 py-2 rounded-lg border border-[#141413]/12 dark:border-white/15 text-xs font-mono-spec text-[#141413] dark:text-[#F4F4F0]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={proofSubmitting}
                className="px-4 py-2 rounded-lg bg-[#C82D1B] hover:bg-[#A92314] dark:bg-[#D63D29] dark:hover:bg-[#E64E3A] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {proofSubmitting
                  ? 'Sending Proof...'
                  : `Send Proof v${(proofModalOrder.proofVersions[0]?.versionNumber ?? 0) + 1} to Customer →`}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Xero Export Modal */}
      {xeroJson && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 bg-black/75 z-50 flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#1B1B19] border border-[#141413]/12 dark:border-white/12 max-w-2xl w-full rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap justify-between items-center gap-3 border-b border-[#141413]/10 dark:border-white/10 pb-3">
              <h3 className="font-bold text-[#141413] dark:text-[#F4F4F0]">Xero ACCREC Invoice Export</h3>
              <div className="flex flex-wrap items-center gap-2">
                {integrations?.xeroCredentialsConfigured && (
                  <button
                    type="button"
                    disabled={connectingXero}
                    onClick={() => void handleConnectXero()}
                    className="px-3 py-1 rounded-lg bg-[#141413] dark:bg-[#D63D29] text-white text-xs font-mono-spec cursor-pointer disabled:opacity-45"
                  >
                    {connectingXero
                      ? 'Connecting...'
                      : integrations.xeroConnected
                        ? 'Reconnect Xero'
                        : 'Connect Xero'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={downloadXeroJson}
                  className="px-3 py-1 rounded-lg border border-[#141413]/12 dark:border-white/15 text-xs font-mono-spec text-[#141413] dark:text-[#F4F4F0] hover:border-[#C82D1B] cursor-pointer"
                >
                  Download JSON
                </button>
                <button
                  type="button"
                  disabled={syncingXero || !integrations?.xeroConfigured}
                  onClick={handleXeroSync}
                  className="px-3 py-1 rounded-lg bg-[#C82D1B] hover:bg-[#A92314] dark:bg-[#D63D29] text-white text-xs font-mono-spec cursor-pointer disabled:opacity-45"
                >
                  {syncingXero ? 'Syncing...' : 'Push to Xero API'}
                </button>
                <button
                  type="button"
                  onClick={() => setXeroJson(null)}
                  className="px-3 py-1 rounded-lg border border-[#141413]/12 dark:border-white/15 text-xs font-mono-spec text-[#141413] dark:text-[#F4F4F0] cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
            {!integrations?.xeroConfigured && (
              <div className="bg-[#FAF3E2] dark:bg-[#B47B18]/20 border border-[#E5CF9E] dark:border-[#ECC269]/35 text-[#855E10] dark:text-[#ECC269] px-3 py-2 rounded-lg text-xs">
                {!integrations?.xeroCredentialsConfigured
                  ? 'Direct API sync requires XERO_CLIENT_ID and XERO_CLIENT_SECRET in server environment settings. You can still download the ready-to-import JSON payload.'
                  : 'Connect your Xero organisation to enable invoice sync. You can still download the ready-to-import JSON payload.'}
              </div>
            )}
            {xeroModalMsg && (
              <div className="bg-[#EAEAE6] dark:bg-[#232320] text-[#141413] dark:text-[#F4F4F0] px-3 py-2 rounded-lg text-xs">
                {xeroModalMsg}
              </div>
            )}
            <pre className="bg-[#141413] text-[#F4F4F0] p-4 rounded-xl text-xs font-mono-spec max-h-[55vh] overflow-auto">
              {xeroJson}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
