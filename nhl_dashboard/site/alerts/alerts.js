/* Alert Picks: the picks the phone-alert bot (Cloudflare Worker, cloudflare/alerts.js) is watching, with the same rules,
   the most to pay ("enter up to") and Kalshi's live price. Keep RULES in step with cloudflare/alerts.js. */
"use strict";
const UNIT = 5;
const LIVE = "https://radar-live.kenneth-tp.workers.dev/kalshi/";
const MIN_EDGE = 0.03;
const RULES = [
  { sport: "esoccer", name: "eSoccer", icon: "⚽", url: "../esoccer/data/esoccer.json", win: [3, 35], lo: 0.40, hi: 0.80, fire: true, extra: true,
    link: "https://kalshi.com/markets/kxesoccergame/esoccer-game/", why: "🔥 picks and 🔥 matches · 35–3 min before (Kalshi's book only gets real size then)" },
  { sport: "ebasketball", name: "eBasketball", icon: "🏀", url: "../ebasketball/data/ebasketball.json", win: [15, 180], lo: 0.40, hi: 0.80, fire: true,
    link: "https://kalshi.com/markets/kxebasketballgame/ebasketball-game/", why: "🔥 picks · 3 h – 15 min before (74% won, +23% / +7%)" },
  { sport: "cs2", name: "CS2", icon: "🔫", url: "../cs2/data/cs2.json", win: [30, 1440], lo: 0.45, hi: 0.65, fire: false,
    link: "https://kalshi.com/markets/kxcs2game/counter-strike-2-game/", why: "picks at 45–65¢ · up to 24 h before (+13%)" },
  { sport: "nhl", name: "NHL", icon: "🏒", url: "../data/nhl.json", win: [30, 360], lo: 0.0, hi: 0.35, fire: false, cap: 3,
    link: null, app: "../#analyst", why: "picks under 35¢ · 6 h – 30 min before · the bot sends 3 a day at most" },
];
const SHOW_H = 24;   // list what starts in the next 24 h
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const kfee = (p) => Math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100;
const usd = (x) => "$" + (Math.round(x * 100) / 100).toFixed(2).replace(/\.00$/, "");
const ms = (iso) => new Date(iso.endsWith("Z") || iso.includes("+") ? iso : iso + "Z").getTime();
const minsTo = (iso) => (ms(iso) - Date.now()) / 60000;
const tShort = (t) => new Date(t).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
function maxPrice(p, hi) { let c = Math.round(hi * 100); while (c > 1 && p - c / 100 - kfee(c / 100) < MIN_EDGE) c--; return c; }
let ITEMS = [], GEN = null, LIVEP = {};

