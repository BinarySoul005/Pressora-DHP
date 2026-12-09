import { supabaseAdmin } from './supabaseAdmin';

const XERO_OAUTH_SCOPE = 'offline_access accounting.invoices';
const XERO_TOKEN_URL = 'https://identity.xero.com/connect/token';

interface XeroTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  error_description?: string;
  error?: string;
}

interface XeroValidationElement {
  ValidationErrors?: Array<{ Message?: string }>;
  Elements?: XeroValidationElement[];
  LineItems?: XeroValidationElement[];
}

interface XeroApiResponse {
  Invoices?: Array<{ InvoiceID?: string; Reference?: string }>;
  Message?: string;
  Detail?: string;
  Elements?: XeroValidationElement[];
}

interface StoredXeroToken {
  tenant_id: string;
  tenant_name: string | null;
  access_token: string;
  refresh_token: string;
  access_token_expires_at: string;
}

interface CachedXeroToken {
  clientId: string;
  tenantId: string;
  refreshToken: string;
  accessToken: string;
  expiresAtMs: number;
}

let cachedToken: CachedXeroToken | null = null;
let runtimeRefreshToken: string | null = null;

export function getXeroConfig() {
  const clientId = process.env.XERO_CLIENT_ID?.trim() || null;
  const clientSecret = process.env.XERO_CLIENT_SECRET?.trim() || null;
  const tenantId = process.env.XERO_TENANT_ID?.trim() || null;
  const refreshToken = runtimeRefreshToken || process.env.XERO_REFRESH_TOKEN?.trim() || null;
  const accountCode = process.env.XERO_ACCOUNT_CODE?.trim() || null;
  const taxType = process.env.XERO_TAX_TYPE?.trim() || null;
  return {
    configured: Boolean(clientId && clientSecret),
    clientId,
    clientSecret,
    tenantId,
    refreshToken,
    accountCode,
    taxType,
  };
}

async function getStoredXeroToken(): Promise<StoredXeroToken | null> {
  if (!supabaseAdmin) return null;
  const { data, error } = await supabaseAdmin
    .from('xero_oauth_tokens')
    .select('tenant_id,tenant_name,access_token,refresh_token,access_token_expires_at')
    .eq('id', 'default')
    .maybeSingle();
  if (error) throw error;
  return data as StoredXeroToken | null;
}

export async function getXeroConnectionStatus(): Promise<{
  credentialsConfigured: boolean;
  connected: boolean;
  tenantName: string | null;
}> {
  const cfg = getXeroConfig();
  if (!cfg.configured) {
    return { credentialsConfigured: false, connected: false, tenantName: null };
  }

  const stored = await getStoredXeroToken();
  const connected = Boolean(stored?.tenant_id || cfg.tenantId);
  return {
    credentialsConfigured: true,
    connected,
    tenantName: stored?.tenant_name || null,
  };
}

function assertXeroCredentials(): { clientId: string; clientSecret: string } {
  const { clientId, clientSecret } = getXeroConfig();
  if (!clientId || !clientSecret) {
    throw new Error('Set XERO_CLIENT_ID and XERO_CLIENT_SECRET before connecting Xero.');
  }
  return { clientId, clientSecret };
}

export function buildXeroAuthorizationUrl(state: string, redirectUri: string): string {
  const { clientId } = assertXeroCredentials();
  const url = new URL('https://login.xero.com/identity/connect/authorize');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', XERO_OAUTH_SCOPE);
  url.searchParams.set('state', state);
  return url.toString();
}

export function getXeroApiErrorMessage(payload: XeroApiResponse, status: number): string {
  const validationMessages = (elements: XeroValidationElement[]): string[] =>
    elements.flatMap((element) => [
      ...(element.ValidationErrors ?? [])
        .map((validationError) => validationError.Message?.trim())
        .filter((message): message is string => Boolean(message)),
      ...validationMessages(element.Elements ?? []),
      ...validationMessages(element.LineItems ?? []),
    ]);

  const details = [...new Set(validationMessages(payload.Elements ?? []))];
  const summary = payload.Detail || payload.Message || `Xero API sync failed (HTTP ${status})`;
  return details.length > 0 ? `${summary}: ${details.join('; ')}` : summary;
}

async function requestXeroToken(
  form: URLSearchParams
): Promise<XeroTokenResponse & { access_token: string }> {
  const { clientId, clientSecret } = assertXeroCredentials();
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
  const response = await fetch(XERO_TOKEN_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: form.toString(),
  });
  const payload = (await response.json()) as XeroTokenResponse;
  if (!response.ok || !payload.access_token) {
    throw new Error(
      payload.error_description || payload.error || 'Failed to obtain Xero OAuth access token.'
    );
  }
  return { ...payload, access_token: payload.access_token };
}

