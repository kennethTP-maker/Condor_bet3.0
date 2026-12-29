/* Best Bets Today: the picks each Radar's Analyst has open right now, plus the Parlay Radar's safe cards, in one list.
   Nothing is recomputed here: every app already filters its own picks (alerts, injuries, edges, timing). */
"use strict";
const UNIT = 5;
const SRC = [
  { key: "parlays", url: "../parlays/data/parlays.json" },
  { key: "esoccer", url: "../esoccer/data/esoccer.json", icon: "⚽", name: "eSoccer", app: "../esoccer/#analyst" },
  { key: "ebasketball", url: "../ebasketball/data/ebasketball.json", icon: "🏀", name: "eBasketball", app: "../ebasketball/#analyst" },
  { key: "cs2", url: "../cs2/data/cs2.json", icon: "🔫", name: "CS2", app: "../cs2/#analyst" },
  { key: "nhl", url: "../data/nhl.json", icon: "🏒", name: "NHL", app: "../#analyst" },
  { key: "nba", url: "../nba/data/nba.json", icon: "🏀", name: "NBA", app: "../nba/#analyst" },
  { key: "soccer", url: "../soccer/data/soccer.json", icon: "⚽", name: "Soccer", app: "../soccer/#analyst" },
  { key: "totals", url: "../totals/data/totals.json", icon: "🏈", name: "NFL totals", app: "../totals/" },
];
// Entry desk: the rules with evidence, the price band they won in and the smallest edge they need.
// maxPrice = the highest price at which the pick still clears that edge after Kalshi's fee (and stays in the band).
const ENTRY = {
  esoccer: { lead: 2, lo: 0.40, hi: 0.80, e: 0.0, why: "🔥 picks at 40–80¢ · small edge now: 66% won, +2% since Dec 15 without Mavi, who stopped playing" },
  ebasketball: { lead: 2, lo: 0.40, hi: 0.80, e: 0.0, why: "🔥 picks at 40–80¢ · ⭐ = 65–80¢, the best group" },
  nhl: { lo: 0.05, hi: 0.35, e: 0.03, why: "Strong goals under 35¢ · live: 16 of 56, +30%" },
  cs2: { lo: 0.25, hi: 0.60, e: 0.03, why: "Goes to map 3 · live: 18 of 37, +16%" },
  soccer: { lo: 0.50, hi: 0.95, e: 0.04, why: "Corners over, +4¢ · study: 37 of 42, +35%" },
  totals: { lo: 0.40, hi: 0.59, band: true, why: "NFL team total OVER 40–60¢ · study: 100 of 172, +10.9%, + every month" },
};
// Dec 22: out of Enter after losing live (history before the date stays in Results)
const OFF = {
  nhl: ["2026-12-22", "NHL Strong goals: 4 of 30 (−38%) since Dec 15, when the NHL stats feed changed"],
  cs2: ["2026-12-22", "CS2 goes to map 3: 2 of 29 since Dec 11"],
  soccer: ["2026-12-22", "Corners overs: 15 of 24, 0% — no edge left"],
  totals: ["2026-12-22", "NFL team total overs: 50 of 97, −1%"],
};
const isOff = (k, start) => OFF[k] && String(start || "9") >= OFF[k][0];
function maxPrice(key, p) {
  const R = ENTRY[key];
  if (R && R.band) return R.hi;   // band-only rule: no model price, the edge is the band itself
  if (!R || p == null) return null;
  for (let c = Math.round(R.hi * 100); c >= Math.round(R.lo * 100); c--) { const q = c / 100; if (p - q - kfee(q) >= R.e - 1e-9) return q; }
  return null;
}
const VIEWS = ["bets", "results", "how"];
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => (x == null ? "–" : Math.round(x * 100) + "%");
const cents = (x) => (x == null ? "–" : Math.round(x * 100) + "¢");
const kfee = (p) => Math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100;
const usd = (x) => "$" + (Math.round(x * 100) / 100).toFixed(2).replace(/\.00$/, "");
const tShort = (iso) => new Date(iso.endsWith("Z") || iso.includes("+") ? iso : iso + "Z").toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
const minsTo = (iso) => (new Date(iso.endsWith("Z") || iso.includes("+") ? iso : iso + "Z").getTime() - Date.now()) / 60000;
let PAPER = [];
let DATA = {}, ITEMS = [], CARDS = [], DONE = [], DONE_CARDS = [], ASIDE = [], ASIDE_DONE = [], GEN = null, ONLY_WON = false;
// ⭐ Top = the same rules as the phone-alert bot (cloudflare/alerts.js), the ones that made money in the live records:
// eSoccer / eBasketball 🔥 at 40–80¢, CS2 at 45–65¢, NHL under 35¢. A big edge alone (🎯 8+) lost money in NHL, CS2 and NBA.
function botRule(x) {
  const k = x.src.key, a = x.r.ask;
  if (isOff(k, x.r.start)) return false;
  if (k === "esoccer" || k === "ebasketball") return !!x.r.fire && a >= 0.40 && a <= 0.80;
  if (k === "cs2") return x.r.market === "over" && a >= 0.25 && a <= 0.60;   // Dec 6: CS2 winners out (-20%); Dec 11: map-3 overs in (18 of 37, +16%)
  if (k === "totals") return x.r.market === "nflteam_over" && a >= 0.40 && a < 0.60;   // Dec 11: NFL team total overs 40–60¢ (study 172 bets, +10.9%)
  if (k === "soccer") return x.r.market === "corners";   // Dec 11: Kalshi corners overs, +4¢ (study 42 bets, +35%)
  if (k === "nhl") return a <= 0.35 && x.r.market === "goal" && x.r.rating === "Strong";   // Dec 6: Strong goals only (Nov 27 - Dec 6: 16 of 56, +30%, + in both halves; other goals -4%, assists -4%, points -21%)
  return false;
}
// ⭐ Dec 29: eBasketball 🔥 at 65–80¢ (156 picks, 81% won, +12.0%). Record from picks.py (picks.star); same band there.
const isStar = (x) => x.src.key === "ebasketball" && !!x.r.fire && x.r.ask >= 0.65 && x.r.ask <= 0.80;
function starPanel(open) {
  const S = ((DATA.ebasketball || {}).picks || {}).star;
  if (!S) return "";
  const row = (n, r) => `<tr style="cursor:default"><td class="l">${n}</td><td>${r.settled ? `${r.wins}/${r.settled}` : "–"}</td><td>${pct(r.hit)}</td><td>${cents(r.avgPrice)}</td><td>${r.roi == null ? "–" : `<b class="${r.roi >= 0 ? "pos" : "neg"}">${r.roi >= 0 ? "+" : "−"}${Math.abs(r.roi * 100).toFixed(1)}%</b>`}</td></tr>`;
  return `<section class="panel" style="border-left:4px solid #f2a600"><div class="panel-h"><h2>⭐ Best group: eBasketball 🔥 at 65–80¢</h2><span class="sub">${open ? `${open} open now, first in the list below` : "None open right now"}</span></div>
    <div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Record</th><th>Won</th><th>Hit</th><th>Price</th><th>Return</th></tr></thead><tbody>${row("Since Nov 27", S.all)}${row("New, from Dec 30", S.new)}</tbody></table></div>
    <div class="dim" style="font-size:12px;margin-top:8px;line-height:1.6">Small, equal stakes. The first two weeks lost, and these picks beat the closing price only 38% of the time, so part of this can be luck. Review at 100 new picks: under 75% won, it stops.</div></div></section>`;
}
const REC = { safe: "safe", starter: "starter", rebpra: "rebpra" };

