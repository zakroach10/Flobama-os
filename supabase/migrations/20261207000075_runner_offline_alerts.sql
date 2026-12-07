-- Local Runner offline/online webhook alerts.
-- Apply in the Supabase SQL editor. Not applied by this change.
-- Webhook URLs live in runner_alert_settings and are readable only by venue admins.
-- Alert state and the delivery queue are service-role only (the cron). Staff and
-- anon have no privileges on those tables. Production has no pg_cron; Vercel cron
-- calls /api/cron/runner-alerts.

-- CHECK constraints cannot contain subqueries. This helper validates each URL.
create or replace function public.runner_alert_urls_ok(urls text[])
returns boolean
language sql
immutable
security definer
set search_path = public
as $$
  select coalesce(cardinality(urls), 0) <= 8
    and not exists (
      select 1
      from unnest(coalesce(urls, '{}'::text[])) as url
      where url is null
        or char_length(url) > 500
        or btrim(url) <> url
        or url !~ '^https://[^[:space:]]+$'
    );
$$;

revoke all on function public.runner_alert_urls_ok(text[]) from public, anon;
grant execute on function public.runner_alert_urls_ok(text[]) to authenticated;

create table if not exists public.runner_alert_settings (
  venue_id uuid primary key references public.venues (id) on delete cascade,
  enabled boolean not null default false,
  webhook_urls text[] not null default '{}'::text[],
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint runner_alert_settings_url_shape check (public.runner_alert_urls_ok(webhook_urls)),
  constraint runner_alert_settings_enabled_has_url check (
    not enabled or cardinality(webhook_urls) > 0
  )
);

comment on table public.runner_alert_settings is
  'Per-venue Local Runner alert webhooks. Admin-only. Never grant this table to staff or anon.';

comment on column public.runner_alert_settings.webhook_urls is
  'HTTPS webhook URLs. Discord and other JSON POST receivers. Secrets; admin RLS only.';

create table if not exists public.runner_alert_state (
  device_id uuid primary key references public.display_devices (id) on delete cascade,
  venue_id uuid not null references public.venues (id) on delete cascade,
  alert_state text not null default 'unknown' check (alert_state in ('unknown', 'online', 'offline')),
  offline_since timestamptz,
  offline_alerted_at timestamptz,
  online_alerted_at timestamptz,
  updated_at timestamptz not null default now()
);

comment on table public.runner_alert_state is
  'Last offline/online alert decision per Local Runner. Stops the cron from sending the same transition twice.';

comment on column public.runner_alert_state.offline_since is
  'last_seen_at (or newer reported_at) at the moment the runner was declared offline. Recovery duration is measured from here.';

comment on column public.runner_alert_state.offline_alerted_at is
  'When the offline transition was recorded. Delivery retries do not move this.';

create table if not exists public.runner_alert_deliveries (
  id uuid primary key default gen_random_uuid(),
  venue_id uuid not null references public.venues (id) on delete cascade,
  device_id uuid not null references public.display_devices (id) on delete cascade,
  event text not null check (event in ('runner.offline', 'runner.online', 'runner.test')),
  dedupe_key text not null check (char_length(dedupe_key) between 1 and 200),
  webhook_url text not null check (char_length(webhook_url) between 8 and 500),
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'sending', 'delivered', 'abandoned')),
  attempt_count integer not null default 0 check (attempt_count >= 0 and attempt_count <= 20),
  next_attempt_at timestamptz not null default now(),
  last_error text check (last_error is null or char_length(last_error) <= 500),
  last_attempt_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.runner_alert_deliveries is
  'Webhook delivery queue. webhook_url is a secret. No staff or anon privileges.';

create unique index if not exists runner_alert_deliveries_dedupe_uidx
  on public.runner_alert_deliveries (dedupe_key, webhook_url);

create index if not exists runner_alert_deliveries_due_idx
  on public.runner_alert_deliveries (next_attempt_at, created_at)
  where status in ('pending', 'sending');

drop trigger if exists runner_alert_settings_set_updated_at on public.runner_alert_settings;
create trigger runner_alert_settings_set_updated_at
  before update on public.runner_alert_settings
  for each row execute function public.set_updated_at();

drop trigger if exists runner_alert_state_set_updated_at on public.runner_alert_state;
create trigger runner_alert_state_set_updated_at
  before update on public.runner_alert_state
  for each row execute function public.set_updated_at();

drop trigger if exists runner_alert_deliveries_set_updated_at on public.runner_alert_deliveries;
create trigger runner_alert_deliveries_set_updated_at
  before update on public.runner_alert_deliveries
  for each row execute function public.set_updated_at();

alter table public.runner_alert_settings enable row level security;
alter table public.runner_alert_settings force row level security;
alter table public.runner_alert_state enable row level security;
alter table public.runner_alert_state force row level security;
alter table public.runner_alert_deliveries enable row level security;
alter table public.runner_alert_deliveries force row level security;

revoke all on public.runner_alert_settings from anon, public, authenticated;
revoke all on public.runner_alert_state from anon, public, authenticated;
revoke all on public.runner_alert_deliveries from anon, public, authenticated;

grant select, insert, update on public.runner_alert_settings to authenticated;

drop policy if exists runner_alert_settings_select_admin on public.runner_alert_settings;
create policy runner_alert_settings_select_admin
  on public.runner_alert_settings for select to authenticated
  using (public.has_venue_role(venue_id, array['admin']::public.staff_role[]));

drop policy if exists runner_alert_settings_insert_admin on public.runner_alert_settings;
create policy runner_alert_settings_insert_admin
  on public.runner_alert_settings for insert to authenticated
  with check (public.has_venue_role(venue_id, array['admin']::public.staff_role[]));

drop policy if exists runner_alert_settings_update_admin on public.runner_alert_settings;
create policy runner_alert_settings_update_admin
  on public.runner_alert_settings for update to authenticated
  using (public.has_venue_role(venue_id, array['admin']::public.staff_role[]))
  with check (public.has_venue_role(venue_id, array['admin']::public.staff_role[]));

notify pgrst, 'reload schema';
