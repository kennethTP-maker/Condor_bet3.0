/* Opportunity Radar: every bet type with a proven live edge in one list, plus a sure-profit scan of all Kalshi. */
"use strict";
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cents = (x) => (x == null ? "–" : Math.round(x * 100) + "¢");
const kfee = (p) => Math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100;
const pct = (x) => (x >= 0 ? "+" : "−") + Math.abs(x * 100).toFixed(1) + "%";
const usd = (x) => (x >= 0 ? "+" : "−") + "$" + Math.abs(x).toFixed(2);
const tShort = (iso) => new Date(iso).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
const VIEWS = ["now", "types", "arb", "rules"];
let D = null;
const recTxt = (t) => `${t.won} of ${t.n} won (${Math.round(t.won / t.n * 100)}%) · <span class="${t.roi >= 0 ? "pos" : "neg"}">${pct(t.roi)}</span>${t.usd5 != null ? ` · <span class="${t.usd5 >= 0 ? "pos" : "neg"}">${usd(t.usd5)}</span> at $5 each` : ""}`;
function pickRow(x, t) {
  const ev = 1 / (x.price + kfee(x.price));
  return `<div class="tt-row"><span><b>${esc(x.label)}</b>${t ? ` <span class="dim" style="font-size:12px">· ${esc(t.sport)}</span>` : ""}<br><span class="dim" style="font-size:12px">${x.game && !String(x.game).startsWith(x.label) ? esc(x.game) + " · " : ""}starts ~${tShort(x.start)}${x.enterBy !== x.start ? " · enter by " + tShort(x.enterBy) : ""}</span>${t ? `<br><span class="dim" style="font-size:12px">${esc(t.name)} · live ${Math.round(t.won / t.n * 100)}% won, ${pct(t.roi)}</span>` : ""}</span>
    <span class="tt-r"><a href="${esc(x.url)}" target="_blank" rel="noopener"><b>${cents(x.price)}</b></a> <span class="dim">${esc(x.side)}</span><br><span class="dim" style="font-size:12px">pays ${ev.toFixed(2)}x · max ${cents(x.max)}</span></span></div>`;
}
function arbBanner() {
  const a = D.arb || {};
  if (!a.markets) return "";
  const f = a.found || [];
  return f.length
    ? `<section class="panel" style="border-left:4px solid var(--up)"><div class="panel-b"><b>🚨 ${f.length} sure-profit trade${f.length === 1 ? "" : "s"} found</b> in the last scan. Open <a href="#arb">Sure profit</a> and move fast: they close in seconds.</div></section>`
    : `<p class="dim" style="font-size:12px;margin:0 0 10px">🛰️ Sure-profit scan: ${a.markets.toLocaleString("en-US")} Kalshi markets checked ${tShort(a.at)} · none found (normal).</p>`;
}
function viewNow(app) {
  const all = D.types.flatMap((t) => t.picks.map((x) => [x, t])).sort((a, b) => a[0].start.localeCompare(b[0].start));
  const soon = all.filter(([x]) => new Date(x.start) - Date.now() < 36 * 3600e3);
  app.innerHTML = `<div class="view">${arbBanner()}<section class="panel" style="border-left:4px solid var(--up)"><div class="panel-h"><h2>🟢 Bet now</h2><span class="sub">Every open pick from a bet type that is making money live, next 36 hours, soonest first. Same small stake on each (see Rules).</span></div>
    <div class="panel-b">${soon.length ? soon.map(([x, t]) => pickRow(x, t)).join("") : `<div class="empty">No open picks in the next 36 hours. New ones appear as Kalshi opens markets (checked every 20 min).</div>`}
    ${all.length > soon.length ? `<p class="dim" style="font-size:12px;margin-top:8px">+ ${all.length - soon.length} later picks in <a href="#types">Proven types</a>.</p>` : ""}</div></section></div>`;
}
function viewTypes(app) {
  const panel = (t, i) => `<div style="margin-bottom:14px;padding-bottom:10px;border-bottom:1px solid var(--line-soft)"><div style="font-weight:700;font-size:14px">${i + 1}. ${esc(t.sport)} · ${esc(t.name)}${t.test ? " 🧪" : ""}</div>
    <div style="font-size:13px;margin:3px 0"><b>Live:</b> ${recTxt(t)}</div><div class="tt-ev">${esc(t.why)}${t.test ? " Still in Test at Totals Desk: weak study, good live record." : ""} <a href="${esc(t.href)}">Open ${esc(t.app)} ↗</a></div>
    ${t.picks.length ? t.picks.slice(0, 5).map((x) => pickRow(x)).join("") + (t.picks.length > 5 ? `<details><summary style="cursor:pointer;font-size:13px;padding:6px 0">+ ${t.picks.length - 5} more</summary>${t.picks.slice(5).map((x) => pickRow(x)).join("")}</details>` : "") : `<div class="empty" style="padding:8px">No open picks right now.</div>`}</div>`;
  const W = D.weak || [];
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>💪 Proven types</h2><span class="sub">Ranked by live return. A type stays only while its live record holds: Totals ${D.strong.n}+ picks, ${Math.round(D.strong.hit * 100)}%+ won, +${Math.round(D.strong.roi * 100)}% or better; eSports tournaments ${D.typeMin.n}+ ladder steps and positive.</span></div>
    <div class="panel-b">${D.types.length ? D.types.map(panel).join("") : `<div class="empty">No bet type meets the bar right now.</div>`}</div></section>
    ${W.length ? `<section class="panel" style="border-left:4px solid var(--down)"><div class="panel-h"><h2>🚫 Left out</h2><span class="sub">Losing or too few live results: their picks are hidden.</span></div><div class="panel-b">${W.map((t) => `<div class="tt-row"><span>${esc(t.sport)} · ${esc(t.name)}</span><span class="tt-r">${t.won} of ${t.n} · <span class="${t.roi >= 0 ? "pos" : "neg"}">${pct(t.roi)}</span></span></div>`).join("")}</div></section>` : ""}</div>`;
}
function viewArb(app) {
  const a = D.arb || {}, f = a.found || [], H = (a.history || []).slice(-12).reverse();
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>🛰️ Sure profit (arbitrage)</h2><span class="sub">Every open Kalshi market is checked about once an hour for trades that pay off whatever happens, fee included.</span></div>
    <div class="panel-b"><p style="font-size:13.5px">Last scan: <b>${a.at ? tShort(a.at) : "–"}</b> · ${(a.events || 0).toLocaleString("en-US")} events · ${(a.markets || 0).toLocaleString("en-US")} markets · <b>${f.length} found</b>.</p>
    ${f.length ? f.map((x) => `<div class="tt-row"><span><b>${esc(x.title || x.event)}</b><br><span class="dim" style="font-size:12px">${esc(x.kind)}: ${x.legs.map(esc).join(" + ")}</span></span><span class="tt-r pos"><b>+${Math.round(x.profit * 100)}¢</b><br><span class="dim" style="font-size:12px">per $${x.cost.toFixed(2)}</span></span></div>`).join("")
      : `<div class="empty">None right now. This is normal: professional bots close these gaps in seconds. A study on Dec 15 over 139,000 markets found none.</div>`}
    <p class="dim" style="font-size:12px;margin-top:10px">Checks: (1) buying every outcome of a game (team A, team B, tie) for less than $1; (2) YES on a lower line + NO on a higher line of the same game for less than $1. Buy all legs at once, at the shown price or better.</p>
    ${H.length ? `<details><summary style="cursor:pointer;font-size:13px;padding:6px 0">Recent scans</summary>${H.map((h) => `<div class="tt-row"><span>${tShort(h.at)}</span><span class="tt-r">${h.markets.toLocaleString("en-US")} markets · ${h.found} found</span></div>`).join("")}</details>` : ""}</div></section></div>`;
}
function viewRules(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>Rules to stay in profit over time</h2></div><div class="panel-b" style="font-size:13.5px;line-height:1.55;display:grid;gap:8px">
    <p><b>No bot wins every day.</b> The goal is to be up at the end of each month, betting only where the live record shows an edge.</p>
    <p><b>Edge.</b> Edge = (chance it wins × payout) − 1. On Kalshi the payout is 1 ÷ (price + fee): a 60¢ pick pays 1.61x. If it wins 70% of the time: 0.70 × 1.61 − 1 = +13%. If it wins 60%: −3%. <b>Hit rate alone means nothing</b>: a 95% pick at 95¢ makes $0.</p>
    <p><b>Stake.</b> The same small amount on every pick: 1–2% of your bankroll (e.g. $5 of $300). Never raise it to win back a loss.</p>
    <p><b>Daily stop.</b> If you are down 10% of the bankroll in a day, stop until tomorrow.</p>
    <p><b>Singles, not parlays.</b> A parlay adds no edge, it only multiplies it and loses far more often (4-leg parlays of 88% picks lose 4 times in 10). Simulated on the NBA 1st half: singles +0.4%, 4-leg combos +2%, 6-leg −17%.</p>
    <p><b>Price.</b> Never pay above the max shown on a pick: above it the edge was not there.</p>
    <p><b>What was tested and does NOT work</b> (Dec 2026): Kalshi vs Pinnacle's fair price on game winners (945 games: Kalshi follows the sharp books, "+3% edge" picks lost 16%); first touchdown; touchdowns under 20¢; cheap lottos; soccer team-goal overs.</p>
    <p><b>Where the list comes from.</b> Totals Desk (live record since Dec 11) and the eSports 🔥 picks judged by the ladder's real steps. A type drops out by itself when its live record falls below the bar.</p></div></section></div>`;
}
function route() {
  let v = (location.hash || "#now").slice(1); if (!VIEWS.includes(v)) v = "now";
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v ? "page" : "false"));
  ({ now: viewNow, types: viewTypes, arb: viewArb, rules: viewRules })[v]($("#app"));
}
async function boot() {
  try { D = await (await fetch("data/radar.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (e) { $("#app").innerHTML = `<div class="panel"><div class="empty">Could not load the data.</div></div>`; return; }
  $("#meta").innerHTML = `<span><span class="live-dot" aria-hidden="true"></span>Updated <b>${new Date(D.generatedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</b></span>
    <span><a class="nhl-link" href="../home/">🏠 Home ↗</a></span><button class="theme-btn" id="theme-btn" type="button">Theme</button>`;
  $("#theme-btn").addEventListener("click", () => { const r = document.documentElement; const cur = r.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); r.dataset.theme = cur === "dark" ? "light" : "dark"; try { localStorage.setItem("es-theme", r.dataset.theme); } catch (e) {} });
  window.addEventListener("hashchange", route);
  route();
}
try { const t = localStorage.getItem("es-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
boot();
