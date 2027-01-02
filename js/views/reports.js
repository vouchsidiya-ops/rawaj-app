import { S, isPro, hasBusinessTier, clientName, paid, rem, run } from '../state.js';
import { isOfflineNow, makeTempId, enqueueOfflineAction } from '../offline.js';
import { esc, f, M, day, sum, open_, ok, head } from '../utils.js';
import { t, tr, payMethodLabel } from '../i18n.js';
import { requireStarter, getTrialStatus, consumeProTrial } from '../plans.js';
import { dailyCashboxCardHTML, lateList } from './dashboard.js';

function expCats() {
  return [
    tr('إيجار', 'Loyer', 'Rent'),
    tr('رواتب', 'Salaires', 'Salaries'),
    tr('تسويق', 'Marketing', 'Marketing'),
    tr('إنترنت وفواتير', 'Internet & factures', 'Internet & utilities'),
    tr('مشتريات', 'Achats', 'Supplies'),
    tr('أخرى', 'Autres', 'Other')
  ];
}

export function reports() {
  const m = S.reportMonth || day(0).slice(0, 7);
  const allMode = m === 'all';
  const live = S.V.filter(v => !v.draft);
  const pays = live.flatMap(v => v.pay);
  const filteredPays = allMode ? pays : pays.filter(p => p.d.startsWith(m));
  const filteredEx = allMode ? S.EX : S.EX.filter(x => x.spent_on.startsWith(m));

  const inc = sum(filteredPays.map(p => p.a));
  const out = sum(filteredEx.map(x => +x.amount));
  const net = inc - out;
  const margin = inc > 0 ? Math.round((net / inc) * 100) : 0;
  const avgInv = live.length ? Math.round(sum(live.map(v => v.t)) / live.length) : 0;
  const trSt = getTrialStatus();
  const trialActive = !hasBusinessTier() && trSt.active && trSt.started;

  if (!hasBusinessTier() && !trialActive) {
    const canTryNow = trSt.active && !trSt.started;
    return `
      ${dailyCashboxCardHTML(false)}

      <div class="debt-navy-card">
        <div class="debt-navy-lbl">${t('month_income')} (<bdi dir="ltr">${day(0).slice(0, 7)}</bdi>)</div>
        <div class="debt-navy-val"><bdi>${f(inc)}</bdi></div>
        <div class="debt-navy-sub">${t('reports_sub')}</div>
      </div>

      <div class="card mt-2" style="text-align:center;padding:22px 16px">
        <h3>${t('reports_title')}</h3>
        <p class="mut" style="margin:8px 0 14px">${tr('اعرف صافي ربحك الحقيقي، تتبع المصروفات، وصدّر تقاريرك إلى Excel في باقة التاجر (600 أوقية) أو Pro.', 'Suivez votre bénéfice net, vos dépenses et exportez vers Excel avec le Forfait Commerçant (600 MRU) ou Pro.', 'Track your real net profit, expenses, and export reports to Excel with Merchant Plan (600 MRU) or Pro.')}</p>
        ${canTryNow
          ? `<button type="button" class="acc" style="width:100%;margin-bottom:8px" onclick="startFreeTrialAndRender()">${t('trial_banner_cta')}</button>`
          : ''
        }
        <button type="button" class="${canTryNow ? 'sm' : 'acc'}" onclick="showUpgrade('${esc(t('reports_title'))}','${esc(tr('افتح حساب صافي الربح، تتبع المصروفات، تحليل طرق الدفع، وتصدير Excel ابتداءً من باقة التاجر (600 أوقية/شهر).', 'Débloquez le bénéfice net, les dépenses et l’export Excel dès le Forfait Commerçant (600 MRU/mois).', 'Unlock net profit, expenses, and Excel export starting from Merchant Plan (600 MRU/mo).'))}',null,'starter')">${tr('افتح التقارير (من 600 أوقية)', 'Débloquer (dès 600 MRU)', 'Unlock (from 600 MRU)')}</button>
      </div>

      ${lateList()}
    `;
  }

  const topClients = S.C
    .map((c, i) => [c[0], sum(live.filter(v => v.c == i).map(paid))])
    .filter(x => x[1] > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  const svcMap = {};
  for (const v of live) {
    const items = (v.items && v.items.length) ? v.items : [{ description: v.desc || tr('منتج', 'Produit', 'Product'), unit_price: v.t }];
    for (const it of items) {
      const k = it.description.replace(/\s*\(×\d+\).*$/, '').trim();
      svcMap[k] = (svcMap[k] || 0) + Number(it.unit_price || 0);
    }
  }
  const topServices = Object.entries(svcMap).sort((a, b) => b[1] - a[1]).slice(0, 5);
  const maxSvc = Math.max(1, ...topServices.map(x => x[1]));

  const byMethod = Object.keys(M)
    .map(k => [payMethodLabel(k), sum(filteredPays.filter(p => p.m === k).map(p => p.a))])
    .filter(x => x[1] > 0)
    .sort((a, b) => b[1] - a[1]);

  const summaryWa = [
    `${S.BIZ} (${allMode ? t('filter_all') : m}):`,
    `• ${t('collected_lbl')}: ${f(inc)}`,
    `• ${t('expenses_lbl')}: ${f(out)}`,
    `• ${t('net_profit')}: ${f(net)} (${margin}%)`,
    `• ${t('avg_invoice')}: ${f(avgInv)}`
  ].join('\n');

  return `
    ${dailyCashboxCardHTML(true)}

    <div class="row noprint" style="margin-bottom:12px">
      <input type="month" value="${m === 'all' ? day(0).slice(0, 7) : m}" onchange="S.reportMonth=this.value;render()" style="min-height:40px;background:var(--surface);flex:1">
      <button class="sm ${allMode ? 'acc' : ''}" onclick="S.reportMonth=S.reportMonth==='all'?day(0).slice(0,7):'all';render()">${t('filter_all')}</button>
    </div>

    <div class="debt-navy-card">
      <div class="debt-navy-lbl">${t('net_profit')} (${allMode ? t('filter_all') : `<bdi dir="ltr">${m}</bdi>`})</div>
      <div class="debt-navy-val" style="color:${net < 0 ? '#FF8A80' : '#F5A623'}"><bdi>${f(net)}</bdi></div>
      <div class="debt-navy-sub" style="color:#DCE7EA">${t('collected_lbl')}: <bdi>${f(inc)}</bdi> · ${t('expenses_lbl')}: <bdi>${f(out)}</bdi></div>
    </div>

    <div class="grid">
      <div class="card kpi">
        <span class="mut">${t('profit_margin')}</span>
        <b class="${margin >= 0 ? 'paid' : 'overdue'}">${margin}%</b>
      </div>
      <div class="card kpi">
        <span class="mut">${t('avg_invoice')}</span>
        <b><bdi>${f(avgInv)}</bdi></b>
      </div>
    </div>

    ${head(`${t('expenses_lbl')} (${filteredEx.length})`, 'expForm()', t('new_expense'))}
    <div class="card">
      ${filteredEx.length
        ? filteredEx.slice().reverse().slice(0, 40).map(x => `
            <div class="row" style="padding:8px 0;border-bottom:1px solid var(--line)">
              <div style="min-width:0;flex:1">
                <strong>${esc(x.title)}</strong>
                <div class="mut"><bdi dir="ltr">${x.spent_on}</bdi></div>
              </div>
              <div class="row-start" style="flex-shrink:0">
                <strong class="overdue"><bdi>${f(+x.amount)}</bdi></strong>
                <button class="sm danger noprint" aria-label="${esc(t('btn_delete'))}" onclick="delExp('${x.id}',this)">${t('btn_delete')}</button>
              </div>
            </div>
          `).join('')
        : `<p class="mut">${tr('لا توجد مصروفات مسجلة في هذه الفترة.', 'Aucune dépense enregistrée sur cette période.', 'No expenses recorded for this period.')}</p>`
      }
    </div>

    <div class="grid grid-2">
      <div>
        <h2>${tr('أكثر المنتجات مبيعًا', 'Meilleures ventes', 'Top products')}</h2>
        <div class="card">
          ${topServices.length
            ? topServices.map(([name, val]) => `
                <div style="margin-bottom:10px">
                  <div class="row" style="font-size:13.5px"><span>${esc(name)}</span><strong><bdi>${f(val)}</bdi></strong></div>
                  <div class="bar"><i style="width:${Math.round((val / maxSvc) * 100)}%"></i></div>
                </div>
              `).join('')
            : `<p class="mut">${tr('لا توجد بيانات كافية بعد.', 'Pas encore assez de données.', 'Not enough data yet.')}</p>`
          }
        </div>
      </div>

      <div>
        <h2>${tr('توزيع طرق الدفع', 'Répartition des paiements', 'Payment breakdown')}</h2>
        <div class="card">
          ${byMethod.length
            ? byMethod.map(([lbl, val]) => {
                const pct = inc > 0 ? Math.round((val / inc) * 100) : 0;
                return `
                  <div style="margin-bottom:10px">
                    <div class="row" style="font-size:13.5px"><span>${lbl}</span><strong><bdi>${f(val)}</bdi> (${pct}%)</strong></div>
                    <div class="bar"><i style="width:${pct}%"></i></div>
                  </div>
                `;
              }).join('')
            : `<p class="mut">${tr('لا توجد دفعات في هذه الفترة.', 'Aucun paiement sur cette période.', 'No payments in this period.')}</p>`
          }
        </div>
      </div>
    </div>

    <div class="mt-2">
      <h2>${tr('أفضل الزبناء', 'Meilleurs clients', 'Top clients')}</h2>
      <div class="card">
        <table>
          ${topClients.map((x, idx) => `<tr><td>${idx + 1}. ${esc(x[0])}</td><td style="text-align:end;font-weight:700;white-space:nowrap"><bdi>${f(x[1])}</bdi></td></tr>`).join('') || `<tr><td>${tr('لا توجد دفعات بعد', 'Aucun paiement', 'No payments yet')}</td></tr>`}
        </table>
      </div>
    </div>

    <div class="mt-2">
      <h2>${tr('تصدير ومشاركة', 'Exporter et partager', 'Export & share')}</h2>
      <div class="card">
        <div class="grid" style="margin-top:0;gap:8px">
          <button class="sm" onclick="csvInvoices()">${tr('تصدير الفواتير (Excel)', 'Factures (Excel)', 'Invoices (Excel)')}</button>
          <button class="sm" onclick="csvExpenses()">${tr('تصدير المصروفات (Excel)', 'Dépenses (Excel)', 'Expenses (Excel)')}</button>
          <a class="btn sm" target="_blank" rel="noopener" href="https://wa.me/?text=${encodeURIComponent(summaryWa)}">${tr('ملخص واتساب', 'Résumé WhatsApp', 'WhatsApp Summary')}</a>
          <button class="p sm" onclick="print()">${tr('طباعة PDF', 'Imprimer PDF', 'Print PDF')}</button>
        </div>
      </div>
    </div>

    ${lateList()}
  `;
}

export function expForm() {
  if (!requireStarter(
    tr('تتبع المصروفات وحساب الربح الصافي', 'Suivi des dépenses et bénéfice net', 'Expense tracking & net profit'),
    tr('سجّل كل مصروفات محلك واعرف ربحك الحقيقي لحظة بلحظة في باقة التاجر (600 أوقية) أو Pro.', 'Enregistrez vos dépenses et suivez votre bénéfice réel dès le Forfait Commerçant (600 MRU).', 'Record shop expenses and track real profit starting from Merchant Plan (600 MRU).')
  )) return;
  open_(`
    <h2>${tr('مصروف جديد', 'Nouvelle dépense', 'New expense')}</h2>
    <form onsubmit="saveExp(event)">
      <label>${tr('الفئة', 'Catégorie', 'Category')}
        <select name="cat">${expCats().map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select>
      </label>
      <label>${tr('الوصف', 'Description', 'Description')} <input name="title" required maxlength="100" placeholder="${esc(tr('مثال: إيجار المحل', 'Ex : Loyer boutique', 'e.g. Shop rent'))}"></label>
      <label>${tr('المبلغ', 'Montant', 'Amount')} <input name="amount" type="number" min="0.01" step="0.01" required></label>
      <label>${tr('التاريخ', 'Date', 'Date')} <input name="spent_on" type="date" value="${day(0)}" required></label>
      <button class="p mt-1" style="width:100%">${tr('حفظ المصروف', 'Enregistrer la dépense', 'Save expense')}</button>
    </form>
  `);
}

export function saveExp(e) {
  e.preventDefault();
  const x = Object.fromEntries(new FormData(e.target));
  const fullTitle = `[${x.cat}] ${x.title.trim()}`;
  const offlineMode = !S.DEMO && (isOfflineNow() || S.OFFLINE);
  run(async () => {
    if (S.DEMO) {
      S.EX.push({ id: 'e-' + Date.now(), title: fullTitle, amount: +x.amount, spent_on: x.spent_on });
      return;
    }
    if (isOfflineNow() || S.OFFLINE) {
      S.EX.push({ id: makeTempId('tmp_e'), title: fullTitle, amount: +x.amount, spent_on: x.spent_on });
      enqueueOfflineAction(S.WS, 'add_expense', { title: fullTitle, amount: +x.amount, spentOn: x.spent_on });
      return;
    }
    ok(await S.db.from('expenses').insert({ title: fullTitle, amount: +x.amount, spent_on: x.spent_on, workspace_id: S.WS }));
  }, offlineMode ? tr('تم حفظ المصروف بدون إنترنت وسيُزامَن تلقائيًا ✓', 'Dépense enregistrée hors ligne (sync auto) ✓', 'Expense saved offline (auto-sync ready) ✓') : null);
}

export function delExp(id, b) {
  if (!b.dataset.ok) {
    b.dataset.ok = 1;
    b.textContent = tr('تأكيد الحذف', 'Confirmer', 'Confirm');
    return;
  }
  run(async () => {
    if (S.DEMO) {
      S.EX = S.EX.filter(x => x.id !== id);
      return;
    }
    if (isOfflineNow() || S.OFFLINE) {
      throw new Error(tr('حذف مصروف يتطلب اتصالًا بالإنترنت.', 'La suppression d’une dépense nécessite Internet.', 'Deleting an expense requires internet.'));
    }
    ok(await S.db.from('expenses').delete().eq('id', id));
  }, tr('تم حذف المصروف', 'Dépense supprimée', 'Expense deleted'));
}

function downloadCSV(filename, rows) {
  const q = x => {
    x = String(x ?? '');
    if (/^[=+\-@]/.test(x)) x = "'" + x;
    return '"' + x.replace(/"/g, '""') + '"';
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' }));
  a.download = filename;
  a.click();
}

export function csvInvoices() {
  if (!requireStarter(
    tr('تصدير الفواتير إلى Excel', 'Exporter les factures (Excel)', 'Export invoices to Excel'),
    tr('صدّر كل فواتيرك بضغطة زر إلى Excel في باقة التاجر (600 أوقية) أو Pro.', 'Exportez toutes vos factures dès le Forfait Commerçant (600 MRU).', 'Export all your invoices to Excel starting from Merchant Plan (600 MRU).')
  )) return;
  const rows = [
    [tr('رقم الفاتورة', 'N° Facture', 'Invoice #'), t('client_name_lbl'), t('total_lbl'), t('paid_lbl'), t('remaining_lbl'), t('due_lbl')],
    ...S.V.filter(v => !v.draft).map(v => [v.n, clientName(v.c), v.t, paid(v), rem(v), v.due])
  ];
  downloadCSV('rawaj-invoices.csv', rows);
}

export function csvExpenses() {
  if (!requireStarter(
    tr('تصدير المصروفات إلى Excel', 'Exporter les dépenses (Excel)', 'Export expenses to Excel'),
    tr('صدّر سجل مصروفاتك كاملًا إلى Excel في باقة التاجر (600 أوقية) أو Pro.', 'Exportez toutes vos dépenses vers Excel dès le Forfait Commerçant (600 MRU).', 'Export your full expense log starting from Merchant Plan (600 MRU).')
  )) return;
  const rows = [
    [tr('التاريخ', 'Date', 'Date'), tr('الوصف', 'Description', 'Description'), tr('المبلغ', 'Montant', 'Amount')],
    ...S.EX.map(x => [x.spent_on, x.title, x.amount])
  ];
  downloadCSV('rawaj-expenses.csv', rows);
}
