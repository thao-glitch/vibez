-- Vibez application state.
-- The Node server keeps the working set in memory and persists the whole
-- document (users, conversations, messages, calls, payments, transactions)
-- as JSONB in this single-row table. The backend accesses it exclusively
-- with the service_role key; RLS is enabled with NO anon/auth policies,
-- so the public API keys cannot read or write it.
create table if not exists public.vibez_state (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.vibez_state enable row level security;

insert into public.vibez_state (id, data)
values ('main', '{}'::jsonb)
on conflict (id) do nothing;

comment on table public.vibez_state is 'Vibez single-document app state (users/conversations/calls/payments). Backend-only via service_role.';
