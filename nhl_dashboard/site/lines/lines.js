/* Line Shop: DFS picks (Underdog / PrizePicks) vs the sportsbooks, and the best game-winner price across Kalshi,
   Polymarket, Novig and the books. Paper test only. Data from lines.py. */
"use strict";
const VIEWS = ["today", "record", "how"];
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => (x == null ? "–" : Math.round(x * 1000) / 10 + "%");
const tShort = (iso) => new Date(iso).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
const BOOK = { polymarket: "Polymarket", polymarket_us: "Polymarket US", novig: "Novig", kalshi: "Kalshi", prophetx: "ProphetX", fanduel: "FanDuel", draftkings: "DraftKings", betmgm: "BetMGM", williamhill_us: "Caesars", fanatics: "Fanatics", betrivers: "BetRivers", espnbet: "ESPN Bet", hardrockbet: "Hard Rock", bovada: "Bovada", betopenly: "BetOpenly", betonlineag: "BetOnline", lowvig: "LowVig", mybookieag: "MyBookie", ballybet: "Bally Bet", betparx: "betPARX", fliff: "Fliff", rebet: "Rebet", betus: "BetUS", circasports: "Circa" };
const bk = (k) => BOOK[k] || k;
const short = (t) => t.split(" ").slice(-1)[0];
let D = null;

