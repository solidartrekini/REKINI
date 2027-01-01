// Rēķinu rīka serveris: Cloudflare Worker (statiskie faili + /api) ar D1 (binding DB).
// Piekļuve ar slepenu atslēgu (vide: APP_TOKEN), ko lietotne sūta kā "Authorization: Bearer ...".
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const COLL = new Set(["clients", "invoices", "config"]);

async function eq(a, b) {
  const h = async s => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const [x, y] = [await h(String(a).trim()), await h(String(b).trim())];
  let d = 0; for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

async function api(request, env0, parts) {
  const pick = n => { if (env0[n] != null) return env0[n]; const k = Object.keys(env0).find(x => x.toLowerCase() === n.toLowerCase()); return k ? env0[k] : undefined; };
  const env = { ...env0, APP_TOKEN: pick("APP_TOKEN"), DB: pick("DB"), RECEIPTS_TOKEN: pick("RECEIPTS_TOKEN"), ACCOUNTANT_TOKEN: pick("ACCOUNTANT_TOKEN") };
  const m = request.method;
  if (parts[0] === "ping") return J({ ok: true, configured: !!(env.DB && env.APP_TOKEN), db: !!env.DB, token: !!env.APP_TOKEN, receiptsLocked: !!env.RECEIPTS_TOKEN, accountant: !!env.ACCOUNTANT_TOKEN });
  if (!env.DB) return J({ error: "D1 datubāze nav piesaistīta (binding DB)" }, 500);
  if (parts[0] === "receipts") return receipts(request, env, parts);
  if (parts[0] === "home") return receipts(request, env, parts, { r: "home_receipts", i: "home_imgs" }, true);
  if (parts[0] === "acc") return accountant(request, env, parts);
  if (parts[0] === "odo") return odo(request, env, parts);
  if (parts[0] === "panel") return panel(request, env, parts);
  if (!env.APP_TOKEN) return J({ error: "Nav iestatīts APP_TOKEN" }, 500);
  const tok = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!tok || !(await eq(tok, env.APP_TOKEN))) return J({ error: "Nepareiza atslēga" }, 401);

  await env.DB.exec("CREATE TABLE IF NOT EXISTS docs (coll TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (coll, id))");

  if (parts[0] === "data" && m === "GET") {
    const { results } = await env.DB.prepare("SELECT coll, id, data FROM docs").all();
    const out = { settings: null, clients: [], invoices: [] };
    for (const r of results) {
      const o = JSON.parse(r.data);
      if (r.coll === "config" && r.id === "settings") out.settings = o;
      else if (r.coll === "clients" || r.coll === "invoices") out[r.coll].push({ ...o, id: r.id });
    }
    return J(out);
  }
  if (parts[0] === "doc" && parts.length === 3 && COLL.has(parts[1])) {
    const [, coll, id] = parts;
    if (m === "PUT") {
      const body = await request.text();
      if (body.length > 2_000_000) return J({ error: "Par lielu" }, 413);
      try { JSON.parse(body); } catch (e) { return J({ error: "Nederīgs JSON" }, 400); }
      await env.DB.prepare("INSERT INTO docs (coll, id, data) VALUES (?1, ?2, ?3) ON CONFLICT(coll, id) DO UPDATE SET data = ?3").bind(coll, id, body).run();
      return J({ ok: true });
    }
    if (m === "DELETE") { await env.DB.prepare("DELETE FROM docs WHERE coll = ?1 AND id = ?2").bind(coll, id).run(); return J({ ok: true }); }
  }
  return J({ error: "Nav atrasts" }, 404);
}

