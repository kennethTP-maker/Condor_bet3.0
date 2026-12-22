/* Parlay Radar: Kalshi combos built by the Analyst from legs that have been winning. */
"use strict";
// 🔗 share page (site/parlay/): the same app without links to the other apps; its data stays in parlays/
const SHARE = !!window.PARLAY_SHARE, BASE = SHARE ? "../parlays/" : "";
const DATA_URL = BASE + "data/parlays.json";
const VIEWS = ["cards", "record", "seen", "method"];
let SEEN_Q = "", SEEN_ONLY = "";
const KIND = {
  solo1: { name: "🔓 Bet alone · strong picks", hint: "8+ pt edge, but Kalshi won't let you put them in a combo (NBA only since Dec 8)" },
  single1: { name: "⭐ Top 3 singles", hint: "Hidden Dec 22: live 22 of 64, losing · history kept" },
  value5: { name: "💎 Value parlay · 5x", hint: "Optional · cheaper legs with an edge: pays more, wins less often" },
  value10: { name: "💎 Value parlay · 10x", hint: "Optional big payout · wins rarely (about 1 in 7)" },
  safe2: { name: "🎯 Safe parlay · 2x", hint: "Wins most often · 2–4 very likely NBA legs (9+/10 lately, model ≥ price) · won about 60%" },
  safe5: { name: "🎯 Safe parlay · 5x", hint: "Main · many very likely NBA legs (9+/10 lately, model ≥ price) · won about 1 in 2" },
  starter2: { name: "🟢 Starters-only safe · 2x", hint: "New · same safe legs, only players who started all of their last 5 games (props hit ~85% vs ~80% for bench players)" },
  rebpra2: { name: "🧱 Rebounds / PRA · 26+ min · 2x", hint: "New · only rebounds and pts+reb+ast safe legs of players with 26+ min a game (past days: 9 of 10 legs hit, 2x cards won 12 of 15)" },
  rebpra5: { name: "🧱 Rebounds / PRA · 26+ min · 5x", hint: "New · same legs, more of them · past days: 4 of 8 cards won · some days it can't be built" },
  starter5: { name: "🟢 Starters-only safe · 5x", hint: "Hidden Dec 16 after 0 of 5 (updated ones 1 of 6) · history kept" },
  test5: { name: "🧪 Test parlay · 5x", hint: "Stopped Dec 8 after 0/11 · history kept" },
  mix9: { name: "🎰 1 value + 3 safe with edge · ~9x", hint: "📝 Paper since Dec 9, do not bet yet · 1 value leg + 3 safe legs whose model is 2+ pts above the price · review Dec 29" },
  safe10: { name: "🎯 Safe parlay · 10x", hint: "Main · same legs, model 2+ pts above the price · won about 1 in 3" },
};
const SHOW = ["starter2", "rebpra2", "rebpra5", "value5", "value10", "mix9"];   // Dec 22: single1 hidden (live 12-31, then 10-33, losing). Dec 16: starter5 (0-5 first, 1-6 updated) hidden. Dec 6: safe2 moved to the 🚫 Set aside section. Dec 3: safe5 (1-9), safe10 (0-2), solo1 (6-17, -3.9) and test5 (0-15) lost: still tracked in the Record, not shown
const SIM = {
  solo1: "Same legs as the singles' backtest (8–12 pt edge won 64%); tracked here on its own.",
  single1: "Past days (Nov 1–29): won 63% of the time, about +42% per dollar (the 8–12 pt edge band first).",
  value5: "Past days (Nov 15–29): won 42% of the cards (19 of 45), about +147% per card, in the green 11 of 15 days.",
  value10: "Past days (Nov 15–29): won about 1 in 5.",
  safe2: "Past days (Nov 20–29): won about 60%, paying ~2–2.4x (2–4 legs).",
  safe5: "Past days (Nov 20–29): won about 30–50%, paying ~5.8x (6–9 legs).",
  test5: "Not proven yet: tracked here before it is ever used for real.",
  mix9: "Simulated Nov 20 – Dec 1 (one card a day): won 3 of 9 at ~9x, +$16.7 per $1. With 2 value legs (~20x) it went 0 of 9. Only 9 days, so tracked first.",
  starter2: "New (Dec 1): measured live from today. Per leg, steady starters hit ~85% vs ~80% for steady bench players (303 games).",
  starter5: "New (Dec 1): measured live from today.",
  rebpra2: "New (Dec 2): built blind for Nov 6 – Dec 1: 10 of 18 cards won, +$23 at $5 (see the Record tab). Measured live from today.",
  rebpra5: "New (Dec 2): rarely built on past days (players already used in the 2x cards); measured live from today.",
  safe10: "Past days (Nov 20–29): won about 33%, paying ~11.7x (7–9 legs).",
};
// 🚫 set aside (Dec 6): Safe 2x and the safe / starters / rebounds cards of these players: shown apart, not in the main cards
const ASIDE_KINDS = ["safe2"], SAFE_KINDS = ["safe", "starter", "rebpra"];
const asidePlayers = () => (D && D.aside && D.aside.players) || [];
const isAside = (c) => ASIDE_KINDS.includes(c.kind + c.target) || (SAFE_KINDS.includes(c.kind) && c.legs.some((l) => asidePlayers().some((n) => String(l.label || l).startsWith(n + " "))));
const UNIT = 5;   // stake per bet / per card, in dollars
const usd = (x) => "$" + (Math.round(x * 100) / 100).toFixed(2).replace(/\.00$/, "");
const payout = (mult) => usd(UNIT * mult);
let D = null, BT = null, RB = null;
function luTag(l) {
  if (!l || l.sport !== "NBA" || !D) return "";
  const lu = (D.lineup || {})[l.player], st5 = (D.roles || {})[l.player];
  if (lu === "B") return ' <span class="pv-tag ko" style="font-size:11px" title="ESPN lineup: he comes off the bench today. Props hit ~79% off the bench vs ~85% starting">🪑 Bench</span>';
  if (lu === "S") return ' <span class="pv-tag" style="font-size:11px" title="ESPN lineup: starting today">✅ Starter</span>';
  if (st5 != null) return ` <span class="pv-tag" style="font-size:11px" title="Started ${st5} of his last 5 games: he may come off the bench. ESPN confirms the starters around tip-off">🔄 Role?</span>`;
  if (l.role === "start") return ' <span class="pv-tag" style="font-size:11px" title="Started all of his last 5 games">🟢 Starter</span>';
  if (l.role === "bench") return ' <span class="pv-tag" style="font-size:11px" title="Came off the bench in all of his last 5 games (steady role, fewer minutes)">🪑 Bench player</span>';
  return "";
}
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => (x == null ? "–" : Math.round(x * 100) + "%");
const cents = (x) => (x == null ? "–" : Math.round(x * 100) + "¢");
const tShort = (iso) => new Date(iso).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
const SPORT = { NBA: "🏀", NHL: "🏒", CS2: "🔫" };

