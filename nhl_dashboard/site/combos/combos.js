/* Combo Analyst: same-player Kalshi combos whose legs move together. Data from combos.py. */
"use strict";
const VIEWS = ["today", "players", "record", "avoid", "how"];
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
const STATW = { points: "points", "pts+reb+ast": "points + rebounds + assists", threes: "threes", rebounds: "rebounds", assists: "assists", receptions: "catches", "receiving yds": "receiving yards", TD: "touchdown", "passing yds": "passing yards", "passing TD": "passing TDs", "rushing yds": "rushing yards" };
const legText = (l) => `${esc((l.label || "").split(": ").slice(-1)[0])} ${esc(STATW[l.stat] || l.stat)}`;
const icon = (p) => (p.sport === "NFL" ? "🏈" : "🏀");
const money = (x) => (x >= 0 ? "+" : "−") + "$" + Math.abs(x).toFixed(0);

/* ⭐ the player met both lines in 80%+ of his last 10 games */
const starOf = (p) => !!(p.hit && D.stars && p.hit[1] >= D.stars.min && p.hit[0] / p.hit[1] >= D.stars.rate);
const starTag = (p) => (starOf(p) ? ` <span class="cb-s" title="Met both lines in ${p.hit[0]} of his last ${p.hit[1]} games">⭐ ${p.hit[0]} of ${p.hit[1]}</span>` : "");
/* Jan 2: what he did on these same lines in his last game */
const lastGame = (p) => { const L = p.prev; if (!L || !L.v) return "";
  const u = (l) => legText(l).replace(/^\S+ /, "").replace("points + rebounds + assists", "PRA"), day = new Date(L.d + "T12:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const say = (vs) => vs.map((v, i) => `${v} ${u(p.legs[i])}`).join(" + "), what = say(L.v);
  // the game is over: first what he did in the game of the bet, then the game before it in grey
  if (p.won != null) return `${p.got ? `<small class="cb-l ${p.won ? "ok" : "no"}"><b>In this game: ${say(p.got)}</b></small>` : ""}<small class="cb-l dim">Game before (${day}): ${what}</small>`;
  return `<small class="cb-l ${L.ok ? "ok" : "no"}">${L.ok ? "✅ Met it" : "❌ Missed it"} last game: ${what} · ${day}</small>`; };
/* 🔥 he met it in each of his last 3 or more games */
const fireOf = (p) => !!(p.prev && p.prev.run >= 3);
const fireTag = (p) => (fireOf(p) ? ` <span class="cb-s cb-f">🔥 ${p.prev.run >= 10 ? "10+" : p.prev.run}</span>` : "");
const money2 = (x) => (x >= 0 ? "+" : "−") + "$" + Math.abs(x).toFixed(2);
/* the bets of one combo type: today's (to come, playing, settled) and the last day with results before today */
const dayOf = (iso) => new Date(iso).toLocaleDateString("en-CA");
const OPEN = new Set();   // rows left open, kept after a refresh
function betsOf(id) {
  const today = dayOf(Date.now()), X = D.props || {}, next = [...(D.picks || []), ...(X.picks || [])].filter((p) => p.rule === id).sort((a, b) => a.start.localeCompare(b.start));
  const past = [...(D.days || D.recent || []), ...(X.days || [])].filter((p) => p.rule === id);
  const T = past.filter((p) => dayOf(p.start) === today), before = past.filter((p) => dayOf(p.start) < today && p.won != null);
  const last = before.length ? dayOf(before[0].start) : null;
  return { now: next.filter((p) => dayOf(p.start) === today), later: next.filter((p) => dayOf(p.start) > today), T, last, B: before.filter((p) => dayOf(p.start) === last) };
}
function betsHtml(id) {
  const b = betsOf(id);
  // one short line per bet, under its game
  const short = (l) => legText(l).replace("points + rebounds + assists", "PRA");
  const line = (p) => { const done = p.won != null, legs = p.legs.map((l) => (l.url && !done ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">${short(l)}</a>` : `${done && !p.won && !l.won ? "❌ " : ""}${short(l)}`)).join(" + ");
    const right = done ? `<b class="${p.won ? "pos" : "neg"}">${p.won ? "Won" : "Lost"}</b><small>${money2(5 * p.pnl)}</small>` : p.price && new Date(p.start) > Date.now() ? `<b>${c(p.price)}</b><small>now</small>` : p.max && new Date(p.start) > Date.now() ? `<b class="pos">${c(p.max)}</b><small>or less</small>` : `<small>Waiting for<br>the result</small>`;
    return `<div class="cb-r"><span><b>${esc(p.player)}${starTag(p)}${fireTag(p)}</b><small>${legs}</small>${lastGame(p)}</span><em>${right}</em></div>`; };
  const g = (xs) => { const G = new Map(); xs.forEach((p) => { const k = p.game + "|" + p.start; if (!G.has(k)) G.set(k, []); G.get(k).push(p); });
    return [...G].map(([k, ps]) => `<div class="cb-g"><p>${esc(k.split("|")[0])} · ${tShort(k.split("|")[1])}</p>${ps.sort((a, b) => starOf(b) - starOf(a) || (starOf(a) ? b.hit[0] / b.hit[1] - a.hit[0] / a.hit[1] : 0) || ((b.prev || {}).run || 0) - ((a.prev || {}).run || 0)).map(line).join("")}</div>`).join(""); };
  const h = (t, xs) => { const d = xs.filter((p) => p.won != null), w = d.filter((p) => p.won).length, u = d.reduce((a, p) => a + 5 * (p.pnl || 0), 0); return `<div class="cb-h"><b>${t}</b>${d.length ? `<span>won ${w} of ${d.length} · <b class="${u >= 0 ? "pos" : "neg"}">${money2(u)}</b></span>` : ""}</div>`; };
  const day = b.last && new Date(b.last + "T12:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
  return `${h("Today", b.T)}${b.now.length || b.T.length ? g(b.now) + g(b.T) : `<p class="dim cb-e">No bets of this type today.</p>`}
    ${b.later.length ? h("Coming up", []) + g(b.later) : ""}${b.B.length ? h(day, b.B) + g(b.B) : ""}`;
}
function card(p, res) {
  const S = SIMPLE[p.rule] || {};
  const legs = p.legs.map((l) => `<div style="padding:2px 0">${res && l.won != null ? (l.won ? "✅" : "❌") : "•"} ${l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">${legText(l)} ↗</a>` : legText(l)}</div>`).join("");
  const foot = res && p.won == null
    ? `<span class="dim" style="font-size:13px">Playing or waiting for the result</span>`
    : res
    ? `<b class="${p.won ? "pos" : "neg"}">${p.won ? "✅ Won" : "❌ Lost"}</b>${p.paid ? `<span class="dim" style="font-size:12px">at ${c(p.paid)} · $5 → ${money2(5 * p.pnl)}</span>` : ""}`
    : `<span style="font-size:14px">Bet if the combo costs <b class="pos" style="font-size:16px">${c(p.max)} or less</b></span><span class="dim" style="font-size:12px">pays about ×${(1 / p.max).toFixed(1)} · wins ${esc(S.win || "")}</span>`;
  return `<div class="panel" style="padding:10px 12px;margin:0">
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline"><b style="font-size:15px">${icon(p)} ${esc(p.player)}${starTag(p)}${fireTag(p)}</b><span class="dim" style="font-size:12px">${esc(p.game)} · ${tShort(p.start)}</span></div>
    <div style="font-size:14px;margin:6px 0">${legs}${lastGame(p)}</div>
    <div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap">${foot}</div></div>`;
}
const list = (xs) => (xs.length ? `<div style="display:grid;gap:8px">${xs.map((p) => card(p, false)).join("")}</div>` : `<div class="empty" style="padding:8px">None right now. New ones show up before each game.</div>`);
/* Dec 31: real combos bought on Kalshi cost far more than "the two prices multiplied" */
const WARN = `<section class="panel" style="border-left:4px solid #e0a030"><div class="panel-b" style="font-size:14px;line-height:1.55"><b>⚠️ Do not bet these yet.</b> The profits here use a price we assumed. The first real Kalshi combos we checked cost about twice that, close to the price of the cheaper line alone. At that price most of these combos lose. We are collecting real prices to correct the record.</div></section>`;
function viewToday(app) {
  const P = (D.picks || []).filter((p) => new Date(p.start) > Date.now()).sort((a, b) => a.start.localeCompare(b.start));
  const top = P.filter((p) => p.lane === "star");
  const more = P.filter((p) => p.lane === "best" || p.lane === "lock");
  const test = P.filter((p) => p.lane === "test");
  app.innerHTML = `<div class="view">${WARN}
    <section class="panel" style="border-left:4px solid #22c55e"><div class="panel-b" style="font-size:14px;line-height:1.6"><b>How to bet</b>
      <ol style="margin:4px 0 0 18px;padding:0">
        <li>Pick a player below.</li>
        <li>Tap his two lines (↗) to open them in Kalshi and add <b>both to one combo</b>.</li>
        <li>Bet only if Kalshi's combo price is at or under the <b class="pos">green number</b>. If it costs more, skip it.</li>
        <li>Bet the same small amount every time (2–5% of your money).</li></ol>
      <div class="dim" style="font-size:12px;margin-top:6px">PRA = points + rebounds + assists added together.</div></div></section>
    <section class="panel"><div class="panel-h"><h2>🏆 Best group</h2><span class="sub">the combos that won most often this season</span></div><div class="panel-b">${list(top)}</div></section>
    <section class="panel"><details><summary class="panel-h" style="cursor:pointer;list-style:none"><h2>More combos (${more.length})</h2><span class="sub">also positive this season, but win less often · tap to open</span></summary><div class="panel-b">${list(more)}</div></details></section>
    ${test.length ? `<section class="panel"><details><summary class="panel-h" style="cursor:pointer;list-style:none"><h2>🧪 Experimental (${test.length})</h2><span class="sub">not proven yet · better to skip</span></summary><div class="panel-b">${list(test)}</div></details></section>` : ""}</div>`;
}
function starNote() {
  const S = D.stars; if (!S || !S.star[1] || !S.rest[1]) return "";
  const q = ([w, n]) => `<b>${Math.round((w / n) * 100)}%</b> (${w} of ${n})`;
  return `<p class="cb-k">⭐ = the player met <b>both lines</b> in at least 8 of his last 10 games. ⭐ combos won ${q(S.star)}, the others ${q(S.rest)}. Kalshi knows it too and charges more for them, so a ⭐ is not a reason to pay above the green number.</p>`;
}
function viewRecord(app) {
  let total = 0;
  const rows = D.rules.map((r) => {
    const R = (D.record || {})[r.id] || {};
    if (!R.n) return "";
    const usd = 5 * R.roi * R.n; total += usd;
    const b = betsOf(r.id), n = b.now.length + b.T.length, ns = [...b.now, ...b.T].filter(starOf).length;
    return `<details class="cb" data-rule="${esc(r.id)}"${OPEN.has(r.id) ? " open" : ""}><summary><span class="cb-n">${r.sport === "NFL" ? "🏈" : "🏀"} ${esc((SIMPLE[r.id] || {}).name || r.name)}${r.lane === "star" ? " · best group" : r.lane === "test" ? " 🧪" : ""}<small>won ${R.won} of ${R.n} (${Math.round(R.won / R.n * 100)}%)${n ? ` · <b>${n} today${ns ? `, ${ns} ⭐` : ""}</b>` : ""}</small></span><b class="${usd >= 0 ? "pos" : "neg"}">${money(usd)}</b><i aria-hidden="true"></i></summary><div class="cb-b">${OPEN.has(r.id) ? betsHtml(r.id) : ""}</div></details>`;
  }).join("");
  const rec = (D.recent || []).slice(0, 40);
  app.innerHTML = `<div class="view">${WARN}
    <section class="panel"><div class="panel-h"><h2>How it's going</h2><span class="sub">tap a row to see its bets · $5 on each at our assumed price <b class="${total >= 0 ? "pos" : "neg"}">${money(total)}</b></span></div>
      <div class="panel-b">${starNote()}${rows}
      <p class="dim" style="font-size:12px;margin-top:6px">Assumes Kalshi charged each combo its two prices multiplied plus ${Math.round(D.assumed * 100)}%.</p></div></section>
    <section class="panel"><div class="panel-h"><h2>Latest results</h2></div><div class="panel-b">${rec.length ? `<div style="display:grid;gap:8px">${rec.map((p) => card(p, true)).join("")}</div>` : `<div class="empty">Nothing settled yet.</div>`}</div></section></div>`;
  openRows(app);
}
/* ⭐ Dec 31: for every single prop, the players who met that line in 8+ of their last 10 games */
function viewPlayers(app) {
  const X = D.props;
  if (!X) { app.innerHTML = `<div class="panel"><div class="empty">No players yet. Tap Refresh in a few minutes.</div></div>`; return; }
  const row = (t) => {
    const b = betsOf(t.id), n = b.now.length + b.T.length, k = n || b.later.length, w = STATW[t.stat] || t.stat;
    return `<details class="cb" data-rule="${esc(t.id)}"${OPEN.has(t.id) ? " open" : ""}><summary><span class="cb-n">${esc(w[0].toUpperCase() + w.slice(1))}<small>met it again <b>${Math.round(t.past.won * 100)}%</b> of the time${t.n ? ` · since Dec 31: ${t.won} of ${t.n}` : ""}</small></span><b>${k ? `${k} ⭐` : "–"}<small class="cb-w">${n ? "today" : k ? "coming up" : "none now"}</small></b><i aria-hidden="true"></i></summary><div class="cb-b">${OPEN.has(t.id) ? betsHtml(t.id) : ""}</div></details>`;
  };
  const sec = (sp, h) => `<section class="panel"><div class="panel-h"><h2>${h}</h2><span class="sub">tap a prop to see its players</span></div><div class="panel-b">${X.types.filter((t) => t.sport === sp).map(row).join("")}</div></section>`;
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>⭐ Players who deliver</h2></div><div class="panel-b" style="font-size:14px;line-height:1.55">
    <p style="margin:0 0 8px">Each player met <b>that same line</b> in at least 8 of his last 10 games. We show the highest line he keeps meeting, and if he met it in his last game (✅ or ❌). <b>🔥 6</b> = he met it in his last 6 games in a row (shown from 3).</p>
    <p style="margin:0"><b>They win often, but they do not make money by themselves.</b> This season the NBA ones won about 78% and cost about 78¢, so the profit was close to zero. NBA ⭐ players with 🔥 did it again 80% of the time, those without it 76%. Kalshi charges more for the 🔥 ones too, so the profit is the same. For the NFL we do not have past prices yet, and games where a player had no catch, run or pass are not counted.</p></div></section>
    ${sec("NBA", "🏀 NBA")}${sec("NFL", "🏈 NFL")}</div>`;
  openRows(app);
}
function openRows(app) {
  app.querySelectorAll("details.cb").forEach((d) => d.addEventListener("toggle", () => {
    const id = d.dataset.rule, box = $(".cb-b", d);
    if (d.open) { OPEN.add(id); if (!box.innerHTML) box.innerHTML = betsHtml(id); } else OPEN.delete(id);
  }));
}
function viewAvoid(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>⛔ Don't play these</h2><span class="sub">they lost money over the whole season</span></div>
    <div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><tbody>${D.avoid.map(([a, b]) => `<tr style="cursor:default"><td class="l"><b>${esc(a)}</b><br><span class="dim">${esc(b)}</span></td></tr>`).join("")}</tbody></table></div></div></section></div>`;
}
function viewHow(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>How it works</h2></div><div class="panel-b" style="font-size:14px;line-height:1.6;display:grid;gap:10px">
    <p><b>The idea in one line:</b> two lines of the <b>same player</b> usually win together. If Kalshi priced them as if they were separate, the combo would be cheap. The first real prices we checked say it does not.</p>
    <p><b>Example:</b> if a player scores 20+ points, he almost always also gets 30+ points + rebounds + assists. The combo is only a bargain if Kalshi charges less than the green number.</p>
    <p><b>Where the numbers come from:</b> every player line Kalshi settled this season (about 87,000 NBA and 42,000 NFL lines), with the real price before each game.</p>
    <p>⚠️ That study multiplied the two prices. It did not use real combo prices.</p>
    <p><b>🏆 Best group</b> won about 7 in 10 times this season and pay about ×1.9. <b>More combos</b> won about 6 in 10. <b>🧪 Experimental</b> ones are still being tested.</p>
    <p><b>The green number</b> is the most you should pay for the combo. Above it, the bargain is gone: skip it.</p>
    <p><b>Remember:</b> even 7 in 10 means 3 lose. Judge it by weeks, never by one night.</p></div></section></div>`;
}
function route() {
  let v = (location.hash || "#today").slice(1); if (!VIEWS.includes(v)) v = "today";
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v ? "page" : "false"));
  ({ today: viewToday, players: viewPlayers, record: viewRecord, avoid: viewAvoid, how: viewHow })[v]($("#app"));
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