// ---- Čeki ----
// Pievienot var jebkurš (vai ar RECEIPTS_TOKEN, ja iestatīts), bet tikai svaigus čekus (6 h pēc izveides).
// Saraksts, bildes, dzēšana: tikai ar APP_TOKEN (rēķinu rīks).
const B64 = /^[A-Za-z0-9+/=]+$/;
const FRESH_MS = 6 * 3600 * 1000;
const receiptTables = new Set();
async function receipts(request, env, parts, T = { r: "receipts", i: "receipt_imgs" }, adminOnly = false) {
  const TR = T.r, TI = T.i;
  const m = request.method;
  const tok = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const admin = !!(tok && env.APP_TOKEN && (await eq(tok, env.APP_TOKEN)));
  const acc = !admin && !!(tok && env.ACCOUNTANT_TOKEN && (await eq(tok, env.ACCOUNTANT_TOKEN)));
  const uploader = acc || admin || !env.RECEIPTS_TOKEN || !!(tok && (await eq(tok, env.RECEIPTS_TOKEN)));
  if (!uploader || (adminOnly && !admin)) return J({ error: "Nepareiza atslēga" }, 401);
  if (!receiptTables.has(TR)) {
    await env.DB.exec("CREATE TABLE IF NOT EXISTS " + TR + " (id TEXT PRIMARY KEY, data TEXT NOT NULL)");
    await env.DB.exec("CREATE TABLE IF NOT EXISTS " + TI + " (id TEXT PRIMARY KEY, data TEXT NOT NULL)");
    receiptTables.add(TR);
  }
  const needAdmin = () => J({ error: "Šī darbība ir pieejama tikai rēķinu rīkā" }, 401);
  if (acc && m !== "GET") return needAdmin();
  if (parts.length === 1 && m === "GET") {
    if (!admin && !acc) return needAdmin();
    const { results } = await env.DB.prepare("SELECT id, data FROM " + TR + "").all();
    return J(results.map(r => ({ ...JSON.parse(r.data), id: r.id })));
  }
  if (parts[1] === "dup" && parts.length === 2 && m === "GET") {
    // vai tāds fails (hash) vai tāds pats čeks (veikals+datums+summa) jau ir; atbild tikai ar jā/nē
    const u = new URL(request.url), h = u.searchParams.get("hash") || "", k = u.searchParams.get("key") || "", ex = u.searchParams.get("exclude") || "";
    const has = async pat => !!(await env.DB.prepare("SELECT id FROM " + TR + " WHERE data LIKE ?1 AND id != ?2 LIMIT 1").bind(pat, ex).first());
    return J({
      hash: /^[0-9a-f]{64}$/.test(h) ? await has('%"' + h + '"%') : false,
      key: /^[a-z0-9|.-]{6,120}$/.test(k) ? await has('%"dupKey":"' + k + '"%') : false
    });
  }
  const id = parts[1];
  if (!id || !/^[\w-]{6,64}$/.test(id)) return J({ error: "Nederīgs id" }, 400);
  const fresh = async rid => {
    const row = await env.DB.prepare("SELECT data FROM " + TR + " WHERE id = ?1").bind(rid).first();
    if (!row) return { exists: false, ok: true, data: null };
    let d = {}; try { d = JSON.parse(row.data); } catch (e) {}
    return { exists: true, ok: Date.now() - (Number(d.createdAt) || 0) < FRESH_MS, data: d };
  };
  if (parts.length === 2 && m === "PUT") {
    const body = await request.text();
    if (body.length > 150_000) return J({ error: "Par lielu" }, 413);
    try { JSON.parse(body); } catch (e) { return J({ error: "Nederīgs JSON" }, 400); }
    if (!admin) { const f = await fresh(id); if (!f.ok) return J({ error: "Čeku vairs nevar labot no šejienes. Atver to rēķinu rīkā." }, 403); }
    await env.DB.prepare("INSERT INTO " + TR + " (id, data) VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET data = ?2").bind(id, body).run();
    return J({ ok: true });
  }
  if (parts.length === 2 && m === "DELETE") {
    if (!admin) return needAdmin();
    const row = await env.DB.prepare("SELECT data FROM " + TR + " WHERE id = ?1").bind(id).first();
    const ids = new Set([id]);
    try { const d0 = JSON.parse(row.data); for (const pg of [...(d0.pages || []), ...(d0.files || [])]) if (pg && /^[\w-]{6,64}$/.test(pg.id)) ids.add(pg.id); } catch (e) {}
    await env.DB.prepare("DELETE FROM " + TR + " WHERE id = ?1").bind(id).run();
    for (const i of ids) await env.DB.prepare("DELETE FROM " + TI + " WHERE id = ?1").bind(i).run();
    return J({ ok: true });
  }
  if (parts.length === 3 && parts[2] === "img") {
    if (m === "PUT") {
      const b64 = (await request.text()).trim();
      if (!b64 || b64.length > 1_900_000 || !B64.test(b64)) return J({ error: "Nederīga vai pārāk liela bilde" }, 413);
      if (!admin) {
        // bildi drīkst pievienot tikai svaigam čekam, kura bilžu sarakstā šis id jau ir
        const cands = [id]; const f0 = await fresh(id); let ok = f0.exists && f0.ok;
        if (!ok) { const rid = new URL(request.url).searchParams.get("r"); if (rid && /^[\w-]{6,64}$/.test(rid)) { const f = await fresh(rid); ok = f.exists && f.ok && [...(f.data.pages || []), ...(f.data.files || [])].some(pg => pg.id === id); } }
        if (!ok) return J({ error: "Bildi var pievienot tikai svaigi saglabātam čekam" }, 403);
      }
      await env.DB.prepare("INSERT INTO " + TI + " (id, data) VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET data = ?2").bind(id, b64).run();
      return J({ ok: true });
    }
    if (!admin && !(acc && m === "GET")) return needAdmin();
    if (m === "DELETE") { await env.DB.prepare("DELETE FROM " + TI + " WHERE id = ?1").bind(id).run(); return J({ ok: true }); }
    if (m === "GET") {
      const r = await env.DB.prepare("SELECT data FROM " + TI + " WHERE id = ?1").bind(id).first();
      if (!r) return J({ error: "Nav atrasts" }, 404);
      const bin = atob(r.data), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return new Response(u8, { headers: { "Content-Type": r.data.startsWith("JVBER") ? "application/pdf" : "image/jpeg", "Cache-Control": "private, max-age=3600" } });
    }
  }
  return J({ error: "Nav atrasts" }, 404);
}

