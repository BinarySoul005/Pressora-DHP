create table if not exists public.users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null default '',
  company_name text not null default '',
  phone text not null default '',
  role text not null default 'customer' check (role in ('customer', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists users_single_admin_role
  on public.users (role) where role = 'admin';

create or replace function public.prevent_client_role_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role is distinct from old.role
    and current_user not in ('postgres', 'service_role')
    and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only a database administrator can change user roles.';
  end if;
  return new;
end;
$$;

drop trigger if exists users_protect_role on public.users;
create trigger users_protect_role
before update of role on public.users
for each row execute function public.prevent_client_role_change();

create table if not exists public.divisions (
  id text primary key,
  slug text not null unique,
  name text not null,
  tagline text not null default '',
  sort_order integer not null default 0,
  spec_defaults jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.products (
  id text primary key,
  division_id text references public.divisions(id),
  division_slug text not null,
  slug text not null unique,
  name text not null,
  description text not null default '',
  min_width_mm numeric not null,
  max_width_mm numeric not null,
  min_height_mm numeric not null,
  max_height_mm numeric not null,
  default_width_mm numeric not null,
  default_height_mm numeric not null,
  bleed_mm numeric not null,
  safe_margin_mm numeric not null,
  output_dpi integer not null,
  supports_csv_merge boolean not null default false,
  base_setup_fee numeric not null,
  rate_per_cm2 numeric not null,
  min_unit_price numeric not null,
  materials jsonb not null default '[]'::jsonb,
  size_presets jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.templates (
  id text primary key,
  product_id text references public.products(id) on delete cascade,
  name text not null,
  category text not null default '',
  canvas_spec jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.gallery (
  id text primary key,
  division_id text references public.divisions(id),
  division_slug text not null,
  division_name text not null,
  title text not null,
  client_label text not null default '',
  specs_summary text not null default '',
  image_url text not null,
  accent_hex text not null default '',
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.saved_designs (
  id text primary key,
  user_id uuid not null references public.users(id) on delete cascade,
  product_id text references public.products(id),
  product_name text not null,
  division_slug text not null,
  title text not null,
  config jsonb not null,
  artwork_mode text not null check (artwork_mode in ('designer', 'upload')),
  design_json jsonb,
  uploaded_file_name text,
  uploaded_file_path text,
  csv_rows jsonb,
  quality_score integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.orders (
  id text primary key,
  order_number text not null unique,
  user_id uuid references public.users(id),
  customer_email text not null,
  customer_name text not null,
  company_name text not null default '',
  phone text not null default '',
  status text not null,
  subtotal_ex_vat numeric not null,
  vat_rate numeric not null,
  vat_amount numeric not null,
  total_inc_vat numeric not null,
  payment_provider text,
  payment_id text,
  payment_status text,
  discount_rate numeric not null default 0,
  discount_amount numeric not null default 0,
  xero_invoice_id text,
  xero_synced_at timestamptz,
  approved_proof_version_id text,
  reordered_from_order_id text,
  production_files_unlocked boolean not null default false,
  print_output jsonb,
  source_design_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.orders
  add constraint orders_status_check
  check (status in ('QUOTE', 'ORDER', 'ARTWORK', 'PROOF', 'PRODUCTION', 'COMPLETED'));
alter table public.orders
  add constraint orders_payment_status_check
  check (payment_status in ('unpaid', 'paid'));

create table if not exists public.order_items (
  id text primary key,
  order_id text not null references public.orders(id) on delete cascade,
  product_id text references public.products(id),
  saved_design_id text references public.saved_designs(id),
  division_slug text not null,
  product_name text not null,
  config jsonb not null,
  artwork_mode text not null check (artwork_mode in ('designer', 'upload')),
  design_json jsonb,
  uploaded_file_name text,
  uploaded_file_path text,
  csv_rows jsonb,
  unit_price_ex_vat numeric not null,
  line_total_ex_vat numeric not null
);

create table if not exists public.proof_versions (
  id text primary key,
  order_id text not null references public.orders(id) on delete cascade,
  version_number integer not null,
  version_label text not null,
  status text not null,
  preview_svg text not null default '',
  revision_notes text,
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.proof_approvals (
  id text primary key,
  order_id text not null references public.orders(id) on delete cascade,
  proof_version_id text not null references public.proof_versions(id) on delete cascade,
  user_id uuid references public.users(id),
  action text not null check (action in ('approved', 'changes_requested')),
  comment text,
  created_at timestamptz not null default now()
);

create table if not exists public.email_logs (
  id text primary key,
  user_id uuid references public.users(id),
  order_id text references public.orders(id),
  recipient text not null,
  subject text not null,
  event_type text not null,
  status text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.meta (
  key text primary key,
  value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$ select exists (
  select 1 from public.users
  where id = auth.uid() and role = 'admin'
) $$;

alter table public.users enable row level security;
alter table public.divisions enable row level security;
alter table public.products enable row level security;
alter table public.templates enable row level security;
alter table public.gallery enable row level security;
alter table public.saved_designs enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.proof_versions enable row level security;
alter table public.proof_approvals enable row level security;
alter table public.email_logs enable row level security;
alter table public.meta enable row level security;

create policy "Public catalog is readable" on public.divisions for select using (true);
create policy "Public products are readable" on public.products for select using (true);
create policy "Public templates are readable" on public.templates for select using (true);
create policy "Public gallery is readable" on public.gallery for select using (true);

create policy "Users read own profile" on public.users for select using (id = auth.uid() or public.is_admin());
create policy "Users update own profile" on public.users for update using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());
revoke update on public.users from authenticated;
grant update (full_name, company_name, phone, updated_at) on public.users to authenticated;

create policy "Admins manage divisions" on public.divisions for all using (public.is_admin()) with check (public.is_admin());
create policy "Admins manage products" on public.products for all using (public.is_admin()) with check (public.is_admin());
create policy "Admins manage templates" on public.templates for all using (public.is_admin()) with check (public.is_admin());
create policy "Admins manage gallery" on public.gallery for all using (public.is_admin()) with check (public.is_admin());

create policy "Users read own designs" on public.saved_designs for select using (user_id = auth.uid() or public.is_admin());
create policy "Users manage own designs" on public.saved_designs for all using (user_id = auth.uid() or public.is_admin());

create policy "Users read own orders" on public.orders for select using (user_id = auth.uid() or public.is_admin());
create policy "Users read own order items" on public.order_items for select using (
  exists (select 1 from public.orders o where o.id = order_id and (o.user_id = auth.uid() or public.is_admin()))
);
create policy "Users read own proofs" on public.proof_versions for select using (
  exists (select 1 from public.orders o where o.id = order_id and (o.user_id = auth.uid() or public.is_admin()))
);
create policy "Users read own approvals" on public.proof_approvals for select using (
  exists (select 1 from public.orders o where o.id = order_id and (o.user_id = auth.uid() or public.is_admin()))
);

create policy "Admins read email logs" on public.email_logs for select using (public.is_admin());
create policy "Users create own email logs" on public.email_logs for insert
with check (user_id = auth.uid() or public.is_admin());
create policy "Admins manage email logs" on public.email_logs for all
using (public.is_admin()) with check (public.is_admin());
create policy "Admins manage meta" on public.meta for all using (public.is_admin());

create policy "Users create own designs" on public.saved_designs for insert
with check (user_id = auth.uid());
create policy "Users update own designs" on public.saved_designs for update
using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "Users delete own designs" on public.saved_designs for delete
using (user_id = auth.uid());

create policy "Users create own orders" on public.orders for insert
with check (
  user_id = auth.uid()
  and status in ('QUOTE', 'ORDER')
  and payment_status = 'unpaid'
  and production_files_unlocked = false
);
create policy "Admins manage orders" on public.orders for update
using (public.is_admin()) with check (public.is_admin());
create policy "Admins delete orders" on public.orders for delete using (public.is_admin());

create policy "Users create own order items" on public.order_items for insert
with check (exists (
  select 1 from public.orders o
  where o.id = order_id and (o.user_id = auth.uid() or public.is_admin())
));
create policy "Admins manage order items" on public.order_items for all using (public.is_admin()) with check (public.is_admin());
create policy "Users create initial pending proofs" on public.proof_versions for insert
with check (
  status = 'pending'
  and exists (
  select 1 from public.orders o
  where o.id = order_id and o.user_id = auth.uid()
));
create policy "Admins manage proofs" on public.proof_versions for all
using (public.is_admin()) with check (public.is_admin());
create policy "Admins manage approvals" on public.proof_approvals for all
using (public.is_admin()) with check (public.is_admin());

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.users (id, email, full_name, role)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'full_name', split_part(coalesce(new.email, ''), '@', 1)),
    'customer'
  )
  on conflict (id) do update set
    email = excluded.email,
    updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_auth_user();
