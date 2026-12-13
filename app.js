"use strict";
/* Mend: a private pain & injury journal. All data stays on this device (IndexedDB). */

/* ---------------- helpers ---------------- */
const $ = (s) => document.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
const pad = (n) => String(n).padStart(2, "0");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nowLocal = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const todayKey = () => nowLocal().slice(0, 10);
const dayDiff = (a, b) => Math.round((new Date(b.slice(0, 10) + "T12:00") - new Date(a.slice(0, 10) + "T12:00")) / 864e5);
const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
const r1 = (n) => Math.round(n * 10) / 10;

let lang = "en";
function t(key, vars) {
  let s = (I18N[lang] && I18N[lang][key] !== undefined) ? I18N[lang][key] : I18N.en[key];
  if (s === undefined) return key;
  if (vars) for (const k in vars) s = s.replace(`{${k}}`, vars[k]);
  return s;
}
const L = (group, id) => (I18N[lang][group] && I18N[lang][group][id]) || I18N.en[group][id] || id;
const SIDE = { en: { r: "right", l: "left" }, es: { r: "dcha.", l: "izda." }, nl: { r: "rechts", l: "links" } };
function fmtDate(s, withTime) {
  const d = new Date(s.length > 10 ? s : s + "T12:00");
  const o = { day: "numeric", month: "short" };
  if (d.getFullYear() !== new Date().getFullYear()) o.year = "numeric";
  let out = d.toLocaleDateString(lang, o);
  if (withTime && s.length > 10) out += " · " + s.slice(11, 16);
  return out;
}
function relDay(s) {
  const n = dayDiff(s, todayKey());
  if (n <= 0) return t("today");
  if (n === 1) return t("yesterday");
  return t("daysAgo", { n });
}
function painColor(v) {
  if (v === null || v === undefined) return "var(--muted)";
  const h = Math.round(152 - v * 14.8), s = 62, l = v >= 7 ? 47 : 44;
  return `hsl(${h} ${s}% ${l}%)`;
}
/* entries: kind "symptom" has sx {id: 0-10}; anything else (all older entries) is a pain entry */
const isSx = (e) => e.kind === "symptom";
const sxMax = (e) => { const v = Object.values(e.sx || {}); return v.length ? Math.max(...v) : null; };
const lvl = (e) => (isSx(e) ? sxMax(e) : e.pain);
const SXG = { general: ["fatigue", "fever", "chills", "appetite"], head: ["headache", "dizzy", "vertigo", "faint", "fainted", "blurred", "tinnitus", "brainfog"],
  heart: ["palpitations", "breathless", "cough"], gut: ["nausea", "vomiting", "heartburn", "bloating", "diarrhea", "constipation", "blood"],
  mind: ["anxiety", "lowmood", "stress", "insomnia"], skin: ["itch", "rash"], nerves: ["weak", "speech"] };
const sxText = (e, withVal) => Object.entries(e.sx || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => (withVal ? `${L("x", k)} ${v}` : L("x", k))).join(", ");
/* the level list used for trends and stats: pain if the issue has pain entries, otherwise symptom levels */
function levels(list) {
  const pain = list.filter((e) => !isSx(e) && e.pain != null);
  const base = pain.length ? pain : list.filter((e) => isSx(e) && sxMax(e) != null);
  return base.map((e) => ({ at: e.at, v: lvl(e) })).sort((a, b) => (a.at < b.at ? -1 : 1));
}
const painPts = (list, byCase) => list.filter((e) => !isSx(e) && e.pain != null).map((e) => ({ at: e.at, v: e.pain, g: byCase ? e.caseId || "_" : "_" }));
const sxPts = (list) => list.filter(isSx).flatMap((e) => Object.entries(e.sx || {}).map(([k, v]) => ({ at: e.at, v, g: k })));
const caseName = (g) => (g === "_" ? t("general") : (caseById(g) || {}).name || t("general"));
const sxName = (g) => L("x", g);

function painLabel(v) {
  if (v === null || v === undefined) return "";
  return t(v === 0 ? "pain0" : v <= 3 ? "pain1" : v <= 6 ? "pain2" : v <= 9 ? "pain3" : "pain4");
}

/* ---------------- storage (IndexedDB) ---------------- */
let dbh = null;
function idb() {
  if (dbh) return Promise.resolve(dbh);
  return new Promise((res, rej) => {
    const rq = indexedDB.open("mend", 1);
    rq.onupgradeneeded = () => { const d = rq.result; d.createObjectStore("kv"); d.createObjectStore("photos"); };
    rq.onsuccess = () => { dbh = rq.result; res(dbh); };
    rq.onerror = () => rej(rq.error);
  });
}
async function tx(store, mode, fn) {
  const d = await idb();
  return new Promise((res, rej) => {
    const x = d.transaction(store, mode); const st = x.objectStore(store);
    let out; const r = fn(st);
    if (r) r.onsuccess = () => { out = r.result; };
    x.oncomplete = () => res(out); x.onerror = () => rej(x.error); x.onabort = () => rej(x.error);
  });
}
const kvGet = (k) => tx("kv", "readonly", (s) => s.get(k));
const kvPut = (k, v) => tx("kv", "readwrite", (s) => s.put(v, k));
const photoPut = (id, v) => tx("photos", "readwrite", (s) => s.put(v, id));
const photoDel = (id) => tx("photos", "readwrite", (s) => s.delete(id));
async function photoAll() {
  const d = await idb();
  return new Promise((res, rej) => {
    const out = {}; const x = d.transaction("photos", "readonly");
    const c = x.objectStore("photos").openCursor();
    c.onsuccess = () => { const cur = c.result; if (cur) { out[cur.key] = cur.value; cur.continue(); } };
    x.oncomplete = () => res(out); x.onerror = () => rej(x.error);
  });
}

let S = { v: 1, cases: [], entries: [], me: { age: "", sex: "", conditions: "" }, lang: null };
let PH = {}; // photo id -> {data, at}
let persistAsked = false;
async function save() {
  try {
    await kvPut("state", S);
    if (!persistAsked && navigator.storage && navigator.storage.persist) { persistAsked = true; navigator.storage.persist().catch(() => {}); }
  } catch (e) { toast("Could not save. Storage may be full."); }
}

/* ---------------- body map ---------------- */
const SHAPES = {
  head: ["e", 100, 40, 22, 27], neck: ["r", 90, 66, 20, 16, 7], chest: ["r", 63, 82, 74, 54, 20],
  abdomen: ["r", 69, 138, 62, 50, 14], pelvis: ["r", 69, 190, 62, 32, 14],
  shoulder: ["c", 50, 93, 14], upperarm: ["r", 34, 106, 22, 56, 11], elbow: ["c", 45, 168, 9.5],
  forearm: ["r", 31, 178, 21, 52, 10.5], hand: ["e", 41, 244, 11, 15], thigh: ["r", 71, 224, 27, 76, 13.5],
  knee: ["c", 84.5, 310, 12], shin: ["r", 74.5, 324, 21, 66, 10.5], foot: ["e", 84, 402, 14, 9]
};
const FRONT = [["head", "head"], ["neck", "neck"], ["chest", "chest"], ["abdomen", "abdomen"], ["pelvis", "pelvis"],
  ["shoulder", "shoulder", 1], ["upperarm", "upperarm", 1], ["elbow", "elbow", 1], ["forearm", "forearm", 1], ["hand", "hand", 1],
  ["thigh", "thigh", 1], ["knee", "knee", 1], ["shin", "shin", 1], ["foot", "foot", 1]];
const BACK = [["head", "headb"], ["neck", "neckb"], ["chest", "upperback"], ["abdomen", "lowerback"], ["pelvis", "glutes"],
  ["shoulder", "shoulderb", 1], ["upperarm", "upperarmb", 1], ["elbow", "elbowb", 1], ["forearm", "forearmb", 1], ["hand", "handb", 1],
  ["thigh", "hamstring", 1], ["knee", "kneeb", 1], ["shin", "calf", 1], ["foot", "heel", 1]];