// ---- Grāmatvedis: rēķinu PDF, bankas izraksti ----
// Rēķinu PDF augšupielādē tikai rēķinu rīks (APP_TOKEN). Grāmatvedis (ACCOUNTANT_TOKEN) drīkst lasīt rēķinus,
// čekus un augšupielādēt/labot bankas izrakstus.
let accTables = false;
async function accountant(request, env, parts) {
  const m = request.method;
  const tok = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const admin = !!(tok && env.APP_TOKEN && (await eq(tok, env.APP_TOKEN)));
  const acc = !admin && !!(tok && env.ACCOUNTANT_TOKEN && (await eq(tok, env.ACCOUNTANT_TOKEN)));
  if (!admin && !acc) return J({ error: "Nepareiza atslēga" }, 401);
  if (!accTables) {
    for (const t of ["inv_meta", "inv_pdf", "bank"]) await env.DB.exec("CREATE TABLE IF NOT EXISTS " + t + " (id TEXT PRIMARY KEY, data TEXT NOT NULL)");
    await env.DB.exec("CREATE TABLE IF NOT EXISTS bank_files (id TEXT PRIMARY KEY, data TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}')");
    accTables = true;
  }
  const sub = parts[1], id = parts[2];
  if (sub === "invoices" && parts.length === 2 && m === "GET") {
    const { results } = await env.DB.prepare("SELECT id, data FROM inv_meta").all();
    return J(results.map(r => ({ ...JSON.parse(r.data), id: r.id })));
  }
  if ((sub === "invoices" || sub === "bank" || sub === "bankfiles") && (!id || !/^[\w.-]{3,64}$/.test(id)) && parts.length > 2) return J({ error: "Nederīgs id" }, 400);
  if (sub === "invoices" && parts.length === 3) {
    if (m === "PUT") {
      if (!admin) return J({ error: "Tikai rēķinu rīks var pievienot rēķinus" }, 401);
      let b; try { b = JSON.parse(await request.text()); } catch (e) { return J({ error: "Nederīgs JSON" }, 400); }
      if (!b || typeof b.pdf !== "string" || !B64.test(b.pdf) || b.pdf.length > 3_000_000) return J({ error: "Nederīgs vai pārāk liels PDF" }, 413);
      await env.DB.prepare("INSERT INTO inv_pdf (id, data) VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET data = ?2").bind(id, b.pdf).run();
      await env.DB.prepare("INSERT INTO inv_meta (id, data) VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET data = ?2").bind(id, JSON.stringify(b.meta || {})).run();
      return J({ ok: true });
    }
    if (m === "DELETE") {
      if (!admin) return J({ error: "Tikai rēķinu rīks" }, 401);
      await env.DB.prepare("DELETE FROM inv_pdf WHERE id = ?1").bind(id).run();
      await env.DB.prepare("DELETE FROM inv_meta WHERE id = ?1").bind(id).run();
      return J({ ok: true });
    }
    if (m === "GET") {
      const r = await env.DB.prepare("SELECT data FROM inv_pdf WHERE id = ?1").bind(id).first();
      if (!r) return J({ error: "Nav atrasts" }, 404);
      const bin = atob(r.data), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return new Response(u8, { headers: { "Content-Type": "application/pdf", "Cache-Control": "private, max-age=600" } });
    }
  }
  if (sub === "bankfiles") {
    if (parts.length === 2 && m === "GET") {
      const { results } = await env.DB.prepare("SELECT id, meta FROM bank_files").all();
      return J(results.map(r => ({ ...JSON.parse(r.meta), id: r.id })));
    }
    if (parts.length === 3) {
      if (m === "PUT" && !admin) return J({ error: "Grāmatvedis nevar rediģēt" }, 403);
      if (m === "PUT") {
        let b; try { b = JSON.parse(await request.text()); } catch (e) { return J({ error: "Nederīgs JSON" }, 400); }
        if (!b || typeof b.file !== "string" || !B64.test(b.file) || b.file.length > 1_800_000) return J({ error: "Fails pārāk liels vai nederīgs" }, 413);
        await env.DB.prepare("INSERT INTO bank_files (id, data, meta) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO UPDATE SET data = ?2, meta = ?3").bind(id, b.file, JSON.stringify(b.meta || {})).run();
        return J({ ok: true });
      }
      if (m === "DELETE") {
        if (!admin) return J({ error: "Grāmatvedis nedrīkst dzēst" }, 403);
        await env.DB.prepare("DELETE FROM bank_files WHERE id = ?1").bind(id).run(); return J({ ok: true });
      }
      if (m === "GET") {
        const r = await env.DB.prepare("SELECT data FROM bank_files WHERE id = ?1").bind(id).first();
        if (!r) return J({ error: "Nav atrasts" }, 404);
        const bin = atob(r.data), u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        return new Response(u8, { headers: { "Content-Type": "application/octet-stream", "Cache-Control": "private, max-age=600" } });
      }
    }
  }
  if (sub === "bank") {
    if (parts.length === 2 && m === "GET") {
      const { results } = await env.DB.prepare("SELECT id, data FROM bank").all();
      return J(results.map(r => ({ id: r.id, ...JSON.parse(r.data) })));
    }
    if (parts.length === 3 && (/^\d{4}-\d{2}(_\d{1,2})?$/.test(id) || id === "konti")) {
      if ((m === "PUT" || m === "DELETE") && !admin) return J({ error: "Grāmatvedis nevar rediģēt" }, 403);
      if (m === "PUT") {
        const body = await request.text();
        if (body.length > 1_500_000) return J({ error: "Par lielu" }, 413);
        try { JSON.parse(body); } catch (e) { return J({ error: "Nederīgs JSON" }, 400); }
        await env.DB.prepare("INSERT INTO bank (id, data) VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET data = ?2").bind(id, body).run();
        return J({ ok: true });
      }
      if (m === "DELETE") { if (!admin) return J({ error: "Grāmatvedis nedrīkst dzēst" }, 403); await env.DB.prepare("DELETE FROM bank WHERE id = ?1").bind(id).run(); return J({ ok: true }); }
    }
  }
  return J({ error: "Nav atrasts" }, 404);
}

