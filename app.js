"use strict";
const APP_VERSION = "2.10.1";
const CFG = window.APP_CONFIG || { platform: "ios", storageKey: "garazs-naplo-v1", vaultDb: "garazs-iratok" };
const ANDROID = CFG.platform === "android";
const KEY = CFG.storageKey;
const PHONE = ANDROID ? "telefon" : "iPhone"; // szövegekben: "az iPhone" / "a telefon"
const THE_PHONE = ANDROID ? "a telefon" : "az iPhone";
const DAY = 864e5;

const DOC_TYPES = [
  ["rca", "RCA biztosítás", "kötelező felelősségbiztosítás"],
  ["rov", "Rovinieta", "úthasználati díj"],
  ["itp", "ITP", "műszaki vizsga"],
  ["tax", "Gépjárműadó", "impozit auto"],
];
// km vagy idő alapú karbantartás: amelyik előbb jön
const SERVICES = {
  oil: { t: "Olajcsere", everyKm: 15000, everyMonths: 12, logLabel: "Ez olajcsere volt",
    hint: "Az utolsó olajcsere és az intervallum alapján számol." },
  timing: { t: "Vezérműszíj", everyKm: 120000, everyMonths: 60, logLabel: "Ez vezérműszíj-csere volt",
    hint: "Az utolsó vezérlés csere és a gyártói intervallum alapján számol (gyakran 90–150 ezer km vagy 5–6 év, nézd meg a szervizkönyvben). Láncos motornál hagyd üresen." },
};
const SERVICE_KEYS = Object.keys(SERVICES);
// személyes, nem autóhoz kötött lejáratok
const PERSONAL_TYPES = [
  ["license", "Jogosítvány", "permis de conducere"],
  ["idcard", "Személyi igazolvány", "carte de identitate"],
  ["passport", "Útlevél", "pașaport"],
];
const COST_CATS = { fuel: "Üzemanyag", service: "Szerviz", rca: "RCA", rov: "Rovinieta", itp: "ITP", tax: "Gépjárműadó",
  license: "Jogosítvány", idcard: "Személyi", passport: "Útlevél", other: "Egyéb" };
const MANUAL_CATS = ["rca", "rov", "itp", "tax", "other"];
const REMIND_OPTIONS = [60, 30, 14, 7, 3, 1];

/* ---------- segédfüggvények ---------- */
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseDate = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const fmtDate = s => s ? s.replaceAll("-", ".") + "." : "–";
// hónapok hozzáadása; hónap végén a cél hónap utolsó napjánál megáll (jan. 31. + 1 hónap = febr. 28., nem márc. 3.)
const addMonths = (d, n) => {
  const day = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + n);
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d;
};
// szám- és dátumformázók: egyszer készülnek el, utána újrahasználjuk (a toLocaleString minden hívásnál újat épít, ez lassú)
const NUMF = new Map();
const nfmt = (n, o) => { const k = o ? JSON.stringify(o) : ""; let f = NUMF.get(k); if (!f) NUMF.set(k, f = new Intl.NumberFormat("hu-HU", o)); return f.format(n); };
const DF_MONTH = new Intl.DateTimeFormat("hu-HU", { year: "numeric", month: "long" });
const DF_SHORT = new Intl.DateTimeFormat("hu-HU", { month: "short", day: "numeric" });
const fmtKm = n => nfmt(Number(n || 0)) + " km";
const fmtMoney = n => nfmt(Number(n || 0)) + " lej";
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = s => String(s ?? "").replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
const $ = s => document.querySelector(s);

/* ---------- adat ---------- */
function emptyState() { return { version: 1, sel: null, cars: [], personal: { docs: {}, notes: {} }, settings: { remind: [30, 7, 1], theme: "system" } }; }
function normalize(s) {
  const base = emptyState();
  if (!s || !Array.isArray(s.cars)) return base;
  s.settings = Object.assign(base.settings, s.settings || {});
  s.personal = s.personal || base.personal;
  s.personal.docs = s.personal.docs || {}; s.personal.notes = s.personal.notes || {}; s.personal.costs = s.personal.costs || [];
  s.cars.forEach(c => {
    c.docs = c.docs || {}; c.notes = c.notes || {}; c.log = c.log || []; c.custom = c.custom || [];
    c.fuel = c.fuel || []; c.costs = c.costs || [];
    c.pdocs = c.pdocs || {}; c.pnotes = c.pnotes || {}; c.links = c.links || {};
    // a saját emlékeztetőként felvett jogosítvány átkerül a személyes lejáratok közé
    c.custom = c.custom.filter(x => {
      if (x.mode !== "km" && x.date && /jogos/i.test(x.title || "") && !c.pdocs.license) {
        c.pdocs.license = x.date; c.pnotes.license = x.note || "";
        s.movedLicense = true; return false;
      }
      return true;
    });
    for (const k of SERVICE_KEYS) c[k] = c[k] || { date: "", km: c.km || 0, everyKm: SERVICES[k].everyKm, everyMonths: SERVICES[k].everyMonths };
  });
  // 2.1: a személyes iratok autónként külön vannak. A korábbi közös adatok az első autóhoz kerülnek.
  const P = s.personal, first = s.cars[0];
  if (first && (Object.values(P.docs).some(Boolean) || P.costs.length)) {
    for (const [k] of PERSONAL_TYPES) {
      if (P.docs[k] && !first.pdocs[k]) { first.pdocs[k] = P.docs[k]; first.pnotes[k] = P.notes[k] || ""; }
      if (s.calSent && s.calSent["personal-" + k]) { s.calSent[`${first.id}-p-${k}`] = s.calSent["personal-" + k]; delete s.calSent["personal-" + k]; }
    }
    first.costs.push(...P.costs);
    s.personal = { docs: {}, notes: {}, costs: [] };
    s.movedPersonal = first.name;
  }
  if (!s.cars.some(c => c.id === s.sel)) s.sel = s.cars[0]?.id ?? null;
  return s;
}
// Betöltés (2.7.4): ha a tárolt adat nem olvasható, nem indulunk csendben üresen, mert az első mentés felülírná.
// Ilyenkor BROKEN = { raw }, a save() nem ír semmit, és a képernyő helyreállítást ajánl. Az eredeti adat egy példánya KEY-serult alatt.
let BROKEN = null;
function loadState() {
  let raw;
  try { raw = localStorage.getItem(KEY); } catch (e) { BROKEN = { raw: "" }; return emptyState(); }
  if (raw === null) return emptyState(); // első indulás
  try {
    const s = JSON.parse(raw);
    if (s && typeof s === "object" && Array.isArray(s.cars)) return normalize(s);
  } catch (e) { /* lent: sérült */ }
  BROKEN = { raw };
  try { if (localStorage.getItem(KEY + "-serult") === null) localStorage.setItem(KEY + "-serult", raw); } catch (e) {}
  return emptyState();
}
let S = loadState();
let tab = "home";
let prevTab = "home"; // a Beállításokból ide térünk vissza
let logView = "service";   // Napló fül: service | fuel | costs
let costYear = String(new Date().getFullYear());

function save() {
  if (BROKEN) return; // sérült adat mellett semmit nem írunk felül, amíg a felhasználó nem dönt
  try { localStorage.setItem(KEY, JSON.stringify(S)); }
  catch (e) { toast("Nem sikerült menteni: a telefon tárhelye megtelt?"); }
}
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

const car = () => S.cars.find(c => c.id === S.sel);