const REGIONS = {}; // id -> {view,label key,side,shape}
function mirror(sh) {
  const s = sh.slice();
  if (s[0] === "r") s[1] = 200 - s[1] - s[3]; else s[1] = 200 - s[1];
  return s;
}
[["f", FRONT], ["b", BACK]].forEach(([v, list]) => list.forEach(([shape, key, paired]) => {
  if (!paired) { REGIONS[`${v}_${key}`] = { v, key, side: "", sh: SHAPES[shape] }; return; }
  // front: person's right is on the viewer's left. back: person's left is on the viewer's left.
  const leftOfViewer = SHAPES[shape], rightOfViewer = mirror(SHAPES[shape]);
  REGIONS[`${v}_${key}_r`] = { v, key, side: "r", sh: v === "f" ? leftOfViewer : rightOfViewer };
  REGIONS[`${v}_${key}_l`] = { v, key, side: "l", sh: v === "f" ? rightOfViewer : leftOfViewer };
}));
function regionLabel(id) {
  const g = REGIONS[id]; if (!g) return id;
  const n = L("r", g.key);
  return g.side ? `${n} · ${SIDE[lang][g.side]}` : n;
}
function shapeSvg(sh, attrs, inner) {
  const tail = inner ? `>${inner}` : "/>";
  if (sh[0] === "e") return `<ellipse cx="${sh[1]}" cy="${sh[2]}" rx="${sh[3]}" ry="${sh[4]}" ${attrs}${tail}${inner ? "</ellipse>" : ""}`;
  if (sh[0] === "c") return `<circle cx="${sh[1]}" cy="${sh[2]}" r="${sh[3]}" ${attrs}${tail}${inner ? "</circle>" : ""}`;
  return `<rect x="${sh[1]}" y="${sh[2]}" width="${sh[3]}" height="${sh[4]}" rx="${sh[5]}" ${attrs}${tail}${inner ? "</rect>" : ""}`;
}
/* fills: id -> css color (selected/heat). onTap: global function name or "" */
function bodySvg(view, fills, onTap, maxW) {
  const ids = Object.keys(REGIONS).filter((id) => REGIONS[id].v === view);
  const lbl = view === "f" ? [t("rightShort"), t("leftShort")] : [t("leftShort"), t("rightShort")];
  return `<svg class="bodysvg" viewBox="0 0 200 420" style="${maxW ? `max-width:${maxW}px` : ""}" role="group" aria-label="${view === "f" ? t("front") : t("back")}">
    <text x="10" y="22" class="side">${lbl[0]}</text><text x="182" y="22" class="side">${lbl[1]}</text>
    ${ids.map((id) => shapeSvg(REGIONS[id].sh, `class="rg" data-id="${id}" ${fills[id] ? `style="fill:${fills[id]}"` : ""} ${onTap ? `onclick="${onTap}('${id}')"` : ""}`, `<title>${esc(regionLabel(id))}</title>`)).join("")}
  </svg>`;
}

/* ---------------- icons ---------------- */
const IC = {
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11l8-7 8 7v8.5a1.5 1.5 0 0 1-1.5 1.5H15v-6H9v6H5.5A1.5 1.5 0 0 1 4 19.5z"/></svg>',
  body: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="4.5" r="2.2"/><path d="M6 9h12M12 9v6M9 21l3-6 3 6"/></svg>',
  report: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z"/><path d="M14 3v5h5M9.5 13h5M9.5 17h5"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/></svg>',
  plus: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  alert: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9.5 17h-19z"/><path d="M12 10v4.5M12 17.5v.5"/></svg>',
  lock: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  cam: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>'
};
const logo = (size) => `<svg width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="#4C57D6"/><g transform="rotate(-45 20 20)"><rect x="7" y="14" width="26" height="12" rx="6" fill="#fff"/><rect x="15" y="14" width="10" height="12" fill="#C9CDFF"/><circle cx="18" cy="18" r="1" fill="#4C57D6"/><circle cx="22" cy="18" r="1" fill="#4C57D6"/><circle cx="18" cy="22" r="1" fill="#4C57D6"/><circle cx="22" cy="22" r="1" fill="#4C57D6"/></g></svg>`;

/* ---------------- data helpers ---------------- */
const caseById = (id) => S.cases.find((c) => c.id === id);
const entriesOf = (caseId) => S.entries.filter((e) => (caseId === "all" ? true : (e.caseId || null) === caseId));
const sorted = (list) => list.slice().sort((a, b) => (a.at < b.at ? 1 : -1));
function trendOf(list) {
  const a = levels(list);
  if (a.length < 3) return "new";
  const last = avg(a.slice(-3).map((e) => e.v)), prev = avg(a.slice(-6, -3).map((e) => e.v)) ?? avg(a.slice(0, 3).map((e) => e.v));
  if (last - prev <= -1) return "better";
  if (last - prev >= 1) return "worse";
  return "same";
}
const TREND = { better: ["trendBetter", "var(--ok)", "↓"], worse: ["trendWorse", "var(--bad)", "↑"], same: ["trendSame", "var(--muted)", "→"], new: ["trendNew", "var(--muted)", "•"] };
function countBy(list, field) {
  const m = {}; list.forEach((e) => (e[field] || []).forEach((k) => (m[k] = (m[k] || 0) + 1)));
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
}
function entryTitle(e) {
  const c = e.caseId && caseById(e.caseId);
  if (c) return c.name;
  if (isSx(e)) { const n = Object.keys(e.sx || {}); return n.slice(0, 2).map((k) => L("x", k)).join(", ") + (n.length > 2 ? ` +${n.length - 2}` : ""); }
  if (e.areas && e.areas.length) return regionLabel(e.areas[0]) + (e.areas.length > 1 ? ` +${e.areas.length - 1}` : "");
  if (e.organs && e.organs.length) return L("o", e.organs[0]);
  return t("general");
}
function entrySub(e) {
  const bits = [];
  if (isSx(e)) { bits.push(sxText(e, true)); if (e.note) bits.push(e.note); return bits.join(" · "); }
  if (e.caseId && e.areas && e.areas.length) bits.push(e.areas.map(regionLabel).join(", "));
  if (e.organs && e.organs.length && e.caseId) bits.push(e.organs.map((o) => L("o", o)).join(", "));
  if (e.q && e.q.length) bits.push(e.q.map((x) => L("q", x).toLowerCase()).join(", "));
  if (!bits.length && e.note) bits.push(e.note);
  return bits.join(" · ") || painLabel(e.pain);
}