// ---- Odometrs: transportlīdzekļu odometra rādījumi + atgādinājumi (Web Push) ----
// Tabula odo: "cfg" (transportlīdzekļi, atgādinājumu iestatījumi), "r_<id>" (rādījums), "vapid" (push atslēgas), "s_<hash>" (abonements).
// Tabula odo_img: rādījuma foto (base64 JPEG). Visam vajag APP_TOKEN.
const ODO_DEFAULT = {
  vehicles: [
    { id: "auto", name: "Automašīna", plate: "", fuel: "diesel", remind: true },
    { id: "moto", name: "Motocikls", plate: "", fuel: "petrol", remind: true }
  ],
  freq: "monthEnd", hour: 9, lastSent: ""
};
let odoTables = false;
async function odoInit(db) {
  if (odoTables) return;
  await db.exec("CREATE TABLE IF NOT EXISTS odo (id TEXT PRIMARY KEY, data TEXT NOT NULL)");
  await db.exec("CREATE TABLE IF NOT EXISTS odo_img (id TEXT PRIMARY KEY, data TEXT NOT NULL)");
  odoTables = true;
}
const odoGet = async (db, id) => { const r = await db.prepare("SELECT data FROM odo WHERE id = ?1").bind(id).first(); return r ? JSON.parse(r.data) : null; };
const odoPut = (db, id, o) => db.prepare("INSERT INTO odo (id, data) VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET data = ?2").bind(id, JSON.stringify(o)).run();
const b64u = u8 => btoa(String.fromCharCode(...new Uint8Array(u8))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

async function vapidKeys(db) {
  let v = await odoGet(db, "vapid");
  if (!v) {
    const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    v = { jwk: await crypto.subtle.exportKey("jwk", kp.privateKey), pub: b64u(await crypto.subtle.exportKey("raw", kp.publicKey)) };
    await odoPut(db, "vapid", v);
  }
  return v;
}
// Push bez satura (paziņojuma tekstu parāda odometrs/sw.js), tāpēc nav vajadzīga satura šifrēšana.
async function sendPush(v, sub, sub0) {
  const aud = new URL(sub.endpoint).origin;
  const enc = o => b64u(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = enc({ typ: "JWT", alg: "ES256" }) + "." + enc({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: sub0 || "mailto:rekini@example.com" });
  const key = await crypto.subtle.importKey("jwk", v.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(unsigned));
  return fetch(sub.endpoint, { method: "POST", headers: { TTL: "86400", Urgency: "high", Authorization: "vapid t=" + unsigned + "." + b64u(sig) + ", k=" + v.pub } });
}
// Abonementi: scope "odo" (odometrs/sw.js; vecajiem nav scope) vai "panel" (sākumlapas sw.js).
const subScope = s => s.scope || "odo";
async function pushAll(db, scope = "odo") {
  const v = await vapidKeys(db);
  const all = (await db.prepare("SELECT id, data FROM odo WHERE id LIKE 's\\_%' ESCAPE '\\'").all()).results;
  const results = all.filter(r => subScope(JSON.parse(r.data)) === scope);
  let ok = 0, fail = 0;
  for (const r of results) {
    const s = JSON.parse(r.data);
    try {
      const res = await sendPush(v, s, s.origin);
      if (res.status === 404 || res.status === 410) { await db.prepare("DELETE FROM odo WHERE id = ?1").bind(r.id).run(); fail++; }
      else if (res.ok) ok++; else fail++;
    } catch (e) { fail++; }
  }
  return { ok, fail, total: results.length };
}
const rigaNow = (d = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Riga", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(d).map(x => [x.type, x.value]));
  return { date: p.year + "-" + p.month + "-" + p.day, hour: +p.hour };
};
// Pēdējais "termiņa" datums (YYYY-MM-DD) līdz šodienai ieskaitot, vai "" ja atgādinājumi izslēgti.
function odoDue(freq, today) {
  const d = new Date(today + "T00:00:00Z"), iso = x => x.toISOString().slice(0, 10);
  if (freq === "weekly") { d.setUTCDate(d.getUTCDate() - d.getUTCDay()); return iso(d); }           // svētdiena
  if (freq === "monthEnd") {
    const end = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
    return iso(end) === today ? today : iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 0)));
  }
  return "";
}
// Kuriem transportlīdzekļiem trūkst rādījuma kopš termiņa (rāda arī lapa).
function odoMissing(cfg, readings, today) {
  const due = odoDue(cfg.freq, today);
  if (!due) return { due, missing: [] };
  const daysSince = (Date.parse(today) - Date.parse(due)) / 864e5;
  if (daysSince > 6) return { due, missing: [] };
  return { due, missing: cfg.vehicles.filter(v => v.remind && !readings.some(r => r.v === v.id && r.date >= due)).map(v => v.id) };
}
async function odoReadings(db) {
  const { results } = await db.prepare("SELECT id, data FROM odo WHERE id LIKE 'r\\_%' ESCAPE '\\'").all();
  return results.map(r => JSON.parse(r.data));
}
async function odoCron(env0) {
  const db = env0.DB || env0[Object.keys(env0).find(k => k.toLowerCase() === "db")];
  if (!db) return;
  await odoInit(db);
  const cfg = { ...ODO_DEFAULT, ...(await odoGet(db, "cfg") || {}) };
  const now = rigaNow();
  if (now.hour !== (Number(cfg.hour) || 9) || cfg.lastSent === now.date) return;
  const { missing } = odoMissing(cfg, await odoReadings(db), now.date);
  if (!missing.length) return;
  await odoPut(db, "cfg", { ...cfg, lastSent: now.date });
  await pushAll(db);
}

