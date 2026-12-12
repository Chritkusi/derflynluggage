/* Two-Way Push & Pull Sync Engine for Supabase PostgREST (with Deletion Mirroring) */
(function () {
  const SYNC_TABLES = ['users', 'suppliers', 'products', 'debtors', 'sales', 'sales_items', 'debtor_payments', 'stock_in', 'expenditures'];
  const KNOWN_KEY = 'bagshop_known_remote_ids_v1';

  function cleanBaseUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
  }

  function stripLocalId(row) {
    const copy = { ...row };
    delete copy.id;
    return copy;
  }

  function loadKnownMap() {
    try {
      return JSON.parse(localStorage.getItem(KNOWN_KEY) || '{}');
    } catch (_) {
      return {};
    }
  }

  function saveKnownMap(map) {
    try {
      localStorage.setItem(KNOWN_KEY, JSON.stringify(map));
    } catch (_) {}
  }

  async function supabaseFetch(baseUrl, anonKey, path, options = {}) {
    const res = await fetch(`${baseUrl}/rest/v1/${path}`, {
      ...options,
      headers: {
        'apikey': anonKey,
        ...(anonKey.startsWith('eyJ') ? { 'Authorization': `Bearer ${anonKey}` } : {}),
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Supabase HTTP ${res.status}: ${errText.slice(0, 180) || res.statusText}`);
    }
    const raw = await res.text();
    if (!raw) return [];
    return JSON.parse(raw);
  }

  function parseTs(val) {
    if (!val) return 0;
    const t = Date.parse(String(val).includes('T') ? val : String(val).replace(' ', 'T') + 'Z');
    return Number.isFinite(t) ? t : 0;
  }

  async function syncTable(tbl, baseUrl, anonKey, knownMap) {
    const localRows = await getAll(tbl);
    const remoteRows = await supabaseFetch(baseUrl, anonKey, `${tbl}?select=*&limit=5000`);

    const remoteBySync = new Map();
    remoteRows.forEach((r) => {
      if (r.sync_id) remoteBySync.set(r.sync_id, r);
    });

    const knownSet = new Set(Array.isArray(knownMap[tbl]) ? knownMap[tbl] : []);
    let pushed = 0;
    let pulled = 0;
    let deleted = 0;

    // 1. Delete locally if record was previously synced (or seeded) but removed from Supabase
    const remainingLocal = [];
    for (const lr of localRows) {
      if (!lr.sync_id) {
        lr.sync_id = makeSyncId(tbl.slice(0, 4));
        lr.updated_at = lr.updated_at || ghanaIsoNow();
        await putOne(tbl, lr);
      }
      const existsRemotely = remoteBySync.has(lr.sync_id);
      const wasPreviouslySynced = knownSet.has(lr.sync_id) || String(lr.sync_id).startsWith('seed-');
      if (!existsRemotely && wasPreviouslySynced) {
        await deleteOne(tbl, lr.id);
        knownSet.delete(lr.sync_id);
        deleted++;
      } else {
        remainingLocal.push(lr);
      }
    }

    // 2. PUSH: local rows that are new or newer than remote
    const toPush = [];
    for (const lr of remainingLocal) {
      const rr = remoteBySync.get(lr.sync_id);
      if (!rr || parseTs(lr.updated_at) > parseTs(rr.updated_at)) {
        toPush.push(stripLocalId(lr));
      }
    }

    if (toPush.length > 0) {
      await supabaseFetch(baseUrl, anonKey, `${tbl}?on_conflict=sync_id`, {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(toPush)
      });
      toPush.forEach((r) => knownSet.add(r.sync_id));
      pushed += toPush.length;
    }

    // 3. PULL: remote rows that are new or newer than local
    const localBySync = new Map();
    remainingLocal.forEach((lr) => {
      if (lr.sync_id) localBySync.set(lr.sync_id, lr);
    });

    for (const rr of remoteRows) {
      if (!rr.sync_id) continue;
      knownSet.add(rr.sync_id);
      const lr = localBySync.get(rr.sync_id);
      if (!lr) {
        const toInsert = { ...rr };
        const existingById = rr.id ? await getOne(tbl, rr.id) : null;
        if (existingById) delete toInsert.id;
        await putOne(tbl, toInsert);
        pulled++;
      } else if (parseTs(rr.updated_at) > parseTs(lr.updated_at)) {
        const merged = { ...rr, id: lr.id };
        await putOne(tbl, merged);
        pulled++;
      }
    }

    knownMap[tbl] = Array.from(knownSet);
    return { pushed, pulled, deleted };
  }

  async function syncUsersOnly() {
    if (!navigator.onLine) return;
    const settings = (await getOne('backup_settings', 1)) || {};
    const baseUrl = cleanBaseUrl(settings.supabase_url);
    const anonKey = String(settings.supabase_anon_key || '').trim();
    if (!baseUrl.startsWith('https://') || !anonKey) return;
    try {
      const knownMap = loadKnownMap();
      await syncTable('users', baseUrl, anonKey, knownMap);
      saveKnownMap(knownMap);
    } catch (_) {}
  }

  async function twoWaySync(reason = 'manual') {
    const settings = (await getOne('backup_settings', 1)) || {};
    const ts = ghanaNowStr();
    const baseUrl = cleanBaseUrl(settings.supabase_url);
    const anonKey = String(settings.supabase_anon_key || '').trim();

    if (!navigator.onLine) {
      const msg = 'You are offline. Connect to the internet to sync.';
      settings.last_online_status = `Offline (${ts})`;
      await putOne('backup_settings', settings);
      await addOne('backup_logs', { backup_type: `sync (${reason})`, status: 'error', details: msg, created_at: ts });
      return { ok: false, error: msg };
    }

    if (!baseUrl.startsWith('https://') || !anonKey) {
      const msg = 'Cloud sync is not configured.';
      settings.last_online_status = 'Needs setup';
      await putOne('backup_settings', settings);
      return { ok: false, error: msg };
    }

    try {
      const knownMap = loadKnownMap();
      let pushedCount = 0;
      let pulledCount = 0;
      let deletedCount = 0;

      for (const tbl of SYNC_TABLES) {
        const res = await syncTable(tbl, baseUrl, anonKey, knownMap);
        pushedCount += res.pushed;
        pulledCount += res.pulled;
        deletedCount += res.deleted;
      }

      saveKnownMap(knownMap);

      const msg = (pushedCount === 0 && pulledCount === 0 && deletedCount === 0)
        ? 'Everything is up to date! Your shop data is safely backed up.'
        : `Sync complete! Sent ${pushedCount}, received ${pulledCount}, removed ${deletedCount} item(s).`;
      settings.last_online_backup = ts;
      settings.last_online_status = msg;
      await putOne('backup_settings', settings);
      await addOne('backup_logs', { backup_type: `sync (${reason})`, status: 'success', details: msg, created_at: ts });
      return { ok: true, message: msg, pushedCount, pulledCount, deletedCount };
    } catch (e) {
      const err = e.message || 'Sync failed.';
      settings.last_online_status = `Failed (${ts}): ${err}`;
      await putOne('backup_settings', settings);
      await addOne('backup_logs', { backup_type: `sync (${reason})`, status: 'error', details: err, created_at: ts });
      return { ok: false, error: err };
    }
  }

  window.BagShopSync = { twoWaySync, syncUsersOnly };
})();