/* ---------------- charts ---------------- */
const SERIES = ["#4C57D6", "#D9822B", "#1F9D72", "#C2378A", "#0E8AA0", "#7A5AF8"];
/* pts: [{at, v, g}] where g groups points into separate lines; nameOf(g) gives the legend label */
function lineChart(pts, w = 340, h = 150, nameOf) {
  const a = pts.filter((p) => p.v != null).sort((x, y) => (x.at < y.at ? -1 : 1));
  if (!a.length) return "";
  const groups = {}; a.forEach((q) => (groups[q.g] = groups[q.g] || []).push(q));
  const keys = Object.keys(groups); const multi = keys.length > 1;
  const p = { l: 26, r: 10, t: 10, b: 22 };
  const t0 = new Date(a[0].at).getTime(), t1 = new Date(a[a.length - 1].at).getTime();
  const span = Math.max(t1 - t0, 864e5);
  const X = (q) => (a.length === 1 ? (w + p.l - p.r) / 2 : p.l + ((new Date(q.at).getTime() - t0) / span) * (w - p.l - p.r));
  const Y = (v) => p.t + (1 - v / 10) * (h - p.t - p.b);
  const grid = [0, 5, 10].map((v) => `<line x1="${p.l}" x2="${w - p.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="currentColor" stroke-opacity=".12"/><text x="${p.l - 8}" y="${Y(v) + 4}" font-size="10" text-anchor="end" fill="currentColor" fill-opacity=".5">${v}</text>`).join("");
  const labels = `<text x="${p.l}" y="${h - 4}" font-size="10" fill="currentColor" fill-opacity=".55">${esc(fmtDate(a[0].at))}</text><text x="${w - p.r}" y="${h - 4}" font-size="10" text-anchor="end" fill="currentColor" fill-opacity=".55">${esc(fmtDate(a[a.length - 1].at))}</text>`;
  let body = "";
  keys.forEach((k, gi) => {
    const g = groups[k], col = SERIES[gi % SERIES.length];
    const xy = g.map((q) => [X(q), Y(q.v), q.v]);
    const line = xy.map((q, i) => `${i ? "L" : "M"}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join("");
    if (!multi) body += `<path d="${line}L${xy[xy.length - 1][0].toFixed(1)},${Y(0)}L${xy[0][0].toFixed(1)},${Y(0)}Z" fill="${col}" fill-opacity=".1"/>`;
    body += `<path d="${line}" fill="none" stroke="${col}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`;
    body += xy.map((q) => `<circle cx="${q[0].toFixed(1)}" cy="${q[1].toFixed(1)}" r="${multi ? 3.5 : 4}" fill="${multi ? col : painColor(q[2])}" stroke="var(--card,#fff)" stroke-width="1.5"/>`).join("");
  });
  const legend = multi ? `<div style="display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:8px;font-size:12.5px;font-weight:650">${keys.map((k, gi) => `<span style="display:flex;align-items:center;gap:6px"><i style="width:10px;height:10px;border-radius:50%;background:${SERIES[gi % SERIES.length]}"></i>${esc(nameOf ? nameOf(k) : k)}</span>`).join("")}</div>` : "";
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img">${grid}${body}${labels}</svg>${legend}`;
}
function spark(list) {
  const a = levels(list).slice(-12);
  if (a.length < 2) return "";
  const w = 84, h = 36, X = (i) => 3 + (i / (a.length - 1)) * (w - 6), Y = (v) => 4 + (1 - v / 10) * (h - 8);
  const d = a.map((e, i) => `${i ? "L" : "M"}${X(i).toFixed(1)},${Y(e.v).toFixed(1)}`).join("");
  return `<svg class="spark" viewBox="0 0 ${w} ${h}"><path d="${d}" fill="none" stroke="#4C57D6" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${X(a.length - 1)}" cy="${Y(a[a.length - 1].v)}" r="3" fill="${painColor(a[a.length - 1].v)}"/></svg>`;
}

/* ---------------- app state & render ---------------- */
let tab = "home";
let route = null; // e.g. {name:'case', id}
let bodyView = "f", bodyDays = 30;
let rep = { caseId: "all", days: 30, photos: true };
let sheet = null;

function render() {
  document.documentElement.lang = lang;
  $("#tabs").innerHTML = [["home", "tabHome"], ["body", "tabBody"], ["report", "tabReport"], ["more", "tabMore"]].map(([id, k]) =>
    `<button class="tab ${tab === id && !route ? "on" : ""}" onclick="go('${id}')" aria-label="${t(k)}">${IC[id]}${t(k)}</button>`).join("");
  const v = $("#view");
  if (route && route.name === "case") v.innerHTML = CaseView(route.id);
  else if (route && route.name === "flags") v.innerHTML = FlagsView();
  else if (tab === "home") v.innerHTML = HomeView();
  else if (tab === "body") v.innerHTML = BodyView();
  else if (tab === "report") v.innerHTML = ReportView();
  else v.innerHTML = MoreView();
  renderSheet();
}
function go(t2) { tab = t2; route = null; render(); window.scrollTo(0, 0); }
function openCase(id) { route = { name: "case", id }; render(); window.scrollTo(0, 0); }
function openFlags() { sheet = null; route = { name: "flags" }; render(); window.scrollTo(0, 0); }
function back() { route = null; render(); window.scrollTo(0, 0); }

/* ---------------- Home ---------------- */
function HomeView() {
  const last = sorted(S.entries)[0];
  const active = S.cases.filter((c) => c.status !== "resolved");
  const healed = S.cases.filter((c) => c.status === "resolved");
  const caseCard = (c) => {
    const list = entriesOf(c.id); const lastE = sorted(list)[0]; const tr = TREND[trendOf(list)];
    const days = dayDiff(c.start || (lastE && lastE.at) || todayKey(), todayKey());
    return `<button class="case" onclick="openCase('${c.id}')">
      <div class="pain num" style="background:${lastE ? painColor(lvl(lastE)) : "var(--soft)"};${lastE ? "" : "color:var(--muted)"}">${lastE && lvl(lastE) != null ? lvl(lastE) : "–"}</div>
      <div class="mid"><div class="t1">${esc(c.name)}</div>
        <div class="t2">${c.start ? esc(t("since", { d: fmtDate(c.start) })) + " · " : ""}${list.length} ${t("checkins")}</div>
        ${c.status === "resolved" ? `<span class="trend" style="color:var(--ok)">✓ ${t("resolved")}</span>` : `<span class="trend" style="color:${tr[1]}">${tr[2]} ${t(tr[0])}</span>`}</div>
      ${spark(list)}</button>`;
  };
  const recent = sorted(S.entries).slice(0, 6);
  return `
  <div class="top"><div class="brand">${logo(38)}<div><h1 style="font-size:24px">Mend</h1><small>${t("appTagline")}</small></div></div></div>
  <div class="hero" style="margin-top:6px">
    <h2>${t("hello")}</h2>
    <p>${t("lastLog")}: ${last ? relDay(last.at) : t("never")}</p>
    <button class="bigbtn" onclick="openLog()">${IC.plus}${t("logBtn")}</button>
  </div>
  <div class="privacy">${IC.lock}${t("privacy")}</div>
  <div class="sec"><b>${t("activeCases")}</b><button onclick="openCaseSheet()">+ ${t("newCase")}</button></div>
  ${S.cases.length ? `<div class="cases">${active.map(caseCard).join("")}${healed.map(caseCard).join("")}</div>` : `<div class="card empty" style="padding:22px">${t("noCases")}<div style="margin-top:14px"><button class="btn primary" onclick="openCaseSheet()">+ ${t("newCase")}</button></div></div>`}
  <div class="sec"><b>${t("recent")}</b></div>
  ${recent.length ? `<div class="list">${recent.map(entryRow).join("")}</div>` : `<div class="card empty">${t("noEntries")}</div>`}
  <button class="flagcard" onclick="openFlags()"><span class="ic">${IC.alert}</span><div><b>${t("flagsCard")}</b><div>${t("flagsCardSub")}</div></div></button>`;
}
function entryRow(e) {
  const ph = (e.photos || []).filter((id) => PH[id]).slice(0, 4);
  return `<button class="entry" onclick="openLog('${e.id}')">
    <div class="dot num" style="background:${painColor(lvl(e))};${isSx(e) ? "border-radius:50%" : ""}">${lvl(e) ?? "–"}</div>
    <div class="mid"><div class="t1">${esc(entryTitle(e))}</div><div class="t2">${esc(entrySub(e))}</div>
      ${ph.length ? `<div class="thumbs">${ph.map((id) => `<img src="${PH[id].data}" alt="">`).join("")}</div>` : ""}</div>
    <div class="when">${esc(fmtDate(e.at))}<br>${e.at.slice(11, 16)}</div></button>`;
}

/* ---------------- Case detail ---------------- */
function CaseView(id) {
  const c = caseById(id); if (!c) { route = null; return HomeView(); }
  const list = sorted(entriesOf(id));
  const pains = levels(list).map((x) => x.v);
  const hasPain = list.some((e) => !isSx(e) && e.pain != null), sxp = sxPts(list);
  const tr = TREND[trendOf(list)];
  const fills = heatFills(list);
  const hasBack = Object.keys(fills).some((k) => k.startsWith("b_")), hasFront = Object.keys(fills).some((k) => k.startsWith("f_"));
  const bars = (pairs, grp) => pairs.length ? `<div class="bars">${pairs.slice(0, 5).map(([k, n]) => `<div class="br"><span>${esc(grp === "r" ? regionLabel(k) : L(grp, k))}</span><span class="tr"><i style="width:${(n / pairs[0][1]) * 100}%"></i></span><span class="c num">${n}</span></div>`).join("")}</div>` : "";
  const where = countBy(list, "areas"), worse = countBy(list, "worse"), better = countBy(list, "better");
  return `
  <div class="top"><button class="chip" onclick="back()">‹ ${t("tabHome")}</button>
    <button class="chip" onclick="openCaseSheet('${id}')">${t("caseEdit")}</button></div>
  <h1 style="font-size:28px;font-weight:800;letter-spacing:-.6px;margin:6px 2px 2px">${esc(c.name)}</h1>
  <div class="sub">${c.start ? esc(t("since", { d: fmtDate(c.start) })) : ""}${c.cause ? " · " + esc(c.cause) : ""}
    ${c.status === "resolved" ? ` · <b style="color:var(--ok)">✓ ${t("resolved")}</b>` : ` · <b style="color:${tr[1]}">${tr[2]} ${t(tr[0])}</b>`}</div>
  <button class="btn primary block" onclick="openLog(null,'${id}')">${IC.plus}${t("logBtn")}</button>
  ${list.length ? `
  <div class="sec"><b>${t(hasPain ? "painOverTime" : "symptomsOverTime")}</b></div>
  <div class="card">${hasPain ? lineChart(painPts(list)) : lineChart(sxp, 340, 150, sxName)}
    <div class="stats">
      <div class="stat"><div class="v num">${r1(avg(pains) ?? 0)}</div><div class="l">${t("avg")}</div></div>
      <div class="stat"><div class="v num" style="color:${painColor(Math.min(...pains))}">${pains.length ? Math.min(...pains) : "–"}</div><div class="l">${t("best")}</div></div>
      <div class="stat"><div class="v num" style="color:${painColor(Math.max(...pains))}">${pains.length ? Math.max(...pains) : "–"}</div><div class="l">${t("worst")}</div></div>
      <div class="stat"><div class="v num">${list.length}</div><div class="l">${t("checkins")}</div></div>
    </div></div>
  ${hasPain && sxp.length ? `<div class="sec"><b>${t("symptomsOverTime")}</b></div><div class="card">${lineChart(sxp, 340, 150, sxName)}</div>` : ""}
  ${Object.keys(fills).length ? `<div class="card" style="display:flex;gap:6px;justify-content:center">${hasFront || !hasBack ? bodySvg("f", fills, "", 150) : ""}${hasBack ? bodySvg("b", fills, "", 150) : ""}</div>` : ""}
  ${where.length ? `<div class="sec"><b>${t("oftenWhere")}</b></div><div class="card">${bars(where, "r")}</div>` : ""}
  ${worse.length ? `<div class="sec"><b>${t("oftenWorse")}</b></div><div class="card">${bars(worse, "w")}</div>` : ""}
  ${better.length ? `<div class="sec"><b>${t("oftenBetter")}</b></div><div class="card">${bars(better, "b")}</div>` : ""}
  <div class="sec"><b>${t("history")}</b></div>
  <div class="list">${list.map(entryRow).join("")}</div>
  <div style="margin-top:14px" class="row2">
    <button class="btn" onclick="rep.caseId='${id}';go('report')">${t("reportThis")}</button>
    <button class="btn" onclick="toggleResolved('${id}')">${c.status === "resolved" ? t("caseReopen") : t("caseResolve")}</button>
  </div>` : `<div class="card empty" style="margin-top:14px">${t("noData")}</div>`}`;
}
function heatFills(list) {
  const m = {};
  list.filter((e) => !isSx(e)).forEach((e) => (e.areas || []).forEach((a) => { (m[a] = m[a] || []).push(e.pain ?? 0); }));
  const out = {}; Object.keys(m).forEach((k) => (out[k] = painColor(Math.round(avg(m[k])))));
  return out;
}
async function toggleResolved(id) {
  const c = caseById(id); c.status = c.status === "resolved" ? "active" : "resolved";
  c.resolvedAt = c.status === "resolved" ? todayKey() : null;
  await save(); render();
}

/* ---------------- Body tab ---------------- */
function BodyView() {
  const since = new Date(); since.setDate(since.getDate() - bodyDays);
  const sk = `${since.getFullYear()}-${pad(since.getMonth() + 1)}-${pad(since.getDate())}`;
  const list = bodyDays ? S.entries.filter((e) => e.at.slice(0, 10) >= sk) : S.entries;
  const fills = heatFills(list);
  const counts = countBy(list, "areas");
  return `
  <div class="top"><h1>${t("bodyTitle")}</h1></div>
  <div class="seg" style="margin-bottom:12px">${[[14, "last14"], [30, "last30"], [90, "last90"], [0, "allTime"]].map(([d, k]) => `<button class="${bodyDays === d ? "on" : ""}" onclick="bodyDays=${d};render()">${t(k)}</button>`).join("")}</div>
  <div class="bodywrap">
    <div class="seg" style="max-width:240px;margin:0 auto">${["f", "b"].map((v) => `<button class="${bodyView === v ? "on" : ""}" onclick="bodyView='${v}';render()">${t(v === "f" ? "front" : "back")}</button>`).join("")}</div>
    ${bodySvg(bodyView, fills, "bodyTap", 260)}
    <div class="sub" style="text-align:center;margin:8px 0 2px">${counts.length ? t("bodyTapInfo") : t("bodyEmpty")}</div>
    <div style="display:flex;justify-content:center;gap:3px;align-items:center;margin-top:8px;font-size:11px;color:var(--muted)">0 ${Array.from({ length: 11 }, (_, i) => `<i style="width:14px;height:8px;border-radius:2px;background:${painColor(i)}"></i>`).join("")} 10</div>
  </div>
  ${counts.length ? `<div class="sec"><b>${t("oftenWhere")}</b></div><div class="list">${counts.slice(0, 8).map(([id, n]) => {
    const ps = list.filter((e) => (e.areas || []).includes(id)).map((e) => e.pain ?? 0); const a = r1(avg(ps));
    return `<button class="entry" onclick="bodyTap('${id}')"><div class="dot num" style="background:${painColor(Math.round(a))}">${a}</div><div class="mid"><div class="t1">${esc(regionLabel(id))}</div><div class="t2">${t("timesLogged", { n })} · ${t("avgPain", { n: a })}</div></div></button>`;
  }).join("")}</div>` : ""}
  ${sxSummary(list)}`;
}
function sxSummary(list) {
  const m = {}; list.filter(isSx).forEach((e) => Object.entries(e.sx || {}).forEach(([k, v]) => (m[k] = m[k] || []).push(v)));
  const rows = Object.entries(m).sort((a, b) => b[1].length - a[1].length);
  if (!rows.length) return "";
  return `<div class="sec"><b>${t("symptomsTitle")}</b></div><div class="list">${rows.slice(0, 10).map(([k, vs]) => { const a = r1(avg(vs));
    return `<button class="entry" onclick="sxTap('${k}')"><div class="dot num" style="background:${painColor(Math.round(a))};border-radius:50%">${a}</div><div class="mid"><div class="t1">${esc(L("x", k))}</div><div class="t2">${t("timesLogged", { n: vs.length })}</div></div></button>`; }).join("")}</div>`;
}
function sxTap(k) { sheet = { kind: "list", title: L("x", k), list: sorted(S.entries.filter((e) => isSx(e) && e.sx && e.sx[k] != null)), addSx: k }; renderSheet(); }
function bodyTap(id) {
  const list = sorted(S.entries.filter((e) => (e.areas || []).includes(id)));
  if (!list.length) { if (REGIONS[id]) openLog(null, null, [id]); return; }
  sheet = { kind: "list", title: regionLabel(id), list, addArea: id }; renderSheet();
}

/* ---------------- Report ---------------- */
function reportEntries() {
  let list = entriesOf(rep.caseId);
  if (rep.days) { const d = new Date(); d.setDate(d.getDate() - rep.days); const k = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; list = list.filter((e) => e.at.slice(0, 10) >= k); }
  return list.sort((a, b) => (a.at < b.at ? -1 : 1));
}
function ReportView() {
  if (rep.caseId !== "all" && rep.caseId !== null && !caseById(rep.caseId)) rep.caseId = "all";
  const list = reportEntries();
  const opts = [["all", t("allTracked")]].concat(S.cases.map((c) => [c.id, c.name]));
  return `
  <div class="top"><h1>${t("reportTitle")}</h1></div>
  <div class="field" style="margin-top:4px"><div class="fl">${t("reportFor")}</div>
    <div class="chips">${opts.map(([id, n]) => `<button class="chip ${rep.caseId === id ? "on" : ""}" onclick="rep.caseId='${id}';render()">${esc(n)}</button>`).join("")}</div></div>
  <div class="field"><div class="fl">${t("period")}</div>
    <div class="seg">${[[14, "last14"], [30, "last30"], [90, "last90"], [0, "allTime"]].map(([d, k]) => `<button class="${rep.days === d ? "on" : ""}" onclick="rep.days=${d};render()">${t(k)}</button>`).join("")}</div></div>
  ${!list.length ? `<div class="card empty">${t("nothingPeriod")}</div>` : `
  <div class="card" style="padding:18px">
    <div style="display:flex;gap:12px;align-items:center;margin-bottom:6px"><span class="dot" style="background:#4C57D6">AI</span><b style="font-size:17px">${t("aiTitle")}</b></div>
    <p class="sub" style="margin:6px 0 14px">${t("aiSub")}</p>
    <div class="row2"><button class="btn primary" onclick="copyAi()">${t("copyAi")}</button>
      <a class="btn" href="https://claude.ai/new" target="_blank" rel="noopener" style="text-decoration:none">${t("openClaude")} ↗</a></div>
    <p class="sub" style="margin:10px 2px 0;font-size:13px">${t("openOther")} ${t("aiNote")}</p>
  </div>
  <div class="card" style="padding:18px">
    <div style="display:flex;gap:12px;align-items:center;margin-bottom:6px"><span class="dot" style="background:var(--ok)">Dr</span><b style="font-size:17px">${t("doctorTitle")}</b></div>
    <p class="sub" style="margin:6px 0 14px">${t("doctorSub")}</p>
    <label style="display:flex;gap:10px;align-items:center;font-weight:650;margin-bottom:12px"><input type="checkbox" style="width:22px;height:22px;accent-color:var(--accent)" ${rep.photos ? "checked" : ""} onchange="rep.photos=this.checked">${t("includePhotos")}</label>
    <button class="btn block" onclick="openDoctor()">${t("openDoctor")}</button>
  </div>
  ${painPts(list).length ? `<div class="sec"><b>${t("painOverTime")}</b></div><div class="card">${lineChart(painPts(list, true), 340, 150, caseName)}</div>` : ""}
  ${sxPts(list).length ? `<div class="sec"><b>${t("symptomsOverTime")}</b></div><div class="card">${lineChart(sxPts(list), 340, 150, sxName)}</div>` : ""}`}`;
}
function aboutMeText() {
  const m = S.me || {}; const bits = [];
  if (m.age) bits.push(`${t("age")}: ${m.age}`);
  if (m.sex) bits.push(`${t("sex")}: ${t(m.sex === "f" ? "sexF" : m.sex === "m" ? "sexM" : "sexX")}`);
  if (m.conditions) bits.push(m.conditions);
  return bits.join(" · ");
}
function entryLine(e) {
  const parts = [`${e.at.replace("T", " ")}`, isSx(e) ? `${t("aiSymptoms")} (0-10): ${sxText(e, true)}` : `${t("aiPain")} ${e.pain ?? "-"}/10`];
  if (rep.caseId === "all" && e.caseId && caseById(e.caseId)) parts.push(caseById(e.caseId).name);
  if (e.areas && e.areas.length) parts.push(`${t("aiWhere")}: ${e.areas.map(regionLabel).join(", ")}`);
  if (e.organs && e.organs.length) parts.push(e.organs.map((o) => L("o", o)).join(", "));
  if (e.q && e.q.length) parts.push(`${t("aiFeels")}: ${e.q.map((x) => L("q", x)).join(", ")}`);
  if (e.s && e.s.length) parts.push(`${t("aiAlso")}: ${e.s.map((x) => L("s", x)).join(", ")}`);
  if (e.timing) parts.push(`${t("aiTiming")}: ${L("t", e.timing)}`);
  if (e.worse && e.worse.length) parts.push(`${t("aiWorse")}: ${e.worse.map((x) => L("w", x)).join(", ")}`);
  if (e.better && e.better.length) parts.push(`${t("aiBetter")}: ${e.better.map((x) => L("b", x)).join(", ")}`);
  if (e.meds) parts.push(`${t("aiMeds")}: ${e.meds}`);
  const imp = [["impactAct", e.act], ["impactSleep", e.sleep], ["impactMood", e.mood]].filter((x) => x[1] != null);
  if (imp.length) parts.push(`${t("aiImpact")}: ${imp.map(([k, v]) => `${t(k)} ${v}`).join(", ")}`);
  if (e.note) parts.push(`${t("aiNoteL")}: ${e.note.replace(/\s+/g, " ")}`);
  return "- " + parts.join(" | ");
}
function buildAiText() {
  const list = reportEntries();
  const cases = rep.caseId === "all" ? S.cases.filter((c) => list.some((e) => e.caseId === c.id)) : [caseById(rep.caseId)].filter(Boolean);
  const nPh = list.reduce((n, e) => n + (e.photos || []).filter((id) => PH[id]).length, 0);
  const lines = [t("aiIntro"), "", t("aiAsk"), "", `=== ${t("aiData")} ===`];
  const me = aboutMeText(); if (me) lines.push(`${t("aiAbout")}: ${me}`);
  lines.push(`${t("aiPeriod")}: ${list[0].at.slice(0, 10)} → ${list[list.length - 1].at.slice(0, 10)} (${list.length} ${t("checkins")})`);
  cases.forEach((c) => lines.push(`${t("aiCase")}: ${c.name}${c.start ? ` | ${t("aiStarted")} ${c.start}` : ""}${c.cause ? ` | ${t("aiCause")}: ${c.cause}` : ""} | ${t("aiStatus")}: ${c.status === "resolved" ? t("resolved") : t("aiActive")}`));
  lines.push("", `${t("aiCheckins")}:`);
  list.forEach((e) => lines.push(entryLine(e)));
  if (nPh) lines.push("", t("aiPhotos", { n: nPh }));
  return lines.join("\n");
}
async function copyAi() {
  const txt = buildAiText();
  try { await navigator.clipboard.writeText(txt); toast(t("copied")); }
  catch (e) {
    sheet = { kind: "text", text: txt }; renderSheet();
  }
}

/* ---------------- Doctor summary ---------------- */
function openDoctor() {
  const list = reportEntries();
  const cases = rep.caseId === "all" ? S.cases.filter((c) => list.some((e) => e.caseId === c.id)) : [caseById(rep.caseId)].filter(Boolean);
  const pains = list.filter((e) => !isSx(e) && e.pain != null).map((e) => e.pain);
  const fills = heatFills(list);
  const hasBack = Object.keys(fills).some((k) => k.startsWith("b_"));
  const photos = rep.photos ? list.flatMap((e) => (e.photos || []).filter((id) => PH[id]).map((id) => ({ id, at: e.at }))) : [];
  const me = aboutMeText();
  const row = (e) => {
    const det = [];
    if (isSx(e)) det.push(sxText(e, true));
    if (e.areas && e.areas.length) det.push(e.areas.map(regionLabel).join(", "));
    if (e.organs && e.organs.length) det.push(e.organs.map((o) => L("o", o)).join(", "));
    if (e.q && e.q.length) det.push(e.q.map((x) => L("q", x)).join(", "));
    if (e.s && e.s.length) det.push(e.s.map((x) => L("s", x)).join(", "));
    if (e.timing) det.push(L("t", e.timing));
    if (e.worse && e.worse.length) det.push(`${t("aiWorse")}: ${e.worse.map((x) => L("w", x)).join(", ")}`);
    if (e.better && e.better.length) det.push(`${t("aiBetter")}: ${e.better.map((x) => L("b", x)).join(", ")}`);
    if (e.meds) det.push(`${t("aiMeds")}: ${e.meds}`);
    const imp = [["impactAct", e.act], ["impactSleep", e.sleep], ["impactMood", e.mood]].filter((x) => x[1] != null);
    if (imp.length) det.push(imp.map(([k, v]) => `${t(k)} ${v}/10`).join(", "));
    if (e.note) det.push(`“${e.note}”`);
    return `<tr><td style="white-space:nowrap">${esc(e.at.replace("T", " "))}</td><td><span class="pp" style="background:${painColor(lvl(e))};${isSx(e) ? "border-radius:50%" : ""}">${lvl(e) ?? "–"}</span></td><td>${rep.caseId === "all" && e.caseId && caseById(e.caseId) ? `<b>${esc(caseById(e.caseId).name)}</b><br>` : ""}${esc(det.join(" · "))}</td></tr>`;
  };
  $("#doc").innerHTML = `
  <div class="bar"><button onclick="closeDoctor()">${t("close")}</button><button class="p" onclick="window.print()">${t("print")}</button></div>
  <div class="pg">
    <div style="display:flex;justify-content:space-between;gap:16px;align-items:flex-start">
      <div><h1>${t("docTitle")}</h1><div class="meta">${esc(list[0].at.slice(0, 10))} → ${esc(list[list.length - 1].at.slice(0, 10))} · ${list.length} ${t("checkins")}${me ? " · " + esc(me) : ""}</div></div>
      ${logo(34)}</div>
    <h2>${t("docOverview")}</h2>
    ${cases.map((c) => `<p style="margin:4px 0"><b>${esc(c.name)}</b>${c.start ? ` · ${esc(t("since", { d: c.start }))}` : ""}${c.cause ? ` · ${esc(c.cause)}` : ""} · ${c.status === "resolved" ? t("resolved") : t(TREND[trendOf(entriesOf(c.id))][0])}</p>`).join("")}
    ${pains.length ? `<p style="margin:6px 0">${t("kindPain")}: ${t("avg")} <b>${r1(avg(pains))}</b> · ${t("best")} <b>${Math.min(...pains)}</b> · ${t("worst")} <b>${Math.max(...pains)}</b> · ${t("first")} <b>${pains[0]}</b> · ${t("latest")} <b>${pains[pains.length - 1]}</b></p>` : ""}
    ${sxPts(list).length ? `<p style="margin:6px 0">${t("symptomsTitle")}: ${esc(Object.entries(sxPts(list).reduce((m, q) => ((m[q.g] = m[q.g] || []).push(q.v), m), {})).sort((a, b) => b[1].length - a[1].length).map(([k, vs]) => `${L("x", k)} (${vs.length}×, ${t("avg").toLowerCase()} ${r1(avg(vs))})`).join(", "))}</p>` : ""}
    <div class="grid" style="margin-top:12px">
      <div style="display:flex;gap:4px">${bodySvg("f", fills, "", 100)}${hasBack ? bodySvg("b", fills, "", 100) : ""}</div>
      <div style="color:#111">${painPts(list).length ? lineChart(painPts(list, true), 520, 200, caseName) : ""}
        ${sxPts(list).length ? `<div style="margin-top:14px"><b>${t("symptomsOverTime")}</b>${lineChart(sxPts(list), 520, 200, sxName)}</div>` : ""}</div>
    </div>
    <h2>${t("docEntries")}</h2>
    <table><thead><tr><th>${t("docDate")}</th><th>${t("docLevel")}</th><th>${t("docDetails")}</th></tr></thead><tbody>${list.slice().reverse().map(row).join("")}</tbody></table>
    ${photos.length ? `<h2>${t("photos")}</h2><div class="imgs">${photos.map((p) => `<figure><img src="${PH[p.id].data}" alt=""><figcaption>${esc(p.at.replace("T", " "))}</figcaption></figure>`).join("")}</div>` : ""}
    <p class="meta" style="margin-top:26px">${esc(t("docGenerated", { d: fmtDate(todayKey()) }))} · ${t("docNoDx")}</p>
  </div>`;
  $("#doc").style.display = "block"; $("#doc").scrollTop = 0;
}
function closeDoctor() { $("#doc").style.display = "none"; $("#doc").innerHTML = ""; }

/* ---------------- More ---------------- */
function MoreView() {
  const nPh = Object.keys(PH).length;
  const m = S.me || {};
  return `
  <div class="top"><h1>${t("moreTitle")}</h1></div>
  <div class="card"><div class="fl">${t("language")}</div>
    <div class="seg">${Object.entries(LANGS).map(([k, n]) => `<button class="${lang === k ? "on" : ""}" onclick="setLang('${k}')">${n}</button>`).join("")}</div></div>
  <div class="card"><div class="fl">${t("aboutMe")}<small>${t("aboutMeSub")}</small></div>
    <div class="row2" style="margin-bottom:10px"><input inputmode="numeric" placeholder="${t("age")}" value="${esc(m.age)}" onchange="setMe('age',this.value)" aria-label="${t("age")}">
      <select onchange="setMe('sex',this.value)" aria-label="${t("sex")}"><option value="">${t("sex")}</option>${[["f", "sexF"], ["m", "sexM"], ["x", "sexX"]].map(([v, k]) => `<option value="${v}" ${m.sex === v ? "selected" : ""}>${t(k)}</option>`).join("")}</select></div>
    <textarea placeholder="${t("conditions")}" onchange="setMe('conditions',this.value)" aria-label="${t("conditions")}">${esc(m.conditions)}</textarea></div>
  <div class="card"><div class="fl">${t("backup")}<small>${t("backupSub")}</small></div>
    <div class="sub" style="margin:0 0 10px">${t("storageInfo", { n: S.entries.length, p: nPh })}</div>
    <div style="display:grid;gap:8px"><button class="btn primary" onclick="exportBackup()">${t("exportBackup")}</button>
      <button class="btn" onclick="$('#importIn').click()">${t("importBackup")}</button>
      <button class="btn" onclick="exportCsv()">${t("exportCsv")}</button></div></div>
  <button class="flagcard" onclick="openFlags()" style="margin:0 0 12px"><span class="ic">${IC.alert}</span><div><b>${t("flagsCard")}</b><div>${t("flagsCardSub")}</div></div></button>
  <div class="card"><div class="fl">${t("install")}</div><div class="sub" style="margin:0">${t("installSub")}</div></div>
  <div class="card"><div style="display:flex;gap:12px;align-items:center;margin-bottom:8px">${logo(40)}<b style="font-size:17px">${t("aboutApp")}</b></div>
    <div class="sub" style="margin:0 0 12px">${t("aboutText")}</div>
    <div class="row2"><button class="btn" onclick="shareApp()">${t("share")}</button>
      <a class="btn" style="text-decoration:none" href="https://github.com/xmaister0209/Health-Advisor" target="_blank" rel="noopener">${t("openSource")} ↗</a></div></div>
  <div class="card"><div class="fl" style="color:var(--bad)">${t("dangerZone")}<small>${t("dangerSub")}</small></div>
    <div class="row2"><input id="delConfirm" placeholder="DELETE" autocapitalize="characters" autocomplete="off"><button class="btn danger" onclick="wipe()">${t("dangerBtn")}</button></div></div>
  <p class="sub" style="text-align:center;font-size:12px">Mend · v1.0</p>`;
}
async function setLang(k) { lang = k; S.lang = k; await save(); render(); }
async function setMe(k, v) { S.me = S.me || {}; S.me[k] = v.trim(); await save(); }
async function shareApp() {
  const url = location.origin + location.pathname;
  try { if (navigator.share) { await navigator.share({ title: "Mend", text: t("shareText"), url }); return; } } catch (e) { return; }
  try { await navigator.clipboard.writeText(`${t("shareText")} ${url}`); toast(t("copied").split(".")[0]); } catch (e) { toast(url); }
}
async function wipe() {
  if (($("#delConfirm").value || "").trim().toUpperCase() !== "DELETE") { $("#delConfirm").focus(); return; }
  S.cases = []; S.entries = [];
  for (const id of Object.keys(PH)) await photoDel(id);
  PH = {}; await save(); toast(t("dangerDone")); render();
}

/* ---------------- Red flags ---------------- */
function FlagsView() {
  const li = (keys, col) => `<ul>${keys.map((k) => `<li><i style="background:${col}"></i><span>${t(k)}</span></li>`).join("")}</ul>`;
  return `
  <div class="top"><button class="chip" onclick="back()">‹ ${t("close")}</button></div>
  <h1 style="font-size:28px;font-weight:800;letter-spacing:-.6px;margin:6px 2px 6px">${t("flagsTitle")}</h1>
  <p class="sub">${t("flagsIntro")}</p>
  <div class="card flags"><h3 style="margin-top:0;color:var(--bad)">${t("flagsEmergency")}</h3>${li(["fe1", "fe10", "fe9", "fe2", "fe3", "fe4", "fe11", "fe12", "fe13", "fe5", "fe6", "fe7", "fe8"], "var(--bad)")}</div>
  <div class="card flags"><h3 style="margin-top:0;color:var(--warn)">${t("flagsUrgent")}</h3>${li(["fu1", "fu2", "fu3", "fu4", "fu5", "fu6", "fu7", "fu8"], "var(--warn)")}</div>
  <div class="card flags"><h3 style="margin-top:0;color:var(--accent)">${t("flagsGP")}</h3>${li(["fg1", "fg2", "fg3"], "var(--accent)")}</div>
  <div class="card"><b>${t("flagsNumbers")}</b></div>
  <p class="sub" style="font-size:12.5px">${t("flagsSource")} <a href="https://www.nhs.uk/nhs-services/urgent-and-emergency-care-services/" target="_blank" rel="noopener" style="color:var(--accent)">nhs.uk ↗</a></p>`;
}
function flagCheck(e) {
  if (isSx(e)) {
    const x = e.sx || {}, has = (k) => x[k] != null;
    if (has("blood") || has("fainted") || has("speech") || has("weak")) return true;
    if (has("palpitations") && (has("breathless") || has("faint"))) return true;
    if ((has("dizzy") || has("vertigo")) && has("blurred")) return true;
    if ((x.breathless ?? 0) >= 7) return true;
    if (has("vertigo") && (has("vomiting") || has("fever") || (x.headache ?? 0) >= 7)) return true;
    // diarrhoea or vomiting logged on 3 or more different days in the last 4 days
    const since = new Date(); since.setDate(since.getDate() - 3);
    const sk = `${since.getFullYear()}-${pad(since.getMonth() + 1)}-${pad(since.getDate())}`;
    for (const k of ["diarrhea", "vomiting"]) {
      if (!has(k)) continue;
      const days = new Set(S.entries.filter((y) => isSx(y) && y.sx && y.sx[k] != null && y.at.slice(0, 10) >= sk).map((y) => y.at.slice(0, 10)));
      if (days.size >= 3) return true;
    }
    return false;
  }
  const a = e.areas || [], s = e.s || [], q = e.q || [], o = e.organs || [];
  if ((e.pain ?? 0) >= 9) return true;
  if (s.includes("fever")) return true;
  const backArea = a.some((x) => x === "b_lowerback" || x === "b_upperback");
  if (backArea && (q.includes("numb") || s.includes("weakness") || s.includes("pins"))) return true;
  if ((a.includes("f_chest") || o.includes("heart") || o.includes("lungs")) && (e.pain ?? 0) >= 5) return true;
  const leg = a.some((x) => /calf|thigh|hamstring|shin/.test(x));
  if (leg && s.includes("swelling") && (s.includes("warmth") || s.includes("redness"))) return true;
  return false;
}

/* ---------------- Log sheet ---------------- */
function openLog(id, caseId, areas) {
  if (id) {
    const e = S.entries.find((x) => x.id === id); if (!e) return;
    sheet = { kind: "log", d: JSON.parse(JSON.stringify(e)), edit: true, view: (e.areas || []).some((a) => a.startsWith("b_")) && !(e.areas || []).some((a) => a.startsWith("f_")) ? "b" : "f", more: true };
  } else {
    let cid = caseId !== undefined && caseId !== null ? caseId : (route && route.name === "case" ? route.id : null);
    if (!cid) { const act = S.cases.filter((c) => c.status !== "resolved"); if (act.length === 1) cid = act[0].id; }
    const lastOfCase = cid ? sorted(entriesOf(cid))[0] : null;
    const pre = areas || (lastOfCase ? (lastOfCase.areas || []).slice() : []);
    const startKind = lastOfCase && isSx(lastOfCase) ? "symptom" : "pain";
    sheet = { kind: "log", edit: false, view: pre.some((a) => a.startsWith("b_")) && !pre.some((a) => a.startsWith("f_")) ? "b" : "f", more: false,
      d: { id: uid(), caseId: cid, at: nowLocal(), kind: startKind, sx: {}, pain: null, areas: pre, organs: lastOfCase ? (lastOfCase.organs || []).slice() : [], q: [], s: [], timing: "", worse: [], better: [], meds: "", act: null, sleep: null, mood: null, photos: [], note: "" } };
  }
  renderSheet();
}
function closeSheet() { sheet = null; renderSheet(); }
const chipRow = (group, field, opts) => `<div class="chips">${Object.keys(I18N.en[group]).map((k) =>
  `<button class="chip ${(sheet.d[field] || []).includes(k) ? "on" : ""}" onclick="tog('${field}','${k}')">${esc(L(group, k))}</button>`).join("")}</div>`;
function tog(field, k) { const a = sheet.d[field] = sheet.d[field] || []; const i = a.indexOf(k); i >= 0 ? a.splice(i, 1) : a.push(k); renderSheet(); }
function setPain(v) { sheet.d.pain = v; renderSheet(); }
function setKind(k) { if (sheet.edit) return; sheet.d.kind = k; renderSheet(); }
function togSx(k) { const x = sheet.d.sx = sheet.d.sx || {}; if (x[k] != null) delete x[k]; else x[k] = 5; renderSheet(); }
function setSx(k, el) { sheet.d.sx[k] = Number(el.value); const o = el.parentNode.querySelector("output"); o.textContent = el.value; o.style.background = painColor(Number(el.value)); }
const canSave = (d) => (isSx(d) ? Object.keys(d.sx || {}).length > 0 : d.pain != null);
function setTiming(k) { sheet.d.timing = sheet.d.timing === k ? "" : k; renderSheet(); }
function setCase(id) {
  const d = sheet.d; d.caseId = id === "none" ? null : id;
  // new check-in: reuse where it hurt last time for this case, so logging takes one tap less
  if (!sheet.edit && d.caseId && d.pain == null && !Object.keys(d.sx || {}).length) {
    const last = sorted(entriesOf(d.caseId))[0];
    if (last) d.kind = isSx(last) ? "symptom" : "pain";
  }
  if (!sheet.edit && d.caseId && !(d.areas || []).length && !(d.organs || []).length) {
    const last = sorted(entriesOf(d.caseId))[0];
    if (last) {
      d.areas = (last.areas || []).slice(); d.organs = (last.organs || []).slice();
      sheet.view = d.areas.some((a) => a.startsWith("b_")) && !d.areas.some((a) => a.startsWith("f_")) ? "b" : "f";
    }
  }
  renderSheet();
}
function regionTapLog(id) { tog("areas", id); }
function setView(v) { sheet.view = v; renderSheet(); }
function setImpact(k, el) { sheet.d[k] = Number(el.value); el.nextElementSibling.textContent = el.value; }
function toggleMore() { sheet.more = !sheet.more; renderSheet(); }

function logSheetHtml() {
  const d = sheet.d;
  const fills = {}; (d.areas || []).forEach((a) => (fills[a] = d.pain != null ? painColor(d.pain) : "var(--accent)"));
  const caseOpts = S.cases.filter((c) => c.status !== "resolved" || c.id === d.caseId);
  const slider = (k, label) => `<div class="slider"><span>${label}</span><input type="range" min="0" max="10" step="1" value="${d[k] ?? 0}" oninput="setImpact('${k}',this)" aria-label="${label}"><output class="num">${d[k] ?? "–"}</output></div>`;
  return `
  <div class="shead"><b>${t(sheet.edit ? "editCheckin" : "newCheckin")}</b><button onclick="closeSheet()">${t("close")}</button></div>

  <div class="field"><div class="fl">${t("whatFor")}</div>
    <div class="chips">${caseOpts.map((c) => `<button class="chip ${d.caseId === c.id ? "on" : ""}" onclick="setCase('${c.id}')">${esc(c.name)}</button>`).join("")}
      <button class="chip ${!d.caseId ? "on" : ""}" onclick="setCase('none')">${t("general")}</button>
      <button class="chip add" onclick="openCaseSheet(null,true)">+ ${t("newCase")}</button></div></div>

  ${sheet.edit ? "" : `<div class="seg" style="margin-top:14px">${[["pain", "kindPain"], ["symptom", "kindSymptom"]].map(([k, l]) => `<button class="${(d.kind || "pain") === k ? "on" : ""}" onclick="setKind('${k}')">${t(l)}</button>`).join("")}</div>`}
  ${isSx(d) ? sxBlock(d) : `
  <div class="field"><div class="fl">${t("painNow")}</div>
    <div class="painbox">
      <div class="painval"><span class="n num" style="color:${d.pain != null ? painColor(d.pain) : "var(--muted)"}">${d.pain ?? "–"}</span><span class="l">${painLabel(d.pain)}</span></div>
      <div class="scale" role="radiogroup" aria-label="${t("painNow")}">${Array.from({ length: 11 }, (_, i) => `<button role="radio" aria-checked="${d.pain === i}" class="num ${d.pain === i ? "on" : ""}" style="background:${painColor(i)}" onclick="setPain(${i})">${i}</button>`).join("")}</div>
      <div class="scaleends"><span>${t("pain0")}</span><span>${t("pain4")}</span></div>
    </div></div>

  <div class="field"><div class="fl">${t("whereHurt")}<small>${t("tapBody")}</small></div>
    <div class="bodywrap">
      <div class="seg" style="max-width:240px;margin:0 auto">${["f", "b"].map((v) => `<button class="${sheet.view === v ? "on" : ""}" onclick="setView('${v}')">${t(v === "f" ? "front" : "back")}</button>`).join("")}</div>
      ${bodySvg(sheet.view, fills, "regionTapLog", 250)}
      <div class="picked">${(d.areas || []).map((a) => `<span>${esc(regionLabel(a))}</span>`).join("")}${(d.organs || []).map((o) => `<span>${esc(L("o", o))}</span>`).join("")}</div>
      <details class="more" ${(d.organs || []).length ? "open" : ""}><summary>+ ${t("inside")}</summary>${chipRow("o", "organs")}</details>
    </div></div>

  <div class="field"><div class="fl">${t("feelsLike")}</div>${chipRow("q", "q")}</div>`}

  <div class="field"><div class="fl">${t("photos")}<small>${t("photoHint")}</small></div>
    <div class="photos">${(d.photos || []).filter((id) => PH[id]).map((id) => `<div class="photo"><img src="${PH[id].data}" alt="" onclick="viewPhoto('${id}')"><button aria-label="${t("delete")}" onclick="removePhoto('${id}')">✕</button></div>`).join("")}
      <button class="addphoto" onclick="$('#photoIn').click()">${IC.cam}${t("addPhoto")}</button></div></div>

  <div class="field"><div class="fl">${t("note")}</div>
    <textarea placeholder="${t("notePh")}" oninput="sheet.d.note=this.value">${esc(d.note)}</textarea></div>

  <button class="btn block" onclick="toggleMore()" style="background:var(--accent-soft);color:var(--accent)">${sheet.more ? "− " + t("less") : "+ " + t("more")}</button>
  ${sheet.more ? `
  ${isSx(d) ? "" : `<div class="field"><div class="fl">${t("symptoms")}</div>${chipRow("s", "s")}</div>`}
  <div class="field"><div class="fl">${t("timing")}</div><div class="chips">${Object.keys(I18N.en.t).map((k) => `<button class="chip ${d.timing === k ? "on" : ""}" onclick="setTiming('${k}')">${esc(L("t", k))}</button>`).join("")}</div></div>
  <div class="field"><div class="fl">${t("worseWith")}</div>${chipRow("w", "worse")}</div>
  <div class="field"><div class="fl">${t("betterWith")}</div>${chipRow("b", "better")}</div>
  <div class="field"><div class="fl">${t("meds")}</div><input placeholder="${t("medsPh")}" value="${esc(d.meds)}" oninput="sheet.d.meds=this.value"></div>
  <div class="field"><div class="fl">${t("impact")}<small>0 = ${t("impact0")} · 10 = ${t("impact10")}</small></div>
    <div class="card" style="margin:0;padding:8px 16px">${slider("act", t("impactAct"))}${slider("sleep", t("impactSleep"))}${slider("mood", t("impactMood"))}</div></div>
  <div class="field"><div class="fl">${t("when")}</div><input type="datetime-local" value="${esc(d.at)}" onchange="sheet.d.at=this.value||sheet.d.at"></div>` : ""}

  <div class="savebar">
    <button class="btn primary block" style="height:56px;font-size:17px" ${canSave(d) ? "" : "disabled"} onclick="saveLog()">${t(sheet.edit ? "saveChanges" : "save")}</button>
    ${sheet.edit ? `<button class="btn block" style="margin-top:8px;color:var(--bad);background:transparent" onclick="deleteEntry('${d.id}')">${t("delete")}</button>` : ""}
  </div>`;
}
function sxBlock(d) {
  const x = d.sx || {}; const chosen = Object.keys(x);
  return `<div class="field"><div class="fl">${t("whatNotice")}<small>${t("whatNoticeSub")}</small></div>
    ${chosen.length ? `<div class="card" style="padding:6px 14px">${chosen.map((k) => `<div class="slider"><span style="width:44%">${esc(L("x", k))}</span><input type="range" min="0" max="10" step="1" value="${x[k]}" oninput="setSx('${k}',this)" aria-label="${esc(L("x", k))}"><output class="num" style="display:inline-block;flex:none;background:${painColor(x[k])};color:#fff;border-radius:8px;width:32px;text-align:center;padding:4px 0">${x[k]}</output><button class="chip" style="min-height:30px;padding:2px 9px" aria-label="${t("delete")}" onclick="togSx('${k}')">✕</button></div>`).join("")}</div>` : ""}
    ${Object.entries(SXG).map(([g, ks]) => `<div style="font-size:13px;font-weight:700;color:var(--muted);margin:12px 2px 6px">${esc(L("xg", g))}</div>
      <div class="chips">${ks.map((k) => `<button class="chip ${x[k] != null ? "on" : ""}" onclick="togSx('${k}')">${esc(L("x", k))}</button>`).join("")}</div>`).join("")}
  </div>`;
}
async function saveLog() {
  const d = sheet.d; if (!canSave(d)) return;
  if (isSx(d)) { d.pain = null; d.q = []; d.s = []; } else { delete d.kind; delete d.sx; }
  d.note = (d.note || "").trim(); d.meds = (d.meds || "").trim();
  const i = S.entries.findIndex((e) => e.id === d.id);
  if (i >= 0) S.entries[i] = d; else S.entries.push(d);
  await save();
  const flagged = flagCheck(d);
  sheet = flagged ? { kind: "flag" } : null;
  toast(t("saved"));
  render();
}
async function deleteEntry(id) {
  const e = S.entries.find((x) => x.id === id); if (!e) return;
  S.entries = S.entries.filter((x) => x.id !== id);
  await save(); sheet = null; render();
  toast(t("deleted"), async () => { S.entries.push(e); await save(); render(); });
}

/* photos: compress to max 1280px JPEG so storage stays small */
$("#photoIn").addEventListener("change", async (ev) => {
  const f = ev.target.files && ev.target.files[0]; ev.target.value = "";
  if (!f || !sheet || sheet.kind !== "log") return;
  try {
    const data = await compress(f, 1280, 0.78);
    const id = "p" + uid(); PH[id] = { data, at: nowLocal() };
    await photoPut(id, PH[id]);
    sheet.d.photos = sheet.d.photos || []; sheet.d.photos.push(id); renderSheet();
  } catch (e) { toast("Photo could not be added"); }
});
function compress(file, max, q) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas"); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      res(c.toDataURL("image/jpeg", q));
    };
    img.onerror = rej; img.src = url;
  });
}
async function removePhoto(id) {
  sheet.d.photos = (sheet.d.photos || []).filter((x) => x !== id);
  // only delete the file if no saved entry still uses it
  if (!S.entries.some((e) => (e.photos || []).includes(id))) { delete PH[id]; await photoDel(id); }
  renderSheet();
}
function viewPhoto(id) { sheet = { kind: "photo", id, prev: sheet }; renderSheet(); }

