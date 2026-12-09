grant select on table
  public.divisions,
  public.products,
  public.templates,
  public.gallery
to anon;

grant select, insert, update, delete on table
  public.divisions,
  public.products,
  public.templates,
  public.gallery,
  public.saved_designs,
  public.orders,
  public.order_items,
  public.proof_versions,
  public.proof_approvals,
  public.email_logs,
  public.meta
to authenticated;

grant select on table public.users to authenticated;

grant usage on schema public to service_role;
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;

alter default privileges in schema public
  grant all privileges on tables to service_role;
alter default privileges in schema public
  grant all privileges on sequences to service_role;
