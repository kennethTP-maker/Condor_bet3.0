/* Combo Analyst: same-player Kalshi combos whose legs move together. Data from combos.py. */
"use strict";
const VIEWS = ["today", "record", "avoid", "how"];
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => (x == null || isNaN(x) ? "–" : Math.round(x * 1000) / 10 + "%");
const c = (x) => Math.round(x * 100) + "¢";
const tShort = (iso) => new Date(iso).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
let D = null;

async function load() {
  const r = await fetch("data/combos.json?t=" + Date.now(), { cache: "no-store" });
  if (!r.ok) throw new Error("no data");
  D = await r.json();
}
const rule = (id) => D.rules.find((r) => r.id === id) || {};
// plain names: what the combo is, how often it won over the whole season
const SIMPLE = {
  nbastar: { name: "Points + PRA", win: "about 7 in 10" },
  nbalock: { name: "Points + PRA (almost free PRA)", win: "about 6 in 10 so far" },
  nbapra2: { name: "Points + PRA", win: "about 6 in 10" },
  nbapra3: { name: "Points + PRA (bigger payout)", win: "about 5 in 10" },
  nba3pt2: { name: "Points + threes", win: "about 6 in 10" },
  nba3pt3: { name: "Points + threes (bigger payout)", win: "about 5 in 10" },
  nbarebpra3: { name: "Rebounds + PRA", win: "test" },
  rec2: { name: "Catches + receiving yards", win: "about 6 in 10" },
  rec3: { name: "Catches + receiving yards (bigger payout)", win: "about 5 in 10" },
  pass3: { name: "QB passing yards + passing TDs", win: "test" },
  rectd3: { name: "Catches + touchdown", win: "test" },
};
const STATW = { points: "points", "pts+reb+ast": "points + rebounds + assists", threes: "threes", rebounds: "rebounds", receptions: "catches", "receiving yds": "receiving yards", TD: "touchdown", "passing yds": "passing yards", "passing TD": "passing TDs", "rushing yds": "rushing yards" };
const legText = (l) => `${esc((l.label || "").split(": ").slice(-1)[0])} ${esc(STATW[l.stat] || l.stat)}`;
const icon = (p) => (p.sport === "NFL" ? "🏈" : "🏀");
const money = (x) => (x >= 0 ? "+" : "−") + "$" + Math.abs(x).toFixed(0);