/* ---------- megjelenés: rendszer / világos / sötét ---------- */
function applyTheme() {
  const t = S.settings.theme;
  const root = document.documentElement;
  if (t === "light" || t === "dark") root.dataset.theme = t; else delete root.dataset.theme;
  const dark = t === "dark" || (t !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.querySelectorAll('meta[name="theme-color"]').forEach(m => m.setAttribute("content", dark ? "#000000" : "#f2f2f7"));
}
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
applyTheme();

/* ---------- állapotszámítás ---------- */
function dateStatus(date) {
  if (!date) return { s: "none", txt: "nincs megadva", d: 1e9, n: "–", u: "" };
  const days = Math.round((parseDate(date) - today()) / DAY);
  if (days < 0) return { s: "bad", txt: `lejárt ${-days} napja`, d: days, n: -days, u: "napja" };
  if (days === 0) return { s: "bad", txt: "ma jár le", d: 0, n: "ma", u: "" };
  if (days <= 30) return { s: "warn", txt: `${days} nap múlva`, d: days, n: days, u: "nap" };
  return { s: "ok", txt: `${days} nap múlva`, d: days, n: days, u: "nap" };
}
function serviceInfo(c, key) {
  const o = c[key];
  if (!o.date) return { s: "none", txt: "nincs megadva", d: 1e9, sub: "koppints ide, és add meg az utolsó cserét", date: "", n: "–", u: "", frac: null };
  const dueKm = Number(o.km) + Number(o.everyKm);
  const leftKm = dueKm - Number(c.km);
  const dd = addMonths(parseDate(o.date), Number(o.everyMonths));
  const leftDays = Math.round((dd - today()) / DAY);
  const totalDays = Math.max(1, Math.round((dd - parseDate(o.date)) / DAY));
  const warnKm = Math.max(1500, Number(o.everyKm) * 0.05);
  let s = "ok";
  if (leftKm < 0 || leftDays < 0) s = "bad"; else if (leftKm < warnKm || leftDays <= 30) s = "warn";
  const dateFirst = leftDays * 40 < leftKm; // ha az idő jár le előbb (kb. 40 km/nap)
  let txt, n, u;
  if (leftKm < 0) { txt = `${fmtKm(-leftKm)}-rel túllépve`; n = kShort(-leftKm); u = kUnit(-leftKm) + " túl"; }
  else if (leftDays < 0) { txt = `${-leftDays} napja esedékes`; n = -leftDays; u = "napja"; }
  else if (dateFirst && leftDays <= 90) { txt = `${leftDays} nap múlva`; n = leftDays; u = "nap"; }
  else { txt = `még ${fmtKm(leftKm)}`; n = kShort(leftKm); u = kUnit(leftKm); }
  const frac = Math.max(0, Math.min(leftKm / Number(o.everyKm), leftDays / totalDays));
  return { s, txt, n, u, frac, d: Math.min(leftDays, Math.round(leftKm / 40)), date: iso(dd),
    sub: `${fmtKm(dueKm)}-nél vagy ${fmtDate(iso(dd))}-ig` };
}
// km-állás alapú saját emlékeztető (pl. 200 000 km-nél fékfolyadék)
function kmStatus(c, x) {
  const target = Number(x.km), left = target - Number(c.km);
  const span = Math.max(1, target - Number(x.startKm ?? c.km));
  const warnKm = Math.max(1000, span * 0.05);
  const s = left < 0 ? "bad" : left < warnKm ? "warn" : "ok";
  const sub = `${fmtKm(target)}-nél` + (x.note ? `, ${x.note}` : "");
  if (left < 0) return { s, sub, txt: `${fmtKm(-left)}-rel túllépve`, n: kShort(-left), u: kUnit(-left) + " túl", d: Math.round(left / 40), frac: 0, date: "" };
  return { s, sub, txt: `még ${fmtKm(left)}`, n: kShort(left), u: kUnit(left), d: Math.round(left / 40), frac: Math.min(1, left / span), date: "" };
}
function kShort(km) { return km >= 1000 ? nfmt(km / 1000, { maximumFractionDigits: km < 10000 ? 1 : 0 }) : String(km); }
const kUnit = km => km >= 1000 ? "ezer km" : "km";
function items(c) {
  const list = DOC_TYPES.map(([k, t, sub]) => ({ k, t, sub: c.notes[k] || sub, date: c.docs[k], ...dateStatus(c.docs[k]) }));
  for (const k of SERVICE_KEYS) {
    const o = serviceInfo(c, k);
    list.push({ ...o, k, t: SERVICES[k].t, service: true });
  }
  c.custom.forEach(x => list.push(x.mode === "km" ? { k: "c:" + x.id, t: x.title, ...kmStatus(c, x), service: true }
    : { k: "c:" + x.id, t: x.title, sub: x.note || "saját emlékeztető", date: x.date, ...dateStatus(x.date) }));
  for (const i of list) i.att = !!(c.links || {})[i.k];
  return list;
}
function personalItems(c) {
  if (!c) return [];
  return PERSONAL_TYPES.map(([k, t, sub]) => ({ k: "p:" + k, t, sub: c.pnotes[k] || sub, date: c.pdocs[k], personal: true, att: !!(c.links || {})["p:" + k], ...dateStatus(c.pdocs[k]) }));
}
function daysText(date) {
  const d = Math.round((parseDate(date) - today()) / DAY);
  if (d < 0) return `${-d} napja lejárt`;
  if (d === 0) return "ma";
  if (d === 1) return "holnap";
  return `${nfmt(d)} nap múlva`;
}
const RANK = { bad: 0, warn: 1, ok: 2, none: 3 };
const byUrgency = (a, b) => RANK[a.s] - RANK[b.s] || a.d - b.d;
const monthLabel = s => DF_MONTH.format(parseDate(s));
const shortDate = s => DF_SHORT.format(parseDate(s));
/* ---------- km-állás: ellenőrzés beíráskor és emlékeztető ---------- */
const KM_REMIND_DAYS = 14;
const kmAge = c => c.kmDate ? Math.round((today() - parseDate(c.kmDate)) / DAY) : Infinity;
// Elütés-ellenőrzés: a km nem lehet kisebb egy korábbi, és nem lehet nagyobb egy későbbi bejegyzésnél.
function kmCheck(c, date, km, selfId) {
  const pts = [...c.log, ...c.fuel].filter(x => x.id !== selfId && x.date && x.km).map(x => ({ date: x.date, km: Number(x.km) }));
  let prev = null, next = null;
  for (const p of pts) {
    if (p.date <= date && (!prev || p.km > prev.km)) prev = p;
    if (p.date > date && (!next || p.km < next.km)) next = p;
  }
  if (!selfId && date >= (c.kmDate || "") && (!prev || c.km > prev.km)) prev = { date: c.kmDate, km: Number(c.km), now: true };
  if (prev && km < prev.km) return prev.now
    ? `Ez kevesebb, mint az eddigi km-állás (${fmtKm(prev.km)}).`
    : `Ez kevesebb, mint a ${fmtDate(prev.date)}-i bejegyzés (${fmtKm(prev.km)}).`;
  if (next && km > next.km) return `Ez több, mint a későbbi, ${fmtDate(next.date)}-i bejegyzés (${fmtKm(next.km)}).`;
  if (prev && km - prev.km > 50000) return `Ez ${fmtKm(km - prev.km)}-rel több az előzőnél (${fmtKm(prev.km)}). Nem ütöttél el egy számot?`;
  return "";
}
// figyelmeztetés az ablakban; a „Mégis mentés” gombbal el lehet menteni
function kmGuard(form, msg) {
  let box = form.querySelector(".kmwarn");
  if (!box) {
    box = document.createElement("div"); box.className = "kmwarn";
    form.querySelector(".actions").before(box);
    const km = form.querySelector("#f-km");
    if (km) km.addEventListener("input", () => { delete form.dataset.force; box.remove(); }, { once: true });
  }
  box.innerHTML = `<p>${esc(msg)}</p><button type="button" class="btn quiet" data-force>Mégis mentés</button>`;
  box.querySelector("[data-force]").onclick = () => { form.dataset.force = "1"; form.requestSubmit(); };
}
const kmBlocked = (form, c, date, km, selfId) => {
  if (form.dataset.force) return false;
  const m = kmCheck(c, date, km, selfId);
  if (m) { kmGuard(form, m); return true; }
  return false;
};
function kmSheet(c, intro, photo) {
  const form = sheet(`<h2>Km-óra állás</h2><p class="hint">${intro || `${esc(c.name)}, eddig ${fmtKm(c.km)}`}</p>
    ${field("km", "Jelenlegi km", `type="number" inputmode="numeric" required min="0" data-odo value="${c.km}"`)}`,
    f => {
      if (kmBlocked(form, c, iso(today()), Number(f.km), null)) return false;
      c.km = Number(f.km); c.kmDate = iso(today()); toast("Km-állás frissítve.");
    });
  // a bal felső kamera gombról: rögtön a fényképezés (ugyanabban a koppintásban, különben a telefon nem engedi)
  if (photo) { const b = form.querySelector(".odo"); if (b) { b.click(); return; } }
  setTimeout(() => { const i = form.querySelector("#f-km"); if (i) { i.focus(); i.select(); } }, 60);
}
// ha régen frissült a km, megnyitáskor (naponta egyszer, autónként) rákérdez
function maybeAskKm() {
  const c = car();
  if (!c || tab !== "home" || $("#sheet").innerHTML) return;
  const age = kmAge(c);
  if (age < KM_REMIND_DAYS) return;
  S.kmAsked = S.kmAsked || {};
  if (S.kmAsked[c.id] === iso(today())) return;
  S.kmAsked[c.id] = iso(today()); save();
  kmSheet(c, `${esc(c.name)}: ${age === Infinity ? "még nem frissítetted a km-et" : `utoljára ${age} napja frissítetted a km-et`}. Mennyi most?`);
}

function sinceText(s) {
  if (!s) return "";
  const d = Math.round((today() - parseDate(s)) / DAY);
  return d <= 0 ? "Frissítve: ma" : d === 1 ? "Frissítve: tegnap" : `Frissítve: ${d} napja`;
}

/* ---------- megjelenítés ---------- */
const ICONS = {
  home: '<path d="M3 11l9-7 9 7v9h-6v-6H9v6H3z"/>',
  docs: '<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>',
  log: '<path d="M14 6a4 4 0 0 0-5 5L4 16l3 3 5-5a4 4 0 0 0 5-5l-2 2-2-1-1-2z"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  vault: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M10 13v-1a2 2 0 0 1 4 0v1M9.5 13h5v3.5h-5z"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  camera: '<path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.5"/>',
};

function render() {
  const c = car();
  let h = "";
  if (BROKEN && tab !== "vault") h = renderBroken();
  else if (tab === "settings") h = renderSettings();
  else if (tab === "vault") h = (c ? `<div class="topbar"><span></span>${carPill(c)}<button class="circ" data-act="settings" aria-label="Beállítások"><svg viewBox="0 0 24 24">${ICONS.settings}</svg></button></div>` : "") + Vault.html();
  else if (!c) h = renderWelcome();
  else {
    const list = items(c);
    const circ = (act, ic, label) => `<button class="circ" data-act="${act}" aria-label="${label}"><svg viewBox="0 0 24 24">${ICONS[ic]}</svg></button>`;
    const extra = tab === "home" ? circ("kmphoto", "camera", "Km-óra fotózása")
      : tab === "docs" ? circ("calcar", "cal", "Lejáratok a Naptárba")
      : circ(logView === "fuel" ? "addfuel" : logView === "costs" ? "addcost" : "addlog", "plus", "Új bejegyzés");
    const carLine = `${esc(c.model || c.name)}${c.year ? " · " + esc(c.year) : ""}`;
    h += `<div class="topbar">${extra}${carPill(c)}${circ("settings", "settings", "Beállítások")}</div>`;
    h += tab === "home"
      ? `<div class="carname"><h1>${esc(c.model || c.name)}</h1><p class="hint">${esc(c.name)}${c.year ? " · " + esc(c.year) : ""}</p></div>`
      : `<div class="carname"><h1>${tab === "docs" ? "Lejáratok" : "Napló"}</h1><p class="hint">${carLine}</p></div>`;
    if (tab === "home") h += renderHome(c, list);
    if (tab === "docs") h += renderDocs(c, list);
    if (tab === "log") h += renderLog(c);
  }
  $("#app").innerHTML = h;
  const tabs = [["home", "Áttekintés"], ["docs", "Lejáratok"], ["log", "Napló"], ["vault", "Iratok"]];
  $("#tabs").innerHTML = tabs.map(([k, l]) =>
    `<button class="tab" role="tab" aria-selected="${tab === k}" data-tab="${k}" aria-label="${l}"><svg viewBox="0 0 24 24">${ICONS[k]}</svg><span>${l}</span></button>`).join("");
}

function plateHtml(x) {
  return `<span class="eu">RO</span><span class="nr">${esc(x.plate || x.name)}</span>`;
}
// fejléc közepén a kiválasztott autó rendszáma; koppintásra autóválasztó. Piros pötty, ha egy másik autónál lejárt valami.
const carBad = x => [...items(x), ...personalItems(x)].some(i => i.s === "bad");
function carPill(c) {
  const other = S.cars.some(x => x.id !== c.id && carBad(x));
  return `<button class="carpill" data-act="cars" aria-haspopup="menu" aria-expanded="false" aria-label="Autó: ${esc(c.name)}. Autó váltása${other ? ", egy másik autónál lejárt tétel van" : ""}">
    <span class="plate">${plateHtml(c)}${carBad(c) ? '<span class="dot"></span>' : ""}</span>
    <svg class="pchev" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5"/></svg>${other ? '<span class="pdot"></span>' : ""}</button>`;
}
// autóválasztó: a rendszám-kapszula alól lenyíló üveg menü (a választást és az új autót a fő kattintáskezelő intézi)
function carPicker(anchor) {
  const old = document.getElementById("cmenu"); if (old) { old.remove(); anchor.setAttribute("aria-expanded", "false"); return; }
  const c = car(), r = anchor.getBoundingClientRect();
  const wrap = document.createElement("div");
  wrap.id = "cmenu"; wrap.className = "cmenu-bg";
  wrap.innerHTML = `<div class="cmenu" role="menu" aria-label="Autó választása" style="top:${Math.round(r.bottom + 8)}px">
    ${S.cars.map(x => `<button role="menuitemradio" aria-checked="${x.id === c?.id}" data-car="${x.id}">
      <span class="plate">${plateHtml(x)}${carBad(x) ? '<span class="dot"></span>' : ""}</span>
      <span class="lt"><span class="t">${esc(x.model || x.name)}</span><span class="s">${esc(x.name)}${carBad(x) ? ' · <span class="c-bad">lejárt tétel</span>' : ""}</span></span>
      <svg class="chk" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>`).join("")}
    <button role="menuitem" class="cadd" data-act="addcar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Új autó hozzáadása</button></div>`;
  document.body.appendChild(wrap);
  anchor.setAttribute("aria-expanded", "true");
  const close = () => { wrap.remove(); anchor.setAttribute("aria-expanded", "false"); removeEventListener("scroll", close); };
  // bármilyen koppintás bezárja; ha autóra vagy az új autóra koppintott, azt a fő kezelő intézi
  wrap.addEventListener("click", close);
  // görgetésre is bezárul (2.9.2), hogy ne maradjon lent a lista fölött
  wrap.addEventListener("touchmove", close, { passive: true });
  wrap.addEventListener("wheel", close, { passive: true });
  addEventListener("scroll", close, { passive: true });
}

// km-kijelző: nagy, vékony számok doboz nélkül; alatta csík a következő olajcseréig
function odometer(c) {
  const oil = serviceInfo(c, "oil");
  const since = kmAge(c) >= KM_REMIND_DAYS
    ? `<span class="c-warn">${c.kmDate ? sinceText(c.kmDate).replace("Frissítve: ", "frissítve ") : "még nem frissítetted"}</span>`
    : sinceText(c.kmDate).replace("Frissítve: ", "frissítve ");
  let below;
  if (oil.s === "none") below = `<div class="kmeta"><button class="link" data-edit="oil">Add meg az utolsó olajcserét</button><span>${since}</span></div>`;
  else {
    const left = Number(c.oil.km) + Number(c.oil.everyKm) - Number(c.km);
    const txt = left < 0 ? `Olajcsere <b class="c-bad">${fmtKm(-left)}-rel túllépve</b>` : `Olajcsere <b>${fmtKm(left)}</b> múlva`;
    below = `<button class="ktrack" data-edit="oil" aria-label="Olajcsere részletei"><i class="${oil.s}" style="width:${Math.max(3, Math.round(oil.frac * 100))}%"></i></button>
      <div class="kmeta"><span>${txt}</span><span>${since}</span></div>`;
  }
  return `<div class="kmbox">
    <div class="kmnum num" aria-label="Km-óra: ${fmtKm(c.km)}">${nfmt(Number(c.km))}<small>km</small></div>
    ${below}
  </div>`;
}



function entryHtml(e) {
  return `<button class="svc" data-entry="${e.id}">
    <span class="svc-main"><span class="t">${esc(e.title)}</span>
    <span class="s num">${fmtDate(e.date)}, ${fmtKm(e.km)}${e.cost ? ` <b class="cost">${fmtMoney(e.cost)}</b>` : ""}</span></span>
    ${e.place ? `<span class="stamp" aria-label="Szerviz: ${esc(e.place)}">${esc(e.place.toUpperCase())}</span>` : ""}
  </button>`;
}

function renderWelcome() {
  return `<div class="topbar"><span></span><span></span><button class="circ" data-act="settings" aria-label="Beállítások"><svg viewBox="0 0 24 24">${ICONS.settings}</svg></button></div>
  <div class="welcome">
    <span class="plate big" aria-hidden="true"><span class="eu">RO</span><span class="nr">CJ 00 NEW</span></span>
    <h1>Add hozzá az első autót</h1>
    <p class="hint">Utána beírhatod az RCA, rovinieta, ITP és a többi lejáratot, és bejegyezheted a szervizeket. Minden adat csak ezen a telefonon tárolódik.</p>
    <button class="btn" data-act="addcar">Autó hozzáadása</button>
  </div>`;
}

// a tárolt adat sérült: helyreállítási lehetőségek (az Iratok mappát nem érinti)
function renderBroken() {
  return `<div class="welcome broken">
    <h1>Az adatok nem olvashatók</h1>
    <p class="hint">A telefonon tárolt autóadatok megsérültek, ezért az app nem tudja betölteni őket. Semmit nem írt felül: az eredeti adat megvan. Az Iratok mappát ez nem érinti.</p>
    <button class="btn" data-act="import">Visszaállítás mentésből</button>
    <button class="btn ghost" data-act="brokenget">Sérült adat letöltése</button>
    <button class="link" data-act="brokenreset">Újrakezdés üres adatokkal</button>
  </div>`;
}
function brokenReset() {
  const form = sheet(`<h2>Újrakezdés</h2><p>Az app üres adatokkal indul, a sérült adat helyére újat ír.</p>
    <p class="hint">A sérült adat egy példányát az app félreteszi. Ha van mentésed, inkább azt állítsd vissza.</p>`, null,
    `<button type="button" class="btn danger" data-yes>Újrakezdés</button>`);
  form.querySelector("[data-yes]").onclick = () => {
    try { localStorage.setItem(KEY + "-serult", BROKEN.raw); }
    catch (e) { if (!BROKEN.downloaded) { toast("A sérült adatot nem sikerült félretenni. Előbb töltsd le, utána kezdheted újra."); return; } }
    BROKEN = null; S = emptyState(); save(); closeSheet(); tab = "home"; render(); toast("Újrakezdve üres adatokkal.");
  };
}

function renderHome(c, list) {
  const due = i => i.s === "bad" || i.s === "warn";
  const urgent = [...list.filter(i => !i.service), ...personalItems(c)].filter(due).sort(byUrgency);
  const missing = list.filter(i => i.s === "none" && !i.service);
  // karbantartás csak akkor látszik, ha 30 napon belül esedékes vagy közel a csere km-e
  const services = list.filter(i => i.service && due(i)).sort(byUrgency);
  const group = (title, body, extra = "") => `<section class="lgroup"><h2 class="lmonth">${title}${extra}</h2><div class="rows">${body}</div></section>`;
  const qa = (act, ic, label) => `<button class="qbtn" data-act="${act}"><span class="qcirc"><svg viewBox="0 0 24 24" aria-hidden="true">${ROW_ICONS[ic]}</svg></span>${label}</button>`;
  let h = odometer(c) + `<div class="quick">${qa("km", "gauge", "Km")}${qa("addfuel", "fuel", "Tankolás")}${qa("addlog", "wrench", "Szerviz")}${qa("addcost", "receipt", "Kiadás")}</div>` + staleBanner();
  h += `<div class="lgroups">`;
  h += group("Teendők", urgent.length ? urgent.map(i => lrowHtml(i, true)).join("") : `<div class="empty">Minden rendben, 30 napon belül nem jár le semmi.</div>`);
  if (services.length) h += group("Karbantartás", services.map(meterRowHtml).join(""));
  if (missing.length) h += group("Még nincs megadva", missing.map(lrowHtml).join(""));
  const last = [...c.log].sort((a, b) => b.date.localeCompare(a.date))[0];
  h += group("Utolsó szerviz", last ? `<button class="lrow" data-entry="${last.id}">${rowIcon("wrench")}<span class="lt"><span class="t">${esc(last.title)}</span>
      <span class="s num">${fmtDate(last.date)}, ${fmtKm(last.km)}${last.place ? ", " + esc(last.place) : ""}</span></span>
      <span class="ld num">${last.cost ? fmtMoney(last.cost) : ""}</span>${CHEV}</button>` : `<div class="empty">Még nincs bejegyzés.</div>`);
  h += `</div>`;
  return h;
}

// sorok előtti ikonok tételtípus szerint
const ROW_ICONS = {
  rca: '<path d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6z"/>',
  rov: '<path d="M8 20L10 4M16 20L14 4M12 6v2M12 11v2M12 16v2"/>',
  itp: '<path d="M12 3l7 3v5c0 5-3.5 8.5-7 10-3.5-1.5-7-5-7-10V6z"/><path d="M9 12l2 2 4-4"/>',
  tax: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  oil: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
  timing: '<circle cx="8" cy="12" r="4"/><circle cx="17" cy="12" r="3"/><path d="M8 8l9 1M8 16l9-1"/>',
  custom: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 8 2.5 8h-17S6 15 6 9z"/><path d="M10.3 20a1.9 1.9 0 0 0 3.4 0"/>',
  id: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="9" cy="12" r="2"/><path d="M14 10.5h4M14 13.5h3"/>',
  wrench: '<path d="M14.5 6a4 4 0 0 0-5 5L4 16.5 7.5 20l5.5-5.5a4 4 0 0 0 5-5l-2.5 2.5-2.5-.5-.5-2.5z"/>',
  fuel: '<path d="M5 20V5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v15M4 20h11M5 10h9"/><path d="M14 8l3 3v6a1.5 1.5 0 0 0 3 0V9l-2-2"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  gauge: '<path d="M4 16a8 8 0 1 1 16 0"/><path d="M12 16l4-5"/>',
};
const rowIcon = (k, s = "gray") => {
  const key = k.startsWith("p:") ? "id" : k.startsWith("c:") ? "custom" : k;
  return `<span class="ico ${s}"><svg viewBox="0 0 24 24" aria-hidden="true">${ROW_ICONS[key] || ROW_ICONS.custom}</svg></span>`;
};
const CLIP = '<svg class="clip" viewBox="0 0 24 24" aria-label="csatolt irat"><path d="M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/></svg>';
const CHEV = '<svg class="lchev" viewBox="0 0 8 13" aria-hidden="true"><path d="M1 1l5.5 5.5L1 12"/></svg>';
// egy lista sor: pötty, név, jobbra dátum és hátralévő napok (km-es tételnél a hátralévő km)
function lrowHtml(i, showTag = false) {
  const right = i.service && i.s !== "none" ? esc(i.txt)
    : i.date ? `${shortDate(i.date)}<small>${daysText(i.date)}</small>` : "–";
  return `<button class="lrow" data-edit="${esc(i.k)}">
      ${rowIcon(i.k, i.s)}
      <span class="lt"><span class="t">${esc(i.t)}${i.att ? CLIP : ""}${showTag === true && i.personal ? ' <span class="tag">személyes</span>' : ""}</span><span class="s">${esc(i.sub)}</span></span>
      <span class="ld num ${i.s}">${right}</span>${CHEV}</button>`;
}
// karbantartás sor: név, hátralévő km, alatta vékony csík
function meterRowHtml(i) {
  return `<button class="lrow mrow" data-edit="${esc(i.k)}">${rowIcon(i.k, i.s)}
      <span class="lt"><span class="mtop"><span class="t">${esc(i.t)}</span><span class="ld num ${i.s}">${i.s === "none" ? "nincs megadva" : esc(i.txt)}</span></span>
      ${i.frac == null ? `<span class="s">${esc(i.sub)}</span>` : `<span class="meter"><i class="${i.s}" style="width:${Math.max(3, Math.round(i.frac * 100))}%"></i></span><span class="s">${esc(i.sub)}</span>`}</span>${CHEV}</button>`;
}
// Lejáratok hónapok szerint csoportosítva: pötty, név, jobbra dátum és hátralévő napok
function timeline(list, lastRow = "") {
  const dated = list.filter(i => i.date).sort((a, b) => a.date.localeCompare(b.date));
  const undated = list.filter(i => !i.date);
  const row = i => lrowHtml(i);
  const groups = [];
  for (const i of dated) {
    const m = monthLabel(i.date);
    if (!groups.length || groups[groups.length - 1].m !== m) groups.push({ m, items: [] });
    groups[groups.length - 1].items.push(i);
  }
  if (undated.length) groups.push({ m: "Nincs megadva", items: undated });
  return `<div class="lgroups">${groups.map(g => `<div class="lgroup"><p class="lmonth">${g.m}</p><div class="rows">${g.items.map(row).join("")}</div></div>`).join("")}${lastRow ? `<div class="lgroup"><div class="rows">${lastRow}</div></div>` : ""}</div>`;
}

function renderDocs(c, list) {
  const addRow = `<button class="lrow addrow" data-act="addcustom"><span class="ico add"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS.plus}</svg></span><span class="lt"><span class="t">Saját emlékeztető hozzáadása</span></span></button>`;
  return staleBanner() + `<section class="section">
    ${timeline(list.filter(i => !i.service), addRow)}</section>
    <section class="lgroup"><h2 class="lmonth">Karbantartás</h2><div class="rows">${list.filter(i => i.service).map(meterRowHtml).join("")}</div></section>
    <section class="section"><h2 class="h">Személyes</h2>
    ${timeline(personalItems(c))}</section>`;
}

function renderLog(c) {
  const seg = `<div class="segbar" role="tablist">${[["service", "Szerviz"], ["fuel", "Tankolás"], ["costs", "Költségek"]].map(([k, l]) =>
    `<button role="tab" aria-pressed="${logView === k}" data-lv="${k}">${l}</button>`).join("")}</div>`;
  if (logView === "fuel") return seg + renderFuel(c);
  if (logView === "costs") return seg + renderCosts(c);
  return seg + renderService(c);
}

function renderService(c) {
  const list = [...c.log].sort((a, b) => b.date.localeCompare(a.date) || b.km - a.km);
  const year = String(today().getFullYear());
  const totalYear = list.filter(e => e.date.startsWith(year)).reduce((s, e) => s + Number(e.cost || 0), 0);
  const total = list.reduce((s, e) => s + Number(e.cost || 0), 0);
  return `<section class="section">
    <div class="rows">${list.length ? list.map(entryHtml).join("")
      : `<div class="empty">Még nincs bejegyzés. A következő szerviz után add hozzá a fenti „+” gombbal.</div>`}</div>
    ${list.length ? `<div class="sum num"><span>${year}-ban ${fmtMoney(totalYear)}</span><span>Összesen ${fmtMoney(total)}, ${list.length} bejegyzés</span></div>` : ""}</section>`;
}

/* ---------- tankolás ---------- */
// Fogyasztás tele tank nélkül: az első tankolás utáni összes liter / az első és az utolsó tankolás közötti km.
// Egy-egy tankolásnál a tank szintje torzít, de sok tankolás után ez kiegyenlítődik.
function consumption(fills) {
  if (fills.length < 2) return null;
  const km = fills[fills.length - 1].km - fills[0].km;
  if (km < 300) return null; // túl rövid táv, még nem mond semmit
  const liters = fills.slice(1).reduce((s, f) => s + Number(f.liters), 0);
  return liters / km * 100;
}
function fuelStats(c) {
  const fills = [...c.fuel].sort((a, b) => a.km - b.km || a.date.localeCompare(b.date));
  const gap = {};
  fills.forEach((f, i) => { if (i) gap[f.id] = f.km - fills[i - 1].km; });
  // utóbbi időszak: a végéről visszafelé legalább 1500 km-nyi tankolás
  let start = fills.length - 1;
  while (start > 0 && fills[fills.length - 1].km - fills[start].km < 1500) start--;
  const recentFills = fills.slice(start);
  const avg = consumption(fills);
  const recent = recentFills.length < fills.length ? consumption(recentFills) : null;
  return { gap, avg, recent, totalKm: fills.length > 1 ? fills[fills.length - 1].km - fills[0].km : 0 };
}
const fmtL = n => nfmt(n, { maximumFractionDigits: 1, minimumFractionDigits: 1 });

function renderFuel(c) {
  const st = fuelStats(c);
  const list = [...c.fuel].sort((a, b) => b.date.localeCompare(a.date) || b.km - a.km);
  const year = String(today().getFullYear());
  const yearCost = c.fuel.filter(f => f.date.startsWith(year) && !f.covered).reduce((s, f) => s + Number(f.cost || 0), 0);
  const yearCovered = c.fuel.filter(f => f.date.startsWith(year) && f.covered).reduce((s, f) => s + Number(f.cost || 0), 0);
  let h = `<section class="section">`;
  if (list.length) h += `<div class="stats">
      <div><span class="big num">${st.avg != null ? fmtL(st.avg) : "–"}</span><span class="s">átlag l/100 km</span></div>
      <div><span class="big num">${st.recent != null ? fmtL(st.recent) : "–"}</span><span class="s">utóbbi 1500 km</span></div>
      <div><span class="big num">${nfmt(yearCost)}</span><span class="s">saját lej ${year}-ban</span></div></div>
    ${yearCovered ? `<p class="hint num">Céges kártyával fedezve ${year}-ban: ${fmtMoney(yearCovered)}. Ez nem számít bele a költségeidbe.</p>` : ""}`;
  h += `<div class="rows">${list.length ? list.map(f => `<button class="svc" data-fuel="${f.id}">
      <span class="svc-main"><span class="t num">${fmtL(Number(f.liters))} l${f.cost ? `, ${fmtMoney(f.cost)}` : ""}${f.covered ? ' <span class="tag covered">fedezve</span>' : ""}</span>
      <span class="s num">${fmtDate(f.date)}, ${fmtKm(f.km)}${f.cost && f.liters ? `, ${nfmt(f.cost / f.liters, { maximumFractionDigits: 2 })} lej/l` : ""}${f.station ? ", " + esc(f.station) : ""}</span></span>
      ${st.gap[f.id] != null ? `<span class="cons num">+${nfmt(st.gap[f.id])}<small>km</small></span>` : ""}</button>`).join("")
    : `<div class="empty">Még nincs tankolás. Pár tankolás után már a fogyasztást is látod.</div>`}</div>
    <p class="hint">Nem kell tele tankolni: a fogyasztást az összes tankolt literből és a megtett km-ből becsüli, ezért minél több tankolás van beírva, annál pontosabb${st.totalKm ? ` (most ${fmtKm(st.totalKm)} alapján)` : ""}. Minden tankolás a km-órát is frissíti.</p></section>`;
  return h;
}

function fuelForm(c, f) {
  const isNew = !f; f = f || { date: iso(today()), km: c.km, full: true };
  const scanRow = isNew ? `<div class="fgroup att scan"><label class="arow"><svg class="clip" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.5"/></svg><span class="lt"><span class="t">Blokk fotózása</span><span class="s" id="scan-s">a liter, az összeg, a dátum és a kút magától kitöltődik</span></span>${CHEV}<input type="file" accept="image/*" capture="environment" id="scan-in" hidden></label></div>` : "";
  const form = sheet(`<h2>${isNew ? "Új tankolás" : "Tankolás"}</h2>${scanRow}
    <div class="row2">${field("date", "Dátum", `type="date" required value="${v(f.date)}"`)}${field("km", "Km-állás", `type="number" inputmode="numeric" required min="0" data-odo value="${v(f.km)}"`)}</div>
    <div class="row2">${field("liters", "Liter", `type="number" inputmode="decimal" step="any" required min="0.1" value="${v(f.liters)}"`)}${field("cost", "Fizetve (lej)", `type="number" inputmode="decimal" step="any" value="${v(f.cost || "")}"`)}</div>
    ${field("station", "Benzinkút", `value="${v(f.station)}" placeholder="pl. OMV Florești"`)}
    <label class="check"><input type="checkbox" id="f-covered" name="covered" ${f.covered ? "checked" : ""}><span>Céges kártyával fizettem</span></label>
    <p class="hint">Ha be van kapcsolva, nem számít bele a saját költségeidbe.</p>`,
    d => {
      if (kmBlocked(form, c, d.date, Number(d.km), isNew ? null : f.id)) return false;
      const data = { date: d.date, km: Number(d.km), liters: Number(d.liters), cost: d.cost ? Number(d.cost) : 0, station: d.station.trim(), full: f.full !== false, covered: !!d.covered };
      if (isNew) c.fuel.push({ id: uid(), ...data }); else Object.assign(f, data);
      if (data.km > c.km) { c.km = data.km; c.kmDate = data.date; }
      if (isNew) toast("Tankolás mentve.");
    },
    isNew ? "" : `<button type="button" class="btn danger" data-del>Törlés</button>`);
  if (!isNew) form.querySelector("[data-del]").onclick = () => confirmIn(form, "Törlöd ezt a tankolást?", () => { c.fuel = c.fuel.filter(x => x.id !== f.id); });
  if (isNew) wireScan(form);
}
// km-óra leolvasása a műszerfal fotójáról: kamera gomb a km-mezőben
const CAM = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8a2 2 0 0 1 2-2h2l1.5-2h5L16 6h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="13" r="3.5"/></svg>';
function wireOdo(inp) {
  const fld = inp.closest(".field"), lbl = fld.querySelector(".label"), base = lbl.textContent;
  const b = document.createElement("button");
  b.type = "button"; b.className = "odo"; b.innerHTML = CAM; b.setAttribute("aria-label", "Km-óra fényképezése");
  const fi = document.createElement("input");
  fi.type = "file"; fi.accept = "image/*"; fi.setAttribute("capture", "environment"); fi.hidden = true;
  fld.append(b, fi);
  const msg = (t, cls = "") => { lbl.innerHTML = t ? `${esc(base)} <span class="odost ${cls}">· ${t}</span>` : esc(base); };
  b.addEventListener("click", e => { e.preventDefault(); if (!b.disabled) fi.click(); });
  fi.onchange = async () => {
    const file = fi.files[0]; fi.value = "";
    if (!file) return;
    b.disabled = true; fld.classList.add("busy"); msg("km-óra olvasása…");
    try {
      await loadReceipt();
      const ref = Number(numVal(inp.value)) || 0;   // a mezőben lévő eddigi km-állás (új autónál üres)
      const r = await Receipt.odometer(file, ref, (i, n) => msg(`km-óra olvasása… ${i}/${n}`));
      if (!inp.isConnected) return;
      if (r.km == null) { msg("nem találtam, fotózd közelebbről", "err"); return; }
      inp.value = r.km; fld.classList.add("filled"); inp.dispatchEvent(new Event("input", { bubbles: true }));
      msg(r.sure ? "a fotóról, nézd át" : "nem biztos, nézd meg", r.sure ? "ok" : "err");
    } catch (e) {
      msg(navigator.onLine ? "hiba, próbáld újra" : "az első használathoz internet kell", "err");
    } finally { b.disabled = false; fld.classList.remove("busy"); }
  };
}
// tankolási blokk fényképéből kitölti a mezőket (a felismerés a telefonon fut, a kép nem megy el sehova)
let receiptLoad = null;
function loadReceipt() {
  if (!receiptLoad) receiptLoad = new Promise((res, rej) => {
    const s = document.createElement("script"); s.src = "receipt.js"; s.onload = res;
    s.onerror = () => { receiptLoad = null; s.remove(); rej(new Error("offline")); };
    document.head.appendChild(s);
  });
  return receiptLoad;
}
function wireScan(form) {
  const inp = form.querySelector("#scan-in"), row = inp.closest(".arow"), st = form.querySelector("#scan-s");
  const msg = (t, cls = "") => { st.textContent = t; row.dataset.state = cls; };
  inp.onchange = async () => {
    const file = inp.files[0]; inp.value = "";
    if (!file || row.dataset.state === "busy") return;
    msg("Olvasom a blokkot… (első alkalommal kb. fél perc)", "busy");
    try {
      await loadReceipt();
      const r = await Receipt.scan(file, n => msg(n === 1 ? "Olvasom a blokkot… 1/2" : "Olvasom a blokkot… 2/2", "busy"));
      if (!form.isConnected) return;
      const set = (id, val) => { if (val == null || val === "") return; const el = form.querySelector("#f-" + id); el.value = val; el.closest(".field").classList.add("filled"); };
      set("date", r.date && r.date <= iso(today()) ? r.date : null);
      set("liters", r.liters != null ? String(r.liters) : null);
      set("cost", r.total != null ? String(r.total) : null);
      set("station", r.station);
      set("km", r.km != null ? String(r.km) : null);   // céges kártyás blokkon rajta van
      const cov = form.querySelector("#f-covered");
      if (r.fleet && cov && !cov.checked) cov.checked = true;   // céges (flotta) kártya: nem a saját költség
      const got = ["liters", "total", "date", "station"].filter(k => r[k] != null).length;
      if (!got) { msg("Nem sikerült kiolvasni. Próbáld újra közelebbről, jó fényben, egyenesen.", "err"); return; }
      const notes = [];
      if (r.litersGuessed) notes.push("A litert az összegből számoltam.");
      if (r.totalGuessed) notes.push("Az összeget a liter × egységár adja.");
      if (r.fleet) notes.push("Céges kártya: bekapcsoltam a „Céges kártyával fizettem” kapcsolót.");
      notes.push(r.km != null ? "A km is a blokkról jött." : "A km-t írd be, vagy fotózd le a km-órát.");
      msg(`Kitöltve, nézd át. ${notes.join(" ")}`, r.litersGuessed || r.totalGuessed ? "err" : "ok");
      if (r.km == null) { const km = form.querySelector("#f-km"); km.focus(); km.select && km.select(); }
    } catch (e) {
      msg(navigator.onLine ? "Hiba történt az olvasáskor. Próbáld újra." : "Az első használathoz internet kell (a felismerő letöltése).", "err");
    }
  };
}

/* ---------- költségek ---------- */
function yearCosts(c, year) {
  const by = Object.fromEntries(Object.keys(COST_CATS).map(k => [k, 0]));
  let covered = 0;
  c.fuel.forEach(f => { if (f.date.startsWith(year)) { if (f.covered) covered += Number(f.cost || 0); else by.fuel += Number(f.cost || 0); } });
  c.log.forEach(e => { if (e.date.startsWith(year)) by.service += Number(e.cost || 0); });
  c.costs.forEach(x => { if (x.date.startsWith(year)) by[x.cat in by ? x.cat : "other"] += Number(x.amount || 0); });
  const total = Object.values(by).reduce((a, b) => a + b, 0);
  // megtett km az évben a tankolások és szervizek km-állásaiból (közelítés)
  const kms = [...c.fuel, ...c.log].filter(e => e.date.startsWith(year)).map(e => Number(e.km));
  const driven = kms.length > 1 ? Math.max(...kms) - Math.min(...kms) : 0;
  return { by, total, driven, covered };
}
function costYears(c) {
  const ys = new Set([String(today().getFullYear())]);
  [...c.fuel, ...c.log].forEach(e => ys.add(e.date.slice(0, 4)));
  c.costs.forEach(x => ys.add(x.date.slice(0, 4)));
  return [...ys].sort().reverse();
}
const COST_ICONS = { fuel: "fuel", service: "wrench", rca: "rca", rov: "rov", itp: "itp", tax: "tax", license: "id", idcard: "id", passport: "id", other: "receipt" };
function renderCosts(c) {
  const years = costYears(c).slice(0, 4).reverse();   // a legutóbbi 4 év, időrendben
  if (!years.includes(costYear)) costYear = years[years.length - 1];
  const y = yearCosts(c, costYear);
  const rows = Object.entries(y.by).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const max = rows.length ? rows[0][1] : 1;
  let h = `<section class="section">`;
  if (years.length > 1) h += `<div class="segbar years" style="grid-template-columns:repeat(${years.length},1fr)" role="tablist">${years.map(yr =>
    `<button role="tab" aria-pressed="${yr === costYear}" data-year="${yr}">${yr}</button>`).join("")}</div>`;
  h += `<div class="costhead"><span class="big num">${fmtMoney(y.total)}</span>
    <span class="hint num">${costYear}-ban${y.driven > 500 && y.total ? `, kb. ${nfmt(y.total / y.driven, { maximumFractionDigits: 2 })} lej/km` : ""}.${y.covered ? ` Céges kártyával fedezve: ${fmtMoney(y.covered)}, ez nincs benne.` : ""}</span></div>`;
  h += rows.length ? `<div class="rows" role="table" aria-label="Költségek kategóriánként, ${costYear}">${rows.map(([k, val]) => `<div class="lrow crow" role="row">
      ${rowIcon(COST_ICONS[k] || "receipt")}
      <span class="lt" role="cell"><span class="t">${COST_CATS[k]}</span><span class="ctrack" role="presentation"><i style="width:${Math.max(2, val / max * 100)}%"></i></span></span>
      <span class="ld num" role="cell">${nfmt(val)} lej<small>${Math.round(val / y.total * 100)}%</small></span></div>`).join("")}</div>`
    : `<div class="rows"><div class="empty">${costYear}-ban még nincs rögzített kiadás.</div></div>`;
  h += `</section>`;
  const manual = c.costs.filter(x => x.date.startsWith(costYear)).sort((a, b) => b.date.localeCompare(a.date));
  h += `<section class="lgroup"><h2 class="lmonth">Egyéb kiadások</h2>
    <div class="rows">${manual.length ? manual.map(x => `<button class="lrow" data-cost="${x.id}">${rowIcon(COST_ICONS[x.cat] || "receipt")}
      <span class="lt"><span class="t">${COST_CATS[x.cat] || "Egyéb"}${x.note ? `: ${esc(x.note)}` : ""}</span><span class="s num">${fmtDate(x.date)}</span></span>
      <span class="ld num">${fmtMoney(x.amount)}</span>${CHEV}</button>`).join("")
      : `<div class="empty">RCA, rovinieta, ITP, adó vagy bármi más (pl. mosás, parkolás). Új kiadás a fenti „+” gombbal.</div>`}</div>
    <p class="setnote">A tankolások, a szervizek és a megújítások ára magától bekerül.</p></section>`;
  return h;
}
function costForm(c, x) {
  const isNew = !x; x = x || { date: iso(today()), cat: "rca" };
  const form = sheet(`<h2>${isNew ? "Új kiadás" : "Kiadás"}</h2>
    <label class="field"><span class="label">Mire</span><select id="f-cat" name="cat">${MANUAL_CATS.map(k => `<option value="${k}" ${x.cat === k ? "selected" : ""}>${COST_CATS[k]}</option>`).join("")}</select></label>
    <div class="row2">${field("amount", "Összeg (lej)", `type="number" inputmode="decimal" step="any" required min="0" value="${v(x.amount)}"`)}${field("date", "Dátum", `type="date" required value="${v(x.date)}"`)}</div>
    ${field("note", "Megjegyzés", `value="${v(x.note)}" placeholder="pl. Allianz, 12 hónap"`)}`,
    d => {
      const data = { cat: d.cat, amount: Number(d.amount), date: d.date, note: d.note.trim() };
      if (isNew) c.costs.push({ id: uid(), ...data }); else Object.assign(x, data);
      costYear = data.date.slice(0, 4);
    },
    isNew ? "" : `<button type="button" class="btn danger" data-del>Törlés</button>`);
  if (!isNew) form.querySelector("[data-del]").onclick = () => confirmIn(form, "Törlöd ezt a kiadást?", () => { c.costs = c.costs.filter(y => y.id !== x.id); });
}

function remindText() {
  const r = [...S.settings.remind].sort((a, b) => b - a);
  return r.length ? r.join(", ") + " nappal" : "nem";
}

function renderSettings() {
  const r = S.settings.remind, theme = S.settings.theme || "system";
  const T = {
    system: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
    light: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    dark: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  };
  const check = '<svg class="chk" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const group = (title, body, note = "") => `<section class="lgroup"><h2 class="lmonth">${title}</h2><div class="rows">${body}</div>${note ? `<p class="setnote">${note}</p>` : ""}</section>`;
  return `<div class="topbar"><span></span><span></span><button class="circ" data-act="closeset" aria-label="Bezárás"><svg viewBox="0 0 24 24">${ICONS.close}</svg></button></div>
  <h1 class="pagetitle">Beállítások</h1>
  <div class="setlist">
    <section class="lgroup"><h2 class="lmonth">Megjelenés</h2>
      <div class="segbar theme" role="radiogroup" aria-label="Megjelenés">${[["system", "Rendszer"], ["light", "Világos"], ["dark", "Sötét"]].map(([k, l]) =>
        `<button role="radio" aria-checked="${theme === k}" aria-pressed="${theme === k}" data-theme-set="${k}"><svg viewBox="0 0 24 24" aria-hidden="true">${T[k]}</svg>${l}</button>`).join("")}</div>
      <p class="setnote">${theme === "system" ? (ANDROID ? "A telefon" : "Az iPhone") + " beállítását követi, este magától sötétre vált." : theme === "dark" ? "Mindig sötét." : "Mindig világos."}</p></section>

    ${group("Autók", S.cars.map(c => `<button class="lrow" data-caredit="${c.id}">
        <span class="miniplate"><i>RO</i><b>${esc(c.plate || "–")}</b></span>
        <span class="lt"><span class="t">${esc(c.name)}</span><span class="s">${esc(c.model || "")}${c.year ? ", " + esc(c.year) : ""}</span></span>${CHEV}</button>`).join("") +
      `<button class="lrow" data-act="addcar"><span class="lt"><span class="t act">Új autó hozzáadása</span></span>${CHEV}</button>`)}

    ${group("Naptár emlékeztetők", REMIND_OPTIONS.map(d => `<button class="lrow" role="menuitemcheckbox" aria-checked="${r.includes(d)}" data-remind="${d}">
        <span class="lt"><span class="t">${d === 1 ? "1 nappal előtte" : d + " nappal előtte"}</span></span>${check}</button>`).join("") +
      `<button class="lrow" data-act="calall"><span class="lt"><span class="t act">Minden lejárat a Naptárba</span><span class="s">autók és személyes iratok</span></span>${CHEV}</button>`,
      "A Naptár reggel 9-kor szól. Dátumváltozás után add hozzá újra.")}

    ${group("Biztonsági mentés", `<button class="lrow" data-act="export" ${S.cars.length ? "" : "disabled"}>
        <span class="lt"><span class="t act">Mentés készítése</span><span class="s">${S.lastBackup ? "Utolsó mentés: " + fmtDate(S.lastBackup) : "Még nem készült mentés"}</span></span>${CHEV}</button>
      <button class="lrow" data-act="import"><span class="lt"><span class="t">Visszaállítás mentésből</span></span>${CHEV}</button>`,
      ANDROID ? "Az adatok csak ezen a telefonon vannak. Néha ments a Google Drive-ra." : "Az adatok csak ezen a telefonon vannak. Néha ments a Fájlokba vagy az iCloud Drive-ra.")}

    <p class="appfoot">Garázs napló ${APP_VERSION}</p>
  </div>`;
}

/* ---------- lapok (űrlapok) ---------- */
// Ablak iPhone-stílusban: fent Mégse / cím / Mentés, a mezők csoportos listában, a többi gomb alul.
function sheet(html, onSave, extraActions = "") {
  const el = $("#sheet");
  // az első <h2> lesz a fejléc címe
  const m = html.match(/<h2>([\s\S]*?)<\/h2>/);
  const title = m ? m[1] : "";
  if (m) html = html.replace(m[0], "");
  el.innerHTML = `<div class="sheet-bg"><form class="sheet ios" id="sf" novalidate>
    <div class="shead"><button type="button" class="sbtn" data-close>${onSave ? "Mégse" : "Bezárás"}</button>
      <h2 class="stitle">${title}</h2>${onSave ? '<button class="sbtn ssave" type="submit">Mentés</button>' : "<span></span>"}</div>
    ${html}
    <div class="actions">${extraActions}</div></form></div>`;
  const form = $("#sf");
  groupFields(form);
  enhanceInputs(form);
  form.querySelectorAll("[data-odo]").forEach(wireOdo);
  form.addEventListener("submit", e => {
    e.preventDefault();
    for (const inp of form.querySelectorAll("[data-num]")) {
      const v = numVal(inp.value);
      inp.value = v;
      inp.setCustomValidity(v && !isFinite(Number(v)) ? "Ide csak számot írj, pl. 32,5" : "");
    }
    if (!form.checkValidity()) { form.reportValidity(); return; }
    const f = Object.fromEntries(new FormData(form));
    if (onSave(f) !== false) { save(); closeSheet(); render(); checkStaleAfterSave(); }
  });
  el.querySelector(".sheet-bg").addEventListener("click", e => { if (e.target.classList.contains("sheet-bg")) closeSheet(); });
  return form;
}
// az egymás utáni mezőket (és a két oszlopos sorokat) egy-egy csoportos listába rendezi
function groupFields(form) {
  let group = null;
  for (const node of [...form.children]) {
    const isField = node.matches(".field, .row2, label.check");
    if (!isField) { group = null; continue; }
    if (!group) { group = document.createElement("div"); group.className = "fgroup"; node.before(group); }
    if (node.matches(".row2")) { [...node.children].forEach(ch => group.appendChild(ch)); node.remove(); }
    else group.appendChild(node);
  }
}
const closeSheet = () => { $("#sheet").innerHTML = ""; };
const field = (id, label, attrs = "") => {
  // a type="number" mezőket iPhone-on nehéz javítani (kurzor, kijelölés, vessző), ezért szövegmezők számbillentyűzettel
  if (/type="number"/.test(attrs)) attrs = attrs.replace(/type="number"/, 'type="text" data-num autocomplete="off"').replace(/\s(min|step)="[^"]*"/g, "");
  return `<label class="field"><span class="label">${label}</span><input id="f-${id}" name="${id}" ${attrs}></label>`;
};
// a beírt szám egységesítése: szóköz ki, tizedesvessző pontra
const numVal = v => String(v).replace(/\s/g, "").replace(",", ".");
// törlés gomb (×) a szöveges mezőkbe, és a számmezők tartalma koppintáskor kijelölődik
function enhanceInputs(form) {
  form.querySelectorAll(".field input:not([type=date]):not([type=checkbox]):not([type=radio]):not([type=file])").forEach(inp => {
    if (!inp.placeholder) inp.placeholder = " ";
    const b = document.createElement("button");
    b.type = "button"; b.className = "clr"; b.tabIndex = -1; b.setAttribute("aria-label", "Mező törlése");
    b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9 9l6 6M15 9l-6 6"/></svg>';
    b.addEventListener("pointerdown", e => e.preventDefault());   // a mező maradjon fókuszban
    b.onclick = () => { inp.value = ""; inp.dispatchEvent(new Event("input", { bubbles: true })); inp.focus(); };
    inp.after(b);
    if (inp.hasAttribute("data-num")) {
      // koppintásra az egész szám kijelölődik, így rögtön átírható; az elengedés ne szüntesse meg a kijelölést
      let keep = false;
      inp.addEventListener("focus", () => { inp.select(); keep = true; });
      inp.addEventListener("pointerup", e => { if (keep) { e.preventDefault(); inp.select(); keep = false; } });
      inp.addEventListener("mouseup", e => { if (keep) e.preventDefault(); });
    }
  });
}
const v = s => esc(s ?? "");

function confirmIn(form, text, onYes) {
  const box = document.createElement("div");
  box.className = "confirm";
  box.innerHTML = `<p>${text}</p><div class="confirm-btns"><button type="button" class="btn ghost" data-no>Mégse</button><button type="button" class="btn danger" data-yes>Igen, törlés</button></div>`;
  form.querySelector(".actions").before(box);
  box.querySelector("[data-no]").onclick = () => box.remove();
  box.querySelector("[data-yes]").onclick = () => { onYes(); save(); closeSheet(); render(); };
}

function carForm(c) {
  const isNew = !c;
  c = c || {};
  const form = sheet(`<h2>${isNew ? "Új autó" : "Autó adatai"}</h2>
    ${field("name", "Megnevezés", `required value="${v(c.name)}" placeholder="pl. Apu autója"`)}
    <div class="row2">${field("plate", "Rendszám", `value="${v(c.plate)}" placeholder="CJ 01 ABC" autocapitalize="characters"`)}${field("year", "Évjárat", `type="number" inputmode="numeric" value="${v(c.year)}"`)}</div>
    ${field("model", "Márka, típus", `value="${v(c.model)}" placeholder="pl. Dacia Logan 1.5 dCi"`)}
    ${field("km", "Km-óra állás", `type="number" inputmode="numeric" required min="0" data-odo value="${v(c.km)}"`)}`,
    f => {
      const data = { name: f.name.trim(), plate: f.plate.trim().toUpperCase(), year: f.year, model: f.model.trim(), km: Number(f.km) };
      if (isNew) {
        const id = uid();
        S.cars.push({ id, ...data, kmDate: iso(today()), docs: {}, notes: {}, log: [], custom: [], fuel: [], costs: [], pdocs: {}, pnotes: {}, links: {},
          ...Object.fromEntries(SERVICE_KEYS.map(k => [k, { date: "", km: data.km, everyKm: SERVICES[k].everyKm, everyMonths: SERVICES[k].everyMonths }])) });
        S.sel = id; tab = "docs";
        toast("Autó hozzáadva. Most add meg a lejáratokat.");
      } else Object.assign(c, data);
    },
    isNew ? "" : `<button type="button" class="btn danger" data-delcar>Autó törlése</button>`);
  const del = form.querySelector("[data-delcar]");
  const heir = S.cars.find(x => x.id !== c.id);
  const vaultNote = Vault.isSetUp() ? (heir ? ` Az Iratok mappában lévő iratai nem törlődnek, átkerülnek ide: ${esc(heir.plate || heir.name)}.` : " Az Iratok mappában lévő iratai nem törlődnek.") : "";
  if (del) del.onclick = () => confirmIn(form, `Biztosan törlöd: <b>${esc(c.name)}</b>? Minden lejárata és szervizbejegyzése is törlődik.${vaultNote}`, () => {
    S.cars = S.cars.filter(x => x.id !== c.id); S.sel = S.cars[0]?.id ?? null; tab = "home";
    setTimeout(() => Vault.refresh(), 0);
  });
}

function docForm(c, k) {
  if (SERVICES[k]) {
    const o = c[k], def = SERVICES[k];
    const form = sheet(`<h2>${def.t}</h2>
      <button type="button" class="btn wide" data-renew>${def.t} megtörtént: új csere rögzítése</button>
      <p class="hint">Vagy javítsd a mostani adatokat. ${def.hint} Amelyik előbb jön, a km vagy az idő, az számít.</p>
      <div class="row2">${field("date", "Utolsó csere", `type="date" required value="${v(o.date)}"`)}${field("km", "Km-állás akkor", `type="number" inputmode="numeric" required value="${v(o.km)}"`)}</div>
      <div class="row2">${field("everyKm", "Csere km-enként", `type="number" inputmode="numeric" required value="${v(o.everyKm)}"`)}${field("everyMonths", "vagy hónaponként", `type="number" inputmode="numeric" required value="${v(o.everyMonths)}"`)}</div>`,
      f => { c[k] = { date: f.date, km: Number(f.km), everyKm: Number(f.everyKm), everyMonths: Number(f.everyMonths) }; },
      o.date ? `<button type="button" class="btn ghost" data-cal>Naptárba</button>` : "");
    const cal = form.querySelector("[data-cal]");
    if (cal) cal.onclick = () => exportCalendar([c], k);
    form.querySelector("[data-renew]").onclick = () => serviceSwapForm(c, k);
    return;
  }
  if (k.startsWith("p:")) return personalForm(c, k.slice(2));
  if (k.startsWith("c:")) {
    const x = c.custom.find(y => "c:" + y.id === k);
    return customForm(c, x);
  }
  const t = DOC_TYPES.find(d => d[0] === k);
  const hist = c.costs.filter(x => x.cat === k).sort((a, b) => b.date.localeCompare(a.date));
  const form = sheet(`<h2>${t[1]}</h2><p class="hint">${t[2]}, ${esc(c.name)}${c.docs[k] ? `: ${fmtDate(c.docs[k])}, ${daysText(c.docs[k])}` : ""}</p>
    <button type="button" class="btn wide" data-renew>Megújítás: új lejárat és ár</button>
    <p class="hint">Vagy javítsd a mostani adatokat:</p>
    ${field("exp", "Lejárat dátuma", `type="date" value="${v(c.docs[k])}"`)}
    ${field("note", "Megjegyzés", `value="${v(c.notes[k])}" placeholder="pl. biztosító, kötvényszám"`)}
    <p class="hint">Hagyd üresen a dátumot, ha erre az autóra nem vonatkozik.</p>
    ${attachHtml(c, k)}
    ${historyHtml(hist)}`,
    f => { c.docs[k] = f.exp; c.notes[k] = f.note.trim(); },
    c.docs[k] ? `<button type="button" class="btn ghost" data-cal>Naptárba</button>` : "");
  const cal = form.querySelector("[data-cal]");
  if (cal) cal.onclick = () => exportCalendar([c], k);
  wireAttach(form, c, k);
  form.querySelector("[data-renew]").onclick = () => renewForm({
    title: `${t[1]} megújítása`, sub: esc(c.name), old: c.docs[k], months: RENEW_MONTHS[k], presets: PRESETS[k], note: c.notes[k], fromToday: k === "itp",
    save: f => { c.docs[k] = f.exp; c.notes[k] = f.note; c.costs.push({ id: uid(), cat: k, amount: f.amount, date: f.paid, note: f.note }); }
  });
}

function personalForm(c, k) {
  const t = PERSONAL_TYPES.find(d => d[0] === k), P = { docs: c.pdocs, notes: c.pnotes };
  const hist = c.costs.filter(x => x.cat === k).sort((a, b) => b.date.localeCompare(a.date));
  const form = sheet(`<h2>${t[1]}</h2><p class="hint">${t[2]}, ${esc(c.name)}${P.docs[k] ? `: ${fmtDate(P.docs[k])}, ${daysText(P.docs[k])}` : ""}</p>
    <button type="button" class="btn wide" data-renew>Megújítás: új lejárat és ár</button>
    <p class="hint">Vagy javítsd a mostani adatokat:</p>
    ${field("exp", "Lejárat dátuma", `type="date" value="${v(P.docs[k])}"`)}
    ${field("note", "Megjegyzés", `value="${v(P.notes[k])}" placeholder="pl. kategóriák: B"`)}
    ${attachHtml(c, "p:" + k)}
    ${historyHtml(hist)}`,
    f => { P.docs[k] = f.exp; P.notes[k] = f.note.trim(); },
    P.docs[k] ? `<button type="button" class="btn ghost" data-cal>Naptárba</button>` : "");
  const cal = form.querySelector("[data-cal]");
  if (cal) cal.onclick = () => exportCalendar([c], "p:" + k, true);
  wireAttach(form, c, "p:" + k);
  form.querySelector("[data-renew]").onclick = () => renewForm({
    title: `${t[1]} megújítása`, sub: esc(c.name), old: P.docs[k], months: RENEW_MONTHS[k], note: P.notes[k],
    save: f => { P.docs[k] = f.exp; P.notes[k] = f.note; c.costs.push({ id: uid(), cat: k, amount: f.amount, date: f.paid, note: f.note }); }
  });
}

/* ---------- irat csatolása egy lejárathoz (az Iratok mappából) ---------- */
function attachHtml(c, k) {
  const id = (c.links || {})[k];
  if (!id) return `<div class="fgroup att"><button type="button" class="arow" data-att="add">${CLIP}<span class="lt"><span class="t">Irat csatolása</span><span class="s">pl. a kötvény vagy az igazolás az Iratok mappából</span></span>${CHEV}</button></div>`;
  const name = Vault.fileName(id);
  return `<div class="fgroup att">
    <button type="button" class="arow" data-att="open">${CLIP}<span class="lt"><span class="t">${name ? esc(name) : "Csatolt irat"}</span><span class="s">megnyitás ${ANDROID ? "feloldással" : "Face ID-val vagy jelkóddal"}</span></span>${CHEV}</button>
    <button type="button" class="arow" data-att="change"><span class="lt"><span class="t">Másik irat csatolása</span></span></button>
    <button type="button" class="arow red" data-att="del"><span class="lt"><span class="t">Irat leválasztása</span></span></button></div>`;
}
function wireAttach(form, c, k) {
  const link = id => { c.links = c.links || {}; c.links[k] = id; save(); render(); toast("Irat csatolva."); };
  form.querySelectorAll("[data-att]").forEach(b => b.onclick = () => {
    const a = b.dataset.att;
    if (a === "del") { delete c.links[k]; save(); closeSheet(); render(); toast("Irat leválasztva."); return; }
    closeSheet();   // a Face ID-t még ebben a koppintásban kell indítani
    if (a === "open") Vault.openFile(c.links[k], () => { delete c.links[k]; save(); render(); toast("A csatolt irat már nincs meg az Iratok mappában, ezért leválasztottam."); });
    else Vault.pick(link);
  });
}

/* ---------- megújítás / csere ---------- */
const RENEW_MONTHS = { rca: 12, rov: 12, itp: 24, tax: 12, license: 120, idcard: 120, passport: 120 };
// gyors időtartam-gombok: [felirat, hónap, nap]
const PRESETS = {
  rca: [["1 hónap", 1], ["6 hónap", 6], ["12 hónap", 12]],
  rov: [["30 nap", 0, 30], ["90 nap", 0, 90], ["12 hónap", 12]],
  itp: [["1 év", 12], ["2 év", 24]],
};
function addPeriod(base, months, days) {
  const d = parseDate(base);
  if (months) addMonths(d, months);
  if (days) d.setDate(d.getDate() + days);
  return iso(d);
}
// a régi lejárattól számol, ha az még nem múlt el; különben mától
const renewBase = old => old && parseDate(old) >= today() ? old : iso(today());

function historyHtml(list) {
  if (!list.length) return "";
  return `<div class="hist"><span class="label">Korábbi megújítások</span>${list.slice(0, 5).map(x =>
    `<div class="hrow num"><span>${fmtDate(x.date)}${x.note ? ", " + esc(x.note) : ""}</span><b>${fmtMoney(x.amount)}</b></div>`).join("")}</div>`;
}

function renewForm(o) {
  // ITP-nél az új érvényesség a vizsga napjától számít, a többinél a régi lejárattól
  const base = o.fromToday ? iso(today()) : renewBase(o.old);
  const form = sheet(`<h2>${esc(o.title)}</h2>
    <p class="hint">${o.sub}${o.old ? `, eddig: ${fmtDate(o.old)}` : ""}${o.fromToday ? ". Az új érvényesség a vizsga napjától, mától számít." : ""}</p>
    ${o.presets ? `<div class="presets">${o.presets.map(([l, m, d]) => `<button type="button" class="toggle" data-m="${m || 0}" data-d="${d || 0}">${l}</button>`).join("")}</div>` : ""}
    ${field("exp", "Új lejárat", `type="date" required value="${addPeriod(base, o.months)}"`)}
    <div class="row2">${field("amount", "Ár (lej)", `type="number" inputmode="decimal" step="any" min="0" required`)}${field("paid", "Fizetve", `type="date" required value="${iso(today())}"`)}</div>
    ${field("note", "Megjegyzés", `value="${v(o.note)}" placeholder="pl. biztosító neve"`)}
    <p class="hint">${o.costHint || "Az ár magától bekerül a Napló / Költségek közé."}</p>`,
    f => {
      o.save({ exp: f.exp, amount: Number(f.amount), paid: f.paid, note: f.note.trim() });
      toast(`Megújítva, új lejárat: ${fmtDate(f.exp)}`);
    });
  form.querySelectorAll("[data-m]").forEach(b => b.onclick = () => {
    form.querySelector("#f-exp").value = addPeriod(base, Number(b.dataset.m), Number(b.dataset.d));
    form.querySelectorAll("[data-m]").forEach(x => x.setAttribute("aria-pressed", x === b));
  });
  setTimeout(() => form.querySelector("#f-amount").focus(), 50);
}

function serviceSwapForm(c, k) {
  const def = SERVICES[k];
  const form = sheet(`<h2>${def.t}: új csere</h2><p class="hint">${esc(c.name)}. Bekerül a szervizkönyvbe, és innen számolja a következőt.</p>
    <div class="row2">${field("date", "Dátum", `type="date" required value="${iso(today())}"`)}${field("km", "Km-állás", `type="number" inputmode="numeric" required min="0" data-odo value="${c.km}"`)}</div>
    <div class="row2">${field("cost", "Ár (lej)", `type="number" inputmode="decimal" step="any" min="0" required`)}${field("place", "Szerviz neve", "")}</div>
    ${field("title", "Mit csináltak", `value="${def.t}${k === "oil" ? " és szűrők" : ""}" required`)}`,
    f => {
      const km = Number(f.km);
      if (kmBlocked(form, c, f.date, km, null)) return false;
      c.log.push({ id: uid(), date: f.date, km, title: f.title.trim(), place: f.place.trim(), cost: Number(f.cost) });
      c[k] = { ...c[k], date: f.date, km };
      if (km > c.km) { c.km = km; c.kmDate = f.date; }
      toast(`${def.t} rögzítve. A következő: ${fmtKm(km + Number(c[k].everyKm))}.`);
    });
}

function customKmRenew(c, x) {
  sheet(`<h2>${esc(x.title)}: megtörtént</h2><p class="hint">${esc(c.name)}, most ${fmtKm(c.km)}</p>
    ${field("km", "Következő figyelmeztetés ennél a km-nél", `type="number" inputmode="numeric" required min="0" value="${Number(c.km) + Math.max(1000, Number(x.km) - Number(x.startKm ?? x.km))}"`)}
    <div class="row2">${field("amount", "Ár (lej)", `type="number" inputmode="decimal" step="any" min="0" required`)}${field("paid", "Dátum", `type="date" required value="${iso(today())}"`)}</div>
    <p class="hint">Az ár magától bekerül a Napló / Költségek közé.</p>`,
    f => {
      x.km = Number(f.km); x.startKm = Number(c.km);
      c.costs.push({ id: uid(), cat: "other", amount: Number(f.amount), date: f.paid, note: x.title });
      toast("Rögzítve.");
    });
}

function customForm(c, x) {
  const isNew = !x; x = x || {};
  const mode = x.mode === "km" ? "km" : "date";
  const form = sheet(`<h2>${isNew ? "Saját emlékeztető" : esc(x.title)}</h2>
    ${field("title", "Megnevezés", `required value="${v(x.title)}" placeholder="pl. Nyári gumi felrakása"`)}
    <div class="field"><span class="label">Mikor figyelmeztessen?</span>
      <div class="seg" role="radiogroup">
        <label><input type="radio" name="mode" value="date" ${mode === "date" ? "checked" : ""}><span>Dátum szerint</span></label>
        <label><input type="radio" name="mode" value="km" ${mode === "km" ? "checked" : ""}><span>Km-állás szerint</span></label>
      </div></div>
    <div data-mode="date">${field("date", "Dátum", `type="date" value="${v(x.date)}"`)}${x.date ? `<p class="hint num" style="margin-top:4px">${daysText(x.date)}</p>` : ""}</div>
    <div data-mode="km">${field("km", "Ennél a km-állásnál", `type="number" inputmode="numeric" min="0" value="${v(x.km)}" placeholder="pl. ${Math.ceil((Number(c.km) + 10000) / 1000) * 1000}"`)}
      <p class="hint" style="margin-top:4px">Most ${fmtKm(c.km)}. Ha már csak kevés van hátra, narancssárgára vált.</p></div>
    ${field("note", "Megjegyzés", `value="${v(x.note)}"`)}
    ${isNew ? "" : attachHtml(c, "c:" + x.id)}`,
    f => {
      const data = { title: f.title.trim(), mode: f.mode, note: f.note.trim() };
      if (f.mode === "km") {
        if (!f.km) { toast("Add meg, hány km-nél figyelmeztessen."); return false; }
        data.km = Number(f.km); data.date = "";
        if (isNew || x.mode !== "km" || Number(x.km) !== data.km) data.startKm = Number(c.km);
      } else {
        if (!f.date) { toast("Add meg a dátumot."); return false; }
        data.date = f.date; delete x.km;
      }
      if (isNew) c.custom.push({ id: uid(), ...data }); else Object.assign(x, data);
    },
    isNew ? "" : `<button type="button" class="btn danger" data-del>Törlés</button>${mode === "date" ? '<button type="button" class="btn ghost" data-cal>Naptárba</button>' : ""}`);
  if (!isNew) {
    const rb = document.createElement("button");
    rb.type = "button"; rb.className = "btn wide"; rb.textContent = mode === "km" ? "Megtörtént: új km és ár" : "Megújítás: új dátum és ár";
    form.querySelector(".shead").after(rb);
    rb.onclick = () => mode === "km" ? customKmRenew(c, x) : renewForm({
      title: `${x.title}: megújítás`, sub: esc(c.name), old: x.date, months: 12, note: x.note,
      save: f => { x.date = f.exp; x.note = f.note; c.costs.push({ id: uid(), cat: "other", amount: f.amount, date: f.paid, note: x.title }); }
    });
  }
  const cal = form.querySelector("[data-cal]");
  if (cal) cal.onclick = () => exportCalendar([c], "c:" + x.id);
  if (!isNew) wireAttach(form, c, "c:" + x.id);
  const sync = () => {
    const m = form.querySelector('input[name="mode"]:checked').value;
    form.querySelectorAll("[data-mode]").forEach(el => { el.hidden = el.dataset.mode !== m; });
  };
  form.querySelectorAll('input[name="mode"]').forEach(r => r.addEventListener("change", sync));
  sync();
  if (!isNew) {
    form.querySelector("[data-del]").onclick = () => confirmIn(form, "Törlöd ezt az emlékeztetőt?", () => { c.custom = c.custom.filter(y => y.id !== x.id); });
  }
}

function logForm(c, e) {
  const isNew = !e; e = e || { date: iso(today()), km: c.km };
  const form = sheet(`<h2>${isNew ? "Új szerviz bejegyzés" : "Szerviz bejegyzés"}</h2>
    ${field("title", "Mit csináltak", `required value="${v(e.title)}" placeholder="pl. Olajcsere + szűrők"`)}
    <div class="row2">${field("date", "Dátum", `type="date" required value="${v(e.date)}"`)}${field("km", "Km-állás", `type="number" inputmode="numeric" required data-odo value="${v(e.km)}"`)}</div>
    <div class="row2">${field("place", "Szerviz neve", `value="${v(e.place)}"`)}${field("cost", "Ár (lej)", `type="number" inputmode="decimal" step="any" value="${v(e.cost || "")}"`)}</div>
    ${isNew ? SERVICE_KEYS.map(k => `<label class="check"><input type="checkbox" id="f-is-${k}" name="is-${k}"><span>${SERVICES[k].logLabel} (a következőt innen számolja)</span></label>`).join("") : ""}`,
    f => {
      if (kmBlocked(form, c, f.date, Number(f.km), isNew ? null : e.id)) return false;
      const data = { date: f.date, km: Number(f.km), title: f.title.trim(), place: f.place.trim(), cost: f.cost ? Number(f.cost) : 0 };
      if (isNew) c.log.push({ id: uid(), ...data }); else Object.assign(e, data);
      if (data.km > c.km) { c.km = data.km; c.kmDate = data.date; }
      for (const k of SERVICE_KEYS) if (f["is-" + k]) c[k] = { ...c[k], date: data.date, km: data.km };
    },
    isNew ? "" : `<button type="button" class="btn danger" data-del>Törlés</button>`);
  if (!isNew) form.querySelector("[data-del]").onclick = () => confirmIn(form, "Törlöd ezt a bejegyzést?", () => { c.log = c.log.filter(y => y.id !== e.id); });
}

/* ---------- Naptár (.ics) ---------- */
function icsEscape(s) { return String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n"); }
function fold(line) {
  const out = []; let cur = ""; let bytes = 0;
  for (const ch of line) {
    const b = new TextEncoder().encode(ch).length;
    if (bytes + b > 74) { out.push(cur); cur = " "; bytes = 1; }
    cur += ch; bytes += b;
  }
  out.push(cur); return out.join("\r\n");
}
function buildIcs(events) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Garazs naplo//HU", "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const ev of events) {
    const start = parseDate(ev.date), end = parseDate(ev.date);
    end.setDate(end.getDate() + 1);
    const ymd = d => iso(d).replace(/-/g, "");
    // állandó azonosító (dátum nélkül) és növekvő sorszám, hogy az iPhone frissítse a meglévő eseményt
    L.push("BEGIN:VEVENT", `UID:${ev.uid}@garazs-naplo`, `DTSTAMP:${stamp}`, `SEQUENCE:${Math.floor(Date.now() / 60000) - 29000000}`,
      `DTSTART;VALUE=DATE:${ymd(start)}`, `DTEND;VALUE=DATE:${ymd(end)}`,
      `SUMMARY:${icsEscape(ev.title)}`, `DESCRIPTION:${icsEscape(ev.desc)}`, "TRANSP:TRANSPARENT");
    for (const n of S.settings.remind) {
      // egész napos esemény kezdete éjfél; 15 órával előtte = előző nap 9:00
      const trig = n === 1 ? "-PT15H" : `-P${n - 1}DT15H`;
      L.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsEscape(ev.title)}`, `TRIGGER:${trig}`, "END:VALARM");
    }
    L.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsEscape(ev.title)}`, "TRIGGER:PT9H", "END:VALARM");
    L.push("END:VEVENT");
  }
  L.push("END:VCALENDAR");
  return L.map(fold).join("\r\n") + "\r\n";
}
function calendarEvents(cars, only, personal) {
  const evs = [];
  for (const c of cars) {
    const label = c.plate ? `${c.name} (${c.plate})` : c.name;
    const list = personal === "only" ? personalItems(c) : personal ? [...items(c), ...personalItems(c)] : items(c);
    for (const i of list) {
      if (only && i.k !== only) continue;
      if (!i.date) continue; // a km szerinti emlékeztetőnek nincs dátuma, az csak az appban jelez
      if (!only && i.s === "bad" && dateStatus(i.date).d < -1) continue; // régen lejártat nem rakunk be
      const verb = SERVICES[i.k] ? "esedékes" : i.k.startsWith("c:") ? "" : "lejár";
      evs.push({ uid: `${c.id}-${i.k.replace(":", "-")}`, date: i.date, s: i.s,
        title: `${i.t}${verb ? " " + verb : ""} – ${c.name}`,
        desc: `${label}\n${SERVICES[i.k] ? SERVICES[i.k].t + ": " + i.sub : i.sub}\nGarázs napló` });
    }
  }
  return evs;
}
/* ---------- Naptárba adás: előnézet, majd egy gombbal a fájl ---------- */
function exportCalendar(cars, only, personal, keys, update) {
  let evs = calendarEvents(cars, only, personal);
  if (keys) evs = evs.filter(e => keys.has(e.uid));
  if (!evs.length) { toast("Nincs olyan dátum, amit a Naptárba lehetne tenni."); return; }
  evs.sort((a, b) => a.date.localeCompare(b.date));
  const r = [...S.settings.remind].sort((a, b) => b - a);
  const when = r.length ? `${r.join(", ").replace(/, (\d+)$/, " és $1")} nappal előtte, és a lejárat napján, reggel 9-kor` : "a lejárat napján reggel 9-kor";
  const sent = S.calSent || {};
  const el = $("#sheet");
  el.innerHTML = `<div class="sheet-bg"><div class="sheet calsheet" role="dialog" aria-label="Naptárba">
    <div class="imghead"><div><h2>${update ? "Frissítés a Naptárban" : "Naptárba"}</h2><p class="hint">${update ? "A dátum megváltozott. A Naptárban a régi esemény magától lecserélődik az újra." : (evs.length === 1 ? "1 esemény" : evs.length + " esemény") + " kerül " + (ANDROID ? "a telefon naptárába" : "az iPhone Naptárába")}</p></div>
      <button type="button" class="vw-btn light" data-x aria-label="Bezárás">${'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'}</button></div>
    <div class="rows calrows">${evs.map(e => `<div class="lrow"><span class="ldot ${e.s || "ok"}"></span>
      <span class="lt"><span class="t">${esc(e.title)}</span>${sent[e.uid] && sent[e.uid].date !== e.date ? `<span class="s">a Naptárban most: ${fmtDate(sent[e.uid].date)}, ez lecserélődik</span>` : sent[e.uid] ? `<span class="s">már a Naptárban van</span>` : ""}</span>
      <span class="ld num">${fmtDate(e.date)}<small>${daysText(e.date)}</small></span>
      ${ANDROID ? `<a class="gcal" href="${googleCalUrl(e)}" target="_blank" rel="noopener" data-g="${esc(e.uid)}" aria-label="${esc(e.title)} a Google Naptárba">Google</a>` : ""}</div>`).join("")}</div>
    <div class="calwhen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0"/></svg>
      <span>Értesítés ${when}. <button type="button" class="link" data-remset>Módosítás</button></span></div>
    ${ANDROID ? `<p class="hint"><b>Pixel, Xiaomi és a legtöbb Android (Google Naptár):</b> koppints a sorok melletti Google gombra, eseményenként, és ott mentsd el.${update ? " A régit előbb töröld a naptárból, mert a Google Naptár nem cseréli le magától." : ""} A Google Naptár a saját alapértelmezett értesítését használja. A Google csak az esemény nevét és dátumát kapja meg, a rendszámot és a megjegyzést nem.</p>` : ""}
    <button type="button" class="btn wide" data-go>${ANDROID ? "Naptárfájl letöltése (Samsung Naptár)" : update ? "Frissítés a Naptárban" : "Hozzáadás a Naptárhoz"}</button>
    <p class="hint">${ANDROID ? "<b>Samsung Naptár:</b> nyisd meg a letöltött fájlt, és mentsd a naptárba. Így az értesítések is beállítva érkeznek." : "A megnyíló ablakban válaszd az <b>Összes hozzáadása</b> lehetőséget."}</p>
  </div></div>`;
  const close = () => closeSheet();
  el.querySelector(".sheet-bg").addEventListener("click", e => { if (e.target.classList.contains("sheet-bg")) close(); });
  el.querySelector("[data-x]").onclick = close;
  el.querySelector("[data-remset]").onclick = () => { close(); tab = "settings"; render(); window.scrollTo(0, 0); };
  // Google Naptár gombok: a megnyitott eseményt is Naptárba tettnek tekintjük
  el.querySelectorAll("[data-g]").forEach(a => a.addEventListener("click", () => {
    const e = evs.find(x => x.uid === a.dataset.g); if (!e) return;
    S.calSent = S.calSent || {}; S.calSent[e.uid] = { date: e.date, title: e.title }; save();
    a.textContent = "Kész"; a.classList.add("done");
  }));
  el.querySelector("[data-go]").onclick = () => {
    deliverFile(only ? "garazs-emlekezteto.ics" : "garazs-lejaratok.ics", "text/calendar", buildIcs(evs), true);
    S.calSent = S.calSent || {};
    for (const e of evs) S.calSent[e.uid] = { date: e.date, title: e.title };
    save(); close(); render();
  };
}

