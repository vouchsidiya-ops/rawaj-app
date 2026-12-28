# دليل نشر «رَواج + وكيل واتساب» على Google Cloud Run

## 1) تجهيز قاعدة بيانات Supabase (مرة واحدة)
1. افتح مشروعك في Supabase (`gjqexlwpmqvdsdjjahzy`) ← **SQL Editor**.
2. الصق محتوى الملف [`supabase/whatsapp_agent.sql`](supabase/whatsapp_agent.sql) واضغط **Run**.
   - هذا الملف يُضيف فقط جدولي `whatsapp_configs` و `whatsapp_messages` مع سياسات RLS صارمة ودوال RPC، ولا يحذف أو يغيّر أي جدول أو بيانات حالية.

## 2) النشر على Google Cloud Run (Starter Tier المجاني)
تأكّد من ضبط المتغيرات/الأسرار التالية في خدمة Cloud Run:
- `SUPABASE_URL`: `https://gjqexlwpmqvdsdjjahzy.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY`: مفتاح Service Role السري من إعدادات Supabase (يُحفظ في Cloud Run فقط).
- `WHATSAPP_ENCRYPTION_KEY`: سلسلة عشوائية قوية (32+ حرفًا) لتشفير رموز واتساب لكل محل (AES-256-GCM).
- `WHATSAPP_VERIFY_TOKEN`: كلمة تحقق تختارها وتضعها نفسها في إعدادات Meta Webhook.
- `META_APP_SECRET`: سر التطبيق (App Secret) من لوحة Meta Developers للتحقق من توقيع الرسائل.
- `AI_API_KEY`: مفتاح Google AI Studio (`AIza...`/`AQ....`) أو مفتاح Claude (`sk-ant-...`).

## 3) طريقتا ربط واتساب في «رَواج»

### الخيار أ (الأسرع): رمز QR / كود 8 أرقام كجهاز مصاحب (مثل واتساب ويب)
- يفتح التاجر تبويب **«وكيل واتساب» ← «رمز QR (جهاز مصاحب)»** ويضغط **«إنشاء رمز QR للربط كجهاز مصاحب»** (أو يختار الربط بكود 8 أرقام للهاتف الواحد).
- من تطبيق واتساب على هاتفه: **القائمة ⋮ ← الأجهزة المرتبطة ← ربط جهاز ← امسح الرمز**.
- **ملاحظة تشغيلية مهمة لـ Cloud Run:** لكي يبقى الجهاز المصاحب متصلًا طوال الوقت لاستقبال الرسائل فورًا، يُنصح بتفعيل `--min-instances=1` (نسخة نشطة واحدة على الأقل) وتخزين الجلسة في مجلد دائم إن رغبت ببقائها بعد إعادة تشغيل الحاوية. أما إذا أردت عمل الخدمة مع scale-to-zero (صفر نسخ عند الخمول) فاستخدم الخيار ب أدناه.

### الخيار ب (الرسمي): Meta WhatsApp Cloud API
بعد النشر وحصولك على رابط خدمتك الحي (مثال: `https://rawaj-app-xxxx.a.run.app` أو `.cloud.run`):
- **Callback URL (رابط Webhook):**
  `https://<YOUR-CLOUD-RUN-DOMAIN>/api/whatsapp/webhook`
- **Verify Token:**
  نفس القيمة التي وضعتها في `WHATSAPP_VERIFY_TOKEN`.
- **Webhook Fields:** فعّل حقل `messages`.

## 4) تشغيل الخادم مجانًا عبر Render (بديل فوري بضغطة واحدة بدون بطاقة)
- يوجد ملف [`render.yaml`](render.yaml) جاهز في المستودع: افتح [render.com](https://render.com) ← **New Blueprint** ← اختر مستودع `vouchsidiya-ops/rawaj-app` ← أدخل `SUPABASE_SERVICE_ROLE_KEY` و`AI_API_KEY`.
- بعد الحصول على الرابط الحي (من Cloud Run أو Render)، يمكنك استخدامه مباشرة أو لصقه داخل **الإعدادات ← رابط خادم رَواج الحي** ليعمل رمز QR الحي حتى من رابط GitHub Pages عبر CORS!

## 5) إزالة ازدحام «وكيل الهوية» نهائيًا على Supabase
- السبب: الطبقة المجانية لمفتاح Google AI Studio تُقيّد عدد الطلبات في الدقيقة، ودالة `brand-agent` القديمة تبدأ بالنموذج الثقيل ثم تنتقل للاحتياطي.
- **الحل السريع (30 ثانية):** من **الإعدادات ← مفتاح الذكاء الاصطناعي** استخدم مفتاح Google AI Studio مدفوعًا أو مفتاح Claude (`sk-ant-`).
- **الحل البرمجي (دالة أسرع):** انسخ محتوى [`supabase/functions/brand-agent/index.ts`](supabase/functions/brand-agent/index.ts) داخل **Supabase Dashboard → Edge Functions → brand-agent** (يبدأ مباشرة بنموذج `gemini-2.5-flash` السريع مع failover فوري إلى `flash-lite`).
