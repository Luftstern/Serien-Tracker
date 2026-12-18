// Holt Banner, Infos und Wertung von TMDB für die Serien aus webpaket.json (läuft in GitHub Actions mit dem Secret TMDB_TOKEN).
// Cover kommen nie von hier, nur von S.to.
// Ergebnis in mal.json (gleiches Format, das die Seite schon liest): a[slug] = { id: "tv/123", u: Banner, i: { sc, du, ep, st, stu } }
import fs from "fs";
const TT = process.env.TMDB_TOKEN || "";
if (!TT) { console.log("Kein TMDB_TOKEN gesetzt, nichts zu tun"); process.exit(0); }
let pack = {}; try { pack = JSON.parse(fs.readFileSync("webpaket.json", "utf8")); } catch (e) { console.log("Kein webpaket.json, nichts zu tun"); process.exit(0); }
let out = { v: 1, zeit: 0, s: {}, a: {} };
try { out = Object.assign(out, JSON.parse(fs.readFileSync("mal.json", "utf8"))); } catch (e) {}
out.a = out.a || {};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const save = () => { out.zeit = Date.now(); fs.writeFileSync("mal.json", JSON.stringify(out)); };
const END = Date.now() + (+process.env.MAX_MIN || 300) * 6e4, DAY = 864e5;
const H = { headers: { Authorization: "Bearer " + TT, Accept: "application/json" } };
let bad = 0;
async function api(path) {
  for (let t = 0; t < 4; t++) {
    let r; try { r = await fetch("https://api.themoviedb.org/3/" + path, Object.assign({ signal: AbortSignal.timeout(15000) }, H)); } catch (e) { await sleep(2000); continue; }
    if (r.status === 429) { await sleep(5000); continue; }
    if (r.status === 401) { console.log("TMDB_TOKEN ungültig"); process.exit(1); }
    if (r.status === 404) return null;
    if (!r.ok) { await sleep(2000); continue; }
    bad = 0; return r.json();
  }
  if (++bad > 30) { console.log("TMDB antwortet nicht mehr, Abbruch"); save(); process.exit(0); }
  return null;
}
const norm = x => String(x || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/ß/g, "ss").replace(/&/g, " und ").replace(/[^a-z0-9]+/g, " ").trim();
const clean = t => String(t || "").replace(/\s*\((?:\d{4}|US|UK|DE)\)\s*$/i, "").trim();
const ST = { "Returning Series": "RELEASING", "In Production": "NOT_YET_RELEASED", "Planned": "NOT_YET_RELEASED", "Pilot": "NOT_YET_RELEASED", "Ended": "FINISHED", "Canceled": "CANCELLED" };
async function details(id) {
  const d = await api("tv/" + id + "?language=de-DE"); if (!d) return null;
  const nx = d.next_episode_to_air;
  return { u: d.backdrop_path ? "https://image.tmdb.org/t/p/w1280" + d.backdrop_path : "",
    i: { sc: d.vote_count >= 5 ? Math.round(d.vote_average * 10) : 0, du: (d.episode_run_time || [])[0] || (d.last_episode_to_air && d.last_episode_to_air.runtime) || 0, ep: d.number_of_episodes || 0,
      st: ST[d.status] || "", stu: ((d.networks || []).length ? d.networks : d.production_companies || []).map(n => n.name).slice(0, 2), ...(nx && nx.air_date ? { nx: { at: Math.floor(Date.parse(nx.air_date + "T20:00:00Z") / 1000), e: nx.episode_number, s: nx.season_number } } : {}) } };
}
async function match(slug, title, d) {
  if (d.imdb) { const f = await api("find/" + d.imdb + "?external_source=imdb_id"); const h = f && (f.tv_results || [])[0]; if (h) return h.id; }
  const q = clean(title), yr = +d.jahr || +((String(title).match(/\((\d{4})\)\s*$/) || [])[1]) || 0, t = norm(q); if (!t) return 0;
  for (const lang of ["de-DE", "en-US"]) {
    const j = await api("search/tv?include_adult=false&language=" + lang + "&query=" + encodeURIComponent(q)); const R = (j && j.results) || [];
    const same = x => { const a = norm(x.name), b = norm(x.original_name); return a === t || b === t; };
    const yok = x => !yr || !x.first_air_date || Math.abs(+x.first_air_date.slice(0, 4) - yr) <= 1;
    const h = R.find(x => same(x) && yok(x)) || (!yr && R.length && same(R[0]) ? R[0] : null);
    if (h) return h.id;
  }
  return 0;
}
const aw = pack.aw || {}, kat = pack.katalog || [];
const title = new Map(kat.map(c => [c[0], c[1]]));
for (const k in aw) if (!title.has(k)) title.set(k, (aw[k].d && aw[k].d.serie) || k);
// zuerst gescannte Serien (Listen der Nutzer), dann der Rest des Katalogs
const keys = [...new Set(Object.keys(aw).concat(kat.map(c => c[0])))];
const now = Date.now();
const todo = keys.filter(k => { const v = out.a[k], d = (aw[k] || {}).d || {};
  if (!v) return true;
  if (!v.id) return now - v.t > (d.imdb && !v.im ? 0 : 30 * DAY);   // nichts gefunden: neu versuchen, sobald eine IMDb-Nummer da ist, sonst nach 30 Tagen
  return now - v.t > ((v.i && v.i.st === "RELEASING") ? 3 * DAY : 14 * DAY); });
console.log(keys.length, "Serien,", todo.length, "zu holen");
let found = 0, n = 0;
for (const k of todo) {
  if (Date.now() > END) break;
  const d = (aw[k] || {}).d || {}, v = out.a[k];
  let id = v && v.id && !(d.imdb && !v.im) ? +String(v.id).split("/")[1] : 0;
  if (!id) id = await match(k, title.get(k), d);
  if (!id) { out.a[k] = { t: Date.now(), v: 1, im: d.imdb ? 1 : 0 }; }
  else { const x = await details(id); if (x) { out.a[k] = { t: Date.now(), v: 4, id: "tv/" + id, mal: 0, u: x.u, c: "", i: x.i, im: d.imdb ? 1 : 0 }; found++; } }
  if (++n % 200 === 0) { save(); console.log(n, "geprüft,", found, "gefunden"); }
  await sleep(120);
}
save(); console.log(n, "geprüft,", found, "mit TMDB verknüpft");