// Google Naptár esemény-sablon link (Androidon a Google Naptár nem tud naptárfájlt megnyitni)
// A link a Google-hoz megy, ezért csak a cím és a dátum kerül bele; a rendszám és a megjegyzés (e.desc) nem.
function googleCalUrl(e) {
  const d = parseDate(e.date), n = parseDate(e.date); n.setDate(n.getDate() + 1);
  const ymd = x => iso(x).replace(/-/g, "");
  return "https://calendar.google.com/calendar/render?action=TEMPLATE" +
    "&text=" + encodeURIComponent(e.title) + "&dates=" + ymd(d) + "/" + ymd(n) + "&details=" + encodeURIComponent("Garázs napló");
}

/* ---------- a Naptárban maradt régi dátumok ---------- */
// minden tétel jelenlegi dátuma az állandó azonosító szerint
function currentCalDates() {
  const m = {};
  for (const e of calendarEvents(S.cars, null, true)) m[e.uid] = e.date;
  for (const c of S.cars) for (const i of items(c)) if (i.date) m[`${c.id}-${i.k.replace(":", "-")}`] = i.date;
  for (const c of S.cars) for (const i of personalItems(c)) if (i.date) m[`${c.id}-${i.k.replace(":", "-")}`] = i.date;
  return m;
}
function staleCal() {
  const sent = S.calSent || {}, cur = currentCalDates(), out = [];
  const yesterday = iso(new Date(today().getTime() - DAY));
  for (const [uid, x] of Object.entries(sent)) {
    if (cur[uid] === x.date) continue;
    if (x.date < yesterday) { delete sent[uid]; continue; } // a már elmúlt események nem zavarnak
    out.push({ uid, old: x.date, title: x.title, now: cur[uid] || "" });
  }
  return out;
}
let staleShown = "";
function staleBanner() {
  const st = staleCal();
  if (!st.length) return "";
  const upd = st.filter(x => x.now);
  return `<button class="calwarn" data-act="stale"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4M12 13v5M9.5 15.5L12 18l2.5-2.5"/></svg>
    <span><b>${upd.length ? "Frissítsd a Naptárban" : "Régi dátum maradt a Naptárban"}</b><small>${st.length === 1 ? esc(st[0].title) + (st[0].now ? ", új dátum: " + fmtDate(st[0].now) : "") : st.length + " esemény dátuma megváltozott."} Koppints ide.</small></span></button>`;
}
function staleSheet() {
  const st = staleCal();
  if (!st.length) return;
  staleShown = st.map(x => x.uid + x.old).join("|");
  const upd = st.filter(x => x.now), gone = st.filter(x => !x.now);
  if (upd.length) return exportCalendar(S.cars, null, true, new Set(upd.map(x => x.uid)), true);
  // a dátumot kitörölték: ezt az app nem tudja eltávolítani, csak kézzel lehet
  const form = sheet(`<h2>Törölt dátum a Naptárban</h2>
    <p class="hint">Ezeknek már nincs dátumuk az appban, de a Naptárban még szerepelnek.</p>
    <div class="rows calrows">${gone.map(x => `<div class="lrow"><span class="ldot warn"></span><span class="lt"><span class="t">${esc(x.title)}</span><span class="s">Naptárban: ${fmtDate(x.old)}</span></span></div>`).join("")}</div>
    <div class="steps"><b>Törlés:</b> Naptár app, koppints az eseményre, és legalul: Esemény törlése.</div>`, null,
    `<button type="button" class="btn" data-done>Rendben</button>`);
  form.querySelector("[data-close]").textContent = "Később";
  form.querySelector("[data-done]").onclick = () => { gone.forEach(x => delete S.calSent[x.uid]); save(); closeSheet(); render(); };
}
// mentés után: ha egy már Naptárba tett dátum megváltozott, egyszer rögtön szólunk
function checkStaleAfterSave() {
  const st = staleCal();
  const sig = st.map(x => x.uid + x.old).join("|");
  if (st.length && sig !== staleShown) setTimeout(staleSheet, 350);
}

