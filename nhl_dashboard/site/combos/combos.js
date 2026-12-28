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
const banner = () => `<div class="panel" style="padding:10px 14px;font-size:13px;border-left:4px solid #22c55e">📊 Kalshi prices each player leg fairly, but two legs of the <b>same player</b> move together. A combo is worth more than the two prices multiplied. <b>Always check the combo price in Kalshi:</b> enter only if it is at or below the <b>max</b> shown.</div>`;

function recLine(id) {
  const R = (D.record || {})[id];
  if (!R || !R.n) return `<span class="dim">live: nothing settled yet</span>`;
  return `live: <b class="${R.roi >= 0 ? "pos" : "neg"}">${R.won} of ${R.n} · ${R.roi >= 0 ? "+" : "−"}${Math.abs(Math.round(R.roi * 100))}%</b>`;
}
function card(p, res) {
  const r = rule(p.rule);
  const out = res ? (p.won ? "✅ won" : "❌ lost") : "";
  const legs = p.legs.map((l) => `<div style="display:flex;justify-content:space-between;gap:8px"><span>${res ? (l.won ? "✅ " : "❌ ") : ""}${l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ${esc(l.stat)} ↗</a>` : `${esc(l.label)} <span class="dim">${esc(l.stat)}</span>`}</span><span class="dim">${c(l.ask)}</span></div>`).join("");
  return `<div class="panel" style="padding:10px 12px;margin:0">
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline"><b>${esc(p.player)}</b><span class="dim" style="font-size:12px">${esc(p.game)} · ${tShort(p.start)}</span></div>
    <div style="font-size:13px;margin:6px 0;display:grid;gap:2px">${legs}</div>
    ${p.why ? `<div class="dim" style="font-size:12px;margin-bottom:4px">Last ${p.why.games} games: reb+ast covered the PRA gap ${Math.round(p.why.cover * p.why.games)}/${p.why.games} · beat the points line ${Math.round(p.why.form * p.why.games)}/${p.why.games}</div>` : ""}
    <div style="display:flex;justify-content:space-between;gap:8px;font-size:12.5px;flex-wrap:wrap">
      <span class="dim">${esc(r.pays || "")} · legs multiplied ${c(p.prod)} · fair ${c(p.fair)}</span>
      ${res ? `<b class="${p.won ? "pos" : "neg"}">${out}</b>` : `<b class="pos">Enter if ≤ ${c(p.max)}</b>`}</div></div>`;
}
function lanePanel(lane, title, P) {
  const rs = D.rules.filter((r) => r.lane === lane);
  const body = rs.map((r) => {
    const xs = P.filter((p) => p.rule === r.id);
    return `<h3 style="margin:10px 0 4px;font-size:14px">${esc(r.name)}</h3>
      <div class="dim" style="font-size:12px;margin-bottom:6px">Backtest: ${esc(r.bt)} · ${recLine(r.id)}</div>
      ${xs.length ? `<div style="display:grid;gap:8px">${xs.map((p) => card(p, false)).join("")}</div>` : `<div class="empty" style="padding:8px">None open now.</div>`}`;
  }).join("");
  return `<section class="panel"><div class="panel-h"><h2>${title}</h2></div><div class="panel-b">${body}</div></section>`;
}
function viewToday(app) {
  const P = D.picks || [];
  app.innerHTML = `<div class="view">${banner()}
    <section class="panel"><div class="panel-b" style="font-size:13px;line-height:1.6"><b>How to enter</b>
      <ol style="margin:4px 0 0 18px;padding:0">
        <li>Tap each leg (↗) to open it in Kalshi, and add <b>both legs</b> of the same player to a combo.</li>
        <li>If the combo price is <b>at or below the max</b>, enter. If it is higher, skip it.</li>
        <li>One combo per player (×2 <i>or</i> ×3). Same small stake each time: 2–5% of your bank.</li></ol></div></section>
    ${lanePanel("star", "⭐ Top picks · the best points + PRA", P)}
    ${lanePanel("lock", "🎯 70%+ picks · highest hit rate", P)}
    ${lanePanel("best", "⭐ Best · backtested on the whole season", P)}
    ${lanePanel("test", "🧪 Test · small stakes only", P)}</div>`;
}
function viewRecord(app) {
  const rows = D.rules.map((r) => {
    const R = (D.record || {})[r.id] || {};
    return `<tr style="cursor:default"><td class="l">${esc(r.name)}<br><span class="dim">${r.lane === "star" ? "⭐ top" : r.lane === "lock" ? "🎯 70%+" : r.lane === "best" ? "⭐ best" : "🧪 test"}</span></td><td>${R.n ? `${R.won} of ${R.n}` : "–"}</td><td class="${(R.roi || 0) >= 0 ? "pos" : "neg"}">${R.n ? (R.roi >= 0 ? "+" : "−") + Math.abs(Math.round(R.roi * 100)) + "%" : "–"}</td></tr>`;
  }).join("");
  const rec = D.recent || [];
  app.innerHTML = `<div class="view">
    <section class="panel"><div class="panel-h"><h2>Live record</h2><span class="sub">paper: each combo bought at legs multiplied +${Math.round(D.assumed * 100)}%</span></div>
      <div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Combo</th><th>Won</th><th>Return</th></tr></thead><tbody>${rows}</tbody></table></div></div></section>
    <section class="panel"><div class="panel-h"><h2>Recent results</h2></div><div class="panel-b">${rec.length ? `<div style="display:grid;gap:8px">${rec.map((p) => card(p, true)).join("")}</div>` : `<div class="empty">Nothing settled yet.</div>`}</div></section></div>`;
}
function viewAvoid(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>⛔ Don't play</h2><span class="sub">lost in the season backtest at Kalshi prices</span></div>
    <div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><tbody>${D.avoid.map(([a, b]) => `<tr style="cursor:default"><td class="l"><b>${esc(a)}</b><br><span class="dim">${esc(b)}</span></td></tr>`).join("")}</tbody></table></div></div></section></div>`;
}
function viewHow(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>How it works</h2></div><div class="panel-b" style="font-size:13.5px;line-height:1.5;display:grid;gap:8px">
    <p><b>Study:</b> every player prop Kalshi settled this season: NFL (130 games, about 42,000 legs) and NBA (427 games, about 87,000 legs), with the price 20 minutes before kickoff. Single legs are priced fairly: they win about as often as they cost, so the fee makes them lose 2–7%.</p>
    <p><b>The edge:</b> two legs of the same player are linked. When a receiver catches 3+ passes he almost always gets his yards too. Receptions + receiving yards won <b>58.9%</b> of the time when the two prices multiplied said 49.2%. At ×3 it won 48.7% vs 34.5%. In the NBA, points + PRA won <b>60.6%</b> vs 49.7%, and points + threes 58.3% vs 49.9%.</p>
    <p><b>⭐ Top picks:</b> points + PRA of the same player when <b>both legs cost 65–85¢</b> (neither a long shot nor a near-sure thing) and the combo costs 48–56¢. Season backtest: 706 combos, <b>68.3%</b> won (67% and 69% in the two halves), +20%. Combos at 56–61¢ barely made money: Kalshi already prices them high.</p>
    <p><b>🎯 70%+ picks:</b> points + PRA of the same player, only when his own rebounds + assists covered the gap between the two lines in at least 8 of his last 10 games, and he beat the points line in at least 6 of 10. Then the PRA leg comes almost free. Season backtest: <b>79.5%</b> won (79% and 80% in the two halves), +25%. These pay less (about ×1.7) but win far more often.</p>
    <p><b>Fair price</b> = legs multiplied × how much more often they win together (measured). <b>Max</b> = fair price minus a ${Math.round(D.edge * 100)}% safety margin, so the fee and bad luck still leave profit.</p>
    <p><b>What we don't know yet:</b> how much Kalshi's combo builder charges for two legs of the same player. That's why each pick shows a max price: check it in the app before entering.</p>
    <p><b>Record:</b> each combo uses the last prices before kickoff and is graded with Kalshi's own results. The paper record assumes you paid the legs multiplied +${Math.round(D.assumed * 100)}%.</p></div></section></div>`;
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
