-- Rawaj v32: Admin Full Control + Self-Service Signup RPCs
-- Run once in Supabase SQL Editor (additive & idempotent — does NOT delete any existing data).

-- 1. Self-service workspace creation for newly signed-up visitors
create or replace function public.self_register_workspace(
  p_name text,
  p_whatsapp text default '',
  p_owner_name text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  uemail text := '';
  existing_ws uuid;
  new_ws uuid;
  clean_name text := left(coalesce(nullif(trim(p_name), ''), 'متجري الجديد'), 80);
  clean_owner text := left(trim(coalesce(p_owner_name, '')), 80);
  clean_wa text := regexp_replace(coalesce(p_whatsapp, ''), '[^0-9]', '', 'g');
  ta jsonb;
begin
  if uid is null then
    raise exception 'يجب تسجيل الدخول أولًا';
  end if;

  select workspace_id into existing_ws
  from public.workspace_members
  where user_id = uid
  limit 1;

  if existing_ws is not null then
    return jsonb_build_object('workspace_id', existing_ws, 'created', false);
  end if;

  if length(clean_wa) = 8 then
    clean_wa := '222' || clean_wa;
  end if;

  select coalesce(email, '') into uemail from auth.users where id = uid;

  ta := jsonb_build_object(
    'phone', clean_wa,
    '_owner_name', clean_owner,
    '_signup_source', 'self',
    '_signup_at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    '_trial_started_at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    '_signup_email', uemail,
    '_trial_days', 30
  );

  insert into public.workspaces (name, plan, active, transfer_accounts)
  values (clean_name, 'basic', true, ta)
  returning id into new_ws;

  insert into public.workspace_members (workspace_id, user_id, role)
  values (new_ws, uid, 'owner')
  on conflict do nothing;

  return jsonb_build_object('workspace_id', new_ws, 'created', true);
end;
$$;

grant execute on function public.self_register_workspace(text, text, text) to authenticated;

-- 2. Admin RPC: Grant, extend (e.g. 30 or 60 days), or revoke Free Month on any merchant account
create or replace function public.admin_set_trial(
  w uuid,
  p_action text, -- 'grant' or 'revoke'
  p_days int default 30
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  cur_ta jsonb;
  next_ta jsonb;
  safe_days int := greatest(1, least(90, coalesce(p_days, 30)));
begin
  if not public.is_admin() then
    raise exception 'للمشرف فقط';
  end if;

  select coalesce(transfer_accounts, '{}'::jsonb) into cur_ta
  from public.workspaces
  where id = w;

  if cur_ta is null then
    raise exception 'مساحة العمل غير موجودة';
  end if;

  if lower(coalesce(p_action, '')) = 'revoke' then
    next_ta := cur_ta || jsonb_build_object('_trial_revoked', true);
  else
    next_ta := (cur_ta - '_trial_revoked') || jsonb_build_object(
      '_trial_started_at', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
      '_trial_days', safe_days,
      '_trial_revoked', false
    );
  end if;

  update public.workspaces
  set transfer_accounts = next_ta
  where id = w;

  return next_ta;
end;
$$;

grant execute on function public.admin_set_trial(uuid, text, int) to authenticated;

-- 3. Admin RPC: Rename any merchant workspace
create or replace function public.admin_rename_workspace(
  w uuid,
  p_name text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'للمشرف فقط';
  end if;
  update public.workspaces
  set name = left(trim(p_name), 80)
  where id = w and trim(coalesce(p_name, '')) <> '';
end;
$$;

grant execute on function public.admin_rename_workspace(uuid, text) to authenticated;

-- 4. Admin RPC: Read extra workspace metadata (trial state, signup source, phone, created_at)
create or replace function public.admin_workspaces_meta()
returns table (
  workspace_id uuid,
  name text,
  plan text,
  active boolean,
  transfer_accounts jsonb,
  created_at timestamptz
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
  select ws.id, ws.name, ws.plan, ws.active, coalesce(ws.transfer_accounts, '{}'::jsonb), ws.created_at
  from public.workspaces ws
  order by ws.created_at desc;
end;
$$;

grant execute on function public.admin_workspaces_meta() to authenticated;

-- 5. Safe cascade delete for a client (and all their invoices, items & payments)
create or replace function public.delete_client_cascade(p_client_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws uuid;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول أولًا';
  end if;

  select workspace_id into v_ws
  from public.clients
  where id = p_client_id;

  if v_ws is null then
    return;
  end if;

  if not public.is_admin() and not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = v_ws and wm.user_id = auth.uid()
  ) then
    raise exception 'غير مصرح بحذف هذا العميل';
  end if;

  update public.services_or_pages set client_id = null where client_id = p_client_id;

  begin
    update public.whatsapp_messages
    set invoice_id = null
    where invoice_id in (select id from public.invoices where client_id = p_client_id);
  exception when undefined_table then null;
  end;

  delete from public.payments
  where invoice_id in (select id from public.invoices where client_id = p_client_id);

  delete from public.invoice_items
  where invoice_id in (select id from public.invoices where client_id = p_client_id);

  delete from public.invoices where client_id = p_client_id;
  delete from public.clients where id = p_client_id;
end;
$$;

grant execute on function public.delete_client_cascade(uuid) to authenticated;

-- 6. Safe cascade delete for any invoice (draft, unpaid, partial, paid, or overdue)
create or replace function public.delete_invoice_cascade(p_invoice_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ws uuid;
begin
  if auth.uid() is null then
    raise exception 'يجب تسجيل الدخول أولًا';
  end if;

  select workspace_id into v_ws
  from public.invoices
  where id = p_invoice_id;

  if v_ws is null then
    return;
  end if;

  if not public.is_admin() and not exists (
    select 1 from public.workspace_members wm
    where wm.workspace_id = v_ws and wm.user_id = auth.uid()
  ) then
    raise exception 'غير مصرح بحذف هذه الفاتورة';
  end if;

  begin
    update public.whatsapp_messages set invoice_id = null where invoice_id = p_invoice_id;
  exception when undefined_table then null;
  end;

  delete from public.payments where invoice_id = p_invoice_id;
  delete from public.invoice_items where invoice_id = p_invoice_id;
  delete from public.invoices where id = p_invoice_id;
end;
$$;

grant execute on function public.delete_invoice_cascade(uuid) to authenticated;

-- 7. Resolve Auth login email from a Mauritanian WhatsApp number (for WhatsApp + password login)
create or replace function public.resolve_login_email(p_whatsapp text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  digits text := regexp_replace(coalesce(p_whatsapp, ''), '[^0-9]', '', 'g');
  found_email text;
begin
  digits := regexp_replace(digits, '^00+', '');
  if length(digits) = 8 then
    digits := '222' || digits;
  end if;
  if length(digits) < 8 then
    return null;
  end if;

  -- First check synthetic wa{digits}@rawaj.app
  select lower(u.email) into found_email
  from auth.users u
  where lower(u.email) = 'wa' || digits || '@rawaj.app'
  limit 1;
  if found_email is not null then
    return found_email;
  end if;

  -- Next check user_metadata->>'whatsapp'
  select lower(u.email) into found_email
  from auth.users u
  where regexp_replace(coalesce(u.raw_user_meta_data->>'whatsapp', ''), '[^0-9]', '', 'g') in (digits, right(digits, 8))
  order by u.created_at desc
  limit 1;
  if found_email is not null then
    return found_email;
  end if;

  -- Finally check workspaces.transfer_accounts->>'phone' -> owner
  select lower(u.email) into found_email
  from public.workspaces w
  join public.workspace_members wm on wm.workspace_id = w.id
  join auth.users u on u.id = wm.user_id
  where regexp_replace(coalesce(w.transfer_accounts->>'phone', ''), '[^0-9]', '', 'g') in (digits, right(digits, 8))
  order by w.created_at desc
  limit 1;

  return found_email;
end;
$$;

grant execute on function public.resolve_login_email(text) to anon, authenticated;