function getTokenExpiryMs(expiresIn: number | undefined): number {
  const seconds = typeof expiresIn === 'number' && expiresIn > 0 ? expiresIn : 1800;
  return Date.now() + seconds * 1000;
}

function rememberToken(
  token: string,
  tenantId: string,
  refreshToken: string,
  expiresAtMs: number
): void {
  const { clientId } = getXeroConfig();
  if (!clientId) return;
  cachedToken = { clientId, tenantId, refreshToken, accessToken: token, expiresAtMs };
}

export async function completeXeroAuthorization(
  code: string,
  redirectUri: string,
  connectedBy: string
): Promise<{ tenantId: string; tenantName: string | null }> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
  });
  const token = await requestXeroToken(form);
  const refreshToken = token.refresh_token;
  if (!refreshToken) {
    throw new Error('Xero did not return a refresh token. Reconnect and approve offline access.');
  }

  const connectionResponse = await fetch('https://api.xero.com/connections', {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });
  const connections = (await connectionResponse.json()) as Array<{
    tenantId?: string;
    tenantName?: string;
  }> & { Message?: string };
  if (!connectionResponse.ok || !Array.isArray(connections)) {
    throw new Error(connections.Message || 'Could not retrieve the authorized Xero organisation.');
  }

  const configuredTenantId = process.env.XERO_TENANT_ID?.trim();
  const selectedConnection = configuredTenantId
    ? connections.find((connection) => connection.tenantId === configuredTenantId)
    : connections.length === 1
      ? connections[0]
      : null;
  if (!selectedConnection?.tenantId) {
    throw new Error(
      connections.length > 1
        ? 'More than one Xero organisation is authorized. Set XERO_TENANT_ID to the intended tenant and connect again.'
        : 'No authorized Xero organisation was returned. Authorize Pressora for your Xero organisation and try again.'
    );
  }

  if (!supabaseAdmin) {
    throw new Error('Supabase server credentials are required to store Xero OAuth tokens.');
  }
  const expiresAtMs = getTokenExpiryMs(token.expires_in);
  const { error } = await supabaseAdmin.from('xero_oauth_tokens').upsert(
    {
      id: 'default',
      tenant_id: selectedConnection.tenantId,
      tenant_name: selectedConnection.tenantName || null,
      access_token: token.access_token,
      refresh_token: refreshToken,
      access_token_expires_at: new Date(expiresAtMs).toISOString(),
      connected_by: connectedBy,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'id' }
  );
  if (error) throw error;
  rememberToken(
    token.access_token,
    selectedConnection.tenantId,
    refreshToken,
    expiresAtMs
  );
  return {
    tenantId: selectedConnection.tenantId,
    tenantName: selectedConnection.tenantName || null,
  };
}

async function requestRefreshToken(
  refreshToken: string
): Promise<XeroTokenResponse & { access_token: string }> {
  return requestXeroToken(
    new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken })
  );
}

