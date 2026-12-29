// Supabase Edge Function: admin-users
// Deploy to Supabase Edge Functions as `admin-users` (requires SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY).
// Handles Admin-only actions:
//   - action: 'create'   -> Creates Auth user (email_confirm: true) + workspace + workspace_members(owner)
//   - action: 'password' -> Updates password directly in Supabase Auth via auth.admin.updateUserById(userId, { password })
//   - action: 'link'     -> Generates one-time magiclink token_hash for direct #t=... login

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' }
  });
}

function normWaDigits(raw: unknown): string {
  const ascii = String(raw ?? '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0));
  const d = ascii.replace(/\D/g, '').replace(/^00+/, '');
  return d.length === 8 ? '222' + d : d;
}

function waSynthEmail(rawPhone: unknown): string {
  const d = normWaDigits(rawPhone);
  return d ? `wa${d}@rawaj.app` : '';
}

async function resolveTargetUser(
  adminSb: ReturnType<typeof createClient>,
  opts: { user_id?: string; workspace_id?: string; email?: string; wa?: string }
) {
  const uid = String(opts.user_id || '').trim();
  if (uid) {
    const { data } = await adminSb.auth.admin.getUserById(uid);
    if (data?.user) return data.user;
  }

  const wsId = String(opts.workspace_id || '').trim();
  if (wsId) {
    const { data: members } = await adminSb
      .from('workspace_members')
      .select('user_id')
      .eq('workspace_id', wsId)
      .limit(1);
    const memberUid = members?.[0]?.user_id;
    if (memberUid) {
      const { data } = await adminSb.auth.admin.getUserById(memberUid);
      if (data?.user) return data.user;
    }
  }

  const digits = normWaDigits(opts.wa || '');
  const synth = digits ? waSynthEmail(digits) : '';
  const cleanEmail = String(opts.email || '').trim().toLowerCase();
  const candidates = new Set<string>();
  if (cleanEmail && cleanEmail.includes('@')) candidates.add(cleanEmail);
  if (synth) candidates.add(synth);

  // Also check workspaces.transfer_accounts->>'phone' for matching phone
  if (digits) {
    const { data: wsRows } = await adminSb
      .from('workspaces')
      .select('id, transfer_accounts')
      .limit(500);
    const matchWs = (wsRows || []).find((w: any) => normWaDigits(w?.transfer_accounts?.phone) === digits);
    if (matchWs?.id) {
      const { data: members } = await adminSb
        .from('workspace_members')
        .select('user_id')
        .eq('workspace_id', matchWs.id)
        .limit(1);
      if (members?.[0]?.user_id) {
        const { data } = await adminSb.auth.admin.getUserById(members[0].user_id);
        if (data?.user) return data.user;
      }
    }
  }

  // Paginate auth.admin.listUsers to match by email or user_metadata.whatsapp
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await adminSb.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !data?.users?.length) break;
    const hit = data.users.find((u: any) => {
      const ue = String(u.email || '').trim().toLowerCase();
      if (ue && candidates.has(ue)) return true;
      if (digits && normWaDigits(u.user_metadata?.whatsapp) === digits) return true;
      return false;
    });
    if (hit) return hit;
    if (data.users.length < 200) break;
  }

  return null;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: 'Method not allowed' }, 405);

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    if (!supabaseUrl || !serviceKey) {
      return json({ ok: false, error: 'Missing Supabase server credentials' }, 500);
    }

    // 1. Verify caller is an authenticated Rawaj Admin
    const authHeader = req.headers.get('Authorization') || '';
    if (!authHeader.startsWith('Bearer ')) {
      return json({ ok: false, error: 'Unauthorized' }, 401);
    }
    const callerSb = createClient(supabaseUrl, anonKey || serviceKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false }
    });
    const { data: isAdmin, error: admErr } = await callerSb.rpc('is_admin');
    if (admErr || isAdmin !== true) {
      return json({ ok: false, error: 'للمشرف فقط (Admin required)' }, 403);
    }

    const adminSb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || '').trim().toLowerCase();

    // 2. ACTION: password — MUST update Supabase Auth directly via auth.admin.updateUserById
    if (action === 'password') {
      const newPassword = String(body?.password || body?.new_password || '');
      if (newPassword.length < 6) {
        return json({ ok: false, error: 'كلمة السر يجب أن تكون 6 أحرف أو أرقام على الأقل.' }, 400);
      }

      const target = await resolveTargetUser(adminSb, {
        user_id: body?.user_id,
        workspace_id: body?.workspace_id,
        email: body?.email,
        wa: body?.wa
      });
      if (!target) {
        return json({ ok: false, error: 'لم يتم العثور على المستخدم في Supabase Auth.' }, 404);
      }

      const digits = normWaDigits(body?.wa || '');
      const updatePayload: Record<string, unknown> = {
        password: newPassword,
        email_confirm: true
      };
      // Keep user_metadata.whatsapp in sync if provided
      if (digits) {
        updatePayload.user_metadata = { ...(target.user_metadata || {}), whatsapp: digits };
      }
      // If user has no email at all, assign the standard wa{digits}@rawaj.app email
      if (!target.email && digits) {
        updatePayload.email = waSynthEmail(digits);
      }

      const { data: updated, error: updErr } = await adminSb.auth.admin.updateUserById(target.id, updatePayload);
      if (updErr) {
        return json({ ok: false, error: updErr.message || 'فشل تحديث كلمة السر في Supabase Auth' }, 400);
      }

      return json({
        ok: true,
        user_id: updated.user.id,
        email: updated.user.email || target.email || waSynthEmail(digits)
      });
    }

    // 3. ACTION: create — Create Auth user + workspace + owner membership
    if (action === 'create') {
      const name = String(body?.name || '').trim() || 'متجر جديد';
      const digits = normWaDigits(body?.wa || '');
      const rawEmail = String(body?.email || '').trim().toLowerCase();
      const email = rawEmail && rawEmail.includes('@') ? rawEmail : waSynthEmail(digits);
      const password = String(body?.password || '');

      if (!email) return json({ ok: false, error: 'أدخل رقم واتساب أو بريدًا إلكترونيًا صحيحًا.' }, 400);
      if (password.length < 6) return json({ ok: false, error: 'كلمة السر يجب أن تكون 6 أحرف أو أرقام على الأقل.' }, 400);

      const { data: created, error: crErr } = await adminSb.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { shop_name: name, whatsapp: digits }
      });
      if (crErr || !created?.user) {
        return json({ ok: false, error: crErr?.message || 'تعذر إنشاء المستخدم' }, 400);
      }

      const ta = {
        phone: digits,
        _signup_source: 'admin',
        _signup_at: new Date().toISOString(),
        _signup_email: email,
        _trial_days: 30
      };
      const { data: ws, error: wsErr } = await adminSb
        .from('workspaces')
        .insert({ name, plan: 'basic', active: true, transfer_accounts: ta })
        .select('id')
        .single();
      if (wsErr) {
        return json({ ok: false, error: wsErr.message || 'تعذر إنشاء مساحة المتجر' }, 400);
      }

      await adminSb.from('workspace_members').insert({
        workspace_id: ws.id,
        user_id: created.user.id,
        role: 'owner'
      });

      return json({ ok: true, user_id: created.user.id, workspace_id: ws.id, email });
    }

    // 4. ACTION: link — Generate one-time magiclink token_hash
    if (action === 'link') {
      const target = await resolveTargetUser(adminSb, {
        user_id: body?.user_id,
        workspace_id: body?.workspace_id,
        email: body?.email,
        wa: body?.wa
      });
      const targetEmail = target?.email || (String(body?.email || '').includes('@') ? String(body.email).trim().toLowerCase() : waSynthEmail(body?.wa));
      if (!targetEmail) {
        return json({ ok: false, error: 'لم يتم العثور على بريد الحساب.' }, 404);
      }

      const { data: linkData, error: linkErr } = await adminSb.auth.admin.generateLink({
        type: 'magiclink',
        email: targetEmail
      });
      if (linkErr) {
        return json({ ok: false, error: linkErr.message || 'تعذر توليد رابط الدخول' }, 400);
      }

      return json({
        ok: true,
        token: linkData?.properties?.hashed_token || '',
        email: targetEmail
      });
    }

    return json({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err) {
    return json({ ok: false, error: String((err as Error)?.message || err) }, 500);
  }
});
