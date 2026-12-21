/* Underdog Picks: the NBA players our Parlay Radar picks, played as OVER points on Underdog. Paper test. Data from underdog.py. */
"use strict";
const VIEWS = ["today", "record", "how"];
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => (x == null || isNaN(x) ? "–" : Math.round(x * 1000) / 10 + "%");
const tShort = (iso) => new Date(iso).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
const short = (t) => t.split(" ").slice(-1)[0];
let D = null;

async function load() {
  const r = await fetch("data/underdog.json?t=" + Date.now(), { cache: "no-store" });
  if (!r.ok) throw new Error("no data");
  D = await r.json();
}
const banner = () => `<div class="panel" style="padding:10px 14px;font-size:13px;border-left:4px solid #f5a623">🧪 <b>Test · record only.</b> Backtest ${esc(D.backtest.days)}: ${D.backtest.won} of ${D.backtest.n} won (${pct(D.backtest.won / D.backtest.n)}), points ${D.backtest.pts_won} of ${D.backtest.pts_n} (${pct(D.backtest.pts_won / D.backtest.pts_n)}). Far too few to trust: $1 entries at most until the live record confirms it.</div>`;
function liveLine() {
  const R = D.record;
  if (!R.n) return `<span class="dim">no settled picks yet</span>`;
  const r = R.won / R.n;
  return `<b class="${r >= D.breakeven["2"] ? "pos" : "neg"}">${R.won} of ${R.n} won · ${pct(r)}</b> <span class="dim">(need ${pct(D.breakeven["2"])} for a 2-pick)</span>`;
}
function pickRow(b, res) {
  const r = b.won === true ? "✅" : b.won === false ? "❌" : b.won === null && "won" in b ? "void" : "";
  return `<tr style="cursor:default"><td class="l"><b>${esc(b.player)}</b> · OVER <b>${b.line}</b> points<br>
    <span class="dim">${esc(short(b.away))} @ ${esc(short(b.home))} · ${tShort(b.start)} · Kalshi: ${esc(b.kalshi.join(", "))}</span></td>
    ${res ? `<td>${r} <span class="dim">${b.actual ?? ""}</span></td>` : `<td class="dim" style="font-size:12px">${b.snap === "late" ? "line 1 h before" : "line 4–8 h before"}</td>`}</tr>`;
}
const table = (xs, res) => `<div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">On Underdog</th><th>${res ? "Result" : "Line"}</th></tr></thead><tbody>${xs.map((b) => pickRow(b, res)).join("")}</tbody></table></div>`;
function viewToday(app) {
  const P = D.picks || [];
  app.innerHTML = `<div class="view">${banner()}
    <section class="panel"><div class="panel-h"><h2>🐶 Today's picks · OVER points</h2><span class="sub">Live record: ${liveLine()}</span></div>
      <div class="panel-b">${P.length ? table(P, false) + `<ol style="margin:10px 0 0 18px;padding:0;font-size:13px;line-height:1.6">
        <li>In Underdog, find the player and pick <b>Higher</b> on points.</li>
        <li>If Underdog's line is now <b>higher</b> than the one shown, skip it (the test uses the line shown).</li>
        <li>Make <b>2-pick</b> entries (×3) of $1 at most, the same small amount every day.</li></ol>`
      : `<div class="empty">No picks yet. They show up when a player from today's Parlay Radar cards has an Underdog line — Underdog lines are saved 4–8 h and about 1 h before each NBA game.</div>`}</div></section></div>`;
}
function viewRecord(app) {
  const E = D.entries || {}, BD = Object.entries(D.byday || {}).sort((a, b) => b[0].localeCompare(a[0]));
  const ent = Object.entries(E).map(([n, e]) => `<tr style="cursor:default"><td class="l">${n}-pick · pays ×${e.pay}<br><span class="dim">each pick must win ${pct(D.breakeven[n])}</span></td><td>${e.won} of ${e.n}</td><td class="${e.pnl >= 0 ? "pos" : "neg"}"><b>${e.pnl >= 0 ? "+" : "−"}$${Math.abs(e.pnl).toFixed(2)}</b></td></tr>`).join("");
  app.innerHTML = `<div class="view">${banner()}
    <section class="panel"><div class="panel-h"><h2>Live record</h2><span class="sub">${liveLine()}</span></div>
      <div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Paper entries ($1, picks in tip-off order)</th><th>Won</th><th>Profit</th></tr></thead><tbody>${ent}</tbody></table></div>
      ${BD.length ? `<p class="dim" style="font-size:12.5px;margin-top:8px">${BD.map(([d, x]) => `${esc(d.slice(5))}: ${x.won}/${x.n}`).join(" · ")}</p>` : ""}</div></section>
    <section class="panel"><div class="panel-h"><h2>Recent results</h2></div><div class="panel-b">${(D.recent || []).length ? table(D.recent, true) : `<div class="empty">Nothing settled yet.</div>`}</div></section></div>`;
}
function viewHow(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>How it works</h2></div><div class="panel-b" style="font-size:13.5px;line-height:1.5;display:grid;gap:8px">
    <p><b>Idea:</b> on Kalshi the Parlay Radar picks players at high lines (e.g. <i>30+ points</i> at 30¢) that win too rarely. The same players on Underdog get the normal line (e.g. 24.5), which they pass more often.</p>
    <p><b>Picks:</b> every NBA player with a <b>points</b> leg in today's Parlay Radar cards, played as <b>OVER</b> (Higher) his Underdog points line. Rebounds were bad in the backtest (4 of 10), so only points.</p>
    <p><b>Money:</b> Underdog pays a 2-pick ×3, a 3-pick ×6 and a 5-pick ×20, only if every pick wins. To make money each pick must win more than ${pct(D.breakeven["2"])} (2-pick), ${pct(D.breakeven["3"])} (3-pick) or ${pct(D.breakeven["5"])} (5-pick). Bigger entries pay more but lose more often.</p>
    <p><b>Record:</b> each pick uses the last Underdog line saved before tip-off and is graded with ESPN box scores. A player who doesn't play is void. The Record tab also simulates $1 entries built from each day's picks.</p>
    <p class="dim">Separate test, not part of the Radars. Underdog's special multipliers and promos are not included.</p></div></section></div>`;
}
function route() {
  let v = (location.hash || "#today").slice(1); if (!VIEWS.includes(v)) v = "today";
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v ? "page" : "false"));
  ({ today: viewToday, record: viewRecord, how: viewHow })[v]($("#app"));
}
const CODE_V = ((document.currentScript && document.currentScript.src) || "").split("?v=")[1] || "";
async function checkCodeVersion() {
  if (!CODE_V) return;
  try { const html = await (await fetch(location.pathname + "?cv=" + Date.now(), { cache: "no-store" })).text(); const v = (html.match(/underdog\.js\?v=([A-Za-z0-9]+)/) || [])[1]; if (v && v !== CODE_V) location.reload(); } catch (e) { /* offline */ }
}
async function boot() {
  try { await load(); } catch (e) { $("#app").innerHTML = `<div class="panel"><div class="empty">No data yet: the first picks show up before the next NBA games.</div></div>`; return; }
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
