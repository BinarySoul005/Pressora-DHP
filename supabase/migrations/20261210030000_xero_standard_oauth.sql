create table if not exists public.xero_oauth_states (
  state_hash text primary key check (state_hash ~ '^[0-9a-f]{64}$'),
  initiated_by uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists xero_oauth_states_expires_at_idx
  on public.xero_oauth_states (expires_at);

alter table public.xero_oauth_states enable row level security;
revoke all on public.xero_oauth_states from anon, authenticated;
grant all on public.xero_oauth_states to service_role;

create table if not exists public.xero_oauth_tokens (
  id text primary key default 'default' check (id = 'default'),
  tenant_id text not null,
  tenant_name text,
  access_token text not null,
  refresh_token text not null,
  access_token_expires_at timestamptz not null,
  connected_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

alter table public.xero_oauth_tokens enable row level security;
revoke all on public.xero_oauth_tokens from anon, authenticated;
grant all on public.xero_oauth_tokens to service_role;
