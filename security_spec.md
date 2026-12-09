# Pressora Supabase Security Specification

## Authentication and roles

- Supabase Auth owns credentials and sessions.
- The `handle_new_auth_user` trigger creates every newly registered profile with the `customer` role.
- The database auth trigger grants admin only to `thedowrynegotiator@gmail.com`; all other sign-ups receive the customer role. A partial unique index allows at most one admin.
- Authenticated users cannot change their own role. Server authorization reads the role from `public.users`; it never infers admin from an email address.
- The Supabase service-role key is server-only and must never be exposed to Vite/client code or committed.

## Row-level security

- Public catalog and gallery tables are readable without authentication.
- A customer can read and manage only their own saved designs.
- A customer can read only their own profile, orders, order items, proofs, and proof approvals.
- Customers can only create unpaid orders in the initial `QUOTE` or `ORDER` state. Payment confirmation and proof decisions are handled by authenticated server routes.
- Production files remain locked until payment is confirmed and the customer approves a pending proof.
- Admin access is determined by the single `admin` row in `public.users`; administrative catalog and job operations require that database role.

## Provisioning

1. Apply `supabase/migrations/20261209_initial.sql` in the Supabase SQL Editor.
2. Register and verify `thedowrynegotiator@gmail.com` in the app to create the designated admin.
3. Register other accounts normally; they receive the customer role.
4. Seed the starter catalog from the admin console.

Never put database passwords, Supabase service-role keys, payment secrets, or mail credentials in client-visible environment variables.
