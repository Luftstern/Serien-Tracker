// Ergänzt, was TMDB nicht liefert (läuft in GitHub Actions nach tools/tmdb.mjs):
// 1. Wertung von IMDb (offizielle Datensätze, datasets.imdbws.com) für Serien ohne TMDB-Wertung
// 2. TVmaze für alles, was danach noch fehlt: Status, Sender, Laufzeit, Folgenzahl, Wertung, Banner
// 3. S.to selbst: Folgenzahl aus den gescannten Staffeln, „abgeschlossen“ aus dem Endjahr
// 4. IMDb-Datensätze: Laufzeit, Endjahr, Folgenzahl
// 5. Wikidata + fernsehserien.de: Sender (vor allem alte deutsche Serien), Folgenzahl, Endjahr; Wikipedia: Laufzeit
// Ergebnis in mal.json unter x[slug] = { t, tvm, u, i: { sc, scs, st, stu, du, ep } }. Die Seite füllt damit nur Lücken, TMDB bleibt vorne.
import fs from "fs";
import zlib from "zlib";
import readline from "readline";
import { Readable } from "stream";
let pack = {}; try { pack = JSON.parse(fs.readFileSync("webpaket.json", "utf8")); } catch (e) { console.log("Kein webpaket.json, nichts zu tun"); process.exit(0); }
let out = {}; try { out = JSON.parse(fs.readFileSync("mal.json", "utf8")); } catch (e) { console.log("Kein mal.json, nichts zu tun"); process.exit(0); }
out.a = out.a || {}; out.x = out.x || {};
const aw = pack.aw || {}, kat = pack.katalog || [];
const title = new Map(kat.map(c => [c[0], c[1]]));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const DAY = 864e5, now = Date.now();
const save = () => { out.zeit = Date.now(); fs.writeFileSync("mal.json", JSON.stringify(out)); };
const imdbOf = k => ((aw[k] || {}).d || {}).imdb || "";
const tmdbSc = k => { const v = out.a[k]; return !!(v && v.id && v.i && v.i.sc); };
const hasTmdb = k => { const v = out.a[k]; return !!(v && v.id); };

// ---- 1. IMDb-Wertungen ----
const need = new Map();
for (const k in aw) { const id = imdbOf(k); if (id && !tmdbSc(k)) need.set(id, k); }
console.log(need.size, "Serien ohne TMDB-Wertung mit IMDb-Nummer");
let imdbN = 0;
if (need.size) {
  try {
    const r = await fetch("https://datasets.imdbws.com/title.ratings.tsv.gz", { signal: AbortSignal.timeout(120000) });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const txt = zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString("utf8");
    for (const line of txt.split("\n")) {
      const tab = line.indexOf("\t"); if (tab < 0) continue;
      const k = need.get(line.slice(0, tab)); if (!k) continue;
      const [, avg, votes] = line.split("\t");
      if (+votes >= 1) { const x = out.x[k] || (out.x[k] = { t: now, i: {} }); x.i.sc = Math.round(+avg * 10); x.i.scs = "IMDb"; x.t = now; imdbN++; }
    }
  } catch (e) { console.log("IMDb-Datensatz nicht geladen:", e.message); }
}
console.log(imdbN, "Wertungen von IMDb");
save();

// ---- 2. TVmaze für Serien ohne TMDB ----
const ST = { "Running": "RELEASING", "Ended": "FINISHED", "To Be Determined": "HIATUS", "In Development": "NOT_YET_RELEASED" };
const norm = x => String(x || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/&/g, " und ").replace(/[^a-z0-9]+/g, " ").trim();
async function tvm(path) {
  for (let t = 0; t < 4; t++) {
    let r; try { r = await fetch("https://api.tvmaze.com/" + path, { signal: AbortSignal.timeout(15000) }); } catch (e) { await sleep(2000); continue; }
    if (r.status === 429) { await sleep(5000); continue; }
    if (r.status === 404) return null;
    if (!r.ok) { await sleep(2000); continue; }
    return r.json();
  }
  return null;
}
const banOk = k => { const u = ((aw[k] || {}).d || {}).banner || "", n = x => String(x).toLowerCase().replace(/[^a-z0-9]+/g, "");
  return !!u && n(decodeURIComponent(u)).includes(n(k).slice(0, 10)); };
