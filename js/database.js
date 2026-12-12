/* Local-first IndexedDB storage for Derflyn's Luggage (Two-Way Sync) */
const DB_NAME = 'bagshop-pos-v2';
const DB_VERSION = 2;

const STORES = [
  'users',
  'suppliers',
  'products',
  'debtors',
  'sales',
  'sales_items',
  'debtor_payments',
  'stock_in',
  'expenditures',
  'backup_settings',
  'backup_logs'
];

function ghanaNowStr() {
  return new Date().toISOString().replace('T', ' ').slice(0, 19);
}

function ghanaIsoNow() {
  return new Date().toISOString();
}

function makeSyncId(prefix = 'rec') {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

async function sha256Hex(text) {
  const buf = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      STORES.forEach((name) => {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id', autoIncrement: true });
        }
      });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAll(storeName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function getOne(storeName, id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function putOne(storeName, record) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).put(record);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function deleteOne(storeName, id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function addOne(storeName, record) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const req = tx.objectStore(storeName).add(record);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function clearAndSeedAll(tablesObj) {
  const db = await openDB();
  const targetStores = STORES.filter((s) => Array.isArray(tablesObj[s]));
  return new Promise((resolve, reject) => {
    const tx = db.transaction(targetStores, 'readwrite');
    targetStores.forEach((name) => {
      const store = tx.objectStore(name);
      store.clear();
      tablesObj[name].forEach((row) => store.put(row));
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function seedIfEmpty() {
  const existingProducts = await getAll('products');
  const existingSettings = await getAll('backup_settings');
  if (existingSettings.length === 0) {
    await putOne('backup_settings', {
      id: 1,
      supabase_url: 'https://qotypebbkksptcohcczg.supabase.co',
      supabase_anon_key: 'sb_publishable_Xu8DGtBb38DlH_Una8rOVw_gKqq3XSd',
      auto_interval_hours: 5,
      auto_online_enabled: true,
      last_local_backup: null,
      last_online_backup: null,
      last_online_status: 'Ready to Sync'
    });
  } else if (!existingSettings[0].supabase_url) {
    existingSettings[0].supabase_url = 'https://qotypebbkksptcohcczg.supabase.co';
    existingSettings[0].supabase_anon_key = 'sb_publishable_Xu8DGtBb38DlH_Una8rOVw_gKqq3XSd';
    existingSettings[0].last_online_status = 'Ready to Sync';
    await putOne('backup_settings', existingSettings[0]);
  }

  if (existingProducts.length > 0) return;

  const ownerHash = await sha256Hex('admin1234');
  const staffHash = await sha256Hex('staff1234');

  const seed = {
    users: [
      { id: 11, sync_id: 'seed-user-11', name: 'DEACON ADU MICHEAL', username: 'MICHEAL', password_hash: staffHash, role: 'staff', created_at: '2026-12-05T12:08:27Z', updated_at: '2026-12-05T12:08:27Z' },
      { id: 12, sync_id: 'seed-user-12', name: 'EVELYN AMENYEFIA', username: 'EAMENYEFIA', password_hash: ownerHash, role: 'owner', created_at: '2026-12-05T12:15:13Z', updated_at: '2026-12-05T12:15:13Z' }
    ],
    suppliers: [
      { id: 1, sync_id: 'seed-sup-1', supplier_name: 'Disonbolo', contact: '0555416744', location: 'TECH', created_at: '2026-12-05T07:56:02Z', updated_at: '2026-12-05T07:56:02Z' },
      { id: 2, sync_id: 'seed-sup-2', supplier_name: 'MR. HONG', contact: '0547938612', location: 'ATINGA JUNCTION', created_at: '2026-12-05T09:16:45Z', updated_at: '2026-12-05T09:16:45Z' }
    ],
    products: [
      { id: 1,  sync_id: 'seed-prod-1',  product_name: 'LEATHER 4 IN 1', category: 'SUITCASE', cost_price: 950.00, selling_price: 1030.00, stock_quantity: 34, alert_level: 10, supplier_id: 1, supplier_sync_id: 'seed-sup-1', created_at: '2026-12-05T07:58:00Z', updated_at: '2026-12-05T07:58:00Z' },
      { id: 2,  sync_id: 'seed-prod-2',  product_name: 'LEATHER 3 IN 1', category: 'SUITCASE', cost_price: 750.00, selling_price: 800.00, stock_quantity: 12, alert_level: 10, supplier_id: 1, supplier_sync_id: 'seed-sup-1', created_at: '2026-12-05T08:20:39Z', updated_at: '2026-12-05T08:20:39Z' },
      { id: 3,  sync_id: 'seed-prod-3',  product_name: 'AK ABS 3 IN 1 (BIG)', category: 'SUITCASE', cost_price: 475.00, selling_price: 550.00, stock_quantity: 17, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T10:51:39Z', updated_at: '2026-12-05T10:51:39Z' },
      { id: 4,  sync_id: 'seed-prod-4',  product_name: 'AK ABS 3 IN 1 (MED)', category: 'SUITCASE', cost_price: 475.00, selling_price: 540.00, stock_quantity: 12, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T10:57:08Z', updated_at: '2026-12-05T10:57:08Z' },
      { id: 5,  sync_id: 'seed-prod-5',  product_name: 'AK ABS 3 IN 1 (S)', category: 'SUITCASE', cost_price: 475.00, selling_price: 530.00, stock_quantity: 6, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T10:57:46Z', updated_at: '2026-12-05T10:57:46Z' },
      { id: 6,  sync_id: 'seed-prod-6',  product_name: 'LEIMAX 3 IN 1 (S)', category: 'SUITCASE', cost_price: 490.00, selling_price: 520.00, stock_quantity: 17, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:03:49Z', updated_at: '2026-12-05T11:03:49Z' },
      { id: 7,  sync_id: 'seed-prod-7',  product_name: 'LEIMAX 3 IN 1 (MED)', category: 'SUITCASE', cost_price: 490.00, selling_price: 530.00, stock_quantity: 19, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:05:38Z', updated_at: '2026-12-05T11:05:38Z' },
      { id: 8,  sync_id: 'seed-prod-8',  product_name: 'LEIMAX 3 IN 1 (L)', category: 'SUITCASE', cost_price: 490.00, selling_price: 540.00, stock_quantity: 19, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:06:48Z', updated_at: '2026-12-05T11:06:48Z' },
      { id: 9,  sync_id: 'seed-prod-9',  product_name: 'LEIMAX 3 IN 1 (XL)', category: 'SUITCASE', cost_price: 490.00, selling_price: 550.00, stock_quantity: 39, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:08:27Z', updated_at: '2026-12-05T11:08:27Z' },
      { id: 10, sync_id: 'seed-prod-10', product_name: 'HUANYU ABS (S)', category: 'SUITCASE', cost_price: 500.00, selling_price: 530.00, stock_quantity: 1, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:13:50Z', updated_at: '2026-12-05T11:13:50Z' },
      { id: 11, sync_id: 'seed-prod-11', product_name: 'HUANYU ABS (MED)', category: 'SUITCASE', cost_price: 500.00, selling_price: 540.00, stock_quantity: 8, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:14:34Z', updated_at: '2026-12-05T11:14:34Z' },
      { id: 12, sync_id: 'seed-prod-12', product_name: 'HUANYU ABS (L)', category: 'SUITCASE', cost_price: 500.00, selling_price: 550.00, stock_quantity: 4, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:15:04Z', updated_at: '2026-12-05T11:15:04Z' },
      { id: 13, sync_id: 'seed-prod-13', product_name: 'HUANYU ABS (XL)', category: 'SUITCASE', cost_price: 500.00, selling_price: 560.00, stock_quantity: 1, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:15:36Z', updated_at: '2026-12-05T11:15:36Z' },
      { id: 14, sync_id: 'seed-prod-14', product_name: 'HUANYU ABS (XXL)', category: 'SUITCASE', cost_price: 500.00, selling_price: 570.00, stock_quantity: 2, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:17:53Z', updated_at: '2026-12-05T11:17:53Z' },
      { id: 15, sync_id: 'seed-prod-15', product_name: 'HUANYU PC 3 IN 1', category: 'SUITCASE', cost_price: 525.00, selling_price: 570.00, stock_quantity: 17, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:19:14Z', updated_at: '2026-12-05T11:19:14Z' },
      { id: 16, sync_id: 'seed-prod-16', product_name: 'AK PP 3 IN 1', category: 'SUITCASE', cost_price: 512.50, selling_price: 570.00, stock_quantity: 21, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:20:13Z', updated_at: '2026-12-05T11:20:13Z' },
      { id: 17, sync_id: 'seed-prod-17', product_name: 'EARLY BIRD PP', category: 'SUITCASE', cost_price: 475.00, selling_price: 550.00, stock_quantity: 2, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:21:14Z', updated_at: '2026-12-05T11:21:14Z' },
      { id: 18, sync_id: 'seed-prod-18', product_name: 'SANZHENG', category: 'SUITCASE', cost_price: 525.00, selling_price: 600.00, stock_quantity: 3, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:23:46Z', updated_at: '2026-12-05T11:23:46Z' },
      { id: 19, sync_id: 'seed-prod-19', product_name: 'EARLY BIRD ABS (L)', category: 'SUITCASE', cost_price: 475.00, selling_price: 550.00, stock_quantity: 1, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:24:37Z', updated_at: '2026-12-05T11:24:37Z' },
      { id: 20, sync_id: 'seed-prod-20', product_name: 'TRAVELLER 3 IN 1 (MED)', category: 'SUITCASE', cost_price: 475.00, selling_price: 540.00, stock_quantity: 1, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:25:34Z', updated_at: '2026-12-05T11:25:34Z' },
      { id: 21, sync_id: 'seed-prod-21', product_name: 'EARLY BIRD LEATHER', category: 'SUITCASE', cost_price: 750.00, selling_price: 850.00, stock_quantity: 4, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:29:56Z', updated_at: '2026-12-05T11:29:56Z' },
      { id: 22, sync_id: 'seed-prod-22', product_name: 'ABOCHI 3 IN 1', category: 'SUITCASE', cost_price: 310.00, selling_price: 370.00, stock_quantity: 1, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:33:11Z', updated_at: '2026-12-05T11:33:11Z' },
      { id: 23, sync_id: 'seed-prod-23', product_name: 'ABOCHI SINGLE', category: 'SUITCASE', cost_price: 120.00, selling_price: 150.00, stock_quantity: 3, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:35:34Z', updated_at: '2026-12-05T11:35:34Z' },
      { id: 24, sync_id: 'seed-prod-24', product_name: 'DISOMBOLO PP 4 IN 1', category: 'SUITCASE', cost_price: 700.00, selling_price: 750.00, stock_quantity: 13, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:38:20Z', updated_at: '2026-12-05T11:38:20Z' },
      { id: 25, sync_id: 'seed-prod-25', product_name: '3 IN 1 PP DISOMBOLO', category: 'SUITCASE', cost_price: 540.00, selling_price: 560.00, stock_quantity: 43, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:39:36Z', updated_at: '2026-12-05T11:39:36Z' },
      { id: 26, sync_id: 'seed-prod-26', product_name: 'AK ABS 4 IN 1', category: 'SUITCASE', cost_price: 680.00, selling_price: 700.00, stock_quantity: 24, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:43:06Z', updated_at: '2026-12-05T11:43:06Z' },
      { id: 27, sync_id: 'seed-prod-27', product_name: 'TRAVELLER 4 IN 1 (L)', category: 'SUITCASE', cost_price: 680.00, selling_price: 720.00, stock_quantity: 9, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:53:21Z', updated_at: '2026-12-05T11:53:21Z' },
      { id: 28, sync_id: 'seed-prod-28', product_name: 'TRAVELLER 4 IN 1 (S)', category: 'SUITCASE', cost_price: 680.00, selling_price: 700.00, stock_quantity: 9, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:54:27Z', updated_at: '2026-12-05T11:54:27Z' },
      { id: 29, sync_id: 'seed-prod-29', product_name: 'DISOMBOLO 4 IN 1 ABS', category: 'SUITCASE', cost_price: 680.00, selling_price: 700.00, stock_quantity: 5, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:55:14Z', updated_at: '2026-12-05T11:55:14Z' },
      { id: 30, sync_id: 'seed-prod-30', product_name: 'DISOMBOLO ABS 4 IN 1 (S)', category: 'SUITCASE', cost_price: 650.00, selling_price: 680.00, stock_quantity: 1, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T11:56:38Z', updated_at: '2026-12-05T11:56:38Z' },
      { id: 31, sync_id: 'seed-prod-31', product_name: 'SANZHENG 3 IN 1 (TWO ZIPPER)', category: 'SUITCASE', cost_price: 1200.00, selling_price: 1300.00, stock_quantity: 4, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T12:00:52Z', updated_at: '2026-12-05T12:00:52Z' },
      { id: 32, sync_id: 'seed-prod-32', product_name: 'SANZHENG PP ULTRA STRONG LOCKER', category: 'SUITCASE', cost_price: 1700.00, selling_price: 1800.00, stock_quantity: 1, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T12:01:46Z', updated_at: '2026-12-05T12:01:46Z' },
      { id: 33, sync_id: 'seed-prod-33', product_name: 'SANZHENG TRUNK', category: 'SUITCASE', cost_price: 1500.00, selling_price: 1600.00, stock_quantity: 2, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T12:05:00Z', updated_at: '2026-12-05T12:05:00Z' },
      { id: 34, sync_id: 'seed-prod-34', product_name: 'SANZHENG MAT', category: 'SUITCASE', cost_price: 1400.00, selling_price: 1500.00, stock_quantity: 1, alert_level: 5, supplier_id: null, supplier_sync_id: null, created_at: '2026-12-05T12:05:40Z', updated_at: '2026-12-05T12:05:40Z' }
    ],
    sales: [
      { id: 5,  sync_id: 'seed-sale-5',  sold_by: 12, sold_by_sync_id: 'seed-user-12', sale_type: 'wholesale', total_amount: 550.00,  payment_status: 'paid', amount_paid: 550.00,  balance_due: 0.00, sale_date: '2026-12-06 22:41:04', updated_at: '2026-12-06T22:41:04Z' },
      { id: 6,  sync_id: 'seed-sale-6',  sold_by: 12, sold_by_sync_id: 'seed-user-12', sale_type: 'wholesale', total_amount: 540.00,  payment_status: 'paid', amount_paid: 540.00,  balance_due: 0.00, sale_date: '2026-12-06 23:05:27', updated_at: '2026-12-06T23:05:27Z' },
      { id: 7,  sync_id: 'seed-sale-7',  sold_by: 12, sold_by_sync_id: 'seed-user-12', sale_type: 'wholesale', total_amount: 680.00,  payment_status: 'paid', amount_paid: 680.00,  balance_due: 0.00, sale_date: '2026-12-06 23:20:30', updated_at: '2026-12-06T23:20:30Z' },
      { id: 8,  sync_id: 'seed-sale-8',  sold_by: 12, sold_by_sync_id: 'seed-user-12', sale_type: 'wholesale', total_amount: 550.00,  payment_status: 'paid', amount_paid: 550.00,  balance_due: 0.00, sale_date: '2026-12-06 23:21:01', updated_at: '2026-12-06T23:21:01Z' },
      { id: 9,  sync_id: 'seed-sale-9',  sold_by: 12, sold_by_sync_id: 'seed-user-12', sale_type: 'wholesale', total_amount: 550.00,  payment_status: 'paid', amount_paid: 550.00,  balance_due: 0.00, sale_date: '2026-12-06 23:21:32', updated_at: '2026-12-06T23:21:32Z' },
      { id: 10, sync_id: 'seed-sale-10', sold_by: 12, sold_by_sync_id: 'seed-user-12', sale_type: 'wholesale', total_amount: 530.00,  payment_status: 'paid', amount_paid: 530.00,  balance_due: 0.00, sale_date: '2026-12-06 23:22:33', updated_at: '2026-12-06T23:22:33Z' },
      { id: 11, sync_id: 'seed-sale-11', sold_by: 12, sold_by_sync_id: 'seed-user-12', sale_type: 'wholesale', total_amount: 530.00,  payment_status: 'paid', amount_paid: 530.00,  balance_due: 0.00, sale_date: '2026-12-06 23:23:24', updated_at: '2026-12-06T23:23:24Z' },
      { id: 12, sync_id: 'seed-sale-12', sold_by: 12, sold_by_sync_id: 'seed-user-12', sale_type: 'wholesale', total_amount: 1120.00, payment_status: 'paid', amount_paid: 1120.00, balance_due: 0.00, sale_date: '2026-12-06 23:23:52', updated_at: '2026-12-06T23:23:52Z' },
      { id: 13, sync_id: 'seed-sale-13', sold_by: 12, sold_by_sync_id: 'seed-user-12', sale_type: 'wholesale', total_amount: 560.00,  payment_status: 'paid', amount_paid: 560.00,  balance_due: 0.00, sale_date: '2026-12-06 23:24:40', updated_at: '2026-12-06T23:24:40Z' },
      { id: 14, sync_id: 'seed-sale-14', sold_by: 12, sold_by_sync_id: 'seed-user-12', sale_type: 'wholesale', total_amount: 700.00,  payment_status: 'paid', amount_paid: 700.00,  balance_due: 0.00, sale_date: '2026-12-06 23:25:45', updated_at: '2026-12-06T23:25:45Z' }
    ],
    sales_items: [
      { id: 1,  sync_id: 'seed-si-1',  sale_id: 1,  sale_sync_id: 'seed-sale-1',  product_id: 1,  product_sync_id: 'seed-prod-1',  quantity: 1, unit_price: 1030.00, subtotal: 1030.00, updated_at: '2026-12-06T22:00:00Z' },
      { id: 2,  sync_id: 'seed-si-2',  sale_id: 2,  sale_sync_id: 'seed-sale-2',  product_id: 1,  product_sync_id: 'seed-prod-1',  quantity: 1, unit_price: 1030.00, subtotal: 1030.00, updated_at: '2026-12-06T22:00:00Z' },
      { id: 3,  sync_id: 'seed-si-3',  sale_id: 3,  sale_sync_id: 'seed-sale-3',  product_id: 5,  product_sync_id: 'seed-prod-5',  quantity: 1, unit_price: 530.00,  subtotal: 530.00,  updated_at: '2026-12-06T22:00:00Z' },
      { id: 4,  sync_id: 'seed-si-4',  sale_id: 4,  sale_sync_id: 'seed-sale-4',  product_id: 5,  product_sync_id: 'seed-prod-5',  quantity: 1, unit_price: 530.00,  subtotal: 530.00,  updated_at: '2026-12-06T22:00:00Z' },
      { id: 5,  sync_id: 'seed-si-5',  sale_id: 5,  sale_sync_id: 'seed-sale-5',  product_id: 12, product_sync_id: 'seed-prod-12', quantity: 1, unit_price: 550.00,  subtotal: 550.00,  updated_at: '2026-12-06T22:41:04Z' },
      { id: 6,  sync_id: 'seed-si-6',  sale_id: 6,  sale_sync_id: 'seed-sale-6',  product_id: 11, product_sync_id: 'seed-prod-11', quantity: 1, unit_price: 540.00,  subtotal: 540.00,  updated_at: '2026-12-06T23:05:27Z' },
      { id: 7,  sync_id: 'seed-si-7',  sale_id: 7,  sale_sync_id: 'seed-sale-7',  product_id: 30, product_sync_id: 'seed-prod-30', quantity: 1, unit_price: 680.00,  subtotal: 680.00,  updated_at: '2026-12-06T23:20:30Z' },
      { id: 8,  sync_id: 'seed-si-8',  sale_id: 8,  sale_sync_id: 'seed-sale-8',  product_id: 3,  product_sync_id: 'seed-prod-3',  quantity: 1, unit_price: 550.00,  subtotal: 550.00,  updated_at: '2026-12-06T23:21:01Z' },
      { id: 9,  sync_id: 'seed-si-9',  sale_id: 9,  sale_sync_id: 'seed-sale-9',  product_id: 12, product_sync_id: 'seed-prod-12', quantity: 1, unit_price: 550.00,  subtotal: 550.00,  updated_at: '2026-12-06T23:21:32Z' },
      { id: 10, sync_id: 'seed-si-10', sale_id: 10, sale_sync_id: 'seed-sale-10', product_id: 10, product_sync_id: 'seed-prod-10', quantity: 1, unit_price: 530.00,  subtotal: 530.00,  updated_at: '2026-12-06T23:22:33Z' },
      { id: 11, sync_id: 'seed-si-11', sale_id: 11, sale_sync_id: 'seed-sale-11', product_id: 10, product_sync_id: 'seed-prod-10', quantity: 1, unit_price: 530.00,  subtotal: 530.00,  updated_at: '2026-12-06T23:23:24Z' },
      { id: 12, sync_id: 'seed-si-12', sale_id: 12, sale_sync_id: 'seed-sale-12', product_id: 13, product_sync_id: 'seed-prod-13', quantity: 2, unit_price: 560.00,  subtotal: 1120.00, updated_at: '2026-12-06T23:23:52Z' },
      { id: 13, sync_id: 'seed-si-13', sale_id: 13, sale_sync_id: 'seed-sale-13', product_id: 13, product_sync_id: 'seed-prod-13', quantity: 1, unit_price: 560.00,  subtotal: 560.00,  updated_at: '2026-12-06T23:24:40Z' },
      { id: 14, sync_id: 'seed-si-14', sale_id: 14, sale_sync_id: 'seed-sale-14', product_id: 28, product_sync_id: 'seed-prod-28', quantity: 1, unit_price: 700.00,  subtotal: 700.00,  updated_at: '2026-12-06T23:25:45Z' }
    ]
  };

  await clearAndSeedAll(seed);
}

async function exportAllTables() {
  const tableNames = ['users', 'suppliers', 'products', 'debtors', 'sales', 'sales_items', 'debtor_payments', 'stock_in', 'expenditures'];
  const tables = {};
  for (const name of tableNames) {
    tables[name] = await getAll(name);
  }
  return {
    app: 'BagShop POS (GitHub Pages + Supabase)',
    exported_at: ghanaNowStr(),
    timezone: 'Africa/Accra',
    tables
  };
}
