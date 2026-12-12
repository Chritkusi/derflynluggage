/* Derflyn's Luggage — BagShop POS (Netlify + Supabase Two-Way Sync Controller) */
(function () {
  let currentUser = null;
  let currentPage = 'dashboard';
  let currentReceiptId = null;
  let editProductId = null;
  let reportFilter = {
    mode: 'all',
    date: new Date().toISOString().slice(0, 10),
    from: new Date().toISOString().slice(0, 10),
    to: new Date().toISOString().slice(0, 10)
  };

  function getFilterRange() {
    const mode = reportFilter.mode || 'all';
    const dStr = reportFilter.date || ghanaNowStr().slice(0, 10);
    if (mode === 'all') return { start: null, end: null, label: 'All Time' };
    if (mode === 'custom') {
      const s = reportFilter.from || dStr;
      const e = reportFilter.to || dStr;
      return { start: s + ' 00:00:00', end: e + ' 23:59:59', label: `${s} to ${e}` };
    }
    const dt = new Date(dStr + 'T00:00:00Z');
    if (mode === 'day') {
      return { start: dStr + ' 00:00:00', end: dStr + ' 23:59:59', label: dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) };
    }
    if (mode === 'week') {
      const dayIdx = (dt.getUTCDay() + 6) % 7; // Monday = 0
      const startDt = new Date(dt.getTime() - dayIdx * 86400000);
      const endDt = new Date(startDt.getTime() + 6 * 86400000);
      const s = startDt.toISOString().slice(0, 10);
      const e = endDt.toISOString().slice(0, 10);
      return { start: s + ' 00:00:00', end: e + ' 23:59:59', label: `Week: ${s} to ${e}` };
    }
    // month
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth();
    const startDt = new Date(Date.UTC(y, m, 1));
    const endDt = new Date(Date.UTC(y, m + 1, 0));
    const s = startDt.toISOString().slice(0, 10);
    const e = endDt.toISOString().slice(0, 10);
    return { start: s + ' 00:00:00', end: e + ' 23:59:59', label: startDt.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) };
  }

  function inRange(dateVal, range) {
    if (!range.start) return true;
    const norm = String(dateVal || '').replace('T', ' ').slice(0, 19);
    return norm >= range.start && norm <= range.end;
  }

  function renderFilterBar() {
    const isCustom = reportFilter.mode === 'custom';
    const isAll = reportFilter.mode === 'all';
    return `
      <div class="panel print-hide" style="padding:14px 18px">
        <form id="rep-filter-form" style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">
          <label style="min-width:155px">Period
            <select id="rf-mode">
              <option value="all" ${reportFilter.mode === 'all' ? 'selected' : ''}>All Time</option>
              <option value="day" ${reportFilter.mode === 'day' ? 'selected' : ''}>Day</option>
              <option value="week" ${reportFilter.mode === 'week' ? 'selected' : ''}>Week</option>
              <option value="month" ${reportFilter.mode === 'month' ? 'selected' : ''}>Month</option>
              <option value="custom" ${reportFilter.mode === 'custom' ? 'selected' : ''}>Custom Duration</option>
            </select>
          </label>
          <label id="rf-date-wrap" class="${isAll || isCustom ? 'hidden' : ''}" style="min-width:155px">Select Date
            <input id="rf-date" type="date" value="${esc(reportFilter.date)}">
          </label>
          <label id="rf-from-wrap" class="${isCustom ? '' : 'hidden'}" style="min-width:150px">From
            <input id="rf-from" type="date" value="${esc(reportFilter.from)}">
          </label>
          <label id="rf-to-wrap" class="${isCustom ? '' : 'hidden'}" style="min-width:150px">To
            <input id="rf-to" type="date" value="${esc(reportFilter.to)}">
          </label>
          <button class="button secondary" type="submit">Apply Filter</button>
        </form>
      </div>`;
  }

  function bindFilterBar() {
    const form = document.getElementById('rep-filter-form');
    if (!form) return;
    const modeEl = document.getElementById('rf-mode');
    modeEl.addEventListener('change', () => {
      const m = modeEl.value;
      document.getElementById('rf-date-wrap').classList.toggle('hidden', m === 'all' || m === 'custom');
      document.getElementById('rf-from-wrap').classList.toggle('hidden', m !== 'custom');
      document.getElementById('rf-to-wrap').classList.toggle('hidden', m !== 'custom');
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      reportFilter.mode = modeEl.value;
      reportFilter.date = document.getElementById('rf-date').value || reportFilter.date;
      reportFilter.from = document.getElementById('rf-from').value || reportFilter.from;
      reportFilter.to = document.getElementById('rf-to').value || reportFilter.to;
      renderCurrentPage();
    });
  }
  let deferredInstallPrompt = null;
  const cart = {};

  function esc(val) {
    return String(val == null ? '' : val).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function money(amt) {
    const n = Number(amt || 0);
    return 'GH₵ ' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function showNotice(msg, isError = false) {
    const el = document.getElementById('app-notice');
    if (!el) return;
    el.textContent = msg;
    el.className = 'notice' + (isError ? ' error' : '');
    el.classList.remove('hidden');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.add('hidden'), 6000);
  }

  function updateNetworkIndicator() {
    const pill = document.getElementById('net-pill');
    const txt = document.getElementById('net-text');
    if (!pill || !txt) return;
    if (navigator.onLine) {
      pill.classList.remove('is-offline');
      txt.textContent = 'Online (Ready to Sync)';
    } else {
      pill.classList.add('is-offline');
      txt.textContent = 'Offline Mode';
    }
  }

  function canAccess(page, user) {
    if (page === 'account' || page === 'backup') return true;
    if (user.role === 'owner') return true;
    if (user.role === 'staff') return ['dashboard', 'pos', 'sales', 'receipt'].includes(page);
    return ['dashboard', 'stock'].includes(page);
  }

  async function saveLocalSnapshot(reason = 'manual', downloadFile = false) {
    const snapshot = await exportAllTables();
    const jsonStr = JSON.stringify(snapshot, null, 2);
    const ts = ghanaNowStr();
    localStorage.setItem('bagshop_last_snapshot', jsonStr);

    const settings = (await getOne('backup_settings', 1)) || { id: 1 };
    settings.last_local_backup = ts;
    await putOne('backup_settings', settings);

    await addOne('backup_logs', {
      backup_type: `local (${reason})`,
      status: 'success',
      details: `Saved local snapshot (${snapshot.tables.products.length} products, ${snapshot.tables.sales.length} sales)`,
      created_at: ts
    });

    if (downloadFile) {
      const blob = new Blob([jsonStr], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bagshop_backup_${ts.replace(/[: ]/g, '_')}.json`;
      a.click();
      URL.revokeObjectURL(url);
    }
    return ts;
  }

  async function runSyncNow(reason = 'manual') {
    await saveLocalSnapshot(`pre-${reason}`, false);
    return window.BagShopSync.twoWaySync(reason);
  }

  async function checkAutoBackup5Hours() {
    try {
      const settings = await getOne('backup_settings', 1);
      if (!settings) return;
      const intervalMs = Math.max(1, Number(settings.auto_interval_hours || 5)) * 3600 * 1000;
      const last = settings.last_local_backup ? Date.parse(settings.last_local_backup.replace(' ', 'T') + 'Z') : 0;
      if (!last || Date.now() - last >= intervalMs) {
        await saveLocalSnapshot('auto-5h', false);
        if (settings.auto_online_enabled && navigator.onLine && settings.supabase_url && settings.supabase_anon_key) {
          await window.BagShopSync.twoWaySync('auto-5h');
        }
        if (currentUser && currentPage === 'backup') renderCurrentPage();
      }
    } catch (_) {}
  }

  function renderNav() {
    const nav = document.getElementById('sidebar-nav');
    const groups = [];

    const salesItems = [['dashboard', 'Overview']];
    if (currentUser.role !== 'warehouse') {
      salesItems.push(['pos', 'New sale'], ['sales', 'Sales history']);
    }
    groups.push(['Sales & POS', salesItems]);

    const invItems = [];
    if (currentUser.role !== 'staff') invItems.push(['stock', 'Stock control']);
    if (currentUser.role === 'owner') invItems.push(['products', 'Products'], ['suppliers', 'Suppliers']);
    if (invItems.length) groups.push(['Inventory', invItems]);

    if (currentUser.role === 'owner') {
      groups.push(['Finance & Reports', [
        ['expenditure', 'Expenditure'],
        ['reports', 'Activity reports'],
        ['inventory', 'Stock valuation'],
        ['profit', 'Profit tally'],
        ['analytics', 'Sales analytics']
      ]]);
    }

    const sysItems = [];
    if (currentUser.role === 'owner') sysItems.push(['users', 'User accounts']);
    sysItems.push(['backup', 'Backup & Sync'], ['account', 'My account']);
    groups.push(['System', sysItems]);

    nav.innerHTML = groups.map(([groupTitle, items]) =>
      `<div class="nav-label">${esc(groupTitle)}</div>` +
      items.map(([id, label]) =>
        `<button type="button" data-nav="${id}" class="${currentPage === id ? 'active' : ''}">${esc(label)}</button>`
      ).join('')
    ).join('');
  }

  async function navigate(page, extra = {}) {
    if (!canAccess(page, currentUser)) {
      showNotice('You do not have permission to access that page.', true);
      return;
    }
    currentPage = page;
    if (extra.receiptId !== undefined) currentReceiptId = extra.receiptId;
    if (extra.editProductId !== undefined) editProductId = extra.editProductId;
    renderNav();
    await renderCurrentPage();
  }

  async function renderCurrentPage() {
    const root = document.getElementById('page-root');
    const titleEl = document.getElementById('page-title');

    if (currentPage === 'dashboard') {
      titleEl.textContent = 'Overview';
      const [products, sales, bset] = await Promise.all([getAll('products'), getAll('sales'), getOne('backup_settings', 1)]);
      const today = ghanaNowStr().slice(0, 10);
      const todaySales = sales.filter((s) => (s.sale_date || '').startsWith(today));
      const todaySum = todaySales.reduce((a, b) => a + Number(b.total_amount || 0), 0);
      const totalUnits = products.reduce((a, b) => a + Number(b.stock_quantity || 0), 0);
      const low = products.filter((p) => Number(p.stock_quantity) <= Number(p.alert_level || 5))
        .sort((a, b) => a.stock_quantity - b.stock_quantity).slice(0, 8);

      // Last 7 days bar chart data
      const days = [];
      for (let i = 6; i >= 0; i--) {
        const d = new Date(Date.now() - i * 86400000);
        const key = d.toISOString().slice(0, 10);
        const lbl = d.toLocaleDateString('en-GB', { weekday: 'short' });
        const sum = sales.filter((s) => (s.sale_date || '').startsWith(key)).reduce((a, b) => a + Number(b.total_amount || 0), 0);
        days.push({ key, lbl, sum });
      }
      const maxDay = Math.max(1, ...days.map((d) => d.sum));

      root.innerHTML = `
        <div class="print-banner"><h2>Derflyn's Luggage — Shop Overview</h2><p class="muted">Printed ${esc(ghanaNowStr())} (Ghana Time)</p></div>
        <div class="title-row">
          <div><h1>Welcome, ${esc(currentUser.name)}</h1><p>Works offline · Auto-backup every ${(bset && bset.auto_interval_hours) || 5} hours</p></div>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="button primary" onclick="window.__go('pos')">New Sale</button>
            <button class="button secondary" onclick="window.print()">🖨 Save PDF</button>
          </div>
        </div>
        <div class="grid stats">
          <div class="card"><div class="stat-label">Today's Sales</div><div class="stat-value">${money(todaySum)}</div><div class="muted">${todaySales.length} receipt(s)</div></div>
          <div class="card"><div class="stat-label">Products / Units</div><div class="stat-value">${products.length}</div><div class="muted">${totalUnits} total units</div></div>
          <div class="card"><div class="stat-label">Last Local Save</div><div class="stat-value" style="font-size:15px">${esc((bset && bset.last_local_backup) || 'Pending')}</div><div class="muted">Every ${(bset && bset.auto_interval_hours) || 5}h automatic</div></div>
          <div class="card"><div class="stat-label">Last Cloud Backup</div><div class="stat-value" style="font-size:15px">${esc((bset && bset.last_online_backup) || 'Not yet')}</div><div class="muted">${navigator.onLine ? 'Connected' : 'Offline Mode'}</div></div>
        </div>
        <div class="panel">
          <h3>Last 7 Days Sales</h3>
          <div class="vbar-chart">
            ${days.map((d) => `<div class="vbar-col"><div class="vbar-val">${d.sum > 0 ? '₵' + Math.round(d.sum) : ''}</div><div class="vbar-fill" style="height:${Math.max(4, Math.round((d.sum / maxDay) * 130))}px"></div><div class="vbar-lbl">${esc(d.lbl)}</div></div>`).join('')}
          </div>
        </div>
        <div class="panel"><h3>Low Stock Alerts</h3><div class="table-wrap"><table><thead><tr><th>Product</th><th>Stock</th><th>Alert Level</th></tr></thead><tbody>
          ${low.length ? low.map((r) => `<tr><td>${esc(r.product_name)}</td><td><span class="badge low">${r.stock_quantity} left</span></td><td>${r.alert_level}</td></tr>`).join('') : '<tr><td colspan="3" class="muted">All products are above alert level.</td></tr>'}
        </tbody></table></div></div>`;
      return;
    }

    if (currentPage === 'pos') {
      titleEl.textContent = 'Point of sale';
      const products = (await getAll('products')).filter((p) => p.stock_quantity > 0).sort((a, b) => a.product_name.localeCompare(b.product_name));
      root.innerHTML = `
        <div class="title-row"><div><h1>New sale</h1><p>Select products to add them to the receipt.</p></div></div>
        <div class="pos-layout">
          <section class="panel">
            <label>Find a product<input id="pos-search" type="search" placeholder="Search by name or category"></label>
            <div class="product-grid" id="pos-grid">
              ${products.map((p) => `
                <button type="button" class="product-tile" data-pid="${p.id}" data-search="${esc((p.product_name + ' ' + (p.category || '')).toLowerCase())}">
                  <small>${esc(p.category || 'SUITCASE')} · ${p.stock_quantity} left</small>
                  <strong>${esc(p.product_name)}</strong>
                  <span>Wholesale: ${money(p.selling_price)}</span>
                </button>`).join('')}
            </div>
          </section>
          <section class="panel">
            <h3>Current sale</h3>
            <div id="pos-cart"><p class="muted">Choose a product to get started.</p></div>
            <div class="cart-total"><span>Total</span><span id="pos-total">GH₵ 0.00</span></div>
            <label>Sale type<select id="pos-sale-type"><option value="retail">Retail</option><option value="wholesale">Wholesale</option></select></label>
            <button class="button primary wide" id="pos-checkout" type="button" disabled>Complete sale</button>
          </section>
        </div>`;

      const prodMap = Object.fromEntries(products.map((p) => [String(p.id), p]));
      const cartEl = document.getElementById('pos-cart');
      const totalEl = document.getElementById('pos-total');
      const saleTypeEl = document.getElementById('pos-sale-type');
      const checkoutBtn = document.getElementById('pos-checkout');

      function renderCart() {
        const ids = Object.keys(cart);
        let total = 0;
        let ok = ids.length > 0;
        if (!ids.length) {
          cartEl.innerHTML = '<p class="muted">Choose a product to get started.</p>';
          totalEl.textContent = 'GH₵ 0.00';
          checkoutBtn.disabled = true;
          return;
        }
        cartEl.innerHTML = ids.map((id) => {
          const it = cart[id];
          const price = saleTypeEl.value === 'wholesale' ? Number(it.wholesalePrice) : (it.retailPrice === '' ? NaN : Number(it.retailPrice));
          const valid = Number.isFinite(price) && price >= 0;
          if (!valid) ok = false;
          total += valid ? price * it.quantity : 0;
          return `<div class="cart-row" data-row="${id}">
            <span>${esc(it.name)}${saleTypeEl.value === 'retail'
              ? `<br><small>Retail (GH₵)</small><input type="number" min="0" step="0.01" value="${esc(it.retailPrice)}" data-rprice="${id}">`
              : `<br><small>Wholesale: ${money(it.wholesalePrice)}</small>`}</span>
            <input type="number" min="1" max="${it.stock}" value="${it.quantity}" data-qty="${id}">
            <strong>${valid ? money(price * it.quantity) : 'GH₵ 0.00'}</strong>
            <button type="button" data-rm="${id}" style="border:0;background:none;color:#b34136;font-size:18px">×</button>
          </div>`;
        }).join('');
        totalEl.textContent = money(total);
        checkoutBtn.disabled = !ok;
      }

      document.getElementById('pos-grid').addEventListener('click', (e) => {
        const tile = e.target.closest('.product-tile');
        if (!tile) return;
        const p = prodMap[tile.dataset.pid];
        if (!cart[p.id]) cart[p.id] = { id: p.id, name: p.product_name, wholesalePrice: Number(p.selling_price), retailPrice: '', stock: Number(p.stock_quantity), quantity: 0 };
        if (cart[p.id].quantity < cart[p.id].stock) cart[p.id].quantity++;
        renderCart();
      });
      cartEl.addEventListener('input', (e) => {
        const id = e.target.dataset.rprice;
        if (!id) return;
        cart[id].retailPrice = e.target.value;
        let total = 0; let ok = true;
        Object.keys(cart).forEach((k) => {
          const pr = cart[k].retailPrice === '' ? NaN : Number(cart[k].retailPrice);
          const v = Number.isFinite(pr) && pr >= 0;
          if (!v) ok = false;
          total += v ? pr * cart[k].quantity : 0;
          const row = cartEl.querySelector(`[data-row="${k}"] strong`);
          if (row) row.textContent = v ? money(pr * cart[k].quantity) : 'GH₵ 0.00';
        });
        totalEl.textContent = money(total);
        checkoutBtn.disabled = !ok;
      });
      cartEl.addEventListener('change', (e) => {
        const id = e.target.dataset.qty;
        if (!id) return;
        cart[id].quantity = Math.max(1, Math.min(cart[id].stock, parseInt(e.target.value, 10) || 1));
        renderCart();
      });
      cartEl.addEventListener('click', (e) => {
        const id = e.target.dataset.rm;
        if (id) { delete cart[id]; renderCart(); }
      });
      saleTypeEl.addEventListener('change', renderCart);
      document.getElementById('pos-search').addEventListener('input', (e) => {
        const q = e.target.value.toLowerCase();
        document.querySelectorAll('#pos-grid .product-tile').forEach((t) => { t.hidden = !t.dataset.search.includes(q); });
      });
      checkoutBtn.addEventListener('click', async () => {
        const ids = Object.keys(cart);
        if (!ids.length) return;
        const st = saleTypeEl.value;
        let total = 0;
        const lineItems = [];
        for (const id of ids) {
          const it = cart[id];
          const prod = await getOne('products', it.id);
          if (!prod || prod.stock_quantity < it.quantity) {
            showNotice(`Insufficient stock for ${it.name}.`, true);
            return;
          }
          const unitPrice = st === 'wholesale' ? Number(prod.selling_price) : Number(it.retailPrice);
          const subtotal = Number((unitPrice * it.quantity).toFixed(2));
          total += subtotal;
          lineItems.push({ prod, qty: it.quantity, unitPrice, subtotal });
        }
        const saleSyncId = makeSyncId('sale');
        const tsIso = ghanaIsoNow();
        const saleId = await addOne('sales', {
          sync_id: saleSyncId,
          sold_by: currentUser.id,
          sold_by_sync_id: currentUser.sync_id || null,
          sale_type: st,
          total_amount: Number(total.toFixed(2)),
          sale_date: ghanaNowStr(),
          updated_at: tsIso
        });
        for (const li of lineItems) {
          await addOne('sales_items', {
            sync_id: makeSyncId('si'),
            sale_id: saleId,
            sale_sync_id: saleSyncId,
            product_id: li.prod.id,
            product_sync_id: li.prod.sync_id || null,
            quantity: li.qty,
            unit_price: li.unitPrice,
            subtotal: li.subtotal,
            updated_at: tsIso
          });
          li.prod.stock_quantity -= li.qty;
          li.prod.updated_at = tsIso;
          await putOne('products', li.prod);
        }
        ids.forEach((k) => delete cart[k]);
        await navigate('receipt', { receiptId: saleId });
      });
      return;
    }

    if (currentPage === 'sales') {
      titleEl.textContent = 'Sales history';
      const [sales, users] = await Promise.all([getAll('sales'), getAll('users')]);
      const uMap = Object.fromEntries(users.map((u) => [u.id, u.name]));
      sales.sort((a, b) => b.id - a.id);
      root.innerHTML = `<div class="panel"><h3>Recent Sales</h3><div class="table-wrap"><table><thead><tr><th>ID</th><th>Date (GMT)</th><th>Sold By</th><th>Type</th><th>Total</th><th></th></tr></thead><tbody>
        ${sales.map((s) => `<tr><td>#${s.id}</td><td>${esc(s.sale_date)}</td><td>${esc(uMap[s.sold_by] || 'Staff')}</td><td><span class="badge">${esc(s.sale_type)}</span></td><td><strong>${money(s.total_amount)}</strong></td><td><button class="button small secondary" onclick="window.__receipt(${s.id})">Receipt</button></td></tr>`).join('') || '<tr><td colspan="6" class="muted">No sales yet.</td></tr>'}
      </tbody></table></div></div>`;
      return;
    }

    if (currentPage === 'receipt') {
      titleEl.textContent = `Receipt #${currentReceiptId}`;
      const [sale, allItems, products, users] = await Promise.all([
        getOne('sales', currentReceiptId), getAll('sales_items'), getAll('products'), getAll('users')
      ]);
      if (!sale) { root.innerHTML = '<div class="panel"><p class="muted">Receipt not found.</p></div>'; return; }
      const pMap = Object.fromEntries(products.map((p) => [p.sync_id || String(p.id), p.product_name]));
      const pIdMap = Object.fromEntries(products.map((p) => [p.id, p.product_name]));
      const uMap = Object.fromEntries(users.map((u) => [u.id, u.name]));
      const items = allItems.filter((i) => (sale.sync_id && i.sale_sync_id === sale.sync_id) || i.sale_id === sale.id);
      root.innerHTML = `
        <div class="print-hide" style="margin-bottom:14px;display:flex;gap:10px">
          <button class="button primary" onclick="window.print()">Print Receipt</button>
          <button class="button secondary" onclick="window.__go('pos')">New Sale</button>
        </div>
        <div class="receipt">
          <div class="receipt-head"><h1>Derflyn's Luggage</h1><p class="muted">Official Sales Receipt · Ghana</p></div>
          <div class="receipt-meta"><div><strong>Receipt:</strong> #${sale.id}</div><div><strong>Date:</strong> ${esc(sale.sale_date)}</div><div><strong>Type:</strong> ${esc(sale.sale_type)}</div><div><strong>Cashier:</strong> ${esc(uMap[sale.sold_by] || 'Staff')}</div></div>
          <table><thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Subtotal</th></tr></thead><tbody>
            ${items.map((i) => `<tr><td>${esc((i.product_sync_id && pMap[i.product_sync_id]) || pIdMap[i.product_id] || 'Item')}</td><td>${i.quantity}</td><td>${money(i.unit_price)}</td><td>${money(i.subtotal)}</td></tr>`).join('')}
          </tbody></table>
          <div class="receipt-total"><span>Total</span><span>${money(sale.total_amount)}</span></div>
        </div>`;
      return;
    }

    if (currentPage === 'stock') {
      titleEl.textContent = 'Stock control';
      const [products, suppliers] = await Promise.all([getAll('products'), getAll('suppliers')]);
      products.sort((a, b) => a.product_name.localeCompare(b.product_name));
      root.innerHTML = `
        <div class="panel"><h3>Receive New Stock</h3>
          <form id="stock-in-form" class="form-grid">
            <label>Product<select id="si-prod">${products.map((p) => `<option value="${p.id}">${esc(p.product_name)} (Stock: ${p.stock_quantity})</option>`).join('')}</select></label>
            <label>Supplier<select id="si-sup"><option value="">None</option>${suppliers.map((s) => `<option value="${s.id}">${esc(s.supplier_name)}</option>`).join('')}</select></label>
            <label>Quantity Added<input id="si-qty" type="number" min="1" required></label>
            <label>Total Cost (GH₵)<input id="si-cost" type="number" min="0" step="0.01" value="0.00"></label>
            <div class="full"><button class="button primary" type="submit">Receive Stock</button></div>
          </form>
        </div>
        <div class="panel"><h3>Current Stock Levels</h3><div class="table-wrap"><table><thead><tr><th>Product</th><th>Stock</th><th>Adjust</th></tr></thead><tbody>
          ${products.map((p) => `<tr><td>${esc(p.product_name)}</td><td><strong>${p.stock_quantity}</strong></td><td style="display:flex;gap:6px"><input type="number" min="0" value="${p.stock_quantity}" id="adj-${p.id}" style="width:90px"><button class="button small secondary" onclick="window.__setStock(${p.id})">Set</button></td></tr>`).join('')}
        </tbody></table></div></div>`;
      document.getElementById('stock-in-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const pid = Number(document.getElementById('si-prod').value);
        const qty = Number(document.getElementById('si-qty').value);
        const cost = Number(document.getElementById('si-cost').value || 0);
        const supId = document.getElementById('si-sup').value ? Number(document.getElementById('si-sup').value) : null;
        const p = await getOne('products', pid);
        const sup = supId ? await getOne('suppliers', supId) : null;
        if (p && qty > 0) {
          const tsIso = ghanaIsoNow();
          p.stock_quantity += qty;
          p.updated_at = tsIso;
          await putOne('products', p);
          await addOne('stock_in', {
            sync_id: makeSyncId('stk'),
            product_id: pid,
            product_sync_id: p.sync_id || null,
            supplier_id: supId,
            supplier_sync_id: sup ? sup.sync_id : null,
            quantity_added: qty,
            total_cost: cost,
            date_added: ghanaNowStr().slice(0, 10),
            updated_at: tsIso
          });
          showNotice('Stock received successfully.');
          renderCurrentPage();
        }
      });
      return;
    }

    if (currentPage === 'products') {
      titleEl.textContent = 'Products';
      const [products, suppliers] = await Promise.all([getAll('products'), getAll('suppliers')]);
      const editing = editProductId ? products.find((p) => p.id === editProductId) : null;
      products.sort((a, b) => a.product_name.localeCompare(b.product_name));
      root.innerHTML = `
        <div class="panel"><h3>${editing ? 'Edit Product' : 'Add Product'}</h3>
          <form id="prod-form" class="form-grid">
            <label>Product Name<input id="p-name" value="${esc(editing ? editing.product_name : '')}" required></label>
            <label>Category<input id="p-cat" value="${esc(editing ? editing.category : 'SUITCASE')}"></label>
            <label>Cost Price (GH₵)<input id="p-cost" type="number" step="0.01" value="${editing ? editing.cost_price : ''}" required></label>
            <label>Wholesale Price (GH₵)<input id="p-sell" type="number" step="0.01" value="${editing ? editing.selling_price : ''}" required></label>
            ${editing ? '' : '<label>Initial Stock<input id="p-stock" type="number" min="0" value="0" required></label>'}
            <label>Alert Level<input id="p-alert" type="number" value="${editing ? editing.alert_level : 5}" required></label>
            <label>Supplier<select id="p-sup"><option value="">None</option>${suppliers.map((s) => `<option value="${s.id}" ${editing && editing.supplier_id === s.id ? 'selected' : ''}>${esc(s.supplier_name)}</option>`).join('')}</select></label>
            <div class="full"><button class="button primary" type="submit">${editing ? 'Update Product' : 'Add Product'}</button></div>
          </form>
        </div>
        <div class="panel"><h3>All Products (${products.length})</h3><div class="table-wrap"><table><thead><tr><th>Name</th><th>Category</th><th>Cost</th><th>Wholesale</th><th>Stock</th><th></th></tr></thead><tbody>
          ${products.map((p) => `<tr><td>${esc(p.product_name)}</td><td>${esc(p.category)}</td><td>${money(p.cost_price)}</td><td>${money(p.selling_price)}</td><td>${p.stock_quantity}</td><td><button class="button small secondary" onclick="window.__editProd(${p.id})">Edit</button></td></tr>`).join('')}
        </tbody></table></div></div>`;
      document.getElementById('prod-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const tsIso = ghanaIsoNow();
        const supId = document.getElementById('p-sup').value ? Number(document.getElementById('p-sup').value) : null;
        const sup = supId ? await getOne('suppliers', supId) : null;
        const rec = editing
          ? { ...editing }
          : { sync_id: makeSyncId('prod'), created_at: tsIso, stock_quantity: Number(document.getElementById('p-stock').value || 0) };
        rec.product_name = document.getElementById('p-name').value.trim();
        rec.category = document.getElementById('p-cat').value.trim();
        rec.cost_price = Number(document.getElementById('p-cost').value);
        rec.selling_price = Number(document.getElementById('p-sell').value);
        rec.alert_level = Number(document.getElementById('p-alert').value);
        rec.supplier_id = supId;
        rec.supplier_sync_id = sup ? sup.sync_id : null;
        rec.updated_at = tsIso;
        if (editing) await putOne('products', rec); else await addOne('products', rec);
        editProductId = null;
        showNotice(editing ? 'Product updated.' : 'Product added.');
        renderCurrentPage();
      });
      return;
    }

    if (currentPage === 'suppliers') {
      titleEl.textContent = 'Suppliers';
      const sups = (await getAll('suppliers')).sort((a, b) => b.id - a.id);
      root.innerHTML = `
        <div class="panel"><h3>Add Supplier</h3>
          <form id="sup-form" class="form-grid">
            <label>Supplier Name<input id="s-name" required></label>
            <label>Contact Phone<input id="s-phone"></label>
            <label class="full">Location<input id="s-loc"></label>
            <div class="full"><button class="button primary" type="submit">Add Supplier</button></div>
          </form>
        </div>
        <div class="panel"><h3>Suppliers</h3><div class="table-wrap"><table><thead><tr><th>ID</th><th>Name</th><th>Contact</th><th>Location</th></tr></thead><tbody>
          ${sups.map((s) => `<tr><td>${s.id}</td><td>${esc(s.supplier_name)}</td><td>${esc(s.contact)}</td><td>${esc(s.location)}</td></tr>`).join('')}
        </tbody></table></div></div>`;
      document.getElementById('sup-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const tsIso = ghanaIsoNow();
        await addOne('suppliers', {
          sync_id: makeSyncId('sup'),
          supplier_name: document.getElementById('s-name').value.trim(),
          contact: document.getElementById('s-phone').value.trim(),
          location: document.getElementById('s-loc').value.trim(),
          created_at: tsIso,
          updated_at: tsIso
        });
        showNotice('Supplier added.');
        renderCurrentPage();
      });
      return;
    }

    if (currentPage === 'expenditure') {
      titleEl.textContent = 'Expenditure';
      const [exps, users] = await Promise.all([getAll('expenditures'), getAll('users')]);
      const uMap = Object.fromEntries(users.map((u) => [u.id, u.name]));
      exps.sort((a, b) => b.id - a.id);
      root.innerHTML = `
        <div class="panel"><h3>Record Expenditure</h3>
          <form id="exp-form" class="form-grid">
            <label>Description<input id="e-desc" required placeholder="e.g. Shop electricity, transport"></label>
            <label>Amount (GH₵)<input id="e-amt" type="number" step="0.01" min="0.01" required></label>
            <div class="full"><button class="button primary" type="submit">Save Expenditure</button></div>
          </form>
        </div>
        <div class="panel"><h3>Expenditure History</h3><div class="table-wrap"><table><thead><tr><th>Date</th><th>Description</th><th>Amount</th><th>Recorded By</th></tr></thead><tbody>
          ${exps.map((x) => `<tr><td>${esc(x.expenditure_date)}</td><td>${esc(x.description)}</td><td><strong>${money(x.amount)}</strong></td><td>${esc(uMap[x.recorded_by] || '')}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No expenditures recorded.</td></tr>'}
        </tbody></table></div></div>`;
      document.getElementById('exp-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const tsIso = ghanaIsoNow();
        await addOne('expenditures', {
          sync_id: makeSyncId('exp'),
          description: document.getElementById('e-desc').value.trim(),
          amount: Number(document.getElementById('e-amt').value),
          recorded_by: currentUser.id,
          recorded_by_sync_id: currentUser.sync_id || null,
          expenditure_date: tsIso,
          updated_at: tsIso
        });
        showNotice('Expenditure recorded.');
        renderCurrentPage();
      });
      return;
    }

    if (currentPage === 'reports') {
      titleEl.textContent = 'Activity reports';
      const [allSales, allExps] = await Promise.all([getAll('sales'), getAll('expenditures')]);
      const range = getFilterRange();
      const sales = allSales.filter((s) => inRange(s.sale_date, range));
      const exps = allExps.filter((x) => inRange(x.expenditure_date, range));

      const totSales = sales.reduce((a, b) => a + Number(b.total_amount || 0), 0);
      const totExp = exps.reduce((a, b) => a + Number(b.amount || 0), 0);
      const net = totSales - totExp;
      const maxBar = Math.max(1, totSales, totExp, Math.abs(net));

      const retailTotal = sales.filter((s) => s.sale_type === 'retail').reduce((a, b) => a + Number(b.total_amount || 0), 0);
      const wholesaleTotal = sales.filter((s) => s.sale_type !== 'retail').reduce((a, b) => a + Number(b.total_amount || 0), 0);
      const rwTotal = Math.max(1, retailTotal + wholesaleTotal);
      const retailPct = Math.round((retailTotal / rwTotal) * 100);
      const wholesalePct = 100 - retailPct;

      root.innerHTML = `
        <div class="print-banner"><h2>Derflyn's Luggage — Business Summary (${esc(range.label)})</h2><p class="muted">Printed ${esc(ghanaNowStr())} (Ghana Time)</p></div>
        <div class="title-row">
          <div><h1>Business Summary</h1><p>Showing: <strong>${esc(range.label)}</strong></p></div>
          <button class="button primary" onclick="window.print()">🖨 Print / Save as PDF</button>
        </div>
        ${renderFilterBar()}
        <div class="grid stats">
          <div class="card"><div class="stat-label">Total Sales</div><div class="stat-value">${money(totSales)}</div><div class="muted">${sales.length} receipt(s)</div></div>
          <div class="card"><div class="stat-label">Total Expenses</div><div class="stat-value">${money(totExp)}</div><div class="muted">${exps.length} record(s)</div></div>
          <div class="card"><div class="stat-label">Net Income</div><div class="stat-value">${money(net)}</div><div class="muted">Sales minus expenses</div></div>
          <div class="card"><div class="stat-label">Wholesale vs Retail</div><div class="stat-value">${wholesalePct}% / ${retailPct}%</div><div class="muted">Share of total sales</div></div>
        </div>
        <div class="grid charts-2col">
          <div class="panel">
            <h3>Money In vs Money Out</h3>
            <div class="hbar-list">
              <div class="hbar-item"><div class="hbar-head"><span>Total Sales (Money In)</span><strong>${money(totSales)}</strong></div><div class="hbar-track"><div class="hbar-fill" style="width:${Math.round((totSales / maxBar) * 100)}%"></div></div></div>
              <div class="hbar-item"><div class="hbar-head"><span>Expenses (Money Out)</span><strong>${money(totExp)}</strong></div><div class="hbar-track"><div class="hbar-fill red" style="width:${Math.round((totExp / maxBar) * 100)}%"></div></div></div>
              <div class="hbar-item"><div class="hbar-head"><span>Net Income</span><strong>${money(net)}</strong></div><div class="hbar-track"><div class="hbar-fill orange" style="width:${Math.max(0, Math.round((net / maxBar) * 100))}%"></div></div></div>
            </div>
          </div>
          <div class="panel">
            <h3>Wholesale vs Retail Sales</h3>
            <div class="split-bar">
              <div class="split-seg-green" style="width:${wholesalePct}%"></div>
              <div class="split-seg-orange" style="width:${retailPct}%"></div>
            </div>
            <div class="legend-row">
              <span><span class="legend-dot" style="background:var(--green)"></span>Wholesale: <strong>${money(wholesaleTotal)}</strong> (${wholesalePct}%)</span>
              <span><span class="legend-dot" style="background:var(--orange)"></span>Retail: <strong>${money(retailTotal)}</strong> (${retailPct}%)</span>
            </div>
          </div>
        </div>`;
      bindFilterBar();
      return;
    }

    if (currentPage === 'inventory') {
      titleEl.textContent = 'Stock valuation';
      const products = (await getAll('products')).sort((a, b) => a.product_name.localeCompare(b.product_name));
      const units = products.reduce((a, b) => a + Number(b.stock_quantity || 0), 0);
      const costVal = products.reduce((a, b) => a + Number(b.stock_quantity || 0) * Number(b.cost_price || 0), 0);
      const sellVal = products.reduce((a, b) => a + Number(b.stock_quantity || 0) * Number(b.selling_price || 0), 0);
      const topStock = [...products].sort((a, b) => (b.stock_quantity * b.selling_price) - (a.stock_quantity * a.selling_price)).slice(0, 6);
      const maxVal = Math.max(1, ...topStock.map((p) => p.stock_quantity * p.selling_price));

      root.innerHTML = `
        <div class="print-banner"><h2>Derflyn's Luggage — Stock Valuation Report</h2><p class="muted">Printed ${esc(ghanaNowStr())} (Ghana Time)</p></div>
        <div class="title-row">
          <div><h1>Stock Valuation</h1><p>Current value of all bags and suitcases in your shop.</p></div>
          <button class="button primary" onclick="window.print()">🖨 Print / Save as PDF</button>
        </div>
        <div class="grid stats">
          <div class="card"><div class="stat-label">Total Units</div><div class="stat-value">${units}</div></div>
          <div class="card"><div class="stat-label">Value at Cost</div><div class="stat-value">${money(costVal)}</div></div>
          <div class="card"><div class="stat-label">Value at Wholesale</div><div class="stat-value">${money(sellVal)}</div></div>
          <div class="card"><div class="stat-label">Expected Profit</div><div class="stat-value">${money(sellVal - costVal)}</div></div>
        </div>
        <div class="panel">
          <h3>Top Products by Stock Value</h3>
          <div class="hbar-list">
            ${topStock.map((p) => {
              const v = p.stock_quantity * p.selling_price;
              return `<div class="hbar-item"><div class="hbar-head"><span>${esc(p.product_name)} (${p.stock_quantity} pcs)</span><strong>${money(v)}</strong></div><div class="hbar-track"><div class="hbar-fill" style="width:${Math.round((v / maxVal) * 100)}%"></div></div></div>`;
            }).join('')}
          </div>
        </div>
        <div class="panel"><h3>Full Stock Valuation</h3><div class="table-wrap"><table><thead><tr><th>Product</th><th>Units</th><th>Cost Value</th><th>Wholesale Value</th></tr></thead><tbody>
          ${products.map((p) => `<tr><td>${esc(p.product_name)}</td><td>${p.stock_quantity}</td><td>${money(p.stock_quantity * p.cost_price)}</td><td>${money(p.stock_quantity * p.selling_price)}</td></tr>`).join('')}
        </tbody></table></div></div>`;
      return;
    }

    if (currentPage === 'profit' || currentPage === 'analytics') {
      titleEl.textContent = currentPage === 'profit' ? 'Profit tally' : 'Sales analytics';
      const [allItems, products, allSales] = await Promise.all([getAll('sales_items'), getAll('products'), getAll('sales')]);
      const range = getFilterRange();
      const sales = allSales.filter((s) => inRange(s.sale_date, range));
      const validSaleSyncIds = new Set(sales.map((s) => s.sync_id).filter(Boolean));
      const validSaleIds = new Set(sales.map((s) => s.id));
      const items = range.start
        ? allItems.filter((i) => (i.sale_sync_id && validSaleSyncIds.has(i.sale_sync_id)) || validSaleIds.has(i.sale_id))
        : allItems;

      const pMap = Object.fromEntries(products.map((p) => [p.sync_id || String(p.id), p]));
      const pIdMap = Object.fromEntries(products.map((p) => [p.id, p]));
      const agg = {};
      items.forEach((i) => {
        const p = (i.product_sync_id && pMap[i.product_sync_id]) || pIdMap[i.product_id] || { product_name: 'Unknown', cost_price: 0 };
        const key = i.product_sync_id || String(i.product_id);
        if (!agg[key]) agg[key] = { name: p.product_name, qty: 0, rev: 0, cost: 0 };
        agg[key].qty += Number(i.quantity || 0);
        agg[key].rev += Number(i.subtotal || 0);
        agg[key].cost += Number(i.quantity || 0) * Number(p.cost_price || 0);
      });
      const rows = Object.values(agg).sort((a, b) => b.rev - a.rev);
      const totRev = rows.reduce((a, r) => a + r.rev, 0);
      const totCost = rows.reduce((a, r) => a + r.cost, 0);
      const totProfit = totRev - totCost;
      const topRows = rows.slice(0, 7);
      const maxRev = Math.max(1, ...topRows.map((r) => r.rev));

      root.innerHTML = `
        <div class="print-banner"><h2>Derflyn's Luggage — ${esc(titleEl.textContent)} (${esc(range.label)})</h2><p class="muted">Printed ${esc(ghanaNowStr())} (Ghana Time)</p></div>
        <div class="title-row">
          <div><h1>${esc(titleEl.textContent)}</h1><p>Showing: <strong>${esc(range.label)}</strong></p></div>
          <button class="button primary" onclick="window.print()">🖨 Print / Save as PDF</button>
        </div>
        ${renderFilterBar()}
        <div class="grid stats">
          <div class="card"><div class="stat-label">Total Sales Revenue</div><div class="stat-value">${money(totRev)}</div><div class="muted">${sales.length} receipt(s)</div></div>
          <div class="card"><div class="stat-label">Estimated Product Cost</div><div class="stat-value">${money(totCost)}</div></div>
          <div class="card"><div class="stat-label">Estimated Profit</div><div class="stat-value">${money(totProfit)}</div></div>
          <div class="card"><div class="stat-label">Items Sold</div><div class="stat-value">${rows.reduce((a, r) => a + r.qty, 0)}</div></div>
        </div>
        <div class="panel">
          <h3>Best-Selling Products (Sales vs Profit)</h3>
          <div class="hbar-list">
            ${topRows.map((r) => {
              const prof = r.rev - r.cost;
              return `<div class="hbar-item"><div class="hbar-head"><span>${esc(r.name)} (${r.qty} sold)</span><strong>${money(r.rev)} (Profit: ${money(prof)})</strong></div><div class="hbar-track"><div class="hbar-fill" style="width:${Math.round((r.rev / maxRev) * 100)}%"></div></div></div>`;
            }).join('') || '<p class="muted">No sales recorded in this period.</p>'}
          </div>
        </div>
        <div class="panel"><h3>Product Profit Breakdown</h3><div class="table-wrap"><table><thead><tr><th>Product</th><th>Qty Sold</th><th>Sales</th><th>Est. Cost</th><th>Est. Profit</th></tr></thead><tbody>
          ${rows.map((r) => `<tr><td>${esc(r.name)}</td><td>${r.qty}</td><td>${money(r.rev)}</td><td>${money(r.cost)}</td><td><strong>${money(r.rev - r.cost)}</strong></td></tr>`).join('') || '<tr><td colspan="5" class="muted">No sales items in this period.</td></tr>'}
        </tbody></table></div></div>`;
      bindFilterBar();
      return;
    }

    if (currentPage === 'users') {
      titleEl.textContent = 'User accounts';
      const users = await getAll('users');
      root.innerHTML = `
        <div class="panel"><h3>Create User Account</h3>
          <form id="user-form" class="form-grid">
            <label>Full Name<input id="u-name" required></label>
            <label>Username<input id="u-uname" required></label>
            <label>Password<input id="u-pw" type="password" minlength="4" required></label>
            <label>Role<select id="u-role"><option value="staff">Staff</option><option value="warehouse">Warehouse</option><option value="owner">Owner</option></select></label>
            <div class="full"><button class="button primary" type="submit">Create User</button></div>
          </form>
        </div>
        <div class="panel"><h3>Users</h3><div class="table-wrap"><table><thead><tr><th>ID</th><th>Name</th><th>Username</th><th>Role</th></tr></thead><tbody>
          ${users.map((u) => `<tr><td>${u.id}</td><td>${esc(u.name)}</td><td>${esc(u.username)}</td><td><span class="badge">${esc(u.role)}</span></td></tr>`).join('')}
        </tbody></table></div></div>`;
      document.getElementById('user-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const uname = document.getElementById('u-uname').value.trim();
        if (users.some((u) => u.username.toLowerCase() === uname.toLowerCase())) {
          showNotice('Username already exists.', true);
          return;
        }
        const tsIso = ghanaIsoNow();
        await addOne('users', {
          sync_id: makeSyncId('usr'),
          name: document.getElementById('u-name').value.trim(),
          username: uname,
          password_hash: await sha256Hex(document.getElementById('u-pw').value),
          role: document.getElementById('u-role').value,
          created_at: tsIso,
          updated_at: tsIso
        });
        showNotice('User account created.');
        renderCurrentPage();
      });
      return;
    }

    if (currentPage === 'backup') {
      titleEl.textContent = 'Backup & Sync';
      const [bset, logs] = await Promise.all([getOne('backup_settings', 1), getAll('backup_logs')]);
      logs.sort((a, b) => b.id - a.id);

      const friendlyType = (t) => {
        if (!t) return 'Backup';
        if (t.includes('auto')) return 'Automatic Backup (5h)';
        if (t.includes('sync') || t.includes('online')) return 'Cloud Sync';
        return 'Local Save';
      };

      root.innerHTML = `
        <div class="print-banner"><h2>Derflyn's Luggage — Backup &amp; Sync Summary</h2><p class="muted">Printed ${esc(ghanaNowStr())} (Ghana Time)</p></div>
        <div class="title-row">
          <div><h1>Backup &amp; Cloud Sync</h1><p>Your shop data is saved automatically every ${(bset && bset.auto_interval_hours) || 5} hours.</p></div>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button class="button secondary" onclick="window.print()" type="button">🖨 Print / Save as PDF</button>
            <button class="button orange-btn" id="btn-sync-online" type="button">☁ Back Up Online Now</button>
          </div>
        </div>
        <div class="grid stats">
          <div class="card"><div class="stat-label">Auto-Backup Schedule</div><div class="stat-value">Every ${(bset && bset.auto_interval_hours) || 5}h</div><div class="muted">Runs automatically</div></div>
          <div class="card"><div class="stat-label">Last Local Save</div><div class="stat-value" style="font-size:15px">${esc((bset && bset.last_local_backup) || 'Pending')}</div></div>
          <div class="card"><div class="stat-label">Last Cloud Backup</div><div class="stat-value" style="font-size:15px">${esc((bset && bset.last_online_backup) || 'Not yet')}</div></div>
          <div class="card"><div class="stat-label">Connection</div><div class="stat-value" style="font-size:16px">${navigator.onLine ? 'Online & Ready' : 'Offline Mode'}</div></div>
        </div>
        <div class="panel"><h3>Recent Backup Activity</h3><div class="table-wrap"><table><thead><tr><th>Time (Ghana)</th><th>Activity</th><th>Status</th><th>Note</th></tr></thead><tbody>
          ${logs.slice(0, 20).map((l) => `<tr><td>${esc(l.created_at)}</td><td>${esc(friendlyType(l.backup_type))}</td><td><span class="badge ${l.status !== 'success' ? 'err' : ''}">${l.status === 'success' ? 'Saved' : 'Offline'}</span></td><td>${esc(l.details)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No backup activity yet.</td></tr>'}
        </tbody></table></div></div>`;

      document.getElementById('btn-sync-online').addEventListener('click', async () => {
        const res = await runSyncNow('manual');
        showNotice(res.ok ? res.message : res.error, !res.ok);
        renderCurrentPage();
      });
      return;
    }

    if (currentPage === 'account') {
      titleEl.textContent = 'My account';
      root.innerHTML = `<div class="panel"><h3>Change Password (${esc(currentUser.username)})</h3>
        <form id="pw-form" class="form-grid">
          <label class="full">Current Password<input id="pw-cur" type="password" required></label>
          <label>New Password<input id="pw-new" type="password" minlength="4" required></label>
          <label>Confirm Password<input id="pw-cfm" type="password" minlength="4" required></label>
          <div class="full"><button class="button primary" type="submit">Update Password</button></div>
        </form></div>`;
      document.getElementById('pw-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const u = await getOne('users', currentUser.id);
        const curH = await sha256Hex(document.getElementById('pw-cur').value);
        const np = document.getElementById('pw-new').value;
        const cp = document.getElementById('pw-cfm').value;
        if (!u || u.password_hash !== curH) { showNotice('Current password is incorrect.', true); return; }
        if (np.length < 4 || np !== cp) { showNotice('New passwords must match and be at least 4 characters.', true); return; }
        u.password_hash = await sha256Hex(np);
        u.updated_at = ghanaIsoNow();
        await putOne('users', u);
        showNotice('Password updated.');
      });
    }
  }

  window.__go = (p) => navigate(p);
  window.__receipt = (id) => navigate('receipt', { receiptId: id });
  window.__editProd = (id) => navigate('products', { editProductId: id });
  window.__setStock = async (id) => {
    const qty = Math.max(0, Number(document.getElementById(`adj-${id}`).value || 0));
    const p = await getOne('products', id);
    if (p) {
      p.stock_quantity = qty;
      p.updated_at = ghanaIsoNow();
      await putOne('products', p);
      showNotice('Stock quantity updated.');
      renderCurrentPage();
    }
  };

  async function init() {
    await seedIfEmpty();
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./service-worker.js').catch(() => {});
    }

    updateNetworkIndicator();
    window.addEventListener('online', updateNetworkIndicator);
    window.addEventListener('offline', updateNetworkIndicator);

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      document.getElementById('install-app-btn').classList.remove('hidden');
    });
    document.getElementById('install-app-btn').addEventListener('click', async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      document.getElementById('install-app-btn').classList.add('hidden');
    });

    const sidebarEl = document.getElementById('app-sidebar');
    const backdropEl = document.getElementById('sidebar-backdrop');
    const closeDrawer = () => {
      sidebarEl.classList.remove('is-open');
      backdropEl.classList.remove('is-visible');
    };
    document.getElementById('menu-toggle-btn').addEventListener('click', () => {
      sidebarEl.classList.toggle('is-open');
      backdropEl.classList.toggle('is-visible');
    });
    backdropEl.addEventListener('click', closeDrawer);
    document.getElementById('sidebar-nav').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-nav]');
      if (btn) { closeDrawer(); navigate(btn.dataset.nav); }
    });

    document.getElementById('topbar-backup-btn').addEventListener('click', async () => {
      const res = await runSyncNow('manual');
      showNotice(res.ok ? res.message : res.error, !res.ok);
      if (currentPage === 'backup' || currentPage === 'dashboard') renderCurrentPage();
    });

    document.getElementById('logout-btn').addEventListener('click', () => {
      currentUser = null;
      sessionStorage.removeItem('bagshop_uid');
      document.getElementById('app-shell').classList.add('hidden');
      document.getElementById('login-view').classList.remove('hidden');
    });

    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (navigator.onLine && window.BagShopSync && window.BagShopSync.syncUsersOnly) {
        await window.BagShopSync.syncUsersOnly();
      }
      const uname = document.getElementById('login-username').value.trim().toLowerCase();
      const pwHash = await sha256Hex(document.getElementById('login-password').value);
      const users = await getAll('users');
      const found = users.find((u) => u.username.toLowerCase() === uname && u.password_hash === pwHash);
      const ln = document.getElementById('login-notice');
      if (!found) {
        ln.textContent = 'Invalid username or password.';
        ln.classList.remove('hidden');
        return;
      }
      ln.classList.add('hidden');
      currentUser = found;
      sessionStorage.setItem('bagshop_uid', String(found.id));
      document.getElementById('sidebar-user-name').textContent = found.name;
      document.getElementById('sidebar-user-role').textContent = found.role.toUpperCase();
      document.getElementById('topbar-user-name').textContent = found.name;
      document.getElementById('login-view').classList.add('hidden');
      document.getElementById('app-shell').classList.remove('hidden');
      await navigate('dashboard');
    });

    const savedUid = Number(sessionStorage.getItem('bagshop_uid') || 0);
    if (savedUid) {
      const found = await getOne('users', savedUid);
      if (found) {
        currentUser = found;
        document.getElementById('sidebar-user-name').textContent = found.name;
        document.getElementById('sidebar-user-role').textContent = found.role.toUpperCase();
        document.getElementById('topbar-user-name').textContent = found.name;
        document.getElementById('login-view').classList.add('hidden');
        document.getElementById('app-shell').classList.remove('hidden');
        await navigate('dashboard');
      }
    }

    setTimeout(checkAutoBackup5Hours, 5000);
    setInterval(checkAutoBackup5Hours, 60000);
  }

  init();
})();