function soccerUrl(d, t) {
  const parts = String(t).split("-"), series = parts[0], ev = parts.slice(0, 2).join("-");
  return `https://kalshi.com/markets/${series.toLowerCase()}/${(d.slugs || {})[series] || "market"}/${ev.toLowerCase()}`;
}
function picksOf(src, d) {
  const out = [];
  if (src.key === "nba") return out;   // NBA Analyst in paper mode since Dec 1 (-30%, beat the close 37%)
  if (src.key === "totals") {   // Totals Desk main lane: NFL team total overs at 40–60¢
    const best = {}, sc = (x) => (x.price >= 0.50 ? 1 : 0) + x.price;   // one team per game (both teams of a game move together)
    (d.picks || []).forEach((x) => { if (x.rule === "nflteam_over" && minsTo(x.start) > 0 && (!best[x.ev] || sc(x) > sc(best[x.ev]))) best[x.ev] = x; });
    Object.values(best).forEach((x) => {
      out.push({ src, r: { label: x.label, game: x.title, start: x.start, p: null, ask: x.price, market: "nflteam_over" }, link: x.url, edge: null, mult: 1 / (x.price + kfee(x.price)) });
    });
    return out;
  }
  if (src.key === "soccer") {   // Kalshi corners overs that clear the rule now
    (d.games || []).forEach((g) => {
      if (g.live || minsTo(g.start) <= 0) return;
      g.mk.forEach((m) => {
        if (m.kind !== "corners" || m.side || m.p == null || m.eYes == null || m.eYes < 0.04 || m.ask < 0.5 || m.ask > 0.95) return;
        out.push({ src, r: { label: m.label, game: `${g.home} vs ${g.away}`, start: g.start, p: m.p, ask: m.ask, market: "corners", edge: m.eYes }, link: soccerUrl(d, m.t), edge: m.eYes, mult: 1 / (m.ask + kfee(m.ask)) });
      });
    });
    return out;
  }
  if (src.key === "cs2") {   // Dec 10: CS2 series-winner picks and underdogs stopped (live -20% / -26%); map-3 overs stay
    ((d.mapPicks && d.mapPicks.recent) || []).forEach((r) => {
      if (r.market !== "over" || r.status !== "open" || !r.start || minsTo(r.start) <= 0 || r.ask == null) return;
      out.push({ src, r, tag: null, link: src.app, edge: r.edge, mult: 1 / (r.ask + kfee(r.ask)) });
    });
    return out;
  }
  const add = (T, tag) => (T && T.recent ? T.recent : []).forEach((r) => {
    if (r.status !== "open" || !r.start || minsTo(r.start) <= 0 || r.ask == null) return;
    if (src.key === "esoccer" && !r.fire) return;   // eSoccer: only 🔥 (they won ~70%; the rest is close to break-even)
    let link = src.app;
    if (["esoccer", "ebasketball", "cs2"].includes(src.key) && d.sport && r.key) link = `https://kalshi.com/markets/${d.sport.series.toLowerCase()}/${d.sport.kslug}/${String(r.key).toLowerCase()}`;
    if (src.key === "nba" && d.markets && r.key) { const m = d.markets.find((x) => x.t === r.key); if (m && m.url) link = m.url; }
    out.push({ src, r, tag, link, edge: r.edge, mult: 1 / (r.ask + kfee(r.ask)) });
  });
  add(d.picks, null);
  if (src.key === "cs2" && d.dogs && !d.dogs.paper) add(d.dogs, "🐶 Underdog");
  return out;
}
// settled picks that passed the Top-picks rule (what Best Bets would have shown as ⭐)
function settledOf(src, d) {
  const out = [];
  if (src.key === "nba") return out;
  if (src.key === "totals") {
    (d.recent || []).forEach((b) => { if (b.rule === "nflteam_over" && b.won != null) out.push({ src, r: { label: b.label, game: b.title, start: b.start, ask: b.price, won: b.won, pnl: b.pnl, market: "nflteam_over" } }); });
    return out;
  }
  if (src.key === "soccer") {
    ((d.record && d.record.list) || []).forEach((b) => { if (b.kind === "corners" && b.won != null) out.push({ src, r: { label: b.label, game: b.game, start: b.start, ask: b.price, won: b.won, pnl: b.pnl, market: "corners" } }); });
    return out;
  }
  if (src.key === "cs2") {
    ((d.mapPicks && d.mapPicks.recent) || []).forEach((r) => { if (r.market === "over" && r.status === "settled" && r.won != null) { const x = { src, r }; if (botRule(x)) out.push(x); } });
    return out;
  }
  const add = (T, tag) => (T && T.recent ? T.recent : []).forEach((r) => {
    if (r.status !== "settled" || r.won == null || !r.start || r.ask == null) return;
    const x = { src, r, tag };
    if (botRule(x)) out.push(x);
  });
  add(d.picks, null);
  if (src.key === "cs2" && d.dogs) add(d.dogs, "🐶 Underdog");
  return out;
}
async function load() {
  const res = await Promise.all(SRC.map((s) => fetch(s.url + "?t=" + Date.now(), { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)));
  DATA = {}; ITEMS = []; CARDS = [];
  SRC.forEach((s, i) => { if (res[i]) DATA[s.key] = res[i]; });
  SRC.filter((s) => s.key !== "parlays").forEach((s) => { if (DATA[s.key]) ITEMS.push(...picksOf(s, DATA[s.key])); });
  DONE = [];
  SRC.filter((s) => s.key !== "parlays").forEach((s) => { if (DATA[s.key]) DONE.push(...settledOf(s, DATA[s.key])); });
  const seenD = new Set();
  DONE = DONE.filter((x) => { const k = x.src.key + "|" + x.r.label + "|" + x.r.start; if (seenD.has(k)) return false; seenD.add(k); return true; });
  DONE.sort((a, b) => b.r.start.localeCompare(a.r.start));
  // the same pick can come from an Analyst and its Underdog list: keep one row, with both tags
  const seen = new Map();
  ITEMS = ITEMS.filter((x) => { const k = x.src.key + "|" + x.r.label + "|" + x.r.start; const o = seen.get(k); if (o) { o.tag = o.tag || x.tag; return false; } seen.set(k, x); return true; });
  ITEMS.sort((a, b) => a.r.start.localeCompare(b.r.start));
  const P = DATA.parlays;
  DONE_CARDS = P ? (P.recent || []).filter((c) => ["safe", "starter", "rebpra"].includes(c.kind) && (c.target === 2 || c.target === 5) && c.status === "settled" && c.won != null).sort((a, b) => String(b.first).localeCompare(String(a.first))) : [];
  if (P) CARDS = (P.cards || []).filter((c) => !isAside(c)).filter((c) => (c.kind === "safe" || c.kind === "starter" || c.kind === "rebpra") && (c.target === 2 || (c.target === 5 && c.kind !== "safe")) && minsTo(c.first) > 0).sort((a, b) => a.target - b.target);
  CARDS = CARDS.filter((c) => !c.upd);   // 🔒 keep the first cards of the day: rebuilt versions won less
  // 🚫 set aside in Parlay Radar (Dec 6): Safe 2x and the safe cards of the blocked players, shown apart at the bottom
  ASIDE = P ? (P.cards || []).filter((c) => isAside(c) && !c.upd && (c.target === 2 || c.target === 5) && minsTo(c.first) > 0) : [];
  ASIDE_DONE = DONE_CARDS.filter(isAside);
  DONE_CARDS = DONE_CARDS.filter((c) => !isAside(c));
  PAPER = [];
  const N = DATA.nhl && DATA.nhl.picks && DATA.nhl.picks.sniper;
  ((N && N.recent) || []).forEach((r) => { if (r.status === "open" && r.start && minsTo(r.start) > 0) PAPER.push({ icon: "🏒", what: "NHL scorer vs weak goalie", label: r.label, game: r.game, start: r.start, p: r.p, price: cents(r.ask), link: "../#analyst" }); });
  const S = DATA.soccer;
  ((S && S.cornerBooks) || []).forEach((x) => { if (x.pick && minsTo(x.start) > 0) PAPER.push({ icon: "🏦", what: "Corners at a sportsbook", label: `Over ${x.pick.line} corners`, game: `${x.home} vs ${x.away}`, start: x.start, p: x.pick.p, price: `${x.pick.price.toFixed(2)} ${(S.bookNames || {})[x.pick.book] || x.pick.book}`, link: "../soccer/#analyst" }); });
  PAPER.sort((a, b) => a.start.localeCompare(b.start));
  GEN = SRC.map((s) => DATA[s.key] && DATA[s.key].generatedAt).filter(Boolean).sort().pop();
}
function itemRow(x) {
  const r = x.r, m = minsTo(r.start);
  const tags = [];
  if (isStar(x)) tags.push('<span class="rt rt-good" title="eBasketball 🔥 at 65–80¢">⭐</span>');
  if (r.fire) tags.push('<span class="rt rt-strong">🔥</span>');
  if (botRule(x)) tags.push('<span class="rt rt-good" title="Passes the alert bot rule">📲 Bot rule</span>');
  if (x.tag) tags.push(`<span class="rt rt-good">${esc(x.tag)}</span>`);
  if (m < 30) tags.push('<span class="pv-tag ko" title="Under 30 min to start: the price has usually adjusted already">⏰ Late</span>');
  return `<tr style="cursor:default"><td class="l">${x.src.icon} <b>${esc(r.label)}</b> ${tags.join(" ")}<br><span class="dim">${esc(x.src.name)} · ${esc(r.game || "")} · ${tShort(r.start)}${m < 120 ? ` (in ${Math.round(m)} min)` : ""}</span></td>
    <td><b>${pct(r.p)}</b></td><td><a href="${esc(x.link)}" target="_blank" rel="noopener">${cents(r.ask)}</a></td>${entryCells(x)}</tr>`;
}
const lead = (x) => (ENTRY[x.src.key] && ENTRY[x.src.key].lead) || 30;   // minutes before the start (virtual leagues list games only minutes ahead)
function entryCells(x) {
  const mp = botRule(x) ? maxPrice(x.src.key, x.r.p) : null, r = x.r;
  const by = new Date(new Date(r.start.endsWith("Z") || r.start.includes("+") ? r.start : r.start + "Z").getTime() - lead(x) * 60000).toISOString();
  const ok = mp != null && r.ask <= mp;
  return `<td>${mp == null ? "–" : `<b class="${ok ? "pos" : "neg"}">${cents(mp)}</b>`}</td><td class="dim" style="white-space:nowrap">${botRule(x) ? tShort(by) : "–"}</td>`;
}
function isAside(c) {
  const A = (DATA.parlays || {}).aside, names = (A && A.players) || [];
  if (!A) return false;
  return (A.kinds || []).includes(c.kind + c.target) || (["safe", "starter", "rebpra"].includes(c.kind) && (c.legs || []).some((l) => names.some((n) => String(l.label || l).startsWith(n + " "))));
}
function recText(c) {
  const P = DATA.parlays || {}, t = ((isAside(c) ? P.track : P.trackClean || P.track) || {})[REC[c.kind] + c.target];
  if (c.kind === "rebpra" && (!t || t.settled < 5)) return "Blind test Nov 6 – Dec 1: the 2x won 10 of 18 (56%). Few real cards yet.";
  if (!t || !t.settled) return "No settled cards yet.";
  return `Real record: won ${t.won} of ${t.settled} (${Math.round((100 * t.won) / t.settled)}%), ${t.pnl >= 0 ? "+" : "−"}${usd(Math.abs(t.pnl))} per $1 card.`;
}
function cardBlock(c) {
  return `<article class="pickc"><div class="pickc-h"><div style="min-width:0"><div class="nm">${c.lock ? "🔒 " : ""}${c.kind === "starter" ? "🟢 Starters-only safe" : c.kind === "rebpra" ? "🧱 Rebounds / PRA · 26+ min" : "🎯 Safe parlay"} · ${c.target}x</div><div class="dim" style="font-size:12px">${c.legs.length} legs · first game ${tShort(c.first)}</div></div></div>
    <div class="pickc-m"><span class="pickc-p num">${c.mult}x</span><span style="font-size:13px"><b>Bet ${usd(UNIT)} → pays ${usd(UNIT * c.mult)}</b></span></div>
    <div class="dim" style="font-size:12.5px;line-height:1.6">${c.legs.map((l) => `🏀 <a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>${l.role === "start" ? " 🟢" : l.role === "bench" ? " 🪑" : ""} @${Math.round(l.q * 100)}¢${l.l10 ? ` · ${l.l10[0]}/${l.l10[1]}` : ""}`).join("<br>")}</div>
    <div class="dim" style="font-size:12px">Add these legs in Kalshi → Combos. ${recText(c)}</div></article>`;
}
function viewBets(app) {
  const top = ITEMS.filter(botRule);
  const rest = ITEMS.filter((x) => !top.includes(x));
  const table = (v) => `<div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Pick</th><th>Ours</th><th>Price now</th><th title="Do not pay more than this">Max</th><th>Enter by</th></tr></thead><tbody>${v.map(itemRow).join("")}</tbody></table></div>`;
  const live = top.filter((x) => minsTo(x.r.start) > lead(x));   // past "Enter by": the price has usually adjusted
  const enter = live.filter((x) => { const mp = maxPrice(x.src.key, x.r.p); return mp != null && x.r.ask <= mp; }).sort((a, b) => isStar(b) - isStar(a));   // stable: ⭐ first, then by start
  const wait = live.filter((x) => !enter.includes(x));
  const paperRows = PAPER.map((x) => `<tr style="cursor:default"><td class="l">${x.icon} <b>${esc(x.label)}</b><br><span class="dim">${esc(x.what)} · ${esc(x.game)} · ${tShort(x.start)}</span></td><td>${pct(x.p)}</td><td><a href="${esc(x.link)}">${esc(x.price)}</a></td></tr>`).join("");
  app.innerHTML = `<div class="view">
    ${starPanel(enter.filter(isStar).length)}
    <section class="panel" style="border-left:4px solid var(--up)"><div class="panel-h"><h2>🟢 Enter now</h2><span class="sub">Only the rules that made money with real prices · the same stake on each (1 unit) · pay up to the <b>Max</b> price, never more · enter before <b>Enter by</b> (30 min before the start; eSoccer / eBasketball: 2 min)</span></div>
      <div class="panel-b">${enter.length ? table(enter) : `<div class="empty">Nothing to enter right now. No pick is better than a forced one: check back later.</div>`}
      <div class="dim" style="font-size:12px;margin-top:8px;line-height:1.6">${Object.entries(ENTRY).filter(([k]) => !OFF[k]).map(([k, v]) => `${(SRC.find((s) => s.key === k) || {}).icon || ""} <b>${esc((SRC.find((s) => s.key === k) || {}).name || k)}</b>: ${esc(v.why)}`).join("<br>")}<br>⛔ <b>Removed Dec 22</b> (lost live): ${Object.values(OFF).map((o) => esc(o[1])).join(" · ")}</div></div></section>
    ${wait.length ? `<section class="panel"><div class="panel-h"><h2>⏳ Wait for a better price</h2><span class="sub">Good rule, but Kalshi asks more than the Max right now · tap the price and leave a limit order at the Max</span></div><div class="panel-b">${table(wait)}</div></section>` : ""}
    <section class="panel"><div class="panel-h"><h2>📝 Paper test · do not bet yet</h2><span class="sub">New rules being tracked before real money: NHL scorer vs weak goalie (backtest +22% on 107) and corners at the sportsbooks · they move up to 🟢 if their live record holds</span></div>
      <div class="panel-b">${paperRows ? `<div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Pick</th><th>Ours</th><th>Price</th></tr></thead><tbody>${paperRows}</tbody></table></div>` : `<div class="empty">None right now.</div>`}</div></section>
    <section class="panel"><div class="panel-h"><h2>Other Analyst picks</h2><span class="sub">The model sees an edge, but this kind of pick lost money or broke even in the live records: look, do not bet</span></div>
      <div class="panel-b">${rest.length ? table(rest) : `<div class="empty">None right now.</div>`}</div></section>
    <section class="panel" style="opacity:.9"><div class="panel-h"><h2>🎯 Safe parlays</h2><span class="sub">From Parlay Radar · NBA legs that cleared their line 9+ of the last 10 · so far they win less than they look (real record under each card): small stakes</span></div>
      <div class="panel-b"><div class="ana-top">${CARDS.map(cardBlock).join("") || `<div class="empty">No safe parlay right now: they fill in as Kalshi opens game-day NBA props.</div>`}</div></div></section>
    ${asidePanel()}
    <p class="dim" style="font-size:12px">${ITEMS.length} open picks from ${Object.keys(DATA).length - (DATA.parlays ? 1 : 0)} apps · prices are a snapshot: tap the price to see Kalshi's live one before betting.</p></div>`;
}
function asidePanel() {
  const A = (DATA.parlays || {}).aside, C = ((DATA.parlays || {}).trackClean || {}).aside;
  if (!A) return "";
  return `<div style="margin-top:36px;padding-top:16px;border-top:3px dashed var(--line, #8886)"><section class="panel" style="opacity:.85"><div class="panel-h"><h2>🚫 Set aside · do not bet</h2><span class="sub">🎯 Safe 2x and the safe cards with ${(A.players || []).map(esc).join(", ")}: they kept losing, so they are kept apart (still tracked)${C && C.settled ? ` · ${C.won} of ${C.settled} won, ${C.pnl >= 0 ? "+" : "−"}${usd(Math.abs(C.pnl * UNIT))}` : ""}</span></div>
    <div class="panel-b"><div class="ana-top">${ASIDE.map(cardBlock).join("") || '<div class="empty">Nothing set aside right now.</div>'}</div></div></section></div>`;
}
function viewHow(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>How this list is made</h2></div><div class="panel-b" style="font-size:13.5px;line-height:1.5;display:grid;gap:8px">
    <p>It doesn't pick anything new: it gathers the picks each Radar's Analyst has open right now, after that app's own filters (red-flag alerts and timing in eSoccer, injury report in NBA and NHL, edge bands, unreliable players, dead Kalshi markets).</p>
    <p><b>NBA Analyst:</b> in paper mode since Dec 1 (−30% and it beat the closing price only 37% of the time), so its single picks are not listed here. The NBA legs of the safe parlays use a different rule and stay.</p>
    <p><b>🎯 Safe parlays</b> come from Parlay Radar: NBA legs that cleared their line in 9+ of the last 10 games, until the card pays 2x or 5x. Each card shows its real record: so far the safe and starters cards lose; the 🧱 Rebounds / PRA ones won 56% in the blind test.</p>
    <p><b>🚫 Set aside (Dec 6):</b> 🎯 Safe 2x (5 of 15 won) and the safe cards with Vassell, Paul George, Zion Williamson or Champagnie are no longer in the main list; they sit at the bottom, and the results and records are counted without them.</p>
    <p><b>🟢 Enter now</b> is the entry desk: only rules that made money with real prices, each with the <b>Max</b> price (the highest price at which the pick still has its edge after Kalshi's fee) and <b>Enter by</b> (30 minutes before the start). Above the Max, it moves to ⏳ Wait: leave a limit order at the Max instead of paying more. Same stake on every pick; judge it by weeks. Rules: eSoccer / eBasketball 🔥 at 40–80¢, NHL Strong goals under 35¢, CS2 goes-to-map-3 at 25–60¢ (Dec 11), soccer corners overs at +4¢ (Dec 11). 📝 Paper rules are tracked but not bet until their live record holds.</p>
    <p><b>⭐ Top picks</b> use the same rules as the phone-alert bot, the ones that made money with real Kalshi prices (Nov 27 – Dec 2): eSoccer 🔥 (69% won, +13%), eBasketball 🔥 (74% won), NHL under 35¢ (+16%; since Dec 6 only Strong goals: 16 of 56 won, +30%, while other goals, assists and points lost). eSoccer only shows 🔥 picks.</p>
    <p><b>Why not "🎯 8+" anymore:</b> a big edge on its own (8–15 pts) lost about 12% in NHL, CS2 and NBA. When our model and Kalshi disagree a lot, Kalshi is often the one that is right. It only helps together with 🔥 or the right price band.</p>
    <p><b>Rules that hold everywhere:</b> the same stake every time (${usd(UNIT)}), bet 30+ minutes before the start (later the price has usually adjusted, ⏰), and judge it by weeks, not days.</p></div></section></div>`;
}
const dayOf = (iso) => new Date(iso.endsWith("Z") || iso.includes("+") ? iso : iso + "Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
function viewResults(app) {
  const won = DONE.filter((x) => x.r.won), net = DONE.reduce((a, x) => a + (x.r.pnl || 0), 0) * UNIT;
  const cw = DONE_CARDS.filter((c) => c.won).length;
  const list = ONLY_WON ? DONE.filter((x) => x.r.won) : DONE;
  const byDay = [];
  list.forEach((x) => { const d = dayOf(x.r.start); let g = byDay.find((y) => y.d === d); if (!g) byDay.push((g = { d, v: [] })); g.v.push(x); });
  const row = (x) => `<tr style="cursor:default"><td class="l">${x.r.won ? "✅" : "❌"} ${isStar(x) ? "⭐ " : ""}${x.src.icon} <b>${esc(x.r.label)}</b>${x.r.fire ? " 🔥" : ""}${x.tag ? ` <span class="rt rt-good">${esc(x.tag)}</span>` : ""}<br><span class="dim">${esc(x.src.name)} · ${esc(x.r.game || "")} · ${tShort(x.r.start)}</span></td>
    <td>${cents(x.r.ask)}</td><td class="${x.r.won ? "pos" : "neg"}"><b>${x.r.pnl >= 0 ? "+" : "−"}${usd(Math.abs((x.r.pnl || 0) * UNIT))}</b></td></tr>`;
  const cards = (ONLY_WON ? DONE_CARDS.filter((c) => c.won) : DONE_CARDS).slice(0, 20);
  app.innerHTML = `<div class="view">
    <section class="panel"><div class="panel-h"><h2>✅ Top picks results</h2><span class="sub">Settled picks that passed the ⭐ Top picks rule · ${usd(UNIT)} each at the price the Analyst saw</span></div>
      <div class="panel-b">
        <p style="font-size:14px;margin:0 0 10px"><b>${won.length} of ${DONE.length} won${DONE.length ? ` (${Math.round((100 * won.length) / DONE.length)}%)` : ""}</b> · <span class="${net >= 0 ? "pos" : "neg"}"><b>${net >= 0 ? "+" : "−"}${usd(Math.abs(net))}</b></span> betting ${usd(UNIT)} on each</p>
        <label style="font-size:13px;display:inline-flex;gap:6px;align-items:center;margin-bottom:8px"><input type="checkbox" id="only-won" ${ONLY_WON ? "checked" : ""}> Only show ✅</label>
        ${byDay.length ? byDay.map((g) => `<h3 style="font-size:13px;margin:12px 0 4px">${esc(g.d)} · ${g.v.filter((x) => x.r.won).length}/${g.v.length} ✅</h3><div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Pick</th><th>Price</th><th>${usd(UNIT)} →</th></tr></thead><tbody>${g.v.map(row).join("")}</tbody></table></div>`).join("") : `<div class="empty">No settled picks yet.</div>`}
      </div></section>
    <section class="panel"><div class="panel-h"><h2>🎯 Safe parlays results</h2><span class="sub">${cw} of ${DONE_CARDS.length} cards won · without the 🚫 set-aside cards${ASIDE_DONE.length ? ` (those: ${ASIDE_DONE.filter((c) => c.won).length} of ${ASIDE_DONE.length} won)` : ""}</span></div>
      <div class="panel-b" style="font-size:13px;line-height:1.6">${cards.length ? cards.map((c) => `<div style="margin-bottom:8px">${c.won ? "✅" : "❌"} <b>${c.kind === "starter" ? "🟢 Starters-only" : c.kind === "rebpra" ? "🧱 Rebounds / PRA" : "🎯 Safe"} · ${c.target}x</b> <span class="dim">(${c.mult}x · ${esc(c.day || "")})</span><br><span class="dim">${(c.legs || []).map((l) => esc(typeof l === "string" ? l : l.label)).join(" · ")}</span></div>`).join("") : `<div class="empty">No settled cards yet.</div>`}</div></section>
    <p class="dim" style="font-size:12px">Each app keeps its last ~60 picks, so this covers the last few days. eSoccer plays all day, so its list is the shortest.</p></div>`;
  const cb = $("#only-won"); if (cb) cb.addEventListener("change", () => { ONLY_WON = cb.checked; viewResults(app); });
}
function route() {
  let v = (location.hash || "#bets").slice(1); if (!VIEWS.includes(v)) v = "bets";
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v ? "page" : "false"));
  ({ bets: viewBets, results: viewResults, how: viewHow })[v]($("#app"));
}
const CODE_V = ((document.currentScript && document.currentScript.src) || "").split("?v=")[1] || "";
async function checkCodeVersion() {
  if (!CODE_V) return;
  try { const html = await (await fetch(location.pathname + "?cv=" + Date.now(), { cache: "no-store" })).text(); const v = (html.match(/best\.js\?v=([A-Za-z0-9]+)/) || [])[1]; if (v && v !== CODE_V) location.reload(); } catch (e) { /* offline */ }
}
async function boot() {
  try { await load(); } catch (e) { $("#app").innerHTML = `<div class="panel"><div class="empty">Could not load the picks.</div></div>`; return; }
  $("#meta").innerHTML = `<button class="theme-btn" id="refresh-btn" type="button">Refresh</button>
    <span><span class="live-dot" aria-hidden="true"></span>Updated <b>${GEN ? new Date(GEN).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "–"}</b></span>
    <span><a class="nhl-link" href="../alerts/">📲 Alert Picks ↗</a></span><span><a class="nhl-link" href="../ladder/">🪜 Ladder ↗</a></span><span><a class="nhl-link" href="../parlays/">Parlay Radar ↗</a></span><span><a class="nhl-link" href="../">NHL ↗</a></span><span><a class="nhl-link" href="../nba/">NBA ↗</a></span><span><a class="nhl-link" href="../esoccer/">eSoccer ↗</a></span><span><a class="nhl-link" href="../cs2/">CS2 ↗</a></span>
    <button class="theme-btn" id="theme-btn" type="button">Theme</button>`;
  $("#theme-btn").addEventListener("click", () => { const r = document.documentElement; const cur = r.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); r.dataset.theme = cur === "dark" ? "light" : "dark"; try { localStorage.setItem("es-theme", r.dataset.theme); } catch (e) {} route(); });
  $("#refresh-btn").addEventListener("click", async () => { checkCodeVersion(); try { await load(); route(); } catch (e) { /* keep */ } });
  window.addEventListener("hashchange", route);
  route(); checkCodeVersion();
  setInterval(async () => { if (!document.hidden) { try { await load(); route(); } catch (e) { /* keep */ } } }, 3 * 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkCodeVersion(); load().then(route).catch(() => {}); } });
}
try { const t = localStorage.getItem("es-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
boot();