/* ---------------- Case sheet ---------------- */
function openCaseSheet(id, fromLog) {
  const c = id ? caseById(id) : null;
  const prev = fromLog ? sheet : null;
  sheet = { kind: "case", id, prev, d: c ? { ...c } : { id: uid(), name: "", start: todayKey(), cause: "", status: "active" } };
  renderSheet();
  setTimeout(() => { const el = $("#caseName"); if (el && !id) el.focus(); }, 90);
}
function caseSheetHtml() {
  const d = sheet.d;
  return `<div class="shead"><b>${sheet.id ? t("caseEdit") : t("caseNew")}</b><button onclick="${sheet.prev ? "backToLog()" : "closeSheet()"}">${t("close")}</button></div>
  <div class="field"><div class="fl">${t("caseName")}</div><input id="caseName" placeholder="${t("caseNamePh")}" value="${esc(d.name)}" oninput="sheet.d.name=this.value;$('#caseSave').disabled=!this.value.trim()"></div>
  <div class="field"><div class="fl">${t("caseStart")}</div><input type="date" value="${esc(d.start)}" onchange="sheet.d.start=this.value"></div>
  <div class="field"><div class="fl">${t("caseCause")}</div><input placeholder="${t("caseCausePh")}" value="${esc(d.cause)}" oninput="sheet.d.cause=this.value"></div>
  <button id="caseSave" class="btn primary block" style="height:54px" ${d.name.trim() ? "" : "disabled"} onclick="saveCase()">${t("caseSave")}</button>
  ${sheet.id ? `<div class="sub" style="margin-top:18px">${t("caseDeleteHint")}</div><button class="btn block" style="color:var(--bad)" onclick="deleteCase('${sheet.id}')">${t("delete")}</button>` : ""}`;
}
function backToLog() { sheet = sheet.prev; renderSheet(); }
async function saveCase() {
  const d = sheet.d; d.name = d.name.trim(); d.cause = (d.cause || "").trim(); if (!d.name) return;
  const i = S.cases.findIndex((c) => c.id === d.id); if (i >= 0) S.cases[i] = d; else S.cases.push(d);
  await save();
  if (sheet.prev) { const p = sheet.prev; p.d.caseId = d.id; sheet = p; } else sheet = null;
  render();
}
let delCaseArmed = null;
async function deleteCase(id) {
  if (delCaseArmed !== id) { delCaseArmed = id; toast(t("confirmDelete") + " " + t("caseDeleteHint")); setTimeout(() => (delCaseArmed = null), 4000); return; }
  const c = caseById(id), es = S.entries.filter((e) => e.caseId === id);
  S.cases = S.cases.filter((x) => x.id !== id); S.entries = S.entries.filter((e) => e.caseId !== id);
  await save(); sheet = null; route = null; render();
  toast(t("deleted"), async () => { S.cases.push(c); S.entries.push(...es); await save(); render(); });
}