async function odo(request, env, parts) {
  if (!env.APP_TOKEN) return J({ error: "Nav iestatīts APP_TOKEN" }, 500);
  const tok = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!tok || !(await eq(tok, env.APP_TOKEN))) return J({ error: "Nepareiza atslēga" }, 401);
  const db = env.DB, m = request.method, sub = parts[1], id = parts[2];
  await odoInit(db);
  const body = async (max = 200_000) => { const t = await request.text(); if (t.length > max) throw new Error("Par lielu"); return JSON.parse(t); };
  try {
    if (!sub && m === "GET") {
      const cfg = { ...ODO_DEFAULT, ...(await odoGet(db, "cfg") || {}) };
      const readings = await odoReadings(db);
      const v = await vapidKeys(db);
      const subs = (await db.prepare("SELECT COUNT(*) AS n FROM odo WHERE id LIKE 's\\_%' ESCAPE '\\'").first()).n;
      const today = rigaNow().date;
      return J({ cfg, readings, vapid: v.pub, subs, today, ...odoMissing(cfg, readings, today) });
    }
    if (sub === "cfg" && m === "PUT") {
      const b = await body();
      if (!b || !Array.isArray(b.vehicles) || !b.vehicles.length) return J({ error: "Nav transportlīdzekļu" }, 400);
      const old = await odoGet(db, "cfg") || {};
      const cfg = {
        vehicles: b.vehicles.slice(0, 10).map(v => ({ id: String(v.id).replace(/[^\w-]/g, "").slice(0, 20) || "v" + Date.now(), name: String(v.name || "").slice(0, 60), plate: String(v.plate || "").slice(0, 20), fuel: v.fuel === "petrol" ? "petrol" : v.fuel === "diesel" ? "diesel" : "other", remind: !!v.remind })),
        freq: ["monthEnd", "weekly", "off"].includes(b.freq) ? b.freq : "monthEnd",
        hour: Math.min(22, Math.max(6, parseInt(b.hour) || 9)),
        lastSent: old.lastSent || ""
      };
      await odoPut(db, "cfg", cfg);
      return J({ ok: true, cfg });
    }
    if (sub === "r" && id && /^[\w-]{6,64}$/.test(id)) {
      if (m === "PUT") {
        const b = await body();
        const km = Number(b.km);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || "") || !Number.isFinite(km) || km < 0 || km > 9_999_999 || !b.v) return J({ error: "Nepilnīgs ieraksts" }, 400);
        const old = await odoGet(db, "r_" + id);
        const r = { id, v: String(b.v).slice(0, 20), date: b.date, km: Math.round(km), note: String(b.note || "").slice(0, 300), photo: !!b.photo, createdAt: old ? old.createdAt : Date.now() };
        if (old) r.editedAt = Date.now();
        await odoPut(db, "r_" + id, r);
        return J({ ok: true, r });
      }
      if (m === "DELETE") {
        await db.prepare("DELETE FROM odo WHERE id = ?1").bind("r_" + id).run();
        await db.prepare("DELETE FROM odo_img WHERE id = ?1").bind(id).run();
        return J({ ok: true });
      }
    }
    if (sub === "img" && id && /^[\w-]{6,64}$/.test(id)) {
      if (m === "PUT") {
        const b64 = (await request.text()).trim();
        if (!b64 || b64.length > 1_900_000 || !B64.test(b64)) return J({ error: "Nederīga vai pārāk liela bilde" }, 413);
        await db.prepare("INSERT INTO odo_img (id, data) VALUES (?1, ?2) ON CONFLICT(id) DO UPDATE SET data = ?2").bind(id, b64).run();
        return J({ ok: true });
      }
      if (m === "GET") {
        const r = await db.prepare("SELECT data FROM odo_img WHERE id = ?1").bind(id).first();
        if (!r) return J({ error: "Nav atrasts" }, 404);
        const bin = atob(r.data), u8 = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
        return new Response(u8, { headers: { "Content-Type": "image/jpeg", "Cache-Control": "private, max-age=3600" } });
      }
      if (m === "DELETE") { await db.prepare("DELETE FROM odo_img WHERE id = ?1").bind(id).run(); return J({ ok: true }); }
    }
    if (sub === "sub" && m === "POST") {
      const b = await body(5000);
      if (!b || typeof b.endpoint !== "string" || !/^https:\/\//.test(b.endpoint)) return J({ error: "Nederīgs abonements" }, 400);
      const h = b64u(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(b.endpoint))).slice(0, 32);
      await odoPut(db, "s_" + h, { endpoint: b.endpoint, origin: new URL(request.url).origin, device: String(b.device || "").slice(0, 80), at: Date.now(), scope: "odo" });
      return J({ ok: true });
    }
    if (sub === "sub" && m === "DELETE") {
      const b = await body(5000);
      const h = b64u(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(b.endpoint || "")))).slice(0, 32);
      await db.prepare("DELETE FROM odo WHERE id = ?1").bind("s_" + h).run();
      return J({ ok: true });
    }
    if (sub === "test" && m === "POST") return J({ ok: true, ...(await pushAll(db)) });
  } catch (e) { return J({ error: String(e.message || e) }, 400); }
  return J({ error: "Nav atrasts" }, 404);
}

// ---- Grāmatvedības panelis: uzdevumi, termiņi, savi atgādinājumi un paziņojumi (Web Push) ----
// Glabājas tabulā odo: "panel" ({hour, lastSent, custom, done}) un "notice" (pēdējā paziņojuma teksts, ko nolasa sw.js).
// Termiņi (pārbaudīti 2027-01-01 pēc VID materiāliem): UIN deklarācija par gada pēdējo mēnesi līdz 20. janvārim
// (jāiesniedz arī tad, ja nodokļa nav); gada pārskats (mikro/mazai sabiedrībai) ne vēlāk kā 5 mēnešus pēc gada beigām (31. maijs).
// Ja termiņš iekrīt sestdienā vai svētdienā, tas pārceļas uz pirmdienu (svētku dienas netiek ņemtas vērā).
const PANEL_DEFAULT = { hour: 9, lastSent: "", custom: [], done: {} };
const MONTHS_LV = ["janvāra", "februāra", "marta", "aprīļa", "maija", "jūnija", "jūlija", "augusta", "septembra", "oktobra", "novembra", "decembra"];
const isoD = d => d.toISOString().slice(0, 10);
const addDays = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return isoD(d); };
const daysTo = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
const workday = iso => { const d = new Date(iso + "T00:00:00Z"); while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1); return isoD(d); };
const panelCfg = async db => ({ ...PANEL_DEFAULT, ...(await odoGet(db, "panel") || {}) });

