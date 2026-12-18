// Ergänzt, was TMDB nicht liefert (läuft in GitHub Actions nach tools/tmdb.mjs):
// 1. Wertung von IMDb (offizielle Datensätze, datasets.imdbws.com) für Serien ohne TMDB-Wertung
// 2. TVmaze für alles, was danach noch fehlt: Status, Sender, Laufzeit, Folgenzahl, Wertung, Banner
// Ergebnis in mal.json unter x[slug] = { t, tvm, u, i: { sc, scs, st, stu, du, ep } }. Die Seite füllt damit nur Lücken, TMDB bleibt vorne.
import fs from "fs";
import zlib from "zlib";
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
      if (+votes >= 5) { const x = out.x[k] || (out.x[k] = { t: now, i: {} }); x.i.sc = Math.round(+avg * 10); x.i.scs = "IMDb"; x.t = now; imdbN++; }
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
  for (const f of ["st", "stu", "du", "ep"]) { const v = a[f] || x[f]; if (!v || (Array.isArray(v) && !v.length)) g.push(f); }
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