/* ---------------- sheet renderer ---------------- */
function renderSheet() {
  const root = $("#sheet");
  if (!sheet) { root.innerHTML = ""; document.body.style.overflow = ""; return; }
  const old = root.querySelector(".sheet"); const st = old ? old.scrollTop : 0; const same = old && old.dataset.k === sheet.kind;
  let inner = "", full = false;
  if (sheet.kind === "log") { inner = logSheetHtml(); full = true; }
  else if (sheet.kind === "case") inner = caseSheetHtml();
  else if (sheet.kind === "list") inner = `<div class="shead"><b>${esc(sheet.title)}</b><button onclick="closeSheet()">${t("close")}</button></div>
      <div class="list">${sheet.list.map(entryRow).join("")}</div>
      ${sheet.addArea ? `<button class="btn primary block" style="margin-top:14px" onclick="openLog(null,null,['${sheet.addArea}'])">${IC.plus}${t("logBtn")}</button>` : ""}`;
  else if (sheet.kind === "flag") inner = `<div class="shead"><b>${t("flagsTitle")}</b><button onclick="closeSheet()">${t("close")}</button></div>
      <div class="flagbanner" style="margin-top:0">${t("flagAlert")}<br><button onclick="openFlags()">${t("flagOpen")}</button></div>
      <p class="sub" style="margin-top:12px">${t("flagsNumbers")}</p>`;
  else if (sheet.kind === "text") inner = `<div class="shead"><b>${t("aiTitle")}</b><button onclick="closeSheet()">${t("close")}</button></div>
      <textarea style="min-height:50vh;font-size:13px" readonly onclick="this.select()">${esc(sheet.text)}</textarea>`;
  else if (sheet.kind === "photo") inner = `<div class="shead"><b>${t("photos")}</b><button onclick="sheet=sheet.prev;renderSheet()">${t("close")}</button></div>
      <img src="${PH[sheet.id] ? PH[sheet.id].data : ""}" alt="" style="width:100%;border-radius:16px;display:block">`;
  const still = same ? "still" : ""; // re-render of an open sheet: no open animation, so taps do not flicker
  root.innerHTML = `<div class="sheetwrap ${still}" onclick="if(event.target===this)${sheet.kind === "photo" ? "sheet=sheet.prev;renderSheet()" : "closeSheet()"}"><div class="sheet ${full ? "full" : ""} ${still}" data-k="${sheet.kind}" role="dialog" aria-modal="true"><div class="grab"></div>${inner}</div></div>`;
  if (same) root.querySelector(".sheet").scrollTop = st;
  document.body.style.overflow = "hidden";
}