function card(p, res) {
  const S = SIMPLE[p.rule] || {};
  const legs = p.legs.map((l) => `<div style="padding:2px 0">${res ? (l.won ? "✅" : "❌") : "•"} ${l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">${legText(l)} ↗</a>` : legText(l)}</div>`).join("");
  const foot = res
    ? `<b class="${p.won ? "pos" : "neg"}">${p.won ? "✅ Won" : "❌ Lost"}</b>`
    : `<span style="font-size:14px">Bet if the combo costs <b class="pos" style="font-size:16px">${c(p.max)} or less</b></span><span class="dim" style="font-size:12px">pays about ×${(1 / p.max).toFixed(1)} · wins ${esc(S.win || "")}</span>`;
  return `<div class="panel" style="padding:10px 12px;margin:0">
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline"><b style="font-size:15px">${icon(p)} ${esc(p.player)}</b><span class="dim" style="font-size:12px">${esc(p.game)} · ${tShort(p.start)}</span></div>
    <div style="font-size:14px;margin:6px 0">${legs}</div>
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap">${foot}</div></div>`;
}
const list = (xs) => (xs.length ? `<div style="display:grid;gap:8px">${xs.map((p) => card(p, false)).join("")}</div>` : `<div class="empty" style="padding:8px">None right now. New ones show up before each game.</div>`);
function viewToday(app) {
  const P = (D.picks || []).slice().sort((a, b) => a.start.localeCompare(b.start));
  const top = P.filter((p) => p.lane === "star");
  const more = P.filter((p) => p.lane === "best" || p.lane === "lock");
  const test = P.filter((p) => p.lane === "test");
  app.innerHTML = `<div class="view">
    <section class="panel" style="border-left:4px solid #22c55e"><div class="panel-b" style="font-size:14px;line-height:1.6"><b>How to bet</b>
      <ol style="margin:4px 0 0 18px;padding:0">
        <li>Pick a player below.</li>
        <li>Tap his two lines (↗) to open them in Kalshi and add <b>both to one combo</b>.</li>
        <li>Bet only if Kalshi's combo price is at or under the <b class="pos">green number</b>. If it costs more, skip it.</li>
        <li>Bet the same small amount every time (2–5% of your money).</li></ol>
      <div class="dim" style="font-size:12px;margin-top:6px">PRA = points + rebounds + assists added together.</div></div></section>
    <section class="panel"><div class="panel-h"><h2>⭐ Best bets</h2><span class="sub">the combos that won most often this season</span></div><div class="panel-b">${list(top)}</div></section>
    <section class="panel"><details><summary class="panel-h" style="cursor:pointer;list-style:none"><h2>More combos (${more.length})</h2><span class="sub">also positive this season, but win less often · tap to open</span></summary><div class="panel-b">${list(more)}</div></details></section>
    ${test.length ? `<section class="panel"><details><summary class="panel-h" style="cursor:pointer;list-style:none"><h2>🧪 Experimental (${test.length})</h2><span class="sub">not proven yet · better to skip</span></summary><div class="panel-b">${list(test)}</div></details></section>` : ""}</div>`;
}
function viewRecord(app) {
  let total = 0;
  const rows = D.rules.map((r) => {
    const R = (D.record || {})[r.id] || {};
    if (!R.n) return "";
    const usd = 5 * R.roi * R.n; total += usd;
    return `<div style="display:flex;justify-content:space-between;gap:10px;padding:9px 0;border-bottom:1px solid var(--line, #e5e7eb)"><div style="min-width:0">${r.sport === "NFL" ? "🏈" : "🏀"} ${esc((SIMPLE[r.id] || {}).name || r.name)}${r.lane === "star" ? " ⭐" : r.lane === "test" ? " 🧪" : ""}<div class="dim" style="font-size:12px">won ${R.won} of ${R.n} (${Math.round(R.won / R.n * 100)}%)</div></div><b class="${usd >= 0 ? "pos" : "neg"}" style="white-space:nowrap">${money(usd)}</b></div>`;
  }).join("");
  const rec = (D.recent || []).slice(0, 40);
  app.innerHTML = `<div class="view">
    <section class="panel"><div class="panel-h"><h2>How it's going</h2><span class="sub">if you had bet $5 on every combo · total <b class="${total >= 0 ? "pos" : "neg"}">${money(total)}</b></span></div>
      <div class="panel-b">${rows}
      <p class="dim" style="font-size:12px;margin-top:6px">Assumes Kalshi charged each combo its two prices multiplied plus ${Math.round(D.assumed * 100)}%.</p></div></section>
    <section class="panel"><div class="panel-h"><h2>Latest results</h2></div><div class="panel-b">${rec.length ? `<div style="display:grid;gap:8px">${rec.map((p) => card(p, true)).join("")}</div>` : `<div class="empty">Nothing settled yet.</div>`}</div></section></div>`;
}
function viewAvoid(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>⛔ Don't play these</h2><span class="sub">they lost money over the whole season</span></div>
    <div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><tbody>${D.avoid.map(([a, b]) => `<tr style="cursor:default"><td class="l"><b>${esc(a)}</b><br><span class="dim">${esc(b)}</span></td></tr>`).join("")}</tbody></table></div></div></section></div>`;
}
function viewHow(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>How it works</h2></div><div class="panel-b" style="font-size:14px;line-height:1.6;display:grid;gap:10px">
    <p><b>The idea in one line:</b> two lines of the <b>same player</b> usually win together, but Kalshi prices the combo as if they were separate. That makes these combos cheaper than they should be.</p>
    <p><b>Example:</b> if a player scores 20+ points, he almost always also gets 30+ points + rebounds + assists. Kalshi charges each line on its own, so the combo is a bargain.</p>
    <p><b>Where the numbers come from:</b> every player line Kalshi settled this season (about 87,000 NBA and 42,000 NFL lines), with the real price before each game.</p>
    <p><b>⭐ Best bets</b> won about 7 in 10 times this season and pay about ×1.9. <b>More combos</b> won about 6 in 10. <b>🧪 Experimental</b> ones are still being tested.</p>
    <p><b>The green number</b> is the most you should pay for the combo. Above it, the bargain is gone: skip it.</p>
    <p><b>Remember:</b> even 7 in 10 means 3 lose. Judge it by weeks, never by one night.</p></div></section></div>`;
}
function route() {
  let v = (location.hash || "#today").slice(1); if (!VIEWS.includes(v)) v = "today";
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v ? "page" : "false"));
  ({ today: viewToday, record: viewRecord, avoid: viewAvoid, how: viewHow })[v]($("#app"));
}
const CODE_V = ((document.currentScript && document.currentScript.src) || "").split("?v=")[1] || "";
async function checkCodeVersion() {
  if (!CODE_V) return;
  try { const html = await (await fetch(location.pathname + "?cv=" + Date.now(), { cache: "no-store" })).text(); const v = (html.match(/combos\.js\?v=([A-Za-z0-9]+)/) || [])[1]; if (v && v !== CODE_V) location.reload(); } catch (e) { /* offline */ }
}
async function boot() {
  try { await load(); } catch (e) { $("#app").innerHTML = `<div class="panel"><div class="empty">No data yet: the first combos show up before the next games.</div></div>`; return; }
  $("#meta").innerHTML = `<button class="theme-btn" id="refresh-btn" type="button">Refresh</button>
    <span><span class="live-dot" aria-hidden="true"></span>Updated <b>${new Date(D.generatedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</b></span>
    <button class="theme-btn" id="theme-btn" type="button">Theme</button>`;
  $("#theme-btn").addEventListener("click", () => { const r = document.documentElement; const cur = r.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); r.dataset.theme = cur === "dark" ? "light" : "dark"; try { localStorage.setItem("es-theme", r.dataset.theme); } catch (e) {} });
  $("#refresh-btn").addEventListener("click", async () => { checkCodeVersion(); try { await load(); route(); } catch (e) { /* keep */ } });
  window.addEventListener("hashchange", route);
  route(); checkCodeVersion();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkCodeVersion(); load().then(route).catch(() => {}); } });
}
try { const t = localStorage.getItem("es-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
boot();