// Sava atgādinājuma k-tā reize (mēneša diena tiek pieskaņota īsākiem mēnešiem).
function occAt(start, repeat, k) {
  const y = +start.slice(0, 4), m = +start.slice(5, 7) - 1, d = +start.slice(8, 10);
  const mm = repeat === "monthly" ? m + k : repeat === "yearly" ? m + 12 * k : m;
  return isoD(new Date(Date.UTC(y, mm, Math.min(d, new Date(Date.UTC(y, mm + 1, 0)).getUTCDate()))));
}
function customOcc(c, today, done) {
  // Pirmā neizdarītā reize, kas nav vecāka par 30 dienām; ja visas izdarītas, nākamā.
  const until = addDays(today, 400);
  for (let k = 0; k < 2000; k++) {
    const occ = occAt(c.date, c.repeat, k);
    if (occ > until) break;
    if (daysTo(occ, today) <= 30 && !done["c_" + c.id + "_" + occ]) return occ;
    if (c.repeat !== "monthly" && c.repeat !== "yearly") break;
  }
  return "";
}

async function panelTasks(db, today, P) {
  const done = P.done || {}, tasks = [];
  const Y = +today.slice(0, 4), day = +today.slice(8, 10);
  const prev = new Date(Date.UTC(Y, +today.slice(5, 7) - 2, 1)), prevYM = isoD(prev).slice(0, 7), prevName = MONTHS_LV[prev.getUTCMonth()];

  // 1. Odometrs (atzīmējas pats, kad ir rādījums)
  const ocfg = { ...ODO_DEFAULT, ...(await odoGet(db, "cfg") || {}) };
  const om = odoMissing(ocfg, await odoReadings(db), today);
  for (const vid of om.missing) {
    const v = ocfg.vehicles.find(x => x.id === vid) || {};
    tasks.push({ key: "odo-" + vid, kind: "odo", title: "Nofotografē odometru: " + (v.name || vid), detail: "Rādījums degvielas uzskaitei. Atver Odometru, nofotografē odometru un ieraksti kilometrus.", due: om.due, link: "odometrs/", linkText: "📷 Atvērt Odometru", auto: true, tick: false, notify: true });
  }

  // 2. Nodokļu un pārskatu termiņi
  const dl = (key, title, detail, due, from, link, linkText, notifyDays) => {
    if (done[key] || today < from) return;
    const left = daysTo(today, due);
    if (left < -60) return;
    tasks.push({ key, kind: "deadline", title, detail, due, link, linkText, auto: false, tick: true, notify: left < 0 || notifyDays.includes(left) });
  };
  dl("uin12-" + (Y - 1), "Iesniedz UIN deklarāciju par " + (Y - 1) + ". gada decembri",
    "VID EDS: Uzņēmumu ienākuma nodokļa deklarācija par gada pēdējo mēnesi. Jāiesniedz arī tad, ja dividendes nav maksātas un nodoklis ir 0. Ja nav skaidrs, ko ierakstīt, pajautā grāmatvedei.",
    workday(Y + "-01-20"), Y + "-01-01", "https://eds.vid.gov.lv/", "Atvērt VID EDS", [14, 7, 3, 2, 1, 0]);
  dl("gp-" + (Y - 1), "Iesniedz " + (Y - 1) + ". gada pārskatu VID",
    "Grāmatvede sagatavo gada pārskatu, dalībnieku sapulce to apstiprina, un tu to iesniedz VID EDS (ne vēlāk kā mēnesi pēc apstiprināšanas). Sāc laikus: pajautā grāmatvedei, kad pārskats būs gatavs.",
    workday(Y + "-05-31"), Y + "-04-01", "https://eds.vid.gov.lv/", "Atvērt VID EDS", [60, 30, 14, 7, 3, 2, 1, 0]);

  // 3. Iepriekšējā mēneša bankas izraksts (atzīmējas pats, kad augšupielādēts Konta pārskatā)
  let hasBank = false;
  try { hasBank = !!(await db.prepare("SELECT 1 AS x FROM bank WHERE id = ?1").bind(prevYM).first()); } catch (e) {}
  if (!hasBank && !done["bank-" + prevYM])
    tasks.push({ key: "bank-" + prevYM, kind: "bank", title: "Augšupielādē " + prevName + " bankas izrakstu", detail: "Internetbankā lejupielādē konta izrakstu par iepriekšējo mēnesi (CSV vai XML) un augšupielādē to Konta pārskatā. Tur redzēsi, kuriem maksājumiem vēl trūkst čeka.", due: isoD(new Date(Date.UTC(Y, +today.slice(5, 7) - 1, 10))), link: "rekinu-riks.html?tab=bank", linkText: "🏦 Atvērt Konta pārskatu", auto: true, tick: true, notify: day === 5 || day === 10 || day === 15 });

  // 4. Čeku pārbaude (pirmās 10 mēneša dienas)
  if (day <= 10 && !done["ceki-" + prevYM])
    tasks.push({ key: "ceki-" + prevYM, kind: "receipts", title: "Pārbaudi, vai visi " + prevName + " čeki ir saglabāti", detail: "Degviela, materiāli, instrumenti, pakalpojumi: katram uzņēmuma pirkumam vajag čeku vai rēķinu. Trūkstošos nofotografē un pievieno.", due: isoD(new Date(Date.UTC(Y, +today.slice(5, 7) - 1, 10))), link: "cekus.html", linkText: "📷 Pievienot čeku", auto: false, tick: true, notify: day === 3 });

  // 5. Kavēti rēķini (tikai sarakstā, bez paziņojuma)
  try {
    const { results } = await db.prepare("SELECT data FROM docs WHERE coll = 'invoices'").all();
    const late = results.map(r => JSON.parse(r.data)).filter(i => i.status === "issued" && i.due && i.due < today);
    if (late.length) tasks.push({ key: "inv-late", kind: "invoices", title: late.length === 1 ? "1 rēķins nav apmaksāts laikā" : late.length + " rēķini nav apmaksāti laikā", detail: "Nr. " + late.slice(0, 6).map(i => i.number).join(", ") + (late.length > 6 ? "…" : "") + ". Pārbaudi bankā; ja apmaksāts, rēķinu rīkā atzīmē kā apmaksātu, ja nē, atgādini klientam.", due: late.map(i => i.due).sort()[0], link: "rekinu-riks.html", linkText: "🧾 Atvērt rēķinus", auto: true, tick: false, notify: false });
  } catch (e) {}

  // 6. Savi atgādinājumi
  for (const c of P.custom || []) {
    const occ = customOcc(c, today, done);
    if (!occ) continue;
    const left = daysTo(today, occ), adv = Number(c.days) || 0;
    if (left > adv) continue;
    tasks.push({ key: "c_" + c.id + "_" + occ, kind: "custom", title: c.title, detail: c.note || "", due: occ, link: "", linkText: "", auto: false, tick: true, notify: left < 0 || left === 0 || left === 1 || left === adv });
  }
  return tasks.sort((a, b) => a.due.localeCompare(b.due));
}