function collect(R, d) {
  const out = [], have = new Set();
  ((d.picks || {}).recent || []).forEach((p) => {
    if (p.status !== "open" || !p.key || !p.start || !p.ask || !p.p) return;
    const m = minsTo(p.start);
    if (m < R.win[0] || m > SHOW_H * 60 || (R.fire && !p.fire) || p.ask < R.lo || p.ask > R.hi || have.has(p.key)) return;
    have.add(p.key);
    out.push({ R, key: p.key, t: p.t, start: p.start, label: p.label, game: p.game, p: p.p, ask: p.ask, edge: p.edge || 0, fire: p.fire });
  });
  if (R.extra) (d.upcoming || []).forEach((u) => {
    const side = (u.fire || [])[0];
    if (!side || have.has(u.id) || !u.start || (u.na || 0) < 10 || (u.nb || 0) < 10) return;
    const m = minsTo(u.start);
    if (m < R.win[0] || m > SHOW_H * 60) return;
    have.add(u.id);
    out.push({ R, key: u.id, start: u.start, label: (side === "A" ? u.a : u.b) + " wins", game: u.a + " vs " + u.b, p: side === "A" ? u.ma : u.mb,
               ask: null, edge: 0, fire: true, extra: true });
  });
  const games = {};
  (d.upcoming || []).forEach((u) => { games[u.id] = u; });
  out.forEach((x) => {
    const g = games[x.key] || {};
    x.who = g.ta && g.a && g.ta !== g.a ? `${g.ta} (${g.a}) vs ${g.tb} (${g.b})` : x.game || "";
    if (g.tour && g.tour !== "?") x.who += " · " + g.tour;
    x.top = maxPrice(x.p, R.hi);
    x.from = ms(x.start) - R.win[1] * 60000;   // the bot starts checking at
    x.link = R.link && String(x.key).startsWith("KX") ? R.link + String(x.key).toLowerCase() : R.app;
  });
  if (R.cap) { out.sort((a, b) => b.edge - a.edge); }
  return out;
}
async function load() {
  const res = await Promise.all(RULES.map((R) => fetch(R.url + "?t=" + Date.now(), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
  ITEMS = [];
  RULES.forEach((R, i) => { if (res[i]) ITEMS.push(...collect(R, res[i])); });
  ITEMS.sort((a, b) => ms(a.start) - ms(b.start));
  GEN = res.map((d) => d && d.generatedAt).filter(Boolean).sort().pop();
  await livePrices();
}
// Kalshi's live price for what the bot is checking now (or will within the hour): at most 25 lookups
async function livePrices() {
  const now = Date.now();
  const todo = ITEMS.filter((x) => x.from - now < 60 * 60000).slice(0, 25);
  await Promise.all(todo.map(async (x) => {
    try {
      const url = x.t ? LIVE + "markets/" + encodeURIComponent(x.t) : LIVE + "markets?event_ticker=" + encodeURIComponent(x.key);
      const j = await (await fetch(url)).json();
      let mk = j.markets || [j.market || {}];
      if (!x.t) { const nm = x.label.replace(/ wins$/, "").toLowerCase(); mk = mk.filter((m) => (m.yes_sub_title || "").toLowerCase().includes(nm)); }
      if (mk.length !== 1) return;
      LIVEP[x.key] = { ask: parseFloat(mk[0].yes_ask_dollars), size: parseFloat(mk[0].yes_ask_size_fp || "0"), at: now };
    } catch (e) { /* keep the last one */ }
  }));
}
function status(x) {
  const now = Date.now(), m = minsTo(x.start), lp = LIVEP[x.key];
  if (now < x.from) return { cls: "", txt: `🕒 Bot checks from ${new Date(x.from).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`, ord: 2 };
  if (m < x.R.win[0]) return { cls: "", txt: "Too late", ord: 3 };
  if (!lp || !(lp.ask > 0)) return { cls: "", txt: "⌛ No live price yet", ord: 1 };
  const c = Math.round(lp.ask * 100);
  if (lp.size * lp.ask < 5) return { cls: "", txt: `⌛ No real market yet (${c}¢, almost nothing for sale)`, ord: 1 };
  if (c > x.top) return { cls: "neg", txt: `⏳ Too expensive: ${c}¢ — wait`, ord: 1 };
  if (lp.ask < x.R.lo) return { cls: "neg", txt: `${c}¢: under the bot's range`, ord: 1 };
  return { cls: "pos", txt: `✅ Enter now: ${c}¢`, ord: 0 };
}
function row(x) {
  const s = status(x), m = minsTo(x.start);
  return `<tr style="cursor:default"><td class="l">${x.R.icon} <b>${esc(x.label)}</b>${x.fire ? ' <span class="rt rt-strong">🔥</span>' : ""}${x.extra ? ' <span class="rt rt-good" title="A 🔥 match the Analyst did not pick: same entry rule">Matches 🔥</span>' : ""}<br>
    <span class="dim">${esc(x.R.name)} · ${esc(x.who)} · ${tShort(ms(x.start))}${m < 120 ? ` (in ${Math.round(m)} min)` : ""}</span><br>
    <span class="${s.cls}" style="font-size:12.5px"><b>${esc(s.txt)}</b></span></td>
    <td><b>${Math.round(x.p * 100)}%</b></td><td><a href="${esc(x.link)}" target="_blank" rel="noopener"><b>${x.top}¢</b></a></td><td>${usd(UNIT / ((x.top / 100) + kfee(x.top / 100)))}</td></tr>`;
}
function viewWatch(app) {
  const now = ITEMS.filter((x) => status(x).ord <= 1).sort((a, b) => status(a).ord - status(b).ord || ms(a.start) - ms(b.start));
  const later = ITEMS.filter((x) => status(x).ord === 2);
  const table = (v) => `<div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Pick</th><th>Ours</th><th>Enter up to</th><th>${usd(UNIT)} pays at most</th></tr></thead><tbody>${v.map(row).join("")}</tbody></table></div>`;
  app.innerHTML = `<div class="view">
    <section class="panel"><div class="panel-h"><h2>📲 Being checked now</h2><span class="sub">The bot looks at Kalshi's price every 2 min and sends the alert as soon as it is at or under "enter up to" with $5+ for sale · tap the price to open Kalshi</span></div>
      <div class="panel-b">${now.length ? table(now) : `<div class="empty">Nothing in its window right now.</div>`}</div></section>
    <section class="panel"><div class="panel-h"><h2>🕒 Coming up (next ${SHOW_H} h)</h2><span class="sub">Not in the bot's window yet: no alert until then</span></div>
      <div class="panel-b">${later.length ? table(later) : `<div class="empty">Nothing else in the next ${SHOW_H} h.</div>`}</div></section>
    <p class="dim" style="font-size:12px">Bet only at or under "enter up to": over it, the edge is gone. Same stake every time (${usd(UNIT)}). eSoccer: cancel an unfilled order at kick-off. NHL: the bot sends at most 3 a day (the biggest edges first).</p></div>`;
}
function viewHow(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>What the alert bot watches</h2></div><div class="panel-b" style="font-size:13.5px;line-height:1.5;display:grid;gap:8px">
    ${RULES.map((R) => `<p>${R.icon} <b>${esc(R.name)}:</b> ${esc(R.why)}.</p>`).join("")}
    <p><b>Enter up to</b> = our probability − Kalshi's fee − 3 points. Over that price the bet loses its edge, so the bot waits.</p>
    <p>Each pick is sent once. Not on the list (NBA Analyst, eSoccer / eBasketball picks without 🔥, parlays): they lost money in the Dec 2 review with real Kalshi trades.</p></div></section></div>`;
}
const VIEWS = { watch: viewWatch, how: viewHow };
function route() {
  let v = (location.hash || "#watch").slice(1); if (!VIEWS[v]) v = "watch";
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v ? "page" : "false"));
  VIEWS[v]($("#app"));
}
const CODE_V = ((document.currentScript && document.currentScript.src) || "").split("?v=")[1] || "";
async function checkCodeVersion() {
  if (!CODE_V) return;
  try { const html = await (await fetch(location.pathname + "?cv=" + Date.now(), { cache: "no-store" })).text(); const v = (html.match(/alerts\.js\?v=([A-Za-z0-9]+)/) || [])[1]; if (v && v !== CODE_V) location.reload(); } catch (e) { /* offline */ }
}
async function boot() {
  try { await load(); } catch (e) { $("#app").innerHTML = `<div class="panel"><div class="empty">Could not load the picks.</div></div>`; return; }
  $("#meta").innerHTML = `<button class="theme-btn" id="refresh-btn" type="button">Refresh</button>
    <span><span class="live-dot" aria-hidden="true"></span>Picks <b>${GEN ? new Date(GEN).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "–"}</b> · live prices every 2 min</span>
    <span><a class="nhl-link" href="../best/">Best Bets ↗</a></span><span><a class="nhl-link" href="../esoccer/">eSoccer ↗</a></span><span><a class="nhl-link" href="../ebasketball/">eBasketball ↗</a></span><span><a class="nhl-link" href="../cs2/">CS2 ↗</a></span><span><a class="nhl-link" href="../">NHL ↗</a></span>
    <button class="theme-btn" id="theme-btn" type="button">Theme</button>`;
  $("#theme-btn").addEventListener("click", () => { const r = document.documentElement; const cur = r.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); r.dataset.theme = cur === "dark" ? "light" : "dark"; try { localStorage.setItem("es-theme", r.dataset.theme); } catch (e) { /* private mode */ } });
  $("#refresh-btn").addEventListener("click", async () => { checkCodeVersion(); try { await load(); route(); } catch (e) { /* keep */ } });
  window.addEventListener("hashchange", route);
  route(); checkCodeVersion();
  setInterval(async () => { if (!document.hidden) { try { await livePrices(); route(); } catch (e) { /* keep */ } } }, 2 * 60000);
  setInterval(async () => { if (!document.hidden) { try { await load(); route(); } catch (e) { /* keep */ } } }, 10 * 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkCodeVersion(); load().then(route).catch(() => {}); } });
}
try { const t = localStorage.getItem("es-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
boot();
