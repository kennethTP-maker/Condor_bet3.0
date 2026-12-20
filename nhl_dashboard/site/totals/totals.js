/* Totals Desk: Kalshi over/under markets filtered by the price bands that made money in the totals study. */
"use strict";
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cents = (x) => (x == null ? "–" : Math.round(x * 100) + "¢");
const kfee = (p) => Math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100;
const tShort = (iso) => new Date(iso).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
const VIEWS = ["today", "strong", "test", "record", "avoid", "how"];
const live = () => D.rules.filter((r) => r.lane !== "test");
let D = null;
const rule = (id) => D.rules.concat(D.comboRules || []).find((r) => r.id === id);
const usd = (x) => (x >= 0 ? "+" : "−") + "$" + Math.abs(x).toFixed(2);
const usd5 = (x) => 5 * x.pnl / (x.price + kfee(x.price));
const pays = (p) => (1 / (p + kfee(p))).toFixed(2) + "x";
function recTxt(a) {
  if (!a || !a.n) return `no settled picks yet${a && a.open ? ` · ${a.open} open` : ""}`;
  return `${a.won} of ${a.n} won · <span class="${a.pnl >= 0 ? "pos" : "neg"}">${a.roi >= 0 ? "+" : ""}${(a.roi * 100).toFixed(1)}%</span>${a.usd5 != null ? ` · <span class="${a.usd5 >= 0 ? "pos" : "neg"}">${usd(a.usd5)}</span> at $5 each` : ""}${a.open ? ` · ${a.open} open` : ""}`;
}
function row(x) {
  return `<div class="tt-row"><span><b>${esc(x.label)}</b><br><span class="dim" style="font-size:12px">${x.title && !x.title.startsWith(x.label) ? esc(x.title) + " · " : ""}starts ~${tShort(x.start)} · enter by ${tShort(x.enterBy)}</span></span>
    <span class="tt-r"><a href="${esc(x.url)}" target="_blank" rel="noopener"><b>${cents(x.price)}</b></a> <span class="dim">${x.side === "yes" ? "YES" : "NO"}</span><br><span class="dim" style="font-size:12px">pays ${pays(x.price)} · max ${cents(rule(x.rule).hi - 0.01)}</span></span></div>`;
}
function onePerGame(P) {
  const score = (x) => (x.price >= 0.50 ? 1 : 0) + x.price;
  const best = {};
  P.forEach((x) => { if (!best[x.ev] || score(x) > score(best[x.ev])) best[x.ev] = x; });
  return Object.values(best).sort((a, b) => a.start.localeCompare(b.start) || b.price - a.price);
}
function steps(n) {
  return `<ol style="margin:4px 0 12px 18px;padding:0;font-size:13.5px;line-height:1.6">
    <li>Pick your stake once (e.g. $5) and use <b>the same amount on every bet</b>. Lottos: $1 only.</li>
    <li>Tap the price: it opens that game on Kalshi. Buy the side shown (<b>YES</b> or <b>NO</b>) on that exact line.</li>
    <li>Pay <b>up to the max</b> shown on each pick. Above it, skip it or leave a limit order at the max.</li>
    <li>Do it <b>before "enter by"</b> (30 min before the start). ${n} pick${n === 1 ? "" : "s"} open now, one per game in each group.</li></ol>`;
}
// Enter tab: only bands that made money in the study. Grouped by how strong the evidence is.
const ENTER = [
  ["⭐ Strongest · won every month", (r) => r.lane === "main"],
  ["✅ Positive · mid prices", (r) => r.lane !== "main" && r.group === "mid"],
  ["✅ Positive · almost sure (expensive, pays little)", (r) => r.group === "safe"],
  ["🎟️ Positive · lottos (cheap, pays a lot) · $1 tickets", (r) => r.group === "lotto"],
];
const picksOfRule = (r) => onePerGame(D.picks.filter((x) => x.rule === r.id));
function rulePanel(r) {
  const P = picksOfRule(r);
  return `<div style="margin-bottom:12px"><div style="font-weight:700;font-size:14px">${esc(r.sport)} · ${esc(r.name)}</div>
    <div class="tt-ev">${esc(r.ev)}${RY()[r.id] && RY()[r.id].n ? " · yesterday: " + recTxt(RY()[r.id]) : ""}</div>${P.slice(0, 6).map(row).join("")}
    ${P.length > 6 ? `<details><summary style="cursor:pointer;font-size:13px;padding:6px 0">+ ${P.length - 6} more</summary>${P.slice(6).map(row).join("")}</details>` : ""}</div>`;
}
function comboPanel(R = (D.comboRules || []).find((r) => r.show !== false)) {
  const C = (D.combos || []).filter((c) => R && c.rule === R.id), n = R ? R.legs : 3;
  if (!R || !C.length) return "";
  const card = (c, i) => `<div style="border:1px solid var(--line-soft);border-radius:10px;padding:8px 10px;margin:8px 0">
    <div style="display:flex;justify-content:space-between;gap:8px;font-size:13.5px"><b>Combo ${i + 1}</b><span class="tt-r">≈ <b>${cents(c.price)}</b> · pays ≈ ${pays(c.price)}</span></div>
    ${c.legs.map((l) => `<div class="tt-row"><span><b>${esc(l.title)}</b> · ${esc(l.label)}<br><span class="dim" style="font-size:12px">starts ~${tShort(l.start)}</span></span>
      <span class="tt-r"><a href="${esc(l.url)}" target="_blank" rel="noopener"><b>${cents(l.price)}</b></a> <span class="dim">YES</span><br><span class="dim" style="font-size:12px">max ${R.kind === "pair" ? "64" : "89"}¢</span></span></div>`).join("")}
    <div class="dim" style="font-size:12px">Enter by ${tShort(c.enterBy)}. In Kalshi add the ${n} overs to one combo${R.kind === "pair" ? "" : "; if a leg went to 90¢+, lower its price by picking the next line up"}.</div></div>`;
  return `<div class="tt-grp">${R.lane === "test" ? "🧪" : "🎯"} ${R.kind === "pair" ? esc(R.name) : "Daily combo · 3 college basketball overs"}</div>
    <div class="tt-ev">${esc(R.ev)}${RY()[R.id] && RY()[R.id].n ? " · yesterday: " + recTxt(RY()[R.id]) : ""}</div>
    ${C.slice(0, 3).map(card).join("")}${C.length > 3 ? `<details><summary style="cursor:pointer;font-size:13px;padding:6px 0">+ ${C.length - 3} more combos</summary>${C.slice(3).map((c, i) => card(c, i + 3)).join("")}</details>` : ""}`;
}
function viewToday(app) {
  const total = live().reduce((n, r) => n + picksOfRule(r).length, 0);
  const groups = ENTER.map(([t, f]) => [t, live().filter(f).filter((r) => picksOfRule(r).length)]).filter(([, R]) => R.length);
  const empty = live().filter((r) => !picksOfRule(r).length);
  app.innerHTML = `<div class="view">
    <section class="panel" style="border-left:4px solid var(--up)"><div class="panel-h"><h2>🟢 Enter these</h2><span class="sub">Only bands that made money in the study (overs and unders, every sport) · same small stake on each</span></div>
      <div class="panel-b">${steps(total)}
      ${groups.length ? groups.map(([t, R], gi) => `<div class="tt-grp">${t}</div>${R.map(rulePanel).join("")}${gi === 0 ? comboPanel() : ""}`).join("") : comboPanel() + `<div class="empty">Nothing to enter right now. New games appear as Kalshi opens them (updated every hour).</div>`}
      ${empty.length ? `<p class="dim" style="font-size:12px;margin-top:10px">No open picks right now for: ${empty.map((r) => esc(r.sport.replace(/^\S+\s/, "") + " " + r.name.split(" · ")[1].toLowerCase())).join(" · ")}.</p>` : ""}</div></section>
    <p class="dim" style="font-size:12px">${esc(D.study)}. Prices are a snapshot: tap one to see Kalshi's live price.</p></div>`;
}
// Strongest tab: picked by the live record since the app opened (not the study): 10+ settled picks, 55%+ won, +10% or better.
const STRONG = { n: 10, hit: 0.55, roi: 0.10 };
function strongRules() {
  const R = D.record || {};
  return D.rules.filter((r) => { const a = R[r.id]; return a && a.n >= STRONG.n && a.won / a.n >= STRONG.hit && a.roi >= STRONG.roi; })
    .sort((a, b) => R[b.id].roi - R[a.id].roi);
}
function viewStrong(app) {
  const S = strongRules(), R = D.record || {};
  const panel = (r) => {
    const P = picksOfRule(r), a = R[r.id];
    return `<div style="margin-bottom:14px"><div style="font-weight:700;font-size:14px">${r.lane === "test" ? "🧪 " : "💪 "}${esc(r.sport)} · ${esc(r.name)}</div>
      <div style="font-size:13px;margin:3px 0"><b>Live:</b> ${Math.round(a.won / a.n * 100)}% won · ${recTxt(a)}</div>
      ${r.lane === "test" ? `<div class="tt-ev">Still in Test: good live record, but the study behind it is weak.</div>` : ""}
      ${P.length ? P.slice(0, 6).map(row).join("") + (P.length > 6 ? `<details><summary style="cursor:pointer;font-size:13px;padding:6px 0">+ ${P.length - 6} more</summary>${P.slice(6).map(row).join("")}</details>` : "") : `<div class="empty" style="padding:8px">No open picks right now.</div>`}</div>`;
  };
  app.innerHTML = `<div class="view"><section class="panel" style="border-left:4px solid var(--up)"><div class="panel-h"><h2>💪 The strongest</h2><span class="sub">Only the bet types with the best live profit since the app opened: ${STRONG.n}+ settled picks, ${Math.round(STRONG.hit * 100)}%+ won and +${Math.round(STRONG.roi * 100)}% or better. Updates by itself: a type drops out if its record falls.</span></div>
    <div class="panel-b">${S.length ? S.map(panel).join("") : `<div class="empty">No bet type meets the bar yet.</div>`}
    <p class="dim" style="font-size:12px;margin-top:8px">Profit % matters more than hit %: a 95% pick that costs 95¢ makes nothing. Lottos never show here (they win too rarely). Same small stake on each pick.</p></div></section></div>`;
}
function viewTest(app) {
  const T = D.rules.filter((r) => r.lane === "test");
  const TC = (D.comboRules || []).filter((r) => r.lane === "test");
  const combos = TC.map((r) => comboPanel(r) || `<div class="tt-grp">🧪 ${esc(r.name)}</div><div class="tt-ev">${esc(r.ev)}${D.record[r.id] ? " · live: " + recTxt(D.record[r.id]) : ""}</div><div class="empty" style="margin-bottom:12px">No open combos right now. They appear when 2 games qualify.</div>`).join("");
  app.innerHTML = `<div class="view"><section class="panel" style="border-left:4px solid var(--accent, #8b5cf6)"><div class="panel-h"><h2>🧪 Test · new ideas on trial</h2><span class="sub">Record only. Not proven yet: they never show in Enter until the live record confirms them.</span></div>
    <div class="panel-b">${T.map((r) => rulePanel(r) + (picksOfRule(r).length ? "" : `<div class="empty" style="margin-bottom:12px">No open picks right now. Checked every hour.</div>`)).join("") + combos || `<div class="empty">No tests running.</div>`}</div></section></div>`;
}
function viewAvoid(app) {
  app.innerHTML = `<div class="view"><section class="panel" style="border-left:4px solid var(--down)"><div class="panel-h"><h2>🚫 Don't play</h2><span class="sub">Bands that lost clearly in the study, even when they look safe or cheap. They never show in Enter.</span></div>
    <div class="panel-b">${D.avoid.map(([a, b]) => `<div class="tt-row"><span>${esc(a)}</span><span class="neg tt-r">${esc(b)}</span></div>`).join("")}</div></section></div>`;
}
const RY = () => D.recordY || {};
const ydayTxt = () => D.yday ? new Date(D.yday + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : "yesterday";
function viewRecord(app) {
  const rows = D.rules.map((r) => [r, r.lane === "main" ? "⭐" : r.lane === "test" ? "🧪" : "✅", ""])
    .concat((D.comboRules || []).map((r) => [r, r.show === false ? "🧪" : "🎯", ` <span class="dim">(price ≈ legs × 1.05)</span>`]))
    .filter(([r]) => RY()[r.id] && RY()[r.id].n);
  const tot = rows.reduce((t, [r]) => t + (RY()[r.id].usd5 || 0), 0);
  const Y = D.recentY || [];
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>Yesterday · ${esc(ydayTxt())}</h2><span class="sub">Only the games of that day · Kalshi fee included · % = return · $ = profit if you put $5 on each pick</span></div>
    <div class="panel-b">
    ${rows.length ? rows.map(([r, ic, extra]) => `<div style="padding:8px 0;border-bottom:1px solid var(--line-soft)"><div style="font-size:13.5px">${ic} ${esc(r.sport)} · ${esc(r.name)}${extra}</div><div style="font-size:13px;margin-top:2px">${recTxt(RY()[r.id])}</div></div>`).join("")
      + `<div style="padding:10px 0 2px;font-size:14px"><b>Day total at $5 each: <span class="${tot >= 0 ? "pos" : "neg"}">${usd(tot)}</span></b></div>` : `<div class="empty">No settled picks for that day.</div>`}</div></section>
    <section class="panel"><div class="panel-h"><h2>Settled picks · ${esc(ydayTxt())}</h2></div><div class="panel-b">${Y.length ? Y.map((x) => `<div class="tt-row"><span>${x.won ? "✅" : "❌"} <b>${esc(x.label)}</b><br><span class="dim" style="font-size:12px">${esc(x.title && !String(x.title).startsWith(x.label) ? x.title + " · " : "")}${esc((rule(x.rule) || {}).name || x.rule)}</span></span><span class="tt-r">${cents(x.price)} <span class="${x.pnl >= 0 ? "pos" : "neg"}">${usd(usd5(x))}</span><br><span class="dim" style="font-size:12px">on $5</span></span></div>`).join("") : `<div class="empty">No settled picks for that day.</div>`}</div></section></div>`;
}
function viewHow(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>How it works</h2></div><div class="panel-b" style="font-size:13.5px;line-height:1.55;display:grid;gap:8px">
    <p><b>The study.</b> ~12,000 settled Kalshi over/under markets (NFL, NBA, college football and basketball, tennis, plus NHL and soccer) from Sep 15 to Dec 11, 2026, each bought at its last pre-game price with the fee, one bet per game (or team). A band counts only if it also held month by month.</p>
    <p><b>What it found.</b> Lottos (2–20¢) usually lose (−10% to −67%): people overpay for big payouts. "Almost sure" bands are close to fair (−3% to +4%) and pay little: one miss erases about eight wins. The clearest band is the <b>NFL team total OVER at 40–60¢</b>: 58% won, +10.9%, positive in October, November and December, while the unders lost 17%.</p>
    <p><b>Tabs.</b> <b>Enter</b> = only the bands that made money (⭐ = strongest, won every month; ✅ = positive). <b>Strongest</b> = the bet types with the best live profit since the app opened (10+ picks, 55%+ won, +10% or better). <b>Yesterday</b> = results of yesterday's games only. <b>Test</b> = new ideas on trial, record only (e.g. college and NBA OVER when Kalshi's line is 1–2 points below the sportsbook, NFL hot-TD players, soccer team corners YES and team goals UNDER). <b>Don't play</b> = bands that lost clearly; they never show in Enter.</p>
    <p><b>Max price.</b> The top of the band: above it the edge was not there. <b>Enter by</b> = 30 minutes before the start (start ≈ Kalshi's event time − 3 h).</p>
    <p><b>Limits.</b> A few months of data: an edge can fade as the market adjusts, so the live record decides.</p></div></section></div>`;
}
function route() {
  let v = (location.hash || "#today").slice(1); if (!VIEWS.includes(v)) v = "today";
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v ? "page" : "false"));
  ({ today: viewToday, strong: viewStrong, test: viewTest, record: viewRecord, avoid: viewAvoid, how: viewHow })[v]($("#app"));
}
async function boot() {
  try { D = await (await fetch("data/totals.json?t=" + Date.now(), { cache: "no-store" })).json(); } catch (e) { $("#app").innerHTML = `<div class="panel"><div class="empty">Could not load the data.</div></div>`; return; }
  $("#meta").innerHTML = `<span><span class="live-dot" aria-hidden="true"></span>Updated <b>${new Date(D.generatedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</b></span>
    <span><a class="nhl-link" href="../best/">⭐ Entry Desk ↗</a></span><span><a class="nhl-link" href="../home/">🏠 Home ↗</a></span><button class="theme-btn" id="theme-btn" type="button">Theme</button>`;
  $("#theme-btn").addEventListener("click", () => { const r = document.documentElement; const cur = r.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); r.dataset.theme = cur === "dark" ? "light" : "dark"; try { localStorage.setItem("es-theme", r.dataset.theme); } catch (e) {} });
  window.addEventListener("hashchange", route);
  route();
}
try { const t = localStorage.getItem("es-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
boot();
