-- Rawaj Pro: WhatsApp Cloud API Agent Migration
-- Run once in Supabase SQL Editor (project: gjqexlwpmqvdsdjjahzy)
-- Additive only: does NOT modify or delete any existing tables or data.

-- 1. Per-workspace WhatsApp Business configuration (encrypted token stored server-side)
create table if not exists public.whatsapp_configs (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  phone_number_id text unique,
  display_phone text not null default '',
  access_token_enc text,
  has_token boolean not null default false,
  admin_enabled boolean not null default true,
  shop_enabled boolean not null default false,
  auto_issue boolean not null default false, -- false = ask merchant (Draft), true = auto-issue
  connection_mode text not null default 'qr' check (connection_mode in ('qr', 'cloud_api')),
  qr_connected boolean not null default false,
  qr_anti_ban boolean not null default true,
  auto_mark_paid boolean not null default true,
  greeting text not null default '',
  updated_at timestamptz not null default now()
);

-- Safe additive column upgrades if re-running on an existing database
alter table public.whatsapp_configs add column if not exists connection_mode text not null default 'qr';
alter table public.whatsapp_configs add column if not exists qr_connected boolean not null default false;
alter table public.whatsapp_configs add column if not exists qr_anti_ban boolean not null default true;
alter table public.whatsapp_configs add column if not exists auto_mark_paid boolean not null default true;
alter table public.whatsapp_configs add column if not exists training_data jsonb not null default '{}'::jsonb;