async function load() {
  const r = await fetch("data/lines.json?t=" + Date.now(), { cache: "no-store" });
  if (!r.ok) throw new Error("no data");
  D = await r.json();
}
const banner = () => `<div class="panel" style="padding:10px 14px;font-size:13px;border-left:4px solid #7c3aed">🧪 <b>Paper test.</b> Nothing here is a tip yet: we are saving prices for a few days to see if any of this makes money. Check the Record tab before betting.</div>`;
function legRow(l) {
  const good = l.p >= D.breakEven;
  return `<tr style="cursor:default"><td class="l"><b>${esc(l.player)}</b> ${esc(l.pick)} ${l.line} ${esc(l.stat)}<br><span class="dim">${esc(l.apps.join(" · "))} · ${l.books} books</span></td>
    <td class="${good ? "pos" : ""}"><b>${pct(l.p)}</b>${good ? " ✅" : ""}</td>${l.won !== undefined ? `<td>${l.won === true ? "✅" : l.won === false ? "❌" : "push"} <span class="dim">${l.actual ?? ""}</span></td>` : ""}</tr>`;
}
const legTable = (legs, res) => `<div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">DFS pick</th><th>Books say</th>${res ? "<th>Result</th>" : ""}</tr></thead><tbody>${legs.map(legRow).join("")}</tbody></table></div>`;
function winBlock(w, home, away) {
  if (!w) return "";
  const teams = [away, home];
  const ex = Object.entries(w.exch || {});
  return `<div style="font-size:13px;display:grid;gap:4px">
    <div><b>Best price to win:</b> ${teams.map((t) => w.best[t] ? `${esc(short(t))} <b>${w.best[t].price.toFixed(2)}</b> <span class="dim">(${esc(bk(w.best[t].book))})</span>` : "").join(" · ")}
    ${w.arb ? ` · <span class="pos"><b>⚡ Arbitrage +${(w.arb * 100).toFixed(1)}%</b></span>` : ""}</div>
    ${ex.length ? `<div class="dim">${ex.map(([b, v]) => `${esc(b)}: ${teams.map((t) => v[t] ? `${esc(short(t))} ${v[t].toFixed(2)}` : "").filter(Boolean).join(" / ")}`).join(" · ")}</div>` : ""}</div>`;
}
function viewToday(app) {
  const G = D.games || [];
  const body = G.length ? G.map((g) => {
    const top = g.legs.filter((l) => l.p >= 0.54).slice(0, 8);
    return `<section class="panel"><div class="panel-h"><h2>🏀 ${esc(g.away)} @ ${esc(g.home)}</h2><span class="sub">${tShort(g.start)} · prices ${g.which === "late" ? "1 h" : "4–8 h"} before (${tShort(g.snap)})</span></div>
      <div class="panel-b" style="display:grid;gap:10px">${winBlock(g.win, g.home, g.away)}
      ${top.length ? legTable(top) : `<div class="dim" style="font-size:12.5px">No Underdog / PrizePicks pick above 54% by the books (${g.legs.length} compared).</div>`}</div></section>`;
  }).join("") : `<div class="panel"><div class="empty">No NBA prices saved yet for today. They are saved 4–8 h and 1 h before each game.</div></div>`;
  app.innerHTML = `<div class="view">${banner()}${body}</div>`;
}
function viewRecord(app) {
  const R = D.record;
  const b = R.buckets.map((x) => `<tr style="cursor:default"><td class="l">Books say ${pct(x.lo)}–${x.hi >= 1 ? "100%" : pct(x.hi)}</td><td>${x.n}</td><td class="${x.rate != null && x.rate >= D.breakEven ? "pos" : x.rate != null ? "neg" : ""}"><b>${pct(x.rate)}</b></td></tr>`).join("");
  app.innerHTML = `<div class="view">${banner()}
    <section class="panel"><div class="panel-h"><h2>DFS picks: did the books' favourite side win?</h2><span class="sub">${R.games} games over ${R.days} days · you need more than ${pct(D.breakEven)} to win money on a 2-pick (×3)</span></div>
      <div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Group</th><th>Picks</th><th>Won</th></tr></thead><tbody>${b}</tbody></table></div>
      <p style="font-size:13.5px;margin-top:8px">Picks with ✅ (≥ ${pct(D.breakEven)}): <b>${R.good.n}</b>, won <b class="${R.good.rate != null && R.good.rate >= D.breakEven ? "pos" : "neg"}">${pct(R.good.rate)}</b></p></div></section>
    <section class="panel"><div class="panel-h"><h2>⚡ Arbitrages found</h2><span class="sub">Both teams at the best prices pay more than they cost</span></div>
      <div class="panel-b">${R.arbs.length ? `<div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><tbody>${R.arbs.map((a) => `<tr style="cursor:default"><td class="l"><b>${esc(a.game)}</b><br><span class="dim">${esc(a.day)} · ${Object.entries(a.best).map(([t, v]) => `${esc(short(t))} ${v.price.toFixed(2)} (${esc(bk(v.book))})`).join(" + ")}</span></td><td class="pos"><b>+${(a.arb * 100).toFixed(1)}%</b></td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">None yet.</div>`}</div></section>
    ${R.list.map((g) => g.legs.length ? `<section class="panel"><div class="panel-h"><h2>${esc(g.game)}</h2><span class="sub">${esc(g.day)}</span></div><div class="panel-b">${legTable(g.legs, true)}</div></section>` : "").join("")}</div>`;
}
function viewHow(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>How it works</h2></div><div class="panel-b" style="font-size:13.5px;line-height:1.5;display:grid;gap:8px">
    <p>🧪 This is a <b>separate test</b>, not part of the Radars, Best Bets or Alert Picks. Nothing here is a tip until the Record shows it wins.</p>
    <p><b>DFS picks:</b> Underdog and PrizePicks pay the same for every pick (a 2-pick pays ×3), so each pick needs to win more than <b>${pct(D.breakEven)}</b>. We take the sportsbooks that have the same player and line (FanDuel, DraftKings, BetMGM, Caesars, Novig…), remove their margin, and average them. When the books say a side wins more than ${pct(D.breakEven)}, the pick gets ✅.</p>
    <p><b>Game winner:</b> the best price for each team across Kalshi, Polymarket, Novig, ProphetX and the sportsbooks. If betting both teams at the best prices pays more than it costs, it is an <b>⚡ arbitrage</b>. Arbitrages last minutes, sportsbooks limit accounts that use them, and Kalshi's fee is not included.</p>
    <p><b>When:</b> NBA only for now. Prices are saved 4–8 hours and about 1 hour before each game. Results come from ESPN box scores.</p></div></section></div>`;
}
function route() {
  let v = (location.hash || "#today").slice(1); if (!VIEWS.includes(v)) v = "today";
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v ? "page" : "false"));
  ({ today: viewToday, record: viewRecord, how: viewHow })[v]($("#app"));
}
const CODE_V = ((document.currentScript && document.currentScript.src) || "").split("?v=")[1] || "";
async function checkCodeVersion() {
  if (!CODE_V) return;
  try { const html = await (await fetch(location.pathname + "?cv=" + Date.now(), { cache: "no-store" })).text(); const v = (html.match(/lines\.js\?v=([A-Za-z0-9]+)/) || [])[1]; if (v && v !== CODE_V) location.reload(); } catch (e) { /* offline */ }
}
async function boot() {
  try { await load(); } catch (e) { $("#app").innerHTML = `<div class="panel"><div class="empty">No data yet: the first prices are saved before tonight's NBA games.</div></div>`; return; }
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