const tmS = (iso) => (iso ? new Date(iso.endsWith("Z") || iso.includes("+") ? iso : iso + "Z").toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "");
const lockTag = (c) => c.lock ? `<span class="rt rt-strong" title="The first card of this type today, kept fixed: first versions won clearly more">🔒 First of the day · ${tmS(c.lockedAt)}</span>`
  : c.upd ? '<span class="pv-tag ko" title="Rebuilt later as prices moved: later versions won less (Nov 30 – Dec 2)">🔄 Updated · weaker</span>' : "";
/* 🪜 Dec 9: the leg's neighbouring Kalshi lines (same player and stat): our chance, the price, the edge after the fee */
function altLine(l) {
  const A = l.alt; if (!A || A.length < 2) return "";
  const cur = A.find((x) => x.cur) || {};
  const better = A.filter((x) => !x.cur && x.ok.includes(l.kind) && x.e > (cur.e ?? -1) + 0.01).sort((a, b) => b.e - a.e)[0];
  const st = (l.label.match(/\+ (.*)$/) || [, ""])[1];
  const chip = (x) => `<a href="${esc(x.url || l.url)}" target="_blank" rel="noopener" style="text-decoration:none;white-space:nowrap;${x.cur ? "font-weight:700" : ""}" class="${x.ok.length && x.e >= 0.03 ? "pos" : ""}">${x.line}+ ${pct(x.p)}·${cents(x.q)} (${x.e >= 0 ? "+" : ""}${Math.round(x.e * 100)})${x.ok.length ? "✓" : ""}</a>`;
  return `<br><span class="dim" style="font-size:11.5px;white-space:normal;line-height:1.7">🪜 ${A.map(chip).join(" · ")}</span>${better ? `<br><span class="pv-tag ok" style="white-space:normal">💡 More value at ${better.line}+ ${esc(st)}: ours ${pct(better.p)} vs ${cents(better.q)} (+${Math.round(better.e * 100)})</span>` : ""}`;
}
function card(c) {
  const k = c.kind + c.target;
  return `<article class="pickc"><div class="pickc-h"><div style="min-width:0"><div class="nm">${KIND[k].name} ${lockTag(c)}</div>
      <div class="dim" style="font-size:12px">${c.legs.length} legs · first game ${tShort(c.first)}</div></div></div>
    <div class="pickc-m"><span class="pickc-p num">${c.mult}x</span><span style="font-size:13px"><b>Bet ${usd(UNIT)} → pays ${payout(c.mult)}</b></span><span class="dim" style="font-size:12.5px">combo price <b>${cents(c.price)}</b> · our model ${pct(c.prob)} vs price ${pct(c.price)}</span></div>
    <div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Leg</th><th>${c.kind === "test" ? "Pattern" : "Ours"}</th><th>Kalshi</th></tr></thead><tbody>
      ${c.legs.map((l) => `<tr style="cursor:default"><td class="l">${SPORT[l.sport] || ""} <b>${esc(l.label)}</b>${luTag(l)}<br><span class="dim">${esc(l.game)} · ${tShort(l.start)}${l.l10 ? ` · ${l.l10[0]}/${l.l10[1]} last 10` : ""}</span>${altLine(l)}</td><td><b>${pct(l.p)}</b></td><td><a href="${esc(l.url)}" target="_blank" rel="noopener">${cents(l.q)}</a></td></tr>`).join("")}
    </tbody></table></div>
    ${c.kind === "mix" ? `<div style="font-size:12px;color:#b8860b"><b>📝 Paper card: do not bet yet.</b> Tracked live from Dec 9; reviewed on Dec 29.</div>` : ""}
    ${c.kind === "test" ? `<div class="neg" style="font-size:12px"><b>Test card: do not bet.</b> These legs come from price patterns, not from our models, and are being checked live first.</div>` : ""}
    <div class="dim" style="font-size:12px">To place it: open Kalshi → Combos, and add these ${c.legs.length} legs (each link opens its market). ${SIM[k]}</div>
  </article>`;
}
function singlesBlock(cs, k) {
  if (!cs.length) return `<div class="empty">${k === "solo1" ? "No strong picks outside Kalshi's combos right now." : "No qualifying legs right now. They fill in as Kalshi opens game-day markets (updates every 20 min)."}</div>`;
  return `<div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Bet alone</th><th>Ours</th><th>Kalshi</th><th>${usd(UNIT)} pays</th></tr></thead><tbody>
    ${cs.map((c) => { const l = c.legs[0]; return `<tr style="cursor:default"><td class="l">${SPORT[l.sport] || ""} <b>${esc(l.label)}</b>${luTag(l)} ${lockTag(c)}<br><span class="dim">${esc(l.game)} · ${tShort(l.start)}${l.l10 ? ` · ${l.l10[0]}/${l.l10[1]} last 10` : ""} · edge +${Math.round(l.edge * 100)}${l.combo === false ? " · <b>bet alone</b> (Kalshi doesn't allow it in combos)" : ""}</span>${altLine(l)}</td><td><b>${pct(l.p)}</b></td><td><a href="${esc(l.url)}" target="_blank" rel="noopener">${cents(l.q)}</a></td><td><b>${payout(c.mult)}</b><br><span class="dim">${c.mult}x</span></td></tr>`; }).join("")}
  </tbody></table></div><div class="dim" style="font-size:12px;margin-top:6px">Bet ${usd(UNIT)} on each (fee included in the payout). Prices are a snapshot: if Kalshi's price is now higher than shown, the edge is smaller.</div>`;
}
function startedPanel(aside) {
  const S = (D.started || []).filter((c) => KIND[c.kind + c.target] && !!aside === isAside(c));
  if (!S.length) return "";
  const mark = (r) => (r === true ? '<span class="pos"><b>✓</b></span>' : r === false ? '<span class="neg"><b>✗</b></span>' : r === "void" ? '<span class="dim">void</span>' : '<span class="dim">⏳</span>');
  const state = (c) => (c.status === "settled" ? (c.won ? '<span class="pos"><b>✓ won</b></span>' : '<span class="neg"><b>✗ lost</b></span>') : c.status === "void" ? '<span class="dim">void</span>' : '<span class="kal-live">● playing</span>');
  return `<section class="panel"><div class="panel-h"><h2>${aside ? "🚫 Set aside · already started" : "Already started: how they're going"}</h2><span class="sub">The cards saved in the record (first 3 of each type per day) · they stay here until the night's games are over</span></div>
    <div class="panel-b"><div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Card</th><th>${usd(UNIT)} pays</th><th class="l">Now</th></tr></thead><tbody>
    ${S.map((c) => `<tr style="cursor:default"><td class="l"><b>${KIND[c.kind + c.target].name}</b>${c.kind === "test" || c.kind === "mix" ? ' <span class="dim">(paper)</span>' : ""}<br><span class="dim" style="line-height:1.7">${c.legs.map((l, i) => `${mark((c.lr || [])[i])} ${esc(l.label)}${luTag(l)} <span class="dim">@${Math.round(l.q * 100)}¢</span>`).join("<br>")}</span></td><td><b>${payout(c.mult)}</b><br><span class="dim">${c.mult}x</span></td><td class="l">${state(c)}</td></tr>`).join("")}
    </tbody></table></div></div></section>`;
}
function viewCards(app) {
  const by = {}; SHOW.forEach((k) => (by[k] = []));
  D.cards.forEach((c) => { const k = c.kind + c.target; if (by[k] && !isAside(c)) by[k].push(c); });
  Object.values(by).forEach((cs) => cs.sort((a, b) => (b.lock ? 1 : 0) - (a.lock ? 1 : 0)));
  app.innerHTML = `<div class="view">${startedPanel()}
    ${Object.entries(by).map(([k, cs]) => `<section class="panel"><div class="panel-h"><h2>${KIND[k].name}</h2><span class="sub">${KIND[k].hint}</span></div>
      <div class="panel-b">${k === "single1" || k === "solo1" ? singlesBlock(cs, k) : `<div class="ana-top">${cs.map(card).join("") || `<div class="empty">${k === "test5" ? "No pattern legs right now." : "Not enough qualifying legs right now. Kalshi opens NBA player props on game day; this fills in as markets open (updates every 20 min)."}</div>`}</div>`}</div></section>`).join("")}
    <p class="dim" style="font-size:12px">${D.legsAvailable} qualifying legs right now · only markets Kalshi allows in combos (${D.eligibleEvents} events) · prices are a snapshot: check Kalshi before placing.</p>
    ${asidePanel()}</div>`;
}
// 🚫 kept far from the main cards: Safe 2x and the blocked players' legs, still tracked to see if they come back
function asidePanel() {
  const cs = D.cards.filter(isAside), A = D.aside || { players: [], legs: [] }, C = D.trackClean || {};
  const money = (x) => (x >= 0 ? "+" : "−") + "$" + Math.abs(x * UNIT).toFixed(2);
  const ar = C.aside;
  return `<div style="margin-top:40px;padding-top:18px;border-top:3px dashed var(--line, #8886)">
    <section class="panel" style="opacity:.85"><div class="panel-h"><h2>🚫 Set aside · do not bet</h2><span class="sub">Kept apart since Dec 6 because they kept losing. Still tracked, so they can come back if they start winning${ar && ar.settled ? ` · so far: ${ar.won} of ${ar.settled} won, ${money(ar.pnl)}` : ""}</span></div>
    <div class="panel-b" style="display:grid;gap:12px">
      <div style="font-size:13px"><b>🎯 Safe 2x:</b> won 5 of 15 (−$16.50), while 🟢 Starters 2x and 🧱 Reb/PRA 2x, built from the same kind of legs, broke even or won.</div>
      <div style="font-size:13px"><b>Players blocked</b> from the safe, starters and rebounds cards: ${A.players.map(esc).join(", ")} <span class="dim">(Dec 2–5: George 0/3, Zion 0/3, Champagnie 0/3, Vassell 2/6 legs)</span>.</div>
      ${A.legs && A.legs.length ? `<div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Blocked leg today</th><th>Ours</th><th>Kalshi</th></tr></thead><tbody>
        ${A.legs.map((l) => `<tr style="cursor:default"><td class="l">🏀 <b>${esc(l.label)}</b><br><span class="dim">${esc(l.game)} · ${tShort(l.start)}${l.l10 ? ` · ${l.l10[0]}/${l.l10[1]} last 10` : ""}</span></td><td>${pct(l.p)}</td><td>${cents(l.q)}</td></tr>`).join("")}</tbody></table></div>` : '<div class="dim" style="font-size:12.5px">No blocked player has a qualifying leg right now.</div>'}
      <div class="ana-top">${cs.map(card).join("") || '<div class="empty">No Safe 2x card right now.</div>'}</div>
    </div></section>${startedPanel(true)}</div>`;
}
// every card the app showed (rebuilt every 20 min as prices move), with its result: find the one you bet
function viewSeen(app) {
  const mark = (r) => (r === true ? '<span class="pos"><b>✓</b></span>' : r === false ? '<span class="neg"><b>✗</b></span>' : r === "void" ? '<span class="dim">void</span>' : '<span class="dim">⏳</span>');
  const all = D.seen || [];
  const q = SEEN_Q.trim().toLowerCase();
  const terms = q ? q.split(/[,+]| and /).map((t) => t.trim()).filter(Boolean) : [];
  const list = all.filter((c) => (!SEEN_ONLY || (SEEN_ONLY === "won" ? c.won === true : SEEN_ONLY === "value" ? c.kind === "value" : c.status === "open"))
    && terms.every((t) => c.legs.some((l) => l.toLowerCase().includes(t))));
  const days = [];
  list.forEach((c) => { let g = days.find((x) => x.d === c.day); if (!g) days.push((g = { d: c.day, v: [] })); g.v.push(c); });
  const res = (c) => c.status === "open" ? '<span class="dim">pending</span>' : c.status === "void" ? '<span class="dim">void</span>' : c.won ? '<span class="pos"><b>✓ won</b></span>' : '<span class="neg"><b>✗ lost</b></span>';
  const tm = (iso) => iso ? new Date(iso.endsWith("Z") || iso.includes("+") ? iso : iso + "Z").toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : "";
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>🔎 Every card shown</h2><span class="sub">The cards change every 20 min as Kalshi's prices move, and disappear when the games start. Here is every card the app showed in the last days, with its result. Not counted in the Record (that keeps the first 3 of each type a day).</span></div>
    <div class="panel-b" style="display:grid;gap:10px">
      <input id="seen-q" type="search" placeholder="Search players, e.g. Daniels, Fears" value="${esc(SEEN_Q)}" style="font-size:16px;padding:8px 10px;border-radius:8px;border:1px solid var(--line, #8884);background:transparent;color:inherit">
      <div style="display:flex;gap:6px;flex-wrap:wrap;font-size:13px">${[["", "All"], ["value", "💎 Value only"], ["won", "✓ Won only"], ["open", "Pending"]].map(([k, n]) => `<button class="theme-btn seen-f" data-k="${k}" type="button" ${SEEN_ONLY === k ? 'aria-pressed="true" style="font-weight:700"' : ""}>${n}</button>`).join("")}</div>
      <div class="dim" style="font-size:12.5px">${list.length} cards · ${list.filter((c) => c.won).length} won</div>
      ${days.map((g) => `<h3 style="font-size:13px;margin:6px 0 0">${esc(g.d)} · ${g.v.filter((c) => c.won).length} of ${g.v.length} won</h3><div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Card</th><th>${usd(UNIT)} pays</th><th class="l">Result</th></tr></thead><tbody>
        ${g.v.slice(0, 150).map((c) => `<tr style="cursor:default"><td class="l"><b>${(KIND[c.kind + c.target] || { name: c.kind + " " + c.target + "x" }).name}</b> <span class="dim">· shown ${tm(c.at)}${c.last && c.last !== c.at ? "–" + tm(c.last) : ""}</span><br><span class="dim" style="line-height:1.6">${c.legs.map((l, i) => `${mark((c.lr || [])[i])} ${esc(l)}`).join("<br>")}</span></td><td>${payout(c.mult)}<br><span class="dim">${c.mult}x</span></td><td class="l">${res(c)}</td></tr>`).join("")}</tbody></table></div>${g.v.length > 150 ? `<div class="dim" style="font-size:12px">+${g.v.length - 150} more: search a player to narrow it down</div>` : ""}`).join("") || `<div class="empty">${all.length ? "No card matches." : "Nothing saved yet: cards appear here once their games start."}</div>`}
    </div></section></div>`;
  const inp = $("#seen-q");
  inp.addEventListener("input", () => { SEEN_Q = inp.value; const pos = inp.selectionStart; viewSeen(app); const n = $("#seen-q"); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) {} });
  app.querySelectorAll(".seen-f").forEach((b) => b.addEventListener("click", () => { SEEN_ONLY = b.dataset.k; viewSeen(app); }));
}
function viewRecord(app) {
  const T = D.track, money = (x) => (x >= 0 ? "+" : "−") + "$" + Math.abs(x * UNIT).toFixed(2);
  const row = (k, name) => { const r = T[k]; return `<tr style="cursor:default"><td class="l">${name}</td><td>${r.cards}</td><td><b>${r.won}</b>/${r.settled}</td><td class="${r.pnl >= 0 ? "pos" : "neg"}">${r.settled ? money(r.pnl) : "–"}</td></tr>`; };
  const C = D.trackClean;
  const crow = (k, name) => { const r = C[k], o = T[k]; if (!r || !o) return ""; return `<tr style="cursor:default"><td class="l">${name}</td><td><b>${r.won}</b>/${r.settled}</td><td class="${r.pnl >= 0 ? "pos" : "neg"}">${r.settled ? money(r.pnl) : "–"}</td><td class="dim">${o.settled ? money(o.pnl) : "–"}</td></tr>`; };
  const cleanPanel = C ? `<section class="panel"><div class="panel-h"><h2>✂️ Without the set-aside bets</h2><span class="sub">The same record without 🎯 Safe 2x and without the safe / starters / rebounds cards that had ${asidePlayers().map(esc).join(", ")} · what it would have been</span></div>
    <div class="panel-b" style="display:grid;gap:10px"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Type</th><th>Won</th><th>Profit</th><th>With them</th></tr></thead><tbody>
      ${["starter2", "rebpra2", "safe5", "starter5", "rebpra5", "safe10", "single1", "solo1", "value5", "value10"].filter((k) => T[k] && T[k].cards).map((k) => crow(k, KIND[k].name)).join("")}${crow("all", "<b>All real cards</b>")}</tbody></table></div>
      <div style="font-size:13px">${C.aside && C.aside.settled ? `Removed: <b>${C.aside.settled}</b> settled cards, ${C.aside.won} won, <span class="${C.aside.pnl >= 0 ? "pos" : "neg"}"><b>${money(C.aside.pnl)}</b></span>. ` : ""}All real cards: <b class="${C.all.pnl >= 0 ? "pos" : "neg"}">${money(C.all.pnl)}</b> without them vs <b>${money(T.all.pnl)}</b> with them.</div></div></section>` : "";
  app.innerHTML = `<div class="view">${totalPanel()}${cleanPanel}${laterPanel()}<section class="panel"><div class="panel-h"><h2>Parlay record</h2><span class="sub">🔒 Only the first cards of each type per day (the locked ones you see and bet), saved before their games · ${usd(UNIT)} per card or single bet at the shown price</span></div>
    <div class="panel-b" style="display:grid;gap:12px">${(() => { const a = T.all; return `<div style="font-size:13px" title="Closing line value: the Kalshi price just before the start minus the price when the pick was made. Beating the close consistently is the pros' main sign of a real edge, long before profits show it."><b>Beat the close:</b> ${a.clvBeat == null ? "measuring (needs started cards)" : `${Math.round(a.clvBeat * 100)}% of ${a.clvN} cards`} <span class="dim">· the closing price vs the pick's price</span></div>`; })()}<div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Type</th><th>Cards</th><th>Won</th><th>Profit</th></tr></thead><tbody>
      ${["safe2", "starter2", "rebpra2", "safe5", "starter5", "rebpra5", "safe10", "single1", "solo1", "value5", "value10"].filter((k) => T[k] && T[k].cards).map((k) => row(k, KIND[k].name)).join("")}${row("all", "<b>All real cards</b>")}${T.test5 ? row("test5", KIND.test5.name + " <span class='dim'>(paper)</span>") : ""}${T.mix9 && T.mix9.cards ? row("mix9", KIND.mix9.name + " <span class='dim'>(paper)</span>") : ""}</tbody></table></div>
    ${D.recent.length ? `<div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Card</th><th>${usd(UNIT)} pays</th><th class="l">Result</th></tr></thead><tbody>
      ${D.recent.map((r) => `<tr style="cursor:default"><td class="l"><b>${KIND[r.kind + r.target].name}</b>${r.kind === "test" || r.kind === "mix" ? ' <span class="dim">(paper)</span>' : ""} <span class="dim">· ${esc(r.day || "")}${r.isFirst === false ? " · 🔁 updated, not counted" : ""}</span><br><span class="dim">${r.legs.map(esc).join(" · ")}</span></td><td>${payout(r.mult)}<br><span class="dim">${r.mult}x</span></td><td class="l">${r.status === "open" ? '<span class="dim">pending</span>' : r.status === "void" ? '<span class="dim">void</span>' : r.won ? '<span class="pos"><b>✓ won</b></span>' : '<span class="neg"><b>✗ lost</b></span>'}</td></tr>`).join("")}</tbody></table></div>` : ""}
    </div></section>${rbPanel()}${btPanel()}</div>`;
}
function totalPanel() {   // 💰 how much it is up in total: the locked first cards, the updated ones, and both together
  const T = D.track && D.track.all, L = D.trackLater && D.trackLater.all;
  if (!T) return "";
  const money = (x) => (x >= 0 ? "+" : "−") + "$" + Math.abs(x * UNIT).toFixed(2);
  const roi = (r) => (r && r.settled ? (r.pnl >= 0 ? "+" : "−") + Math.round(Math.abs(r.pnl / r.settled) * 100) + "% per card" : "");
  const box = (title, r, big) => (r && r.settled ? `<div style="flex:1;min-width:140px;border:1px solid var(--line);border-radius:10px;padding:10px 12px">
    <div class="dim" style="font-size:12px">${title}</div>
    <div class="${r.pnl >= 0 ? "pos" : "neg"}" style="font-size:${big ? 26 : 20}px;font-weight:800;line-height:1.2">${money(r.pnl)}</div>
    <div class="dim" style="font-size:12px">${r.won}/${r.settled} won · ${usd(r.settled * UNIT)} bet · ${roi(r)}</div></div>` : "");
  const B = L && L.settled ? { settled: T.settled + L.settled, won: T.won + L.won, pnl: T.pnl + L.pnl } : null;
  return `<section class="panel"><div class="panel-h"><h2>💰 Total so far</h2><span class="sub">${usd(UNIT)} per card · settled cards only${T.open ? ` · ${T.open + ((L && L.open) || 0)} still open` : ""}</span></div>
    <div class="panel-b" style="display:flex;flex-wrap:wrap;gap:10px">${box("🔒 First cards (the record)", T, true)}${box("🔁 Updated versions", L)}${box("Both together", B)}</div></section>`;
}
function laterPanel() {   // 🔁 the rebuilt versions of the day's cards (not counted above): compared with the first ones
  const L = D.trackLater, T = D.track;
  if (!L || !L.all || !L.all.cards) return "";
  const money = (x) => (x >= 0 ? "+" : "−") + "$" + Math.abs(x * UNIT).toFixed(2);
  const cell = (r) => (r && r.settled ? `<b>${r.won}</b>/${r.settled}<br><span class="${r.pnl >= 0 ? "pos" : "neg"}">${money(r.pnl)}</span>` : "–");
  const ks = ["starter2", "rebpra2", "safe5", "starter5", "rebpra5", "safe10", "single1", "solo1", "value5", "value10"].filter((k) => L[k] && L[k].cards);
  return `<section class="panel"><div class="panel-h"><h2>🔁 Updated versions (for comparison)</h2><span class="sub">The cards rebuilt later in the day as prices moved (up to 2 more per type and day) · not counted in the record above · ${usd(UNIT)} per card</span></div>
    <div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Type</th><th>🔒 First</th><th>🔁 Updated</th></tr></thead><tbody>
      ${ks.map((k) => `<tr style="cursor:default"><td class="l" style="white-space:normal">${KIND[k].name}</td><td>${cell(T[k])}</td><td>${cell(L[k])}</td></tr>`).join("")}</tbody></table></div></div></section>`;
}
function rbPanel() {   // 🧱 cards built blind for every past day (prices before each game, results checked afterwards)
  if (!RB || !RB.cards.length) return "";
  const money = (x) => (x >= 0 ? "+" : "−") + "$" + Math.abs(x * UNIT).toFixed(2);
  const sum = (t) => { const cs = RB.cards.filter((c) => c.target === t); return { n: cs.length, w: cs.filter((c) => c.won).length, pnl: cs.reduce((a, c) => a + (c.won ? c.mult - 1 : -1), 0) }; };
  const row = (t) => { const r = sum(t); return r.n ? `<tr style="cursor:default"><td class="l">${KIND["rebpra" + t].name}</td><td>${r.n}</td><td><b>${r.w}</b></td><td class="${r.pnl >= 0 ? "pos" : "neg"}">${money(r.pnl)}</td></tr>` : ""; };
  return `<section class="panel"><div class="panel-h"><h2>🧱 Rebounds / PRA: test on past days</h2><span class="sub">${RB.range[0]} → ${RB.range[1]} · the bot built each day's cards with what was known before the games (last Kalshi price before the start, only earlier games for the 9/10 check), then the results were checked · ${usd(UNIT)} per card</span></div>
    <div class="panel-b" style="display:grid;gap:12px"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Type</th><th>Cards</th><th>Won</th><th>Profit</th></tr></thead><tbody>${row(2)}${row(5)}</tbody></table></div>
    <div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Day · card</th><th>${usd(UNIT)} pays</th><th class="l">Result</th></tr></thead><tbody>
      ${RB.cards.map((c) => `<tr style="cursor:default"><td class="l"><b>${esc(c.day)} · ${c.target}x</b><br><span class="dim">${c.legs.map(([lab, q, w]) => (w ? "✓ " : "✗ ") + esc(lab) + " @" + q + "¢").join(" · ")}</span></td><td>${payout(c.mult)}<br><span class="dim">${c.mult}x</span></td><td class="l">${c.won ? '<span class="pos"><b>✓ won</b></span>' : '<span class="neg"><b>✗ lost</b></span>'}</td></tr>`).join("")}</tbody></table></div>
    <p class="dim" style="font-size:12px">The model's settings were fitted on the whole season, so this is a bit kinder than live betting. The live record above is the real test.</p></div></section>`;
}
function btPanel() {
  if (!BT) return "";
  const S = BT.summary, money = (x) => (x >= 0 ? "+" : "−") + "$" + Math.abs(x * UNIT).toFixed(2);
  const row = (k, name) => { const r = S[k]; return r ? `<tr style="cursor:default"><td class="l">${name}</td><td>${r.cards}</td><td><b>${r.won}</b></td><td class="${r.pnl >= 0 ? "pos" : "neg"}">${money(r.pnl)}</td></tr>` : ""; };
  return `<section class="panel"><div class="panel-h"><h2>Past days: what the Analyst would have built</h2><span class="sub">${BT.range[0]} → ${BT.range[1]} · same rules, prices before each game · ${usd(UNIT)} per card</span></div>
    <div class="panel-b" style="display:grid;gap:12px"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Type</th><th>Cards</th><th>Won</th><th>Profit</th></tr></thead><tbody>
      ${BT.singles ? `<tr style="cursor:default"><td class="l">${KIND.single1.name} <span class="dim">(Nov 1–29)</span></td><td>${BT.singles.cards}</td><td><b>${BT.singles.won}</b></td><td class="pos">${money(BT.singles.pnl)}</td></tr>` : ""}${["value5", "value10", "safe5"].map((k) => row(k, KIND[k].name)).join("")}${row("all", "<b>All parlays</b>")}</tbody></table></div>
    <div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Day · card</th><th>${usd(UNIT)} pays</th><th class="l">Result</th></tr></thead><tbody>
      ${BT.cards.map((c) => `<tr style="cursor:default"><td class="l"><b>${esc(c.day)} · ${KIND[c.type].name}</b><br><span class="dim">${c.legs.map(([s, lab, q, w]) => (w ? "✓ " : "✗ ") + esc(lab) + " @" + q + "¢").join(" · ")}</span></td><td>${payout(c.mult)}<br><span class="dim">${c.mult}x</span></td><td class="l">${c.won ? '<span class="pos"><b>✓ won</b></span>' : `<span class="neg"><b>✗ ${esc(c.hit)}</b></span>`}</td></tr>`).join("")}</tbody></table></div>
    <p class="dim" style="font-size:12px">NBA has only 3–4 past days with saved prices; CS2 covers two weeks. NHL legs are no longer used: as parlays they lost every time. A small sample: a few wins move the total a lot.</p></div></section>`;
}
function viewMethod(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>How the Analyst builds parlays</h2></div><div class="panel-b" style="font-size:13.5px;line-height:1.5;display:grid;gap:8px">
    <p><b>Parlays only use markets Kalshi lets you combine</b> (its sports combos). eSoccer and eBasketball cannot be combined, and in CS2 Kalshi only allows the big matches (often just a few a day), so most parlays end up being NBA. The Top 3 singles are bet alone.</p>
    <p>🚫 <b>Dec 8: CS2 legs are off.</b> Live (Dec 3–7) the CS2 winner legs won 18 of 57 (31.6%) at 41.5¢ while our model said 54.6%: −28.7%, losing every day. The CS2 Radar picks went −18% and its underdogs −25%. Parlays are NBA only until a new CS2 rule proves itself live. The 🧪 test parlay was stopped too (0/11).</p>
    <p>⭐ <b>Top 3 singles:</b> the day's 3 best value legs to bet one by one (8–12 point edge first: in the backtest that band won 64%). Past days: won 63%, about +42% per dollar. The steadiest option; the record keeps the first top 3 of each day.</p>
    <p>🪜 <b>Other lines (Dec 9):</b> under each NBA leg, the same player and stat at the nearby Kalshi lines (for example 1+, 2+, 3+ assists): our chance · Kalshi's price (edge after the fee, in points). ✓ = that line also passes the safe or value rule. 💡 appears when a nearby line passes the same rule with more edge, so you can swap it in when you build the combo yourself. The cards themselves still use the rule's pick. Simulated on Nov 4 – Dec 1: the 💡 swap was rare (18 of 485 safe legs) and those swapped lines won 78% at 66¢ (+14%) vs 94% at 88¢ (+6%) for the original: slightly better as a single, but a riskier leg in a combo, and too few cases to be sure. Lines without ✓ are not tested picks: with an edge of +3 to +15 they were about break-even (−2%).</p>
    <p>🔓 <b>Bet alone · strong picks:</b> legs with an 8+ point edge that Kalshi won't let you combine (in CS2 it only allows the big matches). Up to 5, each bet on its own; tracked separately.</p>
    <p>💎 <b>Value (main):</b> legs where our model beats Kalshi's price by 3+ points after the fee: NBA points/PRA at 35–65¢ (CS2 winners were part of it until Dec 8).</p>
    <p>💎 <b>5x = pairs of the Top 3 singles:</b> the three best legs of the day combined two by two (up to 3 cards). Each leg is in 2 of the 3 cards, so one bad leg still leaves a card alive. On past days: 42% of cards won (+147% per card), in the green 11 of 15 days, vs 31% (+100%) building cards without repeating legs. We also tried keeping one fixed "anchor" leg in every card: similar profit but all cards fall together when the anchor loses; and a "safe" NBA favourite as anchor lost money (it pays too little, so more legs are needed).</p>
    <p>💎 <b>10x:</b> 3–4 value legs without repeats, about 1 in 5 won on past days.</p>
    <p class="dim"><b>CS2 legs (off since Dec 8)</b> accepted an edge of +8 to +25: in CS2 +15 to +25 still won (+16%, both halves); only over +25 lost. The three big winning cards of Nov 29–30 all had FlyQuest at +24.</p>
    <p><b>Edge 8–15 pts only</b> (value legs, singles and parlays): in the backtest, legs with an 8–12 pt edge won 54% at 43¢ (+22%) while +3 to +8 lost a little and over +15 too (often news the model can't see). The cards that won all had every leg at +8 or more. On Nov 20–29 this kept the profit with fewer bets (+75% per bet vs +60%).</p>
    <p><b>NBA value legs</b> (points / PRA): starters (28+ min), priced 25–45¢, edge +5 to +12. We tried 95 NBA rules, picking on the first half of Nov 20–29 and checking on the second: this was the only one that held in both (+20% / +10%). In the 10x card NBA "star lines" (30+ points or 40+ PRA) are left out: they were the legs that sank most losing 10x cards. <b>Hot streaks out (Dec 2):</b> a leg is skipped when the player cleared the line 10+ points more often in his last 10 games than in his last 20; on Nov 20–29 those legs won 30% at 35¢ (−18% and −26% in the two halves) while the rest made +35% and +14%: Kalshi overprices a hot streak.</p>
    <p>🎯 <b>Safe 2x:</b> the same very likely legs, only until the card pays 2x (2–4 legs). The card that wins most often: about 60% on Nov 20–29. A 5x or 10x card can't win 70–80% of the time: a 10x price means Kalshi expects it to hit about 1 in 10, and the best edge we find is a few points per leg.</p>
    <p>🎯 <b>Safe 5x and 10x (main cards):</b> instead of a few cheap legs, many very likely ones: NBA props at 60–92¢ where our model gives at least the price and the player cleared that line in 9+ of his last 10 games, best edge first, at most 2 legs per game (the 10x needs the model 2+ pts above the price). Nov 20–29: the 5x won about half the time (~5.8x) and the 10x about a third (~11.7x), in both halves of the period; value 5x/10x cards won 11–32% and 11–14%.</p>
    <p>🎯 <b>Safe 5x (optional):</b> NBA player props priced 60–92¢ where our model gives at least the price (8+ games, no recent absences, starters first). Few past cards, so treat it as secondary. Safe 10x was retired: favourites never reach 10x.</p>
    <p><b>Not used:</b> NHL legs (as parlays they lost every past card) and legs under 35¢ (across ~6,300 settled Kalshi markets they lose 12–17%).</p>
    <p>🧪 <b>Test (paper only):</b> we checked ~6,300 settled Kalshi markets in 21 sports and leagues. Kalshi prices are accurate almost everywhere; only three price patterns beat it in both halves of the period: tennis underdogs at 35–50¢ (+9%), UFC favourites at 50–65¢ (+17%) and soccer teams to win at 50–65¢ (+5%). They are tracked here first; they only become real cards if the live record confirms them.</p>
    <p>🟢 <b>Starters-only safe (2x, 5x):</b> the same safe legs, but only players who started all of their last 5 games. Per leg, steady starters cleared a 9/10 line ~85% of the time vs ~80% for steady bench players (303 games). The regular safe cards stay as they were. Tags on each NBA leg: 🟢 Starter (5 of 5) or 🪑 Bench player (0 of 5).</p>
    <p>🧱 <b>Rebounds / PRA · 26+ min (2x, 5x):</b> only rebounds and pts+reb+ast safe legs, of players who average 26+ minutes. Built blind for every day since Nov 6, those legs cleared 81% of the time at 82¢ on average: about the price, so no proven edge yet. A player goes in one card per tier.</p>
    <p>🪑 <b>Lineup check (NBA):</b> players who went in and out of the starting five (1–4 starts in their last 5) are left out of the cards until ESPN confirms them as starters around tip-off; confirmed bench players are always left out. In 303 games, mixed-role players came off the bench 41–78% of the time, and a 9/10 prop hit ~85% when the player started vs ~79% off the bench. Tags on legs: ✅ Starter, 🪑 Bench, 🔄 Role? (not confirmed yet).</p>
    <p><b>Building a card:</b> legs are added from the best down, one per player and at most 3 per game, until the combined price reaches the target. Up to 3 cards per type, without reusing legs.</p>
    <p>🔒 <b>First of the day:</b> the first cards of each type built each day stay fixed. The bot rebuilds the cards every 20 min as prices move, and on Nov 30 – Dec 2 those later versions won clearly less (value 2 of 23 vs 6 of 23, singles 2 of 10 vs 5 of 10): a price that falls during the day usually means the market knows something. Later versions still show, marked 🔄 Updated.</p>
    <p>🚫 <b>Set aside since Dec 6:</b> Safe 2x (5 of 15 won) and the safe / starters / rebounds legs of ${asidePlayers().map(esc).join(", ")}. They are shown at the very bottom of the Parlays tab, apart from the main cards, and the Record shows the result without them.</p>
    <p>🗑️ <b>Hidden since Dec 3:</b> Safe 5x (1 of 9 won), Safe 10x (0 of 2), Solo 1x (6 of 17, the same picks as Single 1x, which wins) and the paper tests (0 of 15). Since Dec 16 also Starters-only safe 5x (0 of 5; updated ones 1 of 6). The bot still tracks them in the Record, so they can come back if they start winning.</p>
    <p>🔒 <b>Bet the first cards, not the updated ones:</b> the Top 3 singles first shown each day won 12 of 23 (+$32 at $5); the later updated versions won 6 of 23 (−$38). Buy them when they first appear.</p>
    <p><b>Be realistic:</b> most parlays lose; a few winners pay for the rest. Stake small and the same every time. The Record tab tracks every card.</p>
    <p>${SHOW.map((k) => esc(KIND[k].name + ": " + SIM[k])).join("<br>")}</p></div></section></div>`;
}
function route() {
  let v = (location.hash || "#cards").slice(1); if (!VIEWS.includes(v)) v = "cards";
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v ? "page" : "false"));
  ({ cards: viewCards, record: viewRecord, seen: viewSeen, method: viewMethod })[v]($("#app"));
}
const CODE_V = ((document.currentScript && document.currentScript.src) || "").split("?v=")[1] || "";
async function checkCodeVersion() {
  if (!CODE_V) return;
  try { const html = await (await fetch(location.pathname + "?cv=" + Date.now(), { cache: "no-store" })).text(); const v = (html.match(/parlays\.js\?v=([A-Za-z0-9]+)/) || [])[1]; if (v && v !== CODE_V) location.reload(); } catch (e) { /* offline */ }
}
async function load() {
  const r = await fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" });
  if (!r.ok) throw new Error("HTTP " + r.status);
  D = await r.json();
  if (!RB) { try { const b = await fetch(BASE + "data/rebpra_bt.json", { cache: "no-store" }); if (b.ok) RB = await b.json(); } catch (e) { /* optional */ } }
  if (!BT) { try { const b = await fetch(BASE + "data/backtest.json", { cache: "no-store" }); if (b.ok) BT = await b.json(); } catch (e) { /* optional */ } }
  const g = $("#gen-at"); if (g) g.textContent = new Date(D.generatedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}
async function boot() {
  try { await load(); } catch (e) { $("#app").innerHTML = `<div class="panel"><div class="empty">Could not load the parlays.</div></div>`; return; }
  $("#meta").innerHTML = `<button class="theme-btn" id="refresh-btn" type="button">Refresh</button>
    <span><span class="live-dot" aria-hidden="true"></span>Updated <b id="gen-at">${new Date(D.generatedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</b></span>
    ${SHARE ? "" : `<span><a class="nhl-link" href="../best/">⭐ Best Bets ↗</a></span><span><a class="nhl-link" href="../">NHL Radar ↗</a></span><span><a class="nhl-link" href="../nba/">NBA Radar ↗</a></span><span><a class="nhl-link" href="../cs2/">CS2 Radar ↗</a></span>`}
    <button class="theme-btn" id="theme-btn" type="button">Theme</button>`;
  $("#theme-btn").addEventListener("click", () => { const r = document.documentElement; const cur = r.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); r.dataset.theme = cur === "dark" ? "light" : "dark"; try { localStorage.setItem("es-theme", r.dataset.theme); } catch (e) {} route(); });
  $("#refresh-btn").addEventListener("click", async () => { checkCodeVersion(); try { await load(); route(); } catch (e) { /* keep */ } });
  window.addEventListener("hashchange", route);
  route(); checkCodeVersion();
  setInterval(async () => { if (!document.hidden) { try { await load(); route(); } catch (e) { /* keep */ } } }, 5 * 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkCodeVersion(); load().then(route).catch(() => {}); } });
}
try { const t = localStorage.getItem("es-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
boot();