/* ---------- fájl átadás (Naptár, mentés) ---------- */
async function deliverFile(name, mime, text, isCalendar) {
  const blob = new Blob([text], { type: mime + ";charset=utf-8" });
  if (isCalendar) {
    // iPhone-on a Safari megnyitja a naptárfájlt és felajánlja: „Összes hozzáadása”
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast("Nyisd meg a letöltött fájlt, és válaszd: Összes hozzáadása");
    return;
  }
  const file = new File([blob], name, { type: mime });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return true; }
    catch (e) { if (e.name === "AbortError") return false; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}

async function exportBackup() {
  const name = "garazs-mentes.json";   // mindig ugyanaz a név, így a régi mentés lecserélhető (a dátum a fájlban van)
  let vault = null, noVault = false;
  try { vault = await Vault.exportData(); }
  catch (e) {
    // 2.8.0: ha az iratokat nem sikerül kiolvasni, nem készül csendben iratok nélküli mentés
    const go = await new Promise(res => {
      const f = sheet(`<h2>Az iratok nem menthetők</h2><p>Az Iratok mappát most nem sikerült kiolvasni, ezért az iratok nem kerülnének bele a mentésbe.</p>
        <p class="hint">Próbáld újra később (zárd be teljesen az appot, és nyisd meg újra). Ha most mindenképp menteni szeretnél, csak az autóadatok kerülnek a fájlba.</p>`, null,
        `<button type="button" class="btn ghost" data-only>Mentés iratok nélkül</button>`);
      f.querySelector("[data-only]").onclick = () => res(true);
      f.querySelector("[data-close]").addEventListener("click", () => res(false));
    });
    if (!go) return;
    noVault = true;
  }
  const data = JSON.stringify({ ...S, lastBackup: undefined, vault, app: "garazs-naplo", format: BACKUP_FORMAT, exported: new Date().toISOString() });
  const mb = (data.length / 1024 / 1024).toLocaleString("hu-HU", { maximumFractionDigits: 1 });
  // a megosztás ablakot új koppintásból kell nyitni, ezért egy gombbal kérjük
  const form = sheet(`<h2>Mentés kész</h2><p>${S.cars.length} autó${vault ? `, ${vault.files.length} irat (titkosítva)` : noVault ? ", iratok nélkül" : ""}, ${mb} MB.</p>
    <p class="hint">${ANDROID
      ? "Mentsd a Google Drive-ra vagy a Letöltések közé. Ha a régi mentés is ott van, töröld, hogy csak egy maradjon."
      : "Mentsd a Fájlokba vagy az iCloud Drive-ra, mindig ugyanabba a mappába. Ha rákérdez, válaszd a „Csere” gombot: így mindig csak egy mentésed lesz."}${vault ? ` Az iratok visszaállításához a mappa ${Vault.isCode() ? "jelkódja" : "PIN-kódja"} kell.` : ""}</p>
    ${vault && !Vault.isCode() ? `<p class="hint"><b>Az Iratok mappát még 4 jegyű PIN-kód védi.</b> Ha a mentésfájl illetéktelen kézbe kerül, ez gyorsan kipróbálható. Előbb cseréld jelkódra az Iratok fülön, utána ments.</p>` : ""}`, null,
    `<button type="button" class="btn" data-go>${ANDROID ? "Mentés" : "Mentés a Fájlokba"}</button>`);
  form.querySelector("[data-go]").onclick = async () => {
    const ok = await deliverFile(name, "application/json", data, false);
    if (ok) { closeSheet(); S.lastBackup = iso(today()); save(); render(); toast("Mentés kész."); }
  };
}