/* ---------------- toast ---------------- */
let toastTimer;
function toast(msg, undo) {
  const el = $("#toast"); $("#toastT").textContent = msg;
  const u = $("#toastU"); u.hidden = !undo; u.textContent = t("undo");
  u.onclick = () => { el.style.display = "none"; undo && undo(); };
  el.style.display = "flex"; clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.style.display = "none"), undo ? 6000 : 2600);
}

/* ---------------- backup ---------------- */
function download(name, blob) {
  const url = URL.createObjectURL(blob); const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function exportBackup() {
  const data = { app: "mend", version: 1, exportedAt: new Date().toISOString(), state: S, photos: PH };
  download(`mend-backup-${todayKey()}.json`, new Blob([JSON.stringify(data)], { type: "application/json" }));
}
$("#importIn").addEventListener("change", async (ev) => {
  const f = ev.target.files && ev.target.files[0]; ev.target.value = ""; if (!f) return;
  try {
    const data = JSON.parse(await f.text()); if (data.app !== "mend" || !data.state) throw 0;
    let n = 0;
    // merge only: items that already exist are kept as they are, nothing is deleted
    (data.state.cases || []).forEach((c) => { if (!caseById(c.id)) { S.cases.push(c); n++; } });
    (data.state.entries || []).forEach((e) => { if (!S.entries.some((x) => x.id === e.id)) { S.entries.push(e); n++; } });
    for (const [id, p] of Object.entries(data.photos || {})) if (!PH[id]) { PH[id] = p; await photoPut(id, p); n++; }
    if (data.state.me && !(S.me && (S.me.age || S.me.conditions))) S.me = data.state.me;
    await save(); render(); toast(t("imported", { n }));
  } catch (e) { toast(t("importFail")); }
});
function exportCsv() {
  const q = (s) => `"${String(s ?? "").replace(/"/g, '""')}"`;
  const head = ["date", "time", "tracking", "pain", "areas", "inside", "feels", "symptoms", "timing", "worse", "better", "treatment", "activities", "sleep", "mood", "note", "photos", "type", "symptoms_0_10"];
  const rows = sorted(S.entries).reverse().map((e) => [e.at.slice(0, 10), e.at.slice(11, 16), q(e.caseId && caseById(e.caseId) ? caseById(e.caseId).name : t("general")), e.pain ?? "",
    q((e.areas || []).map(regionLabel).join(", ")), q((e.organs || []).map((o) => L("o", o)).join(", ")), q((e.q || []).map((x) => L("q", x)).join(", ")),
    q((e.s || []).map((x) => L("s", x)).join(", ")), q(e.timing ? L("t", e.timing) : ""), q((e.worse || []).map((x) => L("w", x)).join(", ")),
    q((e.better || []).map((x) => L("b", x)).join(", ")), q(e.meds), e.act ?? "", e.sleep ?? "", e.mood ?? "", q(e.note), (e.photos || []).length, isSx(e) ? "symptom" : "pain", q(isSx(e) ? sxText(e, true) : "")].join(";"));
  download(`mend-${todayKey()}.csv`, new Blob(["﻿" + [head.join(";")].concat(rows).join("\n")], { type: "text/csv;charset=utf-8" }));
}

/* ---------------- boot ---------------- */
(async function boot() {
  try {
    const st = await kvGet("state");
    if (st) S = Object.assign(S, st);
    PH = await photoAll();
  } catch (e) { /* storage blocked (private mode): app still works for this session */ }
  const nav = (navigator.language || "en").slice(0, 2);
  lang = S.lang && LANGS[S.lang] ? S.lang : (LANGS[nav] ? nav : "en");
  render();
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
})();
