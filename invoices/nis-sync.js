/* Nayash Invoice Studio — live sync.
   Gives the app the same claude.use("db" | "user") interface it has inside Claude, backed by Supabase
   (table public.nis_docs, one shared company book). Every change is kept on the device first, so the
   app works with no internet; queued changes go up as soon as it is back online. */
(function () {
  const CFG = window.NIS_CFG || {};
  const K = { cache: "nis-cache-v1", pend: "nis-pending-v1", who: "nis-who-v1" };
  // The app moved to billing.nayash.in. The old github.io address forwards there (links, client links and site passes included),
  // but only once nothing saved on this device is still waiting to sync, so no entry is left behind.
  const FWD = /\.github\.io$/.test(location.hostname) ? "https://billing.nayash.in/" : "";
  const fwdNow = () => { let n = 0; try { n = Object.keys(JSON.parse(localStorage.getItem(K.pend) || "{}")).length; } catch {} if (FWD && !n) { location.replace(FWD + location.search + location.hash); return true; } return false; };
  if (fwdNow()) { window.claude = { use: () => new Promise(() => {}) }; return; }
  const rd = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const wr = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  let sb = null;
  try { sb = supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: "nis-auth" } }); } catch (e) { console.error(e); }

  let cache = rd(K.cache, {}), pending = rd(K.pend, {}), WHO = rd(K.who, null), loaded = false;
  const saveCache = () => wr(K.cache, cache), savePend = () => wr(K.pend, pending);

  /* ---------- status pill ---------- */
  let state = "local";
  function status(s) {
    state = s; const el = document.getElementById("nisSync"); if (!el) return;
    const n = Object.keys(pending).length;
    const t = { live: "Synced", syncing: "Syncing…", offline: n ? `Offline · ${n} to sync` : "Offline", local: "Connecting…" }[s] || s;
    el.dataset.s = s; el.querySelector("span").textContent = t;
  }

  /* ---------- Firestore-like interface over the cache ---------- */
  const subs = new Set();
  const segs = (p) => p.split("/");
  const inColl = (p, c) => p.startsWith(c + "/") && segs(p).length === segs(c).length + 1;
  const mk = (p) => ({ id: segs(p).pop(), exists: cache[p] !== undefined, data: () => cache[p], metadata: { fromCache: !loaded } });
  const collSnap = (c) => { const docs = Object.keys(cache).filter((p) => inColl(p, c)).sort().map(mk); return { docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: { fromCache: !loaded } }; };
  const emit = (path) => { for (const s of subs) try { if (s.kind === "doc" ? s.key === path : inColl(path, s.key)) s.cb(s.kind === "doc" ? mk(path) : collSnap(s.key)); } catch (e) { console.error(e); } };
  const emitAll = () => { for (const s of subs) try { s.cb(s.kind === "doc" ? mk(s.key) : collSnap(s.key)); } catch (e) { console.error(e); } };

  let flushing = null;
  function flush() {
    if (flushing) return flushing;
    flushing = (async () => {
      if (!sb || !WHO || navigator.onLine === false) { status("offline"); return; }
      const tried = new Map();
      for (;;) { // keep going until the queue is empty: changes made while a sync runs go up in the same run
        const path = Object.keys(pending).find((k) => tried.get(k) !== pending[k]); if (path === undefined) break;
        const data = pending[path]; tried.set(path, data);
        const { error } = data === null
          ? await sb.from("nis_docs").delete().eq("path", path)
          : await sb.from("nis_docs").upsert({ path, data, updated_at: new Date().toISOString() });
        if (error) { status("offline"); console.warn(error); return; }
        if (pending[path] === data) { delete pending[path]; savePend(); }
      }
      status("live"); fwdNow();
    })().finally(() => { flushing = null; });
    return flushing;
  }
  function put(path, data) {
    if (data === null) delete cache[path]; else cache[path] = data;
    saveCache(); emit(path);
    pending[path] = data; savePend(); status(navigator.onLine === false ? "offline" : "syncing");
    flush();
    return Promise.resolve(); // kept on the device either way; the queue syncs it
  }
  const docRef = (path) => ({
    id: segs(path).pop(), path,
    get: async () => mk(path),
    set: (d) => put(path, JSON.parse(JSON.stringify(d))),
    update: (d) => put(path, Object.assign({}, cache[path] || {}, JSON.parse(JSON.stringify(d)))),
    delete: () => put(path, null),
    onSnapshot(cb) { const s = { kind: "doc", key: path, cb }; subs.add(s); setTimeout(() => subs.has(s) && cb(mk(path)), 0); return () => subs.delete(s); },
    collection: (c) => collRef(path + "/" + c),
  });
  const collRef = (c) => ({
    path: c,
    doc: (id) => docRef(c + "/" + (id || Date.now().toString(36) + Math.random().toString(36).slice(2, 8))),
    add: async (d) => { const r = docRef(c + "/" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)); await r.set(d); return r; },
    get: async () => collSnap(c),
    onSnapshot(cb) { const s = { kind: "coll", key: c, cb }; subs.add(s); setTimeout(() => subs.has(s) && cb(collSnap(c)), 0); return () => subs.delete(s); },
    where() { return this; }, orderBy() { return this; }, limit() { return this; },
  });
  const DB = { doc: docRef, collection: collRef };

  async function pull() {
    const rows = []; let from = 0;
    for (;;) { const { data, error } = await sb.from("nis_docs").select("path,data").range(from, from + 999); if (error) throw error; rows.push(...data); if (data.length < 1000) break; from += 1000; }
    const n = {}; rows.forEach((r) => (n[r.path] = r.data));
    for (const [p, d] of Object.entries(pending)) { if (d === null) delete n[p]; else n[p] = d; } // unsent changes from this device win
    cache = n; loaded = true; saveCache(); emitAll();
  }
  let live = null;
  function listen() {
    if (live || !sb) return;
    live = sb.channel("nis-live").on("postgres_changes", { event: "*", schema: "public", table: "nis_docs" }, (p) => {
      const path = (p.new && p.new.path) || (p.old && p.old.path); if (!path || path in pending) return;
      if (p.eventType === "DELETE") { if (!(path in cache)) return; delete cache[path]; } else cache[path] = p.new.data;
      saveCache(); emit(path);
    }).subscribe((s) => { if (s === "SUBSCRIBED") status(Object.keys(pending).length ? "syncing" : "live"); if (s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") { live = null; status("offline"); } });
  }
  async function sync() {
    if (!sb || !WHO) return;
    if (navigator.onLine === false) { status("offline"); return; }
    try { status("syncing"); await flush(); await pull(); listen(); status(Object.keys(pending).length ? "offline" : "live"); }
    catch (e) { console.warn(e); status("offline"); }
  }
  addEventListener("online", sync);
  addEventListener("offline", () => status("offline"));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });

  /* ---------- site pass: site staff log expenses, no sign-in, can't read the books ---------- */
  const STOK = new URLSearchParams(location.search).get("s");
  if (STOK) {
    const call = async (fn, args) => { if (!sb || navigator.onLine === false) throw new Error("offline"); const { data, error } = await sb.rpc(fn, { t: STOK, ...args }); if (error) throw error; return data; };
    window.NIS_SITE = { token: STOK, book: () => call("nis_site_book", {}), add: (a) => call("nis_site_add", a) };
    window.NIS_SYNC = true;
    const EMPTY = { doc: (p) => ({ id: segs(p).pop(), get: async () => ({ exists: false, data: () => undefined }), set: async () => {}, delete: async () => {}, onSnapshot: () => () => {} }), collection: (c) => ({ doc: (id) => EMPTY.doc(c + "/" + id), get: async () => ({ docs: [], size: 0, empty: true }), onSnapshot: () => () => {}, add: async () => {} }) };
    window.claude = { use: async (n) => (n === "db" ? EMPTY : n === "user" ? { id: async () => "nayash" } : null) };
    return;
  }

  /* ---------- client view: a private link, read-only, no sign-in ---------- */
  const TOKEN = new URLSearchParams(location.search).get("c");
  if (TOKEN) {
    const CK = "nis-client-" + TOKEN.slice(0, 12);
    cache = rd(CK, {}); loaded = false;
    const RO = { ...DB };
    const ro = () => Promise.reject({ code: "readonly" });
    const wrapDoc = (r) => ({ ...r, set: ro, update: ro, delete: ro });
    RO.doc = (p) => wrapDoc(docRef(p));
    RO.collection = (c) => { const r = collRef(c); return { ...r, doc: (id) => wrapDoc(r.doc(id)), add: ro }; };
    async function load() {
      if (!sb || navigator.onLine === false) { status("offline"); return; }
      try {
        const { data, error } = await sb.rpc("nis_client_book", { t: TOKEN }); if (error) throw error;
        const n = {}; (data || []).forEach((r) => (n[r.path] = r.data));
        cache = n; loaded = true; wr(CK, n); emitAll(); status("live");
        window.NIS_CLIENT.ok = !!Object.keys(n).length; window.NIS_CLIENT.cid = (Object.keys(n).find((k) => k.includes("/lists/contracts/")) || "").split("/").pop(); window.NIS_CLIENT.onload?.();
        sb.rpc("nis_client_seen", { t: TOKEN }).then(() => {}, () => {});
      } catch (e) { console.warn(e); status("offline"); }
    }
    window.NIS_CLIENT = { token: TOKEN, ok: null, tell: async (a) => { if (!sb || navigator.onLine === false) throw new Error("offline"); const { data, error } = await sb.rpc("nis_client_paid", { t: TOKEN, ...a }); if (error) throw error; return data; } };
    window.NIS_SYNC = true;
    window.claude = { use: async (n) => (n === "db" ? RO : n === "user" ? { id: async () => "nayash" } : null) };
    addEventListener("online", load);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
    (document.readyState === "loading" ? new Promise((r) => document.addEventListener("DOMContentLoaded", r, { once: true })) : Promise.resolve()).then(load);
    return;
  }

  /* ---------- sign-in ---------- */
  const USER = { id: async () => (WHO ? "nayash" : null), me: async () => WHO, can: async () => !!WHO, canEdit: async () => !!WHO };
  let ok; const ready = new Promise((r) => (ok = r));
  async function finish(user) {
    try {
      const { data, error } = await sb.rpc("nis_allowed");
      if (!error && data !== true) { await sb.auth.signOut(); gate(`${user.email} isn't on the Nayash invoice team yet.`); return; }
    } catch {}
    if (WHO && WHO.id !== user.id) { cache = {}; pending = {}; saveCache(); savePend(); }
    WHO = { id: user.id, email: user.email || "" }; wr(K.who, WHO);
    document.getElementById("nisGate")?.remove(); ok(true); sync();
  }
  function gate(msg) {
    let g = document.getElementById("nisGate");
    if (!g) {
      g = document.createElement("div"); g.id = "nisGate";
      g.innerHTML = `<div class="ng-card">
        <div class="ng-band"><img class="ng-logo" src="${(window.IMG && IMG.logo) || ""}" alt="Nayash Group"><img class="ng-nayo" src="${(window.IMG && IMG.wave) || ""}" alt=""></div>
        <form class="ng-form" autocomplete="on">
          <div class="ng-kick">Invoice studio</div>
          <h1>Your billing desk,<br>on every device.</h1>
          <p class="ng-sub">Sign in once. Invoices you save here show up on your laptop and phone within seconds, and it keeps working with no signal.</p>
          <label>Email<input id="ngEmail" type="email" autocomplete="username" required></label>
          <label>Password<input id="ngPw" type="password" autocomplete="current-password" required></label>
          <button id="ngGo" type="submit">Open the studio</button>
          <div class="ng-err" id="ngErr" role="alert"></div>
          <div class="ng-foot">Same login as your Trip Passport app.</div>
        </form></div>`;
      document.body.appendChild(g);
      g.querySelector("form").onsubmit = async (e) => {
        e.preventDefault();
        const email = g.querySelector("#ngEmail").value.trim(), pw = g.querySelector("#ngPw").value, b = g.querySelector("#ngGo"), er = g.querySelector("#ngErr");
        b.disabled = true; er.textContent = "";
        try { const { data, error } = await sb.auth.signInWithPassword({ email, password: pw }); if (error) throw error; await finish(data.user); }
        catch (err) { er.textContent = navigator.onLine === false ? "You're offline. Connect once to sign in; after that it works offline." : /invalid/i.test(err?.message || "") ? "That email and password don't match." : err?.message || "Couldn't sign in."; }
        finally { b.disabled = false; }
      };
    }
    g.querySelector("#ngErr").textContent = msg || "";
  }
  (async function boot() {
    if (document.readyState === "loading") await new Promise((r) => document.addEventListener("DOMContentLoaded", r, { once: true }));
    const pill = document.createElement("div"); pill.id = "nisSync"; pill.innerHTML = "<i></i><span></span>";
    pill.title = "Sync status"; pill.onclick = () => sync();
    (document.querySelector(".brand") || document.body).appendChild(pill); status(state);
    if (!sb) { gate("Couldn't load the sync service. Check your connection and reload."); return; }
    try { const { data } = await sb.auth.getSession(); if (data?.session?.user) { if (navigator.onLine === false) { WHO = WHO || { id: data.session.user.id, email: data.session.user.email }; document.getElementById("nisGate")?.remove(); ok(true); status("offline"); return; } await finish(data.session.user); return; } } catch {}
    if (WHO && navigator.onLine === false) { ok(true); status("offline"); return; }
    gate();
  })();

  window.NIS_SYNC = true;
  window.NIS_WHO = () => WHO;
  window.NIS_SIGN_OUT = async () => { try { await sb.auth.signOut(); } catch {} [K.cache, K.pend, K.who, "ng.book", "ng.clients", "ng.contracts", "ng.co", "ng.draft"].forEach((k) => { try { localStorage.removeItem(k); } catch {} }); location.reload(); };
  window.NIS_PENDING = () => Object.keys(pending).length;
  window.NIS_LINKS = {
    get: async (cid) => { const { data, error } = await sb.from("nis_client_links").select("token,active,created_at,last_opened_at").eq("contract_id", cid).eq("active", true).order("created_at", { ascending: false }).limit(1); if (error) throw error; return data[0] || null; },
    make: async (cid) => { const a = new Uint8Array(18); crypto.getRandomValues(a); const token = btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_"); const { error } = await sb.from("nis_client_links").insert({ token, contract_id: cid }); if (error) throw error; return { token, active: true }; },
    off: async (token) => { const { error } = await sb.from("nis_client_links").update({ active: false }).eq("token", token); if (error) throw error; },
    url: (token) => location.origin + location.pathname + "?c=" + token,
  };
  const tok = () => { const a = new Uint8Array(18); crypto.getRandomValues(a); return btoa(String.fromCharCode(...a)).replace(/\+/g, "-").replace(/\//g, "_"); };
  window.NIS_SITES = {
    list: async () => { const { data, error } = await sb.from("nis_site_links").select("token,name,phone,contract_ids,active,created_at,last_used_at").eq("active", true).order("created_at"); if (error) throw error; return data; },
    make: async (name, phone, ids) => { const token = tok(); const { error } = await sb.from("nis_site_links").insert({ token, name, phone, contract_ids: ids }); if (error) throw error; return token; },
    off: async (token) => { const { error } = await sb.from("nis_site_links").update({ active: false }).eq("token", token); if (error) throw error; },
    url: (token) => location.origin + location.pathname + "?s=" + token,
  };
  const photoMemo = {};
  window.NIS_PHOTO = async (id) => { if (!id) return null; if (photoMemo[id]) return photoMemo[id]; const { data, error } = await sb.from("nis_photos").select("data").eq("id", id).maybeSingle(); if (error) throw error; return (photoMemo[id] = data?.data || null); };
  window.claude = { use: async (n) => { if (n === "db") { await ready; return DB; } if (n === "user") { await ready; return USER; } return null; } };
})();