-- 2. Incoming & outgoing WhatsApp messages log + monthly quota tracking (100 out/month/shop)
create table if not exists public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  customer_phone text not null,
  customer_name text not null default '',
  direction text not null check (direction in ('in', 'out')),
  body text not null,
  invoice_id uuid references public.invoices(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Safe additive column upgrades if whatsapp_messages already exists from an earlier schema
alter table public.whatsapp_messages add column if not exists customer_phone text not null default '';
alter table public.whatsapp_messages add column if not exists customer_name text not null default '';
alter table public.whatsapp_messages add column if not exists direction text not null default 'out';
alter table public.whatsapp_messages add column if not exists body text not null default '';
alter table public.whatsapp_messages add column if not exists invoice_id uuid references public.invoices(id) on delete set null;
alter table public.whatsapp_messages add column if not exists created_at timestamptz not null default now();

create index if not exists idx_wa_msg_ws_dir_date
  on public.whatsapp_messages (workspace_id, direction, created_at desc);

create index if not exists idx_wa_msg_ws_phone_date
  on public.whatsapp_messages (workspace_id, customer_phone, created_at desc);

-- 3. Strict Row Level Security (one shop can NEVER see another shop's data)
alter table public.whatsapp_configs enable row level security;
alter table public.whatsapp_messages enable row level security;

-- Column-level safeguard: NEVER expose encrypted token column to anon/authenticated clients
revoke select (access_token_enc) on public.whatsapp_configs from anon, authenticated;
revoke insert (access_token_enc) on public.whatsapp_configs from anon, authenticated;
revoke update (access_token_enc) on public.whatsapp_configs from anon, authenticated;

drop policy if exists "wa_configs_member_select" on public.whatsapp_configs;
create policy "wa_configs_member_select"
  on public.whatsapp_configs for select
  to authenticated
  using (
    exists (
      select 1 from public.workspace_members wm
      where wm.workspace_id = whatsapp_configs.workspace_id
        and wm.user_id = auth.uid()
    )
    or public.is_admin()
  );

drop policy if exists "wa_messages_member_select" on public.whatsapp_messages;
create policy "wa_messages_member_select"
  on public.whatsapp_messages for select
  to authenticated
  using (
    exists (
      select 1 from public.workspace_members wm
      where wm.workspace_id = whatsapp_messages.workspace_id
        and wm.user_id = auth.uid()
    )
    or public.is_admin()
  );

-- 4. Merchant safe RPC: read own workspace WhatsApp status, quota (100/month for Pro, 30-day free trial for Basic), and recent log
create or replace function public.get_whatsapp_status(w uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  cfg record;
  ws_plan text;
  ws_ta jsonb;
  trial_start timestamptz;
  trial_expired boolean := false;
  is_trial boolean;
  used_cnt int;
  quota_lim int;
  recent_msgs jsonb;
begin
  if not public.is_admin() and not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = w and wm.user_id = auth.uid()
  ) then
    raise exception 'غير مصرح بالوصول لهذه المساحة';
  end if;

  select plan, coalesce(transfer_accounts, '{}'::jsonb)
  into ws_plan, ws_ta
  from public.workspaces
  where id = w;

  is_trial := (not public.is_admin() and coalesce(ws_plan, 'basic') <> 'pro');
  if is_trial then
    if coalesce((ws_ta->>'_trial_revoked')::boolean, false) then
      trial_expired := true;
    elsif ws_ta ? '_trial_started_at' and coalesce(ws_ta->>'_trial_started_at', '') <> '' then
      begin
        trial_start := (ws_ta->>'_trial_started_at')::timestamptz;
        trial_expired := (now() >= trial_start + interval '30 days');
      exception when others then
        trial_expired := false;
      end;
    end if;
  end if;
  quota_lim := 100;

  select workspace_id, phone_number_id, display_phone, has_token, admin_enabled, shop_enabled, auto_issue, connection_mode, qr_connected, qr_anti_ban, auto_mark_paid, greeting, updated_at
  into cfg
  from public.whatsapp_configs
  where workspace_id = w;

  select count(*)::int into used_cnt
  from public.whatsapp_messages
  where workspace_id = w
    and direction = 'out'
    and created_at >= date_trunc('month', now());

  select coalesce(jsonb_agg(m), '[]'::jsonb) into recent_msgs
  from (
    select id, customer_phone, customer_name, direction, body, invoice_id, created_at
    from public.whatsapp_messages
    where workspace_id = w
    order by created_at desc
    limit 25
  ) m;

  return jsonb_build_object(
    'configured', (cfg.workspace_id is not null),
    'phone_number_id', coalesce(cfg.phone_number_id, ''),
    'display_phone', coalesce(cfg.display_phone, ''),
    'has_token', coalesce(cfg.has_token, false),
    'admin_enabled', coalesce(cfg.admin_enabled, true),
    'shop_enabled', coalesce(cfg.shop_enabled, false),
    'auto_issue', coalesce(cfg.auto_issue, false),
    'connection_mode', coalesce(cfg.connection_mode, 'qr'),
    'qr_connected', coalesce(cfg.qr_connected, false),
    'qr_anti_ban', coalesce(cfg.qr_anti_ban, true),
    'auto_mark_paid', coalesce(cfg.auto_mark_paid, true),
    'greeting', coalesce(cfg.greeting, ''),
    'is_trial', is_trial,
    'trial_expired', trial_expired,
    'trial_days', 30,
    'monthly_used', used_cnt,
    'monthly_limit', quota_lim,
    'messages', recent_msgs
  );
end;
$$;

-- 5. Merchant RPC: update non-secret preferences (allowed for Pro or Basic during 2-day free trial)
create or replace function public.update_whatsapp_prefs(
  w uuid,
  p_shop_enabled boolean,
  p_auto_issue boolean,
  p_greeting text default ''
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  ws_plan text;
  ws_ta jsonb;
  trial_start timestamptz;
begin
  if not public.is_admin() and not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = w and wm.user_id = auth.uid()
  ) then
    raise exception 'غير مصرح';
  end if;

  select plan, coalesce(transfer_accounts, '{}'::jsonb)
  into ws_plan, ws_ta
  from public.workspaces
  where id = w;

  if not public.is_admin() and coalesce(ws_plan, 'basic') <> 'pro' then
    if coalesce((ws_ta->>'_trial_revoked')::boolean, false) then
      raise exception 'انتهت فترة الشهر المجاني تلقائيًا بدون أي خصم.';
    end if;
    if ws_ta ? '_trial_started_at' and coalesce(ws_ta->>'_trial_started_at', '') <> '' then
      begin
        trial_start := (ws_ta->>'_trial_started_at')::timestamptz;
        if now() >= trial_start + interval '30 days' then
          raise exception 'انتهت فترة الشهر المجاني تلقائيًا بدون أي خصم.';
        end if;
      exception when others then null;
      end;
    end if;
  end if;

  insert into public.whatsapp_configs (workspace_id, shop_enabled, auto_issue, greeting, updated_at)
  values (w, p_shop_enabled, p_auto_issue, left(coalesce(p_greeting, ''), 400), now())
  on conflict (workspace_id) do update
    set shop_enabled = excluded.shop_enabled,
        auto_issue = excluded.auto_issue,
        greeting = excluded.greeting,
        updated_at = now();
end;
$$;

-- 6. Admin RPCs: view WhatsApp status per shop & enable/disable per shop
create or replace function public.admin_whatsapp_list()
returns table (
  workspace_id uuid,
  phone_number_id text,
  display_phone text,
  has_token boolean,
  admin_enabled boolean,
  shop_enabled boolean,
  auto_issue boolean,
  monthly_used int
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'للمشرف فقط';
  end if;

  return query
  select
    ws.id as workspace_id,
    coalesce(wc.phone_number_id, '') as phone_number_id,
    coalesce(wc.display_phone, '') as display_phone,
    coalesce(wc.has_token, false) as has_token,
    coalesce(wc.admin_enabled, true) as admin_enabled,
    coalesce(wc.shop_enabled, false) as shop_enabled,
    coalesce(wc.auto_issue, false) as auto_issue,
    coalesce((
      select count(*)::int
      from public.whatsapp_messages wm
      where wm.workspace_id = ws.id
        and wm.direction = 'out'
        and wm.created_at >= date_trunc('month', now())
    ), 0) as monthly_used
  from public.workspaces ws
  left join public.whatsapp_configs wc on wc.workspace_id = ws.id;
end;
$$;

create or replace function public.admin_set_whatsapp_enabled(w uuid, enabled boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'للمشرف فقط';
  end if;

  insert into public.whatsapp_configs (workspace_id, admin_enabled, updated_at)
  values (w, enabled, now())
  on conflict (workspace_id) do update
    set admin_enabled = excluded.admin_enabled,
        updated_at = now();
end;
$$;

grant execute on function public.get_whatsapp_status(uuid) to authenticated;
grant execute on function public.update_whatsapp_prefs(uuid, boolean, boolean, text) to authenticated;
grant execute on function public.admin_whatsapp_list() to authenticated;
grant execute on function public.admin_set_whatsapp_enabled(uuid, boolean) to authenticated;

-- ============================================================
-- v28: حفظ جلسة واتساب (QR) حتى لا يضيع الربط عند إعادة تشغيل الخادم
-- ============================================================
create table if not exists public.whatsapp_sessions (
  workspace_id uuid primary key references public.workspaces(id) on delete cascade,
  files jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.whatsapp_sessions enable row level security;
-- بدون أي policy: لا يصل إليها إلا الخادم (service_role)