// Tuvāko 12 mēnešu termiņi (kalendāram).
function panelCalendar(today, P) {
  const Y = +today.slice(0, 4), out = [], until = addDays(today, 366), done = P.done || {};
  for (const y of [Y, Y + 1]) {
    out.push({ date: workday(y + "-01-20"), title: "UIN deklarācija par " + (y - 1) + ". gada decembri (VID EDS)", done: !!done["uin12-" + (y - 1)] });
    out.push({ date: workday(y + "-05-31"), title: (y - 1) + ". gada pārskats (VID EDS)", done: !!done["gp-" + (y - 1)] });
  }
  for (const c of P.custom || []) { const occ = customOcc(c, today, done); if (occ) out.push({ date: occ, title: c.title, custom: true }); }
  return out.filter(x => x.date >= addDays(today, -30) && x.date <= until).sort((a, b) => a.date.localeCompare(b.date));
}

async function panelCron(env0) {
  const db = env0.DB || env0[Object.keys(env0).find(k => k.toLowerCase() === "db")];
  if (!db) return;
  await odoInit(db);
  const P = await panelCfg(db), now = rigaNow();
  if (now.hour !== (Number(P.hour) || 9) || P.lastSent === now.date) return;
  const due = (await panelTasks(db, now.date, P)).filter(t => t.notify);
  await odoPut(db, "panel", { ...P, lastSent: now.date });
  if (!due.length) return;
  const body = due.length === 1 ? due[0].title : due.length + " lietas jāizdara: " + due.map(t => t.title).join("; ");
  await odoPut(db, "notice", { title: "Grāmatvedība", body: body.slice(0, 240), url: due.every(t => t.kind === "odo") ? "odometrs/" : "./", date: now.date });
  await pushAll(db, "panel");
}