/* ---------- visszaállítás (2.7.5): előbb a teljes mentés ellenőrzése, utána egy lépésben ---------- */
const BACKUP_FORMAT = 2;   // a mentésfájl formátuma; a 2.7.5 előtti mentésekben nincs format mező (= 1)
const STATE_VERSION = 1;   // az adatszerkezet verziója (S.version)
const isDate = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && iso(parseDate(s)) === s;
const isNum = x => x === undefined || x === null || x === "" || Number.isFinite(Number(x));
const isObj = x => x && typeof x === "object" && !Array.isArray(x);
const LIST_NAMES = { log: "szervizbejegyzések", fuel: "tankolások", costs: "kiadások", custom: "saját emlékeztetők" };
// a hiba szövege, vagy "" ha a mentés rendben van
function checkBackup(d) {
  if (!isObj(d) || d.app !== "garazs-naplo" || !Array.isArray(d.cars)) return "Ez a fájl nem Garázs napló mentés.";
  if (Number(d.format || 1) > BACKUP_FORMAT || Number(d.version || 1) > STATE_VERSION)
    return "Ez a mentés az app újabb verziójával készült. Frissítsd az appot (zárd be teljesen, és nyisd meg újra internettel), utána próbáld újra.";
  if (d.settings != null && (!isObj(d.settings) || (d.settings.remind != null && !Array.isArray(d.settings.remind)))) return "A beállítások hibásak a mentésben.";
  const ids = new Set();
  for (const [i, c] of d.cars.entries()) {
    const who = isObj(c) && typeof c.name === "string" && c.name ? `„${c.name}”` : `A(z) ${i + 1}. autó`;
    if (!isObj(c) || !c.id || typeof c.name !== "string") return `${who}: hiányzik az azonosító vagy a név.`;
    if (ids.has(c.id)) return `${who}: kétszer szerepel ugyanaz az autó.`;
    ids.add(c.id);
    if (!isNum(c.km)) return `${who}: hibás km-állás.`;
    if (c.kmDate && !isDate(c.kmDate)) return `${who}: hibás dátum (${c.kmDate}).`;
    for (const k of ["docs", "notes", "pdocs", "pnotes", "links"]) if (c[k] != null && !isObj(c[k])) return `${who}: hibás adatszerkezet (${k}).`;
    for (const v of [...Object.values(c.docs || {}), ...Object.values(c.pdocs || {})]) if (v && !isDate(v)) return `${who}: hibás lejárati dátum (${v}).`;
    for (const k of SERVICE_KEYS) {
      const o = c[k]; if (o == null) continue;
      if (!isObj(o) || (o.date && !isDate(o.date)) || !isNum(o.km) || !isNum(o.everyKm) || !isNum(o.everyMonths)) return `${who}: hibás ${SERVICES[k].t.toLowerCase()} adat.`;
    }
    for (const k of Object.keys(LIST_NAMES)) {
      if (c[k] == null) continue;
      if (!Array.isArray(c[k])) return `${who}: hibás adatszerkezet (${k}).`;
      for (const x of c[k]) {
        if (!isObj(x)) return `${who}: hibás elem a ${LIST_NAMES[k]} között.`;
        if (k === "custom" ? x.date && !isDate(x.date) : !isDate(x.date)) return `${who}: hibás dátum a ${LIST_NAMES[k]} között (${x.date || "üres"}).`;
        for (const n of ["km", "liters", "cost", "amount", "startKm"]) if (!isNum(x[n])) return `${who}: hibás szám a ${LIST_NAMES[k]} között.`;
      }
    }
  }
  if (d.vault != null) { const e = Vault.checkData(d.vault); if (e) return `Az Iratok rész hibás a mentésben: ${e}.`; }
  return "";
}
function restoreError(msg, changed) {
  sheet(`<h2>Nem állítható vissza</h2><p>${esc(msg)}</p><p class="hint">${changed || "Semmi nem változott: a telefonon a régi adatok vannak."}</p>`, null);
}
// Sorrend: autóadatok a tárhelyre (ha nem fér el, semmi nem változott), utána az iratok egy lépésben.
// Ha az iratok nem sikerülnek, az autóadatok is visszaállnak a régire.
async function restoreBackup(data, wipeVault) {
  const vault = data.vault, st = { ...data };
  delete st.app; delete st.exported; delete st.vault; delete st.format;
  let next;
  try { next = normalize(st); } catch (e) { return restoreError("A mentés autóadatai nem dolgozhatók fel."); }
  let oldRaw = null;
  try { oldRaw = localStorage.getItem(KEY); } catch (e) {}
  try { localStorage.setItem(KEY, JSON.stringify(next)); }
  catch (e) { return restoreError("Az autóadatokat nem sikerült a telefonra írni. Lehet, hogy megtelt a tárhely."); }
  try {
    if (vault) await Vault.importData(vault);
    else if (wipeVault) await Vault.clear();
  } catch (e) {
    try { if (oldRaw === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, oldRaw); }
    catch (e2) { BROKEN = null; S = next; render(); return restoreError("Az iratokat nem sikerült visszaállítani.", "Az autóadatok a mentésből visszaálltak, az Iratok mappa a régi maradt."); }
    return restoreError(vault ? "Az iratokat nem sikerült visszaállítani." : "Az Iratok mappát nem sikerült törölni.");
  }
  BROKEN = null; S = next; closeSheet(); tab = "home"; render(); toast("Adatok visszaállítva.");
}
function importBackup(file) {
  const r = new FileReader();
  r.onload = () => {
    let data = null;
    try { data = JSON.parse(r.result); } catch (e) {}
    const err = checkBackup(data);
    if (err) return restoreError(err);
    const hasVault = !!data.vault, devVault = Vault.isSetUp();
    const form = sheet(`<h2>Visszaállítás</h2><p>A mentésben ${data.cars.length} autó van (${data.cars.map(c => esc(c.name)).join(", ")})${hasVault ? ` és ${data.vault.files.length} irat` : ""}, készült: ${fmtDate((data.exported || "").slice(0, 10))}</p>
      <p class="hint">A visszaállítás lecseréli a jelenlegi autóadatokat.${hasVault ? `${devVault ? " A telefonon lévő Iratok mappa is lecserélődik a mentésben lévőre." : ""} Az iratok megnyitásához a mentéskori jelkód (régebbi mentésnél a PIN-kód) kell.` : ""}</p>
      ${!hasVault && devVault ? `<div class="field"><span class="label">A mentésben nincsenek iratok. Mi legyen a telefonon lévő Iratok mappával?</span>
        <div class="seg" role="radiogroup">
          <label><input type="radio" name="vkeep" value="keep" checked><span>Megmarad</span></label>
          <label><input type="radio" name="vkeep" value="wipe"><span>Törlődik</span></label>
        </div></div>` : ""}`, null,
      `<button type="button" class="btn" data-yes>Visszaállítás</button>`);
    const yes = form.querySelector("[data-yes]");
    form.querySelectorAll('input[name="vkeep"]').forEach(x => x.addEventListener("change", () => {
      const wipe = x.value === "wipe" && x.checked;
      yes.textContent = wipe ? "Visszaállítás, iratok törlése" : "Visszaállítás";
      yes.classList.toggle("danger", wipe);
    }));
    yes.onclick = async () => {
      if (yes.disabled) return;
      yes.disabled = true;
      await restoreBackup(data, form.querySelector('input[name="vkeep"]:checked')?.value === "wipe");
    };
  };
  r.readAsText(file);
}