const gaps = k => { const a = (out.a[k] && out.a[k].id && out.a[k].i) || {}, x = (out.x[k] || {}).i || {}, g = [];
  const ok = v => v && !(Array.isArray(v) && !v.length);
  for (const f of ["st", "stu", "du", "ep"]) if (!ok(a[f]) && !ok(x[f])) g.push(f);
  if (!(out.a[k] && out.a[k].u) && !banOk(k) && !(out.x[k] && out.x[k].u)) g.push("u");
  return g; };
const keys = [...new Set(Object.keys(aw).concat(kat.map(c => c[0])))].filter(k => (!hasTmdb(k) || gaps(k).length) && !(out.x[k] && out.x[k].tvt && out.x[k].tv2 && now - out.x[k].tvt < 30 * DAY));
console.log(keys.length, "Serien mit Lücken für TVmaze");
let tvN = 0, banN = 0, i0 = 0; const t0 = Date.now();
for (const k of keys) {
  if (Date.now() - t0 > 40 * 6e4) { console.log("Zeitlimit, Rest beim nächsten Lauf"); break; }
  const id = imdbOf(k), d = (aw[k] || {}).d || {}, g = gaps(k);
  let s = id ? await tvm("lookup/shows?imdb=" + id) : null;
  if (!s) { const q = String(title.get(k) || d.serie || "").replace(/\s*\((?:\d{4}|US|UK|DE)\)\s*$/i, ""); const h = q ? await tvm("singlesearch/shows?q=" + encodeURIComponent(q)) : null;
    const yr = +d.jahr || 0; if (h && norm(h.name) === norm(q) && (!yr || !h.premiered || Math.abs(+h.premiered.slice(0, 4) - yr) <= 1)) s = h; }
  const x = out.x[k] || (out.x[k] = { t: now, i: {} }); x.tvt = now; x.tv2 = 1;
  if (s) {
    x.tvm = s.id;
    if (ST[s.status]) x.i.st = ST[s.status];
    const nw = (s.network && s.network.name) || (s.webChannel && s.webChannel.name); if (nw) x.i.stu = [nw];
    if (s.rating && s.rating.average && !x.i.sc) { x.i.sc = Math.round(s.rating.average * 10); x.i.scs = "TVmaze"; }
    if (s.averageRuntime || s.runtime) x.i.du = s.averageRuntime || s.runtime;
    if (g.includes("ep")) { await sleep(550); const e = await tvm("shows/" + s.id + "/episodes"); if (Array.isArray(e) && e.length) x.i.ep = e.filter(z => z.type !== "insignificant_special").length; }
    if (g.includes("u")) { await sleep(550); const im = await tvm("shows/" + s.id + "/images");
      const pick = Array.isArray(im) && (im.find(z => z.type === "background" && z.main) || im.find(z => z.type === "background") || im.find(z => z.type === "banner"));
      const r = pick && pick.resolutions && (pick.resolutions.original || pick.resolutions.medium);
      if (r && r.url) { x.u = r.url; banN++; } }
    tvN++;
  }
  if (++i0 % 100 === 0) { console.log(i0, "/", keys.length); save(); }
  await sleep(550);   // TVmaze erlaubt 20 Anfragen pro 10 Sekunden
}
console.log(banN, "Banner von TVmaze");
console.log(tvN, "Serien bei TVmaze gefunden");
save();

// ---- Lücken-Hilfen ----
const YEAR = new Date().getFullYear();
const val = (k, f) => { const a = (out.a[k] && out.a[k].id && out.a[k].i) || {}, x = (out.x[k] || {}).i || {}; const ok = v => v && !(Array.isArray(v) && !v.length); return ok(a[f]) ? a[f] : ok(x[f]) ? x[f] : null; };
const fill = (k, f, v) => { if (v == null || v === "" || (Array.isArray(v) && !v.length) || val(k, f)) return false; const x = out.x[k] || (out.x[k] = { t: now, i: {} }); x.i = x.i || {}; x.i[f] = v; x.t = now; return true; };
const allKeys = [...new Set(Object.keys(aw).concat(kat.map(c => c[0])))];
const missing = () => { const c = {}; for (const k of allKeys) for (const f of ["st", "stu", "du", "ep", "sc"]) if (!val(k, f)) c[f] = (c[f] || 0) + 1; return c; };