async function panel(request, env, parts) {
  const db = env.DB, m = request.method, sub = parts[1], id = parts[2];
  await odoInit(db);
  const body = async (max = 50_000) => { const t = await request.text(); if (t.length > max) throw new Error("Par lielu"); return JSON.parse(t); };
  const subHash = async ep => "s_" + b64u(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(ep || "")))).slice(0, 32);
  try {
    // Paziņojuma teksts pakalpojumu skriptam: bez atslēgas, bet tikai reģistrētam abonementam.
    if (sub === "notice" && m === "POST") {
      const b = await body(5000);
      const s = await odoGet(db, await subHash(b && b.endpoint));
      if (!s || subScope(s) !== "panel") return J({ error: "Nav atrasts" }, 404);
      const n = await odoGet(db, "notice");
      return J(n && daysTo(n.date, rigaNow().date) <= 2 ? { title: n.title, body: n.body, url: n.url } : {});
    }
    // Auto iedarbināšana (piem., MacroDroid, kad telefons pieslēdzas auto Bluetooth): atsevišķa, nomaināma atslēga k.
    // Atgādina tikai tad, ja šim transportlīdzeklim tiešām trūkst odometra rādījuma, un ne biežāk kā reizi 2 stundās.
    if (sub === "trigger" && (m === "GET" || m === "POST")) {
      const q = new URL(request.url).searchParams, P = await panelCfg(db);
      if (!P.trigKey || !(await eq(q.get("k") || "", P.trigKey))) return J({ error: "Nepareiza atslēga" }, 401);
      const vid = String(q.get("v") || "auto"), today = rigaNow().date;
      const ocfg = { ...ODO_DEFAULT, ...(await odoGet(db, "cfg") || {}) };
      const v = ocfg.vehicles.find(x => x.id === vid);
      if (!v) return J({ error: "Nav tāda transportlīdzekļa" }, 404);
      if (!odoMissing(ocfg, await odoReadings(db), today).missing.includes(vid)) return J({ ok: true, sent: false, reason: "rādījums jau ir vai vēl nav laiks" });
      const last = (P.trigLast || {})[vid] || 0;
      const local = q.get("local") === "1", dry = q.get("dry") === "1";   // local: paziņojumu rāda Android lietotne pati
      if (!dry && Date.now() - last < 2 * 3600 * 1000) return J({ ok: true, sent: false, reason: "nesen jau atgādināts" });
      const text = { title: "Odometrs", body: "Pirms brauc: nofotografē odometru (" + (v.name || "auto") + "). Atver un uzņem foto.", url: "odometrs/" };
      if (local) {
        if (!dry) await odoPut(db, "panel", { ...P, trigLast: { ...(P.trigLast || {}), [vid]: Date.now() } });
        return J({ ok: true, need: true, ...text });
      }
      await odoPut(db, "panel", { ...P, trigLast: { ...(P.trigLast || {}), [vid]: Date.now() } });
      await odoPut(db, "notice", { title: "Odometrs", body: "Pirms brauc: nofotografē odometru (" + (v.name || "auto") + "). Atver un uzņem foto.", url: "odometrs/", date: today });
      let r = await pushAll(db, "panel");
      if (!r.total) r = await pushAll(db, "odo");
      return J({ ok: true, sent: true, delivered: r.ok, total: r.total });
    }
    if (!env.APP_TOKEN) return J({ error: "Nav iestatīts APP_TOKEN" }, 500);
    const tok = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    if (!tok || !(await eq(tok, env.APP_TOKEN))) return J({ error: "Nepareiza atslēga" }, 401);
    const P = await panelCfg(db), today = rigaNow().date;
    const save = o => odoPut(db, "panel", o);
    if (!sub && m === "GET") {
      if (!P.trigKey) { P.trigKey = b64u(crypto.getRandomValues(new Uint8Array(18))); await save(P); }
      const subs = (await db.prepare("SELECT data FROM odo WHERE id LIKE 's\\_%' ESCAPE '\\'").all()).results.map(r => subScope(JSON.parse(r.data)));
      return J({ today, hour: P.hour, custom: P.custom, tasks: await panelTasks(db, today, P), calendar: panelCalendar(today, P), vapid: (await vapidKeys(db)).pub, subs: subs.filter(x => x === "panel").length, trigKey: P.trigKey, vehicles: ({ ...ODO_DEFAULT, ...(await odoGet(db, "cfg") || {}) }).vehicles.map(v => ({ id: v.id, name: v.name })) });
    }
    if (sub === "done" && id && /^[\w.-]{2,80}$/.test(id)) {
      const done = { ...P.done };
      for (const [k, v] of Object.entries(done)) if (daysTo(v, today) > 500) delete done[k];   // vecos izmet
      if (m === "PUT") done[id] = today; else if (m === "DELETE") delete done[id]; else return J({ error: "Nav atrasts" }, 404);
      await save({ ...P, done });
      return J({ ok: true });
    }
    if (sub === "trigkey" && m === "POST") {
      const trigKey = b64u(crypto.getRandomValues(new Uint8Array(18)));
      await save({ ...P, trigKey });
      return J({ ok: true, trigKey });
    }
    if (sub === "cfg" && m === "PUT") {
      const b = await body();
      await save({ ...P, hour: Math.min(22, Math.max(6, parseInt(b.hour) || 9)) });
      return J({ ok: true });
    }
    if (sub === "custom" && m === "PUT") {
      const b = await body();
      if (!Array.isArray(b)) return J({ error: "Nederīgi dati" }, 400);
      const custom = b.slice(0, 50).filter(c => c && /^\d{4}-\d{2}-\d{2}$/.test(c.date || "") && String(c.title || "").trim()).map(c => ({
        id: String(c.id || "").replace(/[^\w-]/g, "").slice(0, 20) || "c" + Date.now().toString(36),
        title: String(c.title).trim().slice(0, 120), note: String(c.note || "").slice(0, 300), date: c.date,
        repeat: ["monthly", "yearly"].includes(c.repeat) ? c.repeat : "none", days: Math.min(60, Math.max(0, parseInt(c.days) || 0))
      }));
      await save({ ...P, custom });
      return J({ ok: true, custom });
    }
    if (sub === "sub" && m === "POST") {
      const b = await body(5000);
      if (!b || typeof b.endpoint !== "string" || !/^https:\/\//.test(b.endpoint)) return J({ error: "Nederīgs abonements" }, 400);
      await odoPut(db, await subHash(b.endpoint), { endpoint: b.endpoint, origin: new URL(request.url).origin, device: String(b.device || "").slice(0, 80), at: Date.now(), scope: "panel" });
      return J({ ok: true });
    }
    if (sub === "sub" && m === "DELETE") {
      const b = await body(5000);
      await db.prepare("DELETE FROM odo WHERE id = ?1").bind(await subHash(b && b.endpoint)).run();
      return J({ ok: true });
    }
    if (sub === "test" && m === "POST") {
      await odoPut(db, "notice", { title: "Grāmatvedība", body: "Pārbaude: paziņojumi šajā tālrunī strādā ✓", url: "./", date: today });
      return J({ ok: true, ...(await pushAll(db, "panel")) });
    }
  } catch (e) { return J({ error: String(e.message || e) }, 400); }
  return J({ error: "Nav atrasts" }, 404);
}

// Android lietotne (Trusted Web Activity) "Grāmatvedība": paraksta sertifikāta SHA-256, lai lietotne rādītu lapu bez adreses joslas.
const ASSET_LINKS = [{ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: "lv.solidart.gramatvediba", sha256_cert_fingerprints: ["E6:DA:B6:E2:68:B7:4F:01:BF:96:2B:AE:99:34:B6:56:A9:18:BF:3A:C0:C4:68:C6:1E:55:4D:CD:A6:DF:9B:49"] } }];

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(Promise.allSettled([odoCron(env), panelCron(env)])); },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) return api(request, env, url.pathname.slice(5).split("/").filter(Boolean).map(decodeURIComponent));
    if (url.pathname === "/.well-known/assetlinks.json") return J(ASSET_LINKS);
    if (request.method === "POST" && url.pathname.endsWith("/cekus-share")) return Response.redirect(url.origin + "/cekus.html", 303);
    return env.ASSETS.fetch(request);
  }
};