async function refreshStoredXeroToken(
  stored: StoredXeroToken
): Promise<{ accessToken: string; tenantId: string }> {
  let token: XeroTokenResponse & { access_token: string };
  try {
    token = await requestRefreshToken(stored.refresh_token);
  } catch (error) {
    const latest = await getStoredXeroToken();
    if (
      latest &&
      latest.refresh_token !== stored.refresh_token &&
      Date.parse(latest.access_token_expires_at) > Date.now() + 60_000
    ) {
      rememberToken(
        latest.access_token,
        latest.tenant_id,
        latest.refresh_token,
        Date.parse(latest.access_token_expires_at)
      );
      return { accessToken: latest.access_token, tenantId: latest.tenant_id };
    }
    throw error;
  }

  const nextRefreshToken = token.refresh_token || stored.refresh_token;
  const expiresAtMs = getTokenExpiryMs(token.expires_in);
  if (!supabaseAdmin) {
    throw new Error('Supabase server credentials are required to rotate Xero refresh tokens.');
  }
  const { data: updated, error } = await supabaseAdmin
    .from('xero_oauth_tokens')
    .update({
      access_token: token.access_token,
      refresh_token: nextRefreshToken,
      access_token_expires_at: new Date(expiresAtMs).toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', 'default')
    .eq('refresh_token', stored.refresh_token)
    .select('tenant_id')
    .maybeSingle();
  if (error) throw error;

  if (!updated) {
    const latest = await getStoredXeroToken();
    if (
      latest &&
      Date.parse(latest.access_token_expires_at) > Date.now() + 60_000
    ) {
      rememberToken(
        latest.access_token,
        latest.tenant_id,
        latest.refresh_token,
        Date.parse(latest.access_token_expires_at)
      );
      return { accessToken: latest.access_token, tenantId: latest.tenant_id };
    }
    throw new Error('Xero credentials changed during token refresh. Retry the invoice sync.');
  }

  const savedRefreshToken = nextRefreshToken || stored.refresh_token;
  runtimeRefreshToken = savedRefreshToken;
  rememberToken(token.access_token, stored.tenant_id, savedRefreshToken, expiresAtMs);
  return { accessToken: token.access_token, tenantId: stored.tenant_id };
}

async function fetchXeroAccessToken(): Promise<{ accessToken: string; tenantId: string }> {
  const cfg = getXeroConfig();
  if (!cfg.configured || !cfg.clientId) {
    throw new Error('Set XERO_CLIENT_ID and XERO_CLIENT_SECRET before syncing invoices.');
  }

  const stored = await getStoredXeroToken();
  if (stored) {
    if (
      cachedToken &&
      cachedToken.clientId === cfg.clientId &&
      cachedToken.tenantId === stored.tenant_id &&
      cachedToken.refreshToken === stored.refresh_token &&
      cachedToken.expiresAtMs > Date.now() + 60_000
    ) {
      return { accessToken: cachedToken.accessToken, tenantId: stored.tenant_id };
    }
    const storedExpiryMs = Date.parse(stored.access_token_expires_at);
    if (storedExpiryMs > Date.now() + 60_000) {
      rememberToken(stored.access_token, stored.tenant_id, stored.refresh_token, storedExpiryMs);
      return { accessToken: stored.access_token, tenantId: stored.tenant_id };
    }
    return refreshStoredXeroToken(stored);
  }

  const tenantId = cfg.tenantId;
  if (!tenantId) {
    throw new Error('Connect Xero from the Admin Console before syncing invoices.');
  }

  const legacyRefreshToken = runtimeRefreshToken || cfg.refreshToken;
  if (
    cachedToken &&
    cachedToken.clientId === cfg.clientId &&
    cachedToken.tenantId === tenantId &&
    cachedToken.refreshToken === (legacyRefreshToken || '') &&
    cachedToken.expiresAtMs > Date.now() + 60_000
  ) {
    return { accessToken: cachedToken.accessToken, tenantId };
  }

  const form = legacyRefreshToken
    ? new URLSearchParams({ grant_type: 'refresh_token', refresh_token: legacyRefreshToken })
    : new URLSearchParams({
        grant_type: 'client_credentials',
        scope: 'accounting.transactions',
      });
  const token = await requestXeroToken(form);
  const nextRefreshToken = token.refresh_token || legacyRefreshToken || '';
  runtimeRefreshToken = token.refresh_token || runtimeRefreshToken;
  const expiresAtMs = getTokenExpiryMs(token.expires_in);
  rememberToken(token.access_token, tenantId, nextRefreshToken, expiresAtMs);
  return { accessToken: token.access_token, tenantId };
}

export async function pushInvoicesToXero(
  invoices: Array<Record<string, unknown>>
): Promise<Array<{ reference: string; invoiceId: string }>> {
  const cfg = getXeroConfig();
  if (!cfg.configured) {
    throw new Error('Xero credentials are not configured. Set XERO_CLIENT_ID and XERO_CLIENT_SECRET.');
  }
  if (invoices.length === 0) return [];

  const normalizedInvoices =
    cfg.accountCode || cfg.taxType
      ? invoices.map((inv) => ({
          ...inv,
          LineItems: Array.isArray(inv.LineItems)
            ? inv.LineItems.map((li: Record<string, unknown>) => ({
                ...li,
                ...(cfg.accountCode ? { AccountCode: cfg.accountCode } : {}),
                ...(cfg.taxType ? { TaxType: cfg.taxType } : {}),
              }))
            : inv.LineItems,
        }))
      : invoices;

  const { accessToken, tenantId } = await fetchXeroAccessToken();
  const response = await fetch('https://api.xero.com/api.xro/2.0/Invoices', {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Xero-tenant-id': tenantId,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ Invoices: normalizedInvoices }),
  });

  const payload = (await response.json()) as XeroApiResponse;

  if (!response.ok || !Array.isArray(payload.Invoices)) {
    throw new Error(getXeroApiErrorMessage(payload, response.status));
  }

  return payload.Invoices
    .filter((invoice) => invoice.Reference && invoice.InvoiceID)
    .map((invoice) => ({
      reference: String(invoice.Reference),
      invoiceId: String(invoice.InvoiceID),
    }));
}