// ---- 3. S.to selbst ----
let stoN = 0;
for (const k in aw) { const d = aw[k].d || {};
  const n = (d.staffeln || []).filter(s => +s.staffel > 0).reduce((a, s) => a + ((s.folgen || []).length), 0);
  if (n && fill(k, "ep", n)) stoN++;
  if (+d.jahrBis && +d.jahrBis < YEAR && fill(k, "st", "FINISHED")) stoN++; }
console.log(stoN, "Angaben aus den S.to-Daten");

// ---- 4. IMDb-Datensätze ----
async function tsv(name, onLine) {
  const r = await fetch("https://datasets.imdbws.com/" + name + ".tsv.gz", { signal: AbortSignal.timeout(600000) });
  if (!r.ok) throw new Error(name + " HTTP " + r.status);
  const rl = readline.createInterface({ input: Readable.fromWeb(r.body).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  for await (const line of rl) onLine(line);
}
const byImdb = new Map(); for (const k in aw) { const id = imdbOf(k); if (id && ["du", "ep", "st"].some(f => !val(k, f))) byImdb.set(id, k); }
console.log(byImdb.size, "Serien mit IMDb-Nummer und Lücken");
let imN = 0;
if (byImdb.size) {
  try {
    await tsv("title.basics", line => { const t = line.indexOf("\t"); const k = byImdb.get(line.slice(0, t)); if (!k) return;
      const c = line.split("\t");   // tconst titleType primaryTitle originalTitle isAdult startYear endYear runtimeMinutes genres
      if (+c[7] > 0 && fill(k, "du", +c[7])) imN++;
      if ((+c[6] && +c[6] < YEAR) || (c[1] === "tvMiniSeries" && +c[5] && +c[5] < YEAR)) { if (fill(k, "st", "FINISHED")) imN++; } });
    const cnt = new Map();
    await tsv("title.episode", line => { const c = line.split("\t"); if (byImdb.has(c[1])) cnt.set(c[1], (cnt.get(c[1]) || 0) + 1); });
    for (const [id, n] of cnt) if (fill(byImdb.get(id), "ep", n)) imN++;
  } catch (e) { console.log("IMDb-Datensätze nicht geladen:", e.message); }
}
console.log(imN, "Angaben aus den IMDb-Datensätzen");
save();

// ---- 5. Wikidata, fernsehserien.de, Wikipedia ----
const UA = { "User-Agent": "Serien-Tracker/1.0 (privates Projekt; github.com/Luftstern/Serien-Tracker)" };
async function get(url, json) {
  for (let t = 0; t < 3; t++) {
    let r; try { r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30000) }); } catch (e) { await sleep(3000); continue; }
    if (r.status === 404) return null;
    if (r.status === 429 || r.status >= 500) { await sleep(5000 * (t + 1)); continue; }
    if (!r.ok) return null;
    return json ? r.json() : r.text();
  }
  return null;
}
const wdKeys = Object.keys(aw).filter(k => imdbOf(k) && ["stu", "ep", "st", "du"].some(f => !val(k, f)));
const wd = new Map();
for (let i = 0; i < wdKeys.length; i += 150) {
  const part = wdKeys.slice(i, i + 150), ids = part.map(imdbOf);
  const q = `SELECT ?imdb ?netDe ?netEn ?eps ?end ?fs ?wp WHERE { VALUES ?imdb { ${ids.map(x => JSON.stringify(x)).join(" ")} } ?item wdt:P345 ?imdb .
    OPTIONAL { ?item wdt:P449 ?net . OPTIONAL { ?net rdfs:label ?netDe FILTER(lang(?netDe)="de") } OPTIONAL { ?net rdfs:label ?netEn FILTER(lang(?netEn)="en") } }
    OPTIONAL { ?item wdt:P1113 ?eps } OPTIONAL { ?item wdt:P582 ?end } OPTIONAL { ?item wdt:P5327 ?fs }
    OPTIONAL { ?wp schema:about ?item ; schema:isPartOf <https://de.wikipedia.org/> } }`;
  const j = await get("https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(q), true);
  for (const b of (j && j.results && j.results.bindings) || []) { const id = b.imdb.value, o = wd.get(id) || { net: [] }; wd.set(id, o);
    const n = (b.netDe || b.netEn || {}).value; if (n && !o.net.includes(n)) o.net.push(n);
    if (b.eps && !o.eps) o.eps = +b.eps.value; if (b.end && !o.end) o.end = +b.end.value.slice(0, 4);
    if (b.fs && !o.fs) o.fs = b.fs.value; if (b.wp && !o.wp) o.wp = decodeURIComponent(b.wp.value.split("/wiki/")[1] || ""); }
  await sleep(1000);
}
let wdN = 0;
for (const k of wdKeys) { const o = wd.get(imdbOf(k)); if (!o) continue;
  if (o.net.length && fill(k, "stu", o.net.slice(0, 2))) wdN++;
  if (o.eps && fill(k, "ep", o.eps)) wdN++;
  if (o.end && o.end < YEAR && fill(k, "st", "FINISHED")) wdN++; }
console.log(wd.size, "Serien bei Wikidata,", wdN, "Angaben");
save();

// fernsehserien.de: Sender der deutschen Erstausstrahlung, Folgenzahl, Produktionsjahre
const fsKeys = Object.keys(aw).filter(k => ["stu", "ep", "st"].some(f => !val(k, f)) && !(out.x[k] && out.x[k].fst && now - out.x[k].fst < 30 * DAY));
let fsN = 0; const t1 = Date.now();
for (const k of fsKeys) {
  if (Date.now() - t1 > 40 * 6e4) { console.log("fernsehserien.de: Zeitlimit, Rest beim nächsten Lauf"); break; }
  const d = aw[k].d || {}, o = wd.get(imdbOf(k)) || {}, x = out.x[k] || (out.x[k] = { t: now, i: {} }); x.fst = now;
  const want = norm(String(d.serie || title.get(k) || "").replace(/\s*\((?:\d{4}|US|UK|DE)\)\s*$/i, ""));
  let h = null;
  const tslug = String(d.serie || title.get(k) || "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, "und").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  for (const slug of [o.fs, k, tslug].filter((v, i, a) => v && a.indexOf(v) === i)) {
    const s = await get("https://www.fernsehserien.de/" + encodeURIComponent(slug)); await sleep(1200);
    if (!s || !/itemtype="http:\/\/schema\.org\/TVSeries"/.test(s)) continue;
    const name = (/<h1 class="serien-titel" itemprop="name"><a[^>]*>([^<]+)</.exec(s) || [])[1] || "";
    if (slug === o.fs || norm(name) === want) { h = s; x.fs = slug; break; }
  }
  if (!h) continue;
  const ep = +((/itemprop="numberOfEpisodes">(\d+)</.exec(h) || [])[1] || 0);
  const yr = /class="serie-produktionsjahre">[\s\S]{0,200}?(\d{4})(?:–(\d{4})?)?/.exec(h);
  const snd = [...h.matchAll(/<ea-angabe-sender>([^<]+)<\/ea-angabe-sender>/g)].map(m => m[1].replace(/&amp;/g, "&").trim()).filter(Boolean);
  if (ep && fill(k, "ep", ep)) fsN++;
  if (snd.length && fill(k, "stu", [...new Set(snd)].slice(0, 2))) fsN++;
  if (yr && yr[2] && +yr[2] < YEAR && fill(k, "st", "FINISHED")) fsN++;
  if (yr && !yr[2] && !/–/.test(yr[0]) && +yr[1] < YEAR && fill(k, "st", "FINISHED")) fsN++;   // nur ein Jahr: einmalige Staffel
}
console.log(fsN, "Angaben von fernsehserien.de");
save();

// Wikipedia: Laufzeit aus der Infobox („Länge = 25 Minuten“)
let wpN = 0;
for (const k of wdKeys) { const o = wd.get(imdbOf(k)); if (!o || !o.wp || val(k, "du")) continue;
  const s = await get("https://de.wikipedia.org/w/index.php?action=raw&title=" + encodeURIComponent(o.wp)); await sleep(500);
  const m = s && /\|\s*LÄNGE\s*=\s*(?:ca\.\s*)?(\d{1,3})/i.exec(s);
  if (m && +m[1] > 0 && fill(k, "du", +m[1])) wpN++; }
console.log(wpN, "Laufzeiten von Wikipedia");
console.log("Noch offen:", JSON.stringify(missing()));
save();

// ---- 6. Letzte Lücken: Wertungen mit wenigen Stimmen (TMDB) und Folgenbilder als Banner (TMDB, TVmaze) ----
const TT = process.env.TMDB_TOKEN || "";
async function tmdb(path) {
  if (!TT) return null;
  for (let t = 0; t < 3; t++) {
    let r; try { r = await fetch("https://api.themoviedb.org/3/" + path, { headers: { Authorization: "Bearer " + TT, accept: "application/json" }, signal: AbortSignal.timeout(15000) }); } catch (e) { await sleep(2000); continue; }
    if (r.status === 429) { await sleep(3000); continue; }
    if (!r.ok) return null;
    return r.json();
  }
  return null;
}
const noBan = k => !(out.a[k] && out.a[k].u) && !banOk(k) && !(out.x[k] && out.x[k].u);
const IMG = "https://image.tmdb.org/t/p/w1280";
let lsN = 0, lbN = 0;
for (const k of allKeys) {
  const a = out.a[k], id = a && a.id && (/^tv\/(\d+)$/.exec(a.id) || [])[1];
  const needSc = !val(k, "sc"), needBan = noBan(k), needStu = !val(k, "stu");
  if (!needSc && !needBan && !(needStu && id)) continue;
  if (id && TT) {
    const d = await tmdb("tv/" + id + "?append_to_response=images&include_image_language=de,en,null");
    if (d && needSc && d.vote_count >= 1 && d.vote_average > 0) { const x = out.x[k] || (out.x[k] = { t: now, i: {} }); x.i.sc = Math.round(d.vote_average * 10); x.i.scs = "TMDB"; lsN++; }
    if (d && needStu) { const c = ((d.networks || []).length ? d.networks : d.production_companies || []).map(n => n.name).slice(0, 2); if (c.length && fill(k, "stu", c)) lsN++; }
    if (d && needBan) {
      const b = ((d.images || {}).backdrops || [])[0];
      let u = b && b.file_path ? IMG + b.file_path : "";
      if (!u) { const ep = (d.last_episode_to_air && d.last_episode_to_air.still_path) || (d.next_episode_to_air && d.next_episode_to_air.still_path);
        if (ep) u = IMG + ep; }
      if (!u) for (const s of (d.seasons || []).filter(s => s.season_number > 0).slice(0, 3)) {
        const sd = await tmdb("tv/" + id + "/season/" + s.season_number); const e = sd && (sd.episodes || []).find(e => e.still_path);
        if (e) { u = IMG + e.still_path; break; } }
      if (u) { (out.x[k] || (out.x[k] = { t: now, i: {} })).u = u; lbN++; }
    }
    await sleep(250);
  }
  if (noBan(k) && out.x[k] && out.x[k].tvm) {   // TVmaze: Bild einer Folge
    const e = await tvm("shows/" + out.x[k].tvm + "/episodes"); await sleep(550);
    const f = Array.isArray(e) && e.find(z => z.image && (z.image.original || z.image.medium));
    if (f) { out.x[k].u = f.image.original || f.image.medium; lbN++; }
  }
}
console.log(lsN, "Wertungen (TMDB, wenige Stimmen),", lbN, "Banner aus Folgenbildern");
console.log("Danach offen:", JSON.stringify(missing()), "ohne Banner:", allKeys.filter(noBan).length);
save();