/* ---------- egyéb ---------- */
let toastTimer;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}

document.addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  if (b.hasAttribute("data-close")) { closeSheet(); return; }
  if (b.closest("#sheet")) return; // a lapok saját gombjai
  const c = car();
  if (b.dataset.car) { S.sel = b.dataset.car; if (tab === "settings") tab = "home"; save(); render(); setTimeout(maybeAskKm, 300); return; }
  if (b.dataset.tab && !b.dataset.lv) {
    // a Face ID-nak közvetlenül a koppintásból kell indulnia
    if (b.dataset.tab === "vault" && Vault.hasFace() && !Vault.isOpen()) Vault.unlockFace();
    tab = b.dataset.tab; render(); window.scrollTo(0, 0); return; }
  if (b.dataset.edit) { docForm(c, b.dataset.edit); return; }
  if (b.dataset.lv) { logView = b.dataset.lv; if (b.dataset.tab) tab = b.dataset.tab; render(); return; }
  if (b.dataset.fuel) { fuelForm(c, c.fuel.find(x => x.id === b.dataset.fuel)); return; }
  if (b.dataset.cost) { costForm(c, c.costs.find(x => x.id === b.dataset.cost)); return; }
  if (b.dataset.year) { costYear = b.dataset.year; render(); return; }
  if (b.dataset.entry) { logForm(c, c.log.find(x => x.id === b.dataset.entry)); return; }
  if (b.dataset.themeSet) { S.settings.theme = b.dataset.themeSet; applyTheme(); save(); render(); return; }
  if (b.dataset.caredit) { carForm(S.cars.find(x => x.id === b.dataset.caredit)); return; }
  if (b.dataset.remind) {
    const d = Number(b.dataset.remind), r = S.settings.remind;
    S.settings.remind = r.includes(d) ? r.filter(x => x !== d) : [...r, d];
    save(); render(); return;
  }
  switch (b.dataset.act) {
    case "addcar": carForm(null); break;
    case "editcar": carForm(c); break;
    case "km": kmSheet(c); break;
    case "addlog": logForm(c, null); break;
    case "addcustom": customForm(c, null); break;
    case "calcar": exportCalendar([c], null, true); break;
    case "kmphoto": kmSheet(c, null, true); break;
    case "cars": carPicker(b); break;
    case "settings": prevTab = tab === "settings" ? prevTab : tab; tab = "settings"; render(); window.scrollTo(0, 0); break;
    case "closeset": tab = prevTab || "home"; render(); window.scrollTo(0, 0); break;
    case "stale": staleSheet(); break;
    case "calall": exportCalendar(S.cars, null, true); break;
    case "calpersonal": exportCalendar([c], null, "only"); break;
    case "addfuel": fuelForm(c, null); break;
    case "addcost": costForm(c, null); break;
    case "export": exportBackup(); break;
    case "import": $("#importfile").click(); break;
    case "brokenget": deliverFile("garazs-serult-adat.txt", "text/plain", BROKEN.raw, false).then(ok => { if (ok) BROKEN.downloaded = true; }); break;
    case "brokenreset": brokenReset(); break;
  }
});
$("#importfile").addEventListener("change", e => { const f = e.target.files[0]; if (f) importBackup(f); e.target.value = ""; });

// alsó sáv: lefelé görgetve keskenyebb (csak ikonok), felfelé görgetve vagy az oldal tetején visszanő
let lastY = 0;
addEventListener("scroll", () => {
  const y = scrollY, d = y - lastY, bar = $("#tabbar");
  if (y < 40) bar.classList.remove("compact");
  else if (d > 6) bar.classList.add("compact");
  else if (d < -6) bar.classList.remove("compact");
  lastY = y;
}, { passive: true });

// napváltáskor (pl. másnap megnyitva) frissüljenek a napok
document.addEventListener("visibilitychange", () => { if (!document.hidden) { render(); setTimeout(maybeAskKm, 400); } });

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
render();
Vault.init();
setTimeout(maybeAskKm, 1200);
if (S.movedPersonal) { const n = S.movedPersonal; delete S.movedPersonal; save(); setTimeout(() => toast(`A személyes iratok mostantól autónként vannak. Az eddigiek ide kerültek: ${n}.`), 900); }
if (S.movedLicense) { delete S.movedLicense; save(); setTimeout(() => toast("A jogosítványod átkerült a Lejáratok fül Személyes részébe."), 600); }
