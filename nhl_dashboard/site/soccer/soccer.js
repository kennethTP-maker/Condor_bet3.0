/* Soccer Props Radar: every Kalshi soccer market (game props + player props) priced by one match model.
   Data from fetch_soccer.py (data/soccer.json). Paper test: the Record tab decides what is worth betting. */
"use strict";
const VIEWS = ["today", "matches", "scorers", "results", "more", "analyst", "picks", "value", "games", "players", "record", "method"];
const GAME_GROUPS = ["Result", "Goals", "Team goals", "Handicap", "First team to score", "1st half", "2nd half", "Correct score", "Corners", "Team shots"];
const PLAYER_GROUPS = ["Player goals", "Player other"];
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => (x == null ? "–" : Math.round(x * 1000) / 10 + "%");
const cents = (x) => (x == null ? "–" : Math.round(x * 100) + "¢");
const sgn = (x) => (x == null ? "–" : (x > 0 ? "+" : "") + Math.round(x * 100) + "¢");
const tShort = (iso) => new Date(iso).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const STAT_N = { g: "goals", sh: "shots", sot: "shots on target", a: "assists", first: "first goal" };
const bkName = (k) => ((D && D.bookNames) || {})[k] || k;
const dec = (x) => (x == null ? "–" : x.toFixed(2));
const amer = (x) => (x == null ? "" : x >= 2 ? "+" + Math.round((x - 1) * 100) : "−" + Math.round(100 / (x - 1)));
const bpLabel = (b) => b.stat === "first" ? `${b.player}: first goalscorer` : `${b.player}: ${b.n}+ ${STAT_N[b.stat] || b.stat}`;
const fmtVol = (v) => (v >= 1000 ? Math.round(v / 100) / 10 + "k" : Math.round(v || 0));
let D = null, BT = null;
const PROXY = "https://radar-live.kenneth-tp.workers.dev";   // Cloudflare Worker: read-only Kalshi proxy
const LIVE_EVERY = 60e3, MAX_LIVE = 600;                      // refresh up to 600 markets of the next matches each minute
const kfee = (p) => Math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100;
let liveAt = null, liveTimer = null, openGid = null;
const st = { league: "all", scope: "all", minEdge: 0.03, q: "" };

async function loadBT() {
  try { const r = await fetch("data/backtest.json?t=" + Date.now(), { cache: "no-store" }); BT = r.ok ? await r.json() : null; } catch (e) { BT = null; }
}
async function load() {
  const r = await fetch("data/soccer.json?t=" + Date.now(), { cache: "no-store" });
  if (!r.ok) throw new Error("no data");
  D = await r.json();
}

/* ---------- helpers */
function kUrl(t) {   // market ticker -> its Kalshi event page
  const parts = t.split("-"), series = parts[0], ev = parts.slice(0, 2).join("-");
  return `https://kalshi.com/markets/${series.toLowerCase()}/${(D.slugs || {})[series] || "market"}/${ev.toLowerCase()}`;
}
const kLink = (m, text) => `<a href="${esc(kUrl(m.t))}" target="_blank" rel="noopener">${text}</a>`;
function gameUrl(g) { const m = g.mk.find((x) => x.group === "Result") || g.mk[0]; return m ? kUrl(m.t) : "https://kalshi.com/sports/soccer"; }
const isPlayer = (m) => PLAYER_GROUPS.includes(m.group);
const started = (g) => g.live || Date.now() >= new Date(g.start).getTime();
function bestSide(m) {   // the side with the bigger edge after fee
  const y = m.eYes ?? -9, n = m.eNo ?? -9;
  if (y < -1 && n < -1) return null;
  return y >= n ? { side: "YES", e: y, price: m.ask, p: m.p } : { side: "NO", e: n, price: 1 - m.bid, p: 1 - m.p };
}
const games = () => D.games.filter((g) => st.league === "all" || g.league === st.league);
function anchorTag(g) {
  if (started(g)) return `<span class="sc-tag sc-live">LIVE</span>`;
  return g.anchor === "kalshi" ? `<span class="sc-tag sc-kal" title="No sportsbook line matched: model fitted to Kalshi's own prices">Kalshi-fit</span>`
    : g.anchor ? `<span class="sc-tag sc-pin" title="1X2 anchored to ${esc(g.anchor)} no-vig odds">${esc(g.anchor === "consensus" ? "Books" : "Pinnacle")}</span>` : "";
}
const edgeCls = (e) => (e == null ? "dim" : e >= D.minEdge ? "pv-pos" : e <= -0.03 ? "pv-neg" : "dim");
function leagueChips() {
  const L = [...new Set(D.games.map((g) => g.league))];
  return `<div class="sc-chips" role="group" aria-label="League">${["all", ...L].map((l) => `<button class="sc-chip" data-league="${l}" aria-pressed="${st.league === l}">${l === "all" ? "All leagues" : esc(D.leagues[l] || l)}</button>`).join("")}</div>`;
}
const banner = () => `<div class="panel" style="padding:10px 14px;font-size:13px;border-left:4px solid #7c3aed">🧪 <b>Paper test.</b> Edges come from a model that prices every prop from the same match. Nothing is a tip until the <a href="#record">Record</a> shows it wins over enough bets.</div>`;

/* ---------- Analyst: the simulated record of each rule + today's card from the rule that did best */
const STRAT_RULE = {
  value: (x) => x.e != null && x.e >= 0.03,
  strong: (x) => x.e != null && x.p >= 0.6 && x.e >= -0.035 && x.price <= 0.9,
  fair: (x) => x.e != null && x.e >= -0.035,
  all: (x) => x.e != null,
};
function spark(eq) {
  if (!eq || eq.length < 2) return "";
  const W = 220, H = 44, ys = eq.map((e) => e[1]), lo = Math.min(0, ...ys), hi = Math.max(0, ...ys), r = hi - lo || 1;
  const X = (i) => (i / (eq.length - 1)) * W, Y = (v) => H - ((v - lo) / r) * H;
  const pts = eq.map((e, i) => `${X(i).toFixed(1)},${Y(e[1]).toFixed(1)}`).join(" ");
  const up = ys[ys.length - 1] >= 0;
  return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Running profit"><line x1="0" x2="${W}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--line)" stroke-dasharray="3 3"/><polyline fill="none" stroke="${up ? "var(--up)" : "var(--down)"}" stroke-width="2" points="${pts}"/></svg>`;
}
function bestRule() {   // the rule with the best ROI over at least 30 simulated bets; "strong" until then
  if (!BT) return "strong";
  const c = Object.entries(BT.strategies).filter(([, v]) => v.all.n >= 30).sort((a, b) => b[1].all.roi - a[1].all.roi);
  return c.length && c[0][1].all.roi > 0 ? c[0][0] : "strong";
}
/* ---------- Corners: the one rule that won in the Oct–Dec study (overs, +4¢ edge, 50–95¢) */
function cornerPicks() {
  const out = [];
  games().filter((g) => !started(g)).forEach((g) => g.mk.forEach((m) => {
    if (m.kind === "corners" && !m.side && m.p != null && m.eYes != null && m.eYes >= 0.04 && m.ask >= 0.5 && m.ask <= 0.95) out.push({ g, m });
  }));
  return out.sort((a, b) => b.m.eYes - a.m.eYes);
}
function cornersAll() {   // every upcoming match with a Kalshi corners market: the model's view of each line
  const G = games().filter((g) => !started(g) && g.mk.some((m) => m.kind === "corners" && !m.side)).sort((a, b) => a.start.localeCompare(b.start));
  if (!G.length) return "";
  const line = (m) => { const pick = m.eYes != null && m.eYes >= 0.04 && m.ask >= 0.5 && m.ask <= 0.95;
    return `<span style="white-space:nowrap">${esc(m.label.replace(" corners", ""))} ${kLink(m, cents(m.ask))} <span class="dim">${m.p != null ? pct(m.p) : "–"}</span>${pick ? " ✅" : ""}</span>`; };
  return `<section class="panel"><div class="panel-h"><h2>Every match with corners on Kalshi</h2><span class="sub">${G.length} matches · Kalshi opens corners only for the Premier League, La Liga and the Champions League, about 2–3 days before kickoff, so later matches appear as they open · each line: price, then our % (✅ = pick)</span></div>
    <div class="panel-b">${G.map((g) => `<div data-gid="${esc(g.id)}" style="cursor:pointer;border-bottom:1px solid var(--line-soft);padding:5px 0">
      <div style="font-size:13.5px"><b>${esc(g.home)} vs ${esc(g.away)}</b> <span class="dim">· ${esc(D.leagues[g.league] || g.league)} · ${tShort(g.start)}${g.clam ? ` · expected ${(g.clam[0] + g.clam[1]).toFixed(1)} corners` : " · no corner history yet"}</span></div>
      <div style="font-size:12.5px;display:flex;flex-wrap:wrap;gap:2px 12px">${g.mk.filter((m) => m.kind === "corners" && !m.side).sort((a, b) => a.line - b.line).map(line).join("")}</div></div>`).join("")}</div></section>`;
}
function cornerBooksPanel() {   // sportsbook corners: every league, not only the three Kalshi lists
  const X = (D.cornerBooks || []).filter((x) => new Date(x.start).getTime() > Date.now());
  if (!X.length) return "";
  const bn = (k) => (D.bookNames && D.bookNames[k]) || k;
  const evTxt = (e) => (e == null ? "–" : (e >= 0 ? "+" : "") + (e * 100).toFixed(1) + "%");
  const P = X.filter((x) => x.pick).sort((a, b) => b.pick.ev - a.pick.ev);
  const A = (D.record && D.record.cornerBooks) || { n: 0 };
  const rec = A.n ? `${A.won}/${A.n} won · <span class="${A.pnl >= 0 ? "pos" : "neg"}">${(A.roi >= 0 ? "+" : "") + (A.roi * 100).toFixed(1)}%</span>` : "no settled bets yet";
  const meta = (x) => `${esc(x.home)} vs ${esc(x.away)} · ${esc(D.leagues[x.league] || x.league)} · ${tShort(x.start)}${x.clam ? ` · expected ${(x.clam[0] + x.clam[1]).toFixed(1)} corners` : " · no corner history yet"}`;
  return `<section class="panel" style="border-left:4px solid #0ea5e9"><div class="panel-h"><h2>🏦 Corners at the sportsbooks</h2><span class="sub">Every league (Kalshi only has 3) · best over price among DraftKings, FanDuel, BetMGM, BetRivers, Bovada, Fanatics, Caesars, Pinnacle, Paddy Power, ESPN Bet · pick = our corner model sees +${Math.round((D.cbMinEv || 0.05) * 100)}% EV at odds 1.05–2.00 · 📝 paper test ($1 per bet): ${rec}</span></div>
    <div class="panel-b">${P.length ? P.map((x) => `<div style="border-bottom:1px solid var(--line-soft);padding:4px 0">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;font-size:13.5px;padding:3px 0"><span><span class="dim" style="font-size:11px;font-weight:700">CORNERS</span> <b>Over ${x.pick.line}</b> <span class="dim">ours ${pct(x.pick.p)}${x.pick.pin != null ? ` · Pinnacle ${pct(x.pick.pin)}` : ""}</span></span>
      <span style="white-space:nowrap"><b>${x.pick.price.toFixed(2)}</b> <span class="dim">${esc(bn(x.pick.book))}</span> <span class="pv-pos" style="font-size:12px;font-weight:700">${evTxt(x.pick.ev)}</span></span></div>
      <div class="dim" style="font-size:12px">${meta(x)}</div></div>`).join("")
      : `<div class="empty">No sportsbook corners line clears +${Math.round((D.cbMinEv || 0.05) * 100)}% right now.</div>`}
      <p class="dim" style="font-size:12px;margin-top:6px">The rule was proven on Kalshi prices; sportsbooks keep a bigger margin, so this runs as a paper test first. Books are read about a day before kickoff and again in the last 3 h.</p>
      <details style="margin-top:6px"><summary style="cursor:pointer;font-size:13px">All ${X.length} matches with sportsbook corners</summary>
      ${X.map((x) => `<div style="border-bottom:1px solid var(--line-soft);padding:5px 0"><div style="font-size:13px">${meta(x)}</div>
        <div style="font-size:12.5px;display:flex;flex-wrap:wrap;gap:2px 12px">${x.lines.map((l) => `<span style="white-space:nowrap">${l.line} <b>${l.price.toFixed(2)}</b> <span class="dim">${l.p != null ? pct(l.p) : "–"}</span>${l.pick ? " ✅" : ""}</span>`).join("")}</div></div>`).join("")}
      </details></div></section>`;
}
function cornersPanel() {
  const P = cornerPicks(), A = (D.record && D.record.corners) || { n: 0 };
  const rec = A.n ? `${A.won}/${A.n} won · <span class="${A.pnl >= 0 ? "pos" : "neg"}">${(A.roi >= 0 ? "+" : "") + (A.roi * 100).toFixed(1)}%</span>` : "no settled picks yet";
  return `<section class="panel" style="border-left:4px solid var(--up)"><div class="panel-h"><h2>🚩 Corners picks</h2><span class="sub">Match corners over where our corner model beats Kalshi by +4¢ (price 50–95¢) · study Oct–Dec: 42 bets, 88% won, +35% · live record: ${rec}</span></div>
    <div class="panel-b">${P.length ? P.slice(0, 12).map(({ g, m }) => `<div data-gid="${esc(g.id)}" style="cursor:pointer;border-bottom:1px solid var(--line-soft);padding:4px 0">
      <div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;font-size:13.5px;padding:3px 0"><span><span class="dim" style="font-size:11px;font-weight:700">CORNERS</span> <b>${esc(m.label)}</b> <span class="dim">${pct(m.p)}</span></span>
      <span style="white-space:nowrap">${kLink(m, cents(m.ask))} <span class="pv-pos" style="font-size:12px;font-weight:700">${sgn(m.eYes)}</span></span></div>
      <div class="dim" style="font-size:12px">${esc(g.home)} vs ${esc(g.away)} · ${esc(D.leagues[g.league] || g.league)} · ${tShort(g.start)}${g.clam ? ` · expected corners ${g.clam[0].toFixed(1)}–${g.clam[1].toFixed(1)}` : ""}</div></div>`).join("")
      : `<div class="empty">No corners over clears +4¢ right now (Kalshi lists corners for the Premier League, La Liga and the Champions League).</div>`}
      <p class="dim" style="font-size:12px;margin-top:6px">Small sample: the study had 42 bets, so the live record decides whether this keeps going. Only the over is bet: unders lost in the study.</p></div></section>
    ${cornerBooksPanel()}
    ${cornersAll()}`;
}
function viewAnalyst(app) {
  if (!BT || !BT.matches) { app.innerHTML = `<div class="view"><div class="panel"><div class="empty">The simulation is being built (it adds matches on every update). Check back in an hour.</div></div></div>`; return; }
  const rule = bestRule(), S = BT.strategies, R = S[rule];
  const winning = Object.values(S).some((v) => v.all.n >= 30 && v.all.roi > 0);
  const today = [];
  games().filter((g) => !started(g) && g.lam).forEach((g) => gamePicks(g).forEach((x) => { if (STRAT_RULE[rule](x)) today.push({ g, ...x }); }));
  today.sort((a, b) => b.e - a.e || b.p - a.p);
  const roiTxt = (a) => (a.roi == null ? "–" : (a.roi >= 0 ? "+" : "") + (a.roi * 100).toFixed(1) + "%");
  const row = (k, v) => `<tr style="cursor:default${k === rule ? ";background:var(--panel-2)" : ""}"><td class="l">${k === rule ? "🧠 " : ""}${esc(v.name)}</td><td>${v.all.n}</td><td>${v.all.n ? pct(v.all.won / v.all.n) : "–"}</td>
    <td class="${(v.all.pnl ?? 0) >= 0 ? "pos" : "neg"}"><b>${v.all.n ? (v.all.pnl >= 0 ? "+" : "") + v.all.pnl.toFixed(2) : "–"}</b></td><td class="${(v.all.roi ?? 0) >= 0 ? "pos" : "neg"}">${v.all.n ? roiTxt(v.all) : "–"}</td><td>${spark(v.equity)}</td></tr>`;
  const sub = (a) => (a && a.n ? `${a.won}/${a.n} · <span class="${a.pnl >= 0 ? "pos" : "neg"}">${roiTxt(a)}</span>` : "–");
  app.innerHTML = `<div class="view">${cornersPanel()}
    ${winning ? "" : `<div class="panel" style="padding:10px 14px;font-size:13px;border-left:4px solid #d97706">ℹ️ <b>Result, goals and both-teams-to-score: info only.</b> Every rule loses in the ${BT.days}-day simulation (${esc(R.name)}: ${R.all.won}/${R.all.n} won, ${roiTxt(R.all)}): Kalshi prices these markets fairly. The calls below are the model's opinion, not bets. They become picks again on their own if a rule turns positive.</div>`}
    <section class="panel"><div class="panel-h"><h2>${winning ? "🧠 The Analyst's picks today" : "🧠 Model calls today (info only)"}</h2><span class="sub">Rule: <b>${esc(R.name)}</b> — the rule with the best simulated ROI (30+ bets), "Strong" until there is enough data</span></div>
      <div class="panel-b">${today.length ? today.slice(0, 12).map((x) => `<div data-gid="${esc(x.g.id)}" style="cursor:pointer;border-bottom:1px solid var(--line-soft);padding:4px 0">${pickLine(x)}<div class="dim" style="font-size:12px">${esc(x.g.home)} vs ${esc(x.g.away)} · ${esc(D.leagues[x.g.league] || x.g.league)} · ${tShort(x.g.start)}</div></div>`).join("")
        : `<div class="empty">No pick passes the Analyst's rule right now.</div>`}</div></section>
    <section class="panel"><div class="panel-h"><h2>Simulation: last ${BT.days} days</h2><span class="sub">${BT.matches} matches (${new Date(BT.first).toLocaleDateString("en-US", { month: "short", day: "numeric" })} – ${new Date(BT.last).toLocaleDateString("en-US", { month: "short", day: "numeric" })}) · Kalshi prices 1 h before kickoff, 1 contract per bet, fee included, graded by Kalshi · no look-ahead</span></div>
      <div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Rule</th><th>Bets</th><th>Won</th><th>P/L ($)</th><th>ROI</th><th>Running P/L</th></tr></thead><tbody>${Object.entries(S).map(([k, v]) => row(k, v)).join("")}</tbody></table></div>
      <p class="dim" style="font-size:12.5px;margin-top:6px">P/L is in dollars for 1 contract (pays $1) per bet. Under ~200 bets, a few lucky or unlucky results swing the ROI a lot: treat it as a direction, not a promise.</p></div></section>
    <section class="panel"><div class="panel-h"><h2>${esc(R.name)}: by market</h2></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Split</th><th>Won / bets · ROI</th></tr></thead><tbody>
      ${["ML", "Total", "BTTS"].map((t) => `<tr style="cursor:default"><td class="l">${t}</td><td>${sub(R.byType[t])}</td></tr>`).join("")}
      <tr style="cursor:default"><td class="l">Anchored to Pinnacle</td><td>${sub(R.pinnacle)}</td></tr><tr style="cursor:default"><td class="l">Kalshi-fit only</td><td>${sub(R.kalshiOnly)}</td></tr>
      ${Object.entries(R.byLeague).map(([lg, a]) => `<tr style="cursor:default"><td class="l">${esc(D.leagues[lg] || lg)}</td><td>${sub(a)}</td></tr>`).join("")}</tbody></table></div></div></section>
    <section class="panel"><div class="panel-h"><h2>Is the model honest?</h2><span class="sub">When the model said X%, how often did the call win (all calls)</span></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Model said</th><th>Calls</th><th>Avg said</th><th>Won</th></tr></thead><tbody>
      ${BT.calibration.filter((b) => b.n).map((b) => `<tr style="cursor:default"><td class="l">${Math.round(b.lo * 100)}–${Math.min(100, Math.round(b.hi * 100))}%</td><td>${b.n}</td><td>${pct(b.avgP)}</td><td><b>${pct(b.rate)}</b></td></tr>`).join("")}</tbody></table></div></div></section>
    <section class="panel"><div class="panel-h"><h2>Simulated picks (${esc(R.name)})</h2></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl sc-t" style="min-width:0;width:100%"><thead><tr><th class="l">Pick</th><th>Paid</th><th>Ours</th><th>Result</th></tr></thead><tbody>
      ${BT.list.filter((x) => STRAT_RULE[rule](x)).slice(0, 80).map((x) => `<tr style="cursor:default"><td class="l"><span class="dim" style="font-size:11px;font-weight:700">${x.type}</span> <b>${esc(x.text)}</b><br><span class="dim">${esc(x.game)} · ${esc(D.leagues[x.league] || x.league)} · ${tShort(x.ko)}</span></td><td>${cents(x.price)}</td><td>${pct(x.p)}</td><td>${x.won ? "✅" : "❌"} <span class="${x.pnl >= 0 ? "pos" : "neg"}">${sgn(x.pnl)}</span></td></tr>`).join("")}
      </tbody></table></div></div></section></div>`;
}

/* ---------- Picks: the model's call per match (ML, total, BTTS) + whether Kalshi's price is worth it */
function sidePick(m, yes) {   // take YES or NO of a Kalshi market
  if (!m || m.p == null) return null;
  const p = yes ? m.p : 1 - m.p, price = yes ? m.ask : m.bid != null ? 1 - m.bid : null;
  if (price == null || price <= 0 || price >= 1) return { p, price: null, e: null };
  return { p, price, e: p - price - kfee(price) };
}
function verdict(e) {
  if (e == null) return ["–", "dim", ""];
  if (e >= D.minEdge) return ["✅ Value", "pv-pos", "cheaper than our %"];
  if (e >= -0.035) return ["👍 Fair price", "", "fair price: only the fee and spread against you, no edge"];
  return ["❌ Overpriced", "pv-neg", "Kalshi charges more than it is worth"];
}
function gamePicks(g) {
  const out = [], R = Object.fromEntries(g.mk.filter((m) => m.group === "Result" && m.kind === "win").map((m) => [m.side, m]));
  // ML: the most likely result
  const res = ["H", "T", "A"].filter((s) => R[s] && R[s].p != null).sort((a, b) => R[b].p - R[a].p);
  if (res.length) {
    const s = res[0], m = R[s], sp = sidePick(m, true);
    out.push({ type: "ML", text: s === "T" ? "Draw" : `${s === "H" ? g.home : g.away} to win`, m, ...sp });
  }
  // Total goals: the 2.5 line (closest line to 2.5 when missing)
  const tots = g.mk.filter((m) => m.group === "Goals" && m.kind === "total" && m.p != null).sort((a, b) => Math.abs(a.line - 2.5) - Math.abs(b.line - 2.5));
  if (tots.length) {
    const m = tots[0], over = m.p >= 0.5, sp = sidePick(m, over);
    out.push({ type: "Total", text: `${over ? "Over" : "Under"} ${m.line} goals`, m, ...sp });
  }
  const bt = g.mk.find((m) => m.group === "Goals" && m.kind === "btts" && m.p != null);
  if (bt) { const yes = bt.p >= 0.5, sp = sidePick(bt, yes); out.push({ type: "BTTS", text: `Both teams score: ${yes ? "YES" : "NO"}`, m: bt, ...sp }); }
  return out;
}
function pickLine(x, compact) {
  const [v, cls, why] = verdict(x.e);
  return `<div style="display:flex;justify-content:space-between;gap:8px;align-items:baseline;font-size:13.5px;padding:3px 0">
    <span><span class="dim" style="font-size:11px;font-weight:700;letter-spacing:.4px">${x.type}</span> <b>${esc(x.text)}</b> <span class="dim">${pct(x.p)}${x.p < 0.5 ? " (lean)" : ""}</span></span>
    <span style="white-space:nowrap">${x.price != null ? kLink(x.m, cents(x.price)) : "–"} <span class="${cls}" title="${esc(why)}" style="font-size:12px;font-weight:700">${compact ? v.split(" ")[0] : v}</span></span></div>`;
}
function viewPicks(app) {
  const G = games().filter((g) => !started(g) && g.lam);
  const all = [];
  G.forEach((g) => gamePicks(g).forEach((x) => all.push({ g, ...x })));
  const strong = all.filter((x) => x.e != null && x.e >= -0.035 && x.p >= 0.6 && x.price <= 0.9).sort((a, b) => (b.e >= D.minEdge) - (a.e >= D.minEdge) || b.p - a.p).slice(0, 15);
  const bs = BT && BT.strategies && BT.strategies.strong && BT.strategies.strong.all;
  const info = BT && BT.strategies && !Object.values(BT.strategies).some((v) => v.all.n >= 30 && v.all.roi > 0)
    ? `<div class="panel" style="padding:10px 14px;font-size:13px;border-left:4px solid #d97706">ℹ️ <b>Info only.</b> In the ${BT.days}-day simulation these calls lose${bs && bs.n ? ` (Strong: ${bs.won}/${bs.n} won, ${(bs.roi * 100).toFixed(1)}%)` : ""}. The bettable picks are the 🚩 corners in the <a href="#analyst">Analyst</a>.</div>` : "";
  app.innerHTML = `<div class="view">${leagueChips()}${info}
    <section class="panel"><div class="panel-h"><h2>⭐ Strongest picks today</h2><span class="sub">The model's most likely calls (60%+) where Kalshi's price is fair or better · ✅ Value = cheaper than our % · 👍 = fair price, no edge</span></div>
      <div class="panel-b">${strong.length ? strong.map((x) => `<div data-gid="${esc(x.g.id)}" style="cursor:pointer;border-bottom:1px solid var(--line-soft);padding:4px 0">${pickLine(x)}<div class="dim" style="font-size:12px">${esc(x.g.home)} vs ${esc(x.g.away)} · ${esc(D.leagues[x.g.league] || x.g.league)} · ${tShort(x.g.start)}</div></div>`).join("")
        : `<div class="empty">No call above 60% at a fair price right now.</div>`}</div></section>
    <section class="panel"><div class="panel-h"><h2>Every match</h2><span class="sub">Our call for the result, goals and both-teams-to-score · tap for every market</span></div>
      <div class="panel-b"><div class="sc-cards">${G.map((g) => `<div class="panel sc-card" data-gid="${esc(g.id)}" style="padding:10px 12px;margin:0">
        <div style="font-weight:700">${esc(g.home)} vs ${esc(g.away)}</div><div class="dim" style="font-size:12px;margin-bottom:4px">${esc(D.leagues[g.league] || g.league)} · ${tShort(g.start)} · xG ${g.lam[0].toFixed(1)}–${g.lam[1].toFixed(1)} ${anchorTag(g)}</div>
        ${gamePicks(g).map((x) => pickLine(x, true)).join("")}</div>`).join("") || `<div class="empty">No matches before kickoff.</div>`}</div></div></section>
    <p class="dim" style="font-size:12px">A pick is what the model thinks is most likely; it is worth betting only when the price is ✅ or 👍. Kalshi's prices for these markets are usually fair, so most picks are 👍: likely, but with no edge. Paper test: see Record.</p></div>`;
}

/* ---------- Value */
function allEdges() {
  const out = [];
  games().forEach((g) => {
    if (started(g)) return;
    g.mk.forEach((m) => {
      const b = bestSide(m);
      if (!b || b.e < st.minEdge || b.price < 0.05 || b.price > 0.95) return;
      if (m.ask - m.bid > D.maxSpread) return;
      if (st.scope === "game" && isPlayer(m)) return;
      if (st.scope === "player" && !isPlayer(m)) return;
      out.push({ g, m, ...b });
    });
  });
  return out.sort((a, b) => b.e - a.e);
}
function viewValue(app) {
  const E = allEdges();
  const rows = E.slice(0, 80).map(({ g, m, side, e, price, p }) => `<tr data-gid="${esc(g.id)}">
      <td class="l"><b>${esc(m.label)}</b> <span class="${side === "YES" ? "sc-yes" : "sc-no"}">${side}</span><br><span class="dim">${esc(g.home)} vs ${esc(g.away)} · ${esc(D.leagues[g.league] || g.league)} · ${tShort(g.start)}</span></td>
      <td>${kLink(m, cents(price) + " ↗")}</td><td><b>${pct(p)}</b></td><td class="pv-pos"><b>${sgn(e)}</b></td><td class="dim">${fmtVol(m.vol)}</td><td>${anchorTag(g)}</td></tr>`).join("");
  app.innerHTML = `<div class="view">${banner()}${leagueChips()}
    <div class="sc-chips" role="group" aria-label="Type">${[["all", "All props"], ["game", "Game props"], ["player", "Player props"]].map(([k, t]) => `<button class="sc-chip" data-scope="${k}" aria-pressed="${st.scope === k}">${t}</button>`).join("")}
      ${[0.03, 0.05, 0.08].map((x) => `<button class="sc-chip" data-min="${x}" aria-pressed="${st.minEdge === x}">+${Math.round(x * 100)}¢ or more</button>`).join("")}</div>
    <section class="panel"><div class="panel-h"><h2>Best value before kickoff</h2><span class="sub">${E.length} props where our probability beats the Kalshi price after the fee · tap a row for the whole match</span></div>
      <div class="panel-b">${E.length ? `<div class="tbl-wrap"><table class="tbl sc-t" style="min-width:0;width:100%"><thead><tr><th class="l">Prop</th><th>Pay</th><th>Ours</th><th>Edge</th><th>Vol</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : `<div class="empty">No prop clears +${Math.round(st.minEdge * 100)}¢ right now. Kalshi's soccer prices are usually close to fair; edges show up when a side market lags the 1X2 or the totals.</div>`}</div></section>
    ${st.scope !== "game" ? bookValue() : ""}</div>`;
}
function bookValue() {
  const B = [];
  games().forEach((g) => { if (!started(g)) (g.bookProps || []).forEach((b) => { if (b.ev >= D.bookMinEv && (b.no ?? b.nb) >= 2 && !b.out && (b.stat === "g" || (b.no ?? 0) >= 3 || (b.pm != null && b.pm * b.price - 1 >= D.bookMinEv))) B.push({ g, b }); }); });
  B.sort((x, y) => y.b.ev - x.b.ev);
  const any = games().some((g) => (g.bookProps || []).length);
  return `<section class="panel"><div class="panel-h"><h2>🏦 Player props at the sportsbooks</h2><span class="sub">Best price vs the no-vig consensus of the OTHER books (2+ needed) · EV per $1 · prices 30%+ above the rest are left out as suspect · paper-tracked in Record</span></div>
    <div class="panel-b">${B.length ? `<div class="tbl-wrap"><table class="tbl sc-t" style="min-width:0;width:100%"><thead><tr><th class="l">Prop</th><th>Best price</th><th>Fair</th><th>📊 Model</th><th>EV</th><th>Kalshi</th></tr></thead><tbody>
      ${B.slice(0, 60).map(({ g, b }) => `<tr data-gid="${esc(g.id)}"><td class="l"><b>${esc(bpLabel(b))}</b><br><span class="dim">${esc(g.home)} vs ${esc(g.away)} · ${tShort(g.start)} · ${b.nb} books</span></td>
        <td><b>${dec(b.price)}</b> <span class="dim">${amer(b.price)}</span><br><span class="dim">${esc(bkName(b.book))}</span></td><td>${pct(b.p)}</td><td class="dim">${pct(b.pm)}</td><td class="pv-pos"><b>+${(b.ev * 100).toFixed(1)}%</b></td><td class="dim">${b.kask != null ? cents(b.kask) : "–"}</td></tr>`).join("")}
      </tbody></table></div>` : `<div class="empty">${any ? `No sportsbook price beats the consensus by ${Math.round(D.bookMinEv * 100)}%+ right now.` : "Sportsbook player props are bought ~24 h and ~2 h before each match (The Odds API); none saved for the open matches yet."}</div>`}</div></section>`;
}

/* ---------- Games */
function oneX2(g) {
  const r = Object.fromEntries(g.mk.filter((m) => m.group === "Result" && m.kind === "win").map((m) => [m.side, m]));
  const cell = (s, name) => { const m = r[s]; return `<div><span class="dim">${esc(name)}</span><b>${m ? cents(m.ask) : "–"}</b><span class="dim">ours ${m ? pct(m.p) : "–"}</span></div>`; };
  return `<div class="sc-x">${cell("H", g.home)}${cell("T", "Draw")}${cell("A", g.away)}</div>`;
}
function topEdges(g, n) {
  if (started(g)) return [];
  return g.mk.map((m) => ({ m, ...(bestSide(m) || { e: -9 }) })).filter((x) => x.e >= D.minEdge && x.m.ask - x.m.bid <= D.maxSpread && x.price >= 0.05 && x.price <= 0.95).sort((a, b) => b.e - a.e).slice(0, n);
}
function viewGames(app) {
  const G = games();
  app.innerHTML = `<div class="view">${leagueChips()}${G.length ? `<div class="sc-cards">${G.map((g) => {
    const top = topEdges(g, 3), np = g.mk.filter(isPlayer).length;
    return `<section class="panel sc-card" data-gid="${esc(g.id)}"><div class="panel-h"><h2 style="font-size:16px">${esc(g.home)} vs ${esc(g.away)}</h2><span class="sub">${esc(D.leagues[g.league] || g.league)} · ${tShort(g.start)}${g.startSrc === "approx" ? " (approx)" : ""} ${anchorTag(g)}</span></div>
      <div class="panel-b">${oneX2(g)}
        <div style="font-size:12.5px" class="dim">${g.lam ? `Expected goals <b>${g.lam[0].toFixed(2)}</b> – <b>${g.lam[1].toFixed(2)}</b> · ` : ""}${g.mk.length - np} game props · ${np} player props</div>
        ${!started(g) && g.lam ? `<div style="margin-top:6px">${gamePicks(g).map((x) => pickLine(x, true)).join("")}</div>` : ""}
        ${top.length ? `<div style="margin-top:8px;font-size:13px;display:grid;gap:3px">${top.map((x) => `<div>💡 ${esc(x.m.label)} <span class="${x.side === "YES" ? "sc-yes" : "sc-no"}">${x.side}</span> ${cents(x.price)} · <span class="pv-pos"><b>${sgn(x.e)}</b></span></div>`).join("")}</div>` : ""}</div></section>`;
  }).join("")}</div>` : `<div class="panel"><div class="empty">No soccer markets open on Kalshi for this league.</div></div>`}</div>`;
}
function mkRow(m, g) {
  const b = started(g) ? null : bestSide(m), [w, c] = b && b.side === "NO" && b.e >= D.minEdge ? ["Cheap on NO", "sp-up"] : price3(started(g) ? null : m.eYes);
  const name = m.kind === "total" && m.line != null && /^Over/.test(m.label) ? `${Math.ceil(m.line)} or more goals` : m.label;
  return `<div class="sp-r"><span>${esc(name)}</span><b>${whole(m.p)}</b><span>${kLink(m, cents(m.ask))}${started(g) || m.p == null ? "" : ` <em class="${c}">${m.odd ? "Not sure" : w}</em>`}</span></div>`;
}
function boardTable(list, g) {
  return `<div class="sp-rows"><div class="sp-r h"><span>Bet</span><span>Chance</span><span>Kalshi</span></div>${list.map((m) => mkRow(m, g)).join("")}</div>`;
}
function openGame(gid) {
  const g = D.games.find((x) => x.id === gid);
  if (!g) return;
  openGid = gid;
  const by = {};
  g.mk.forEach((m) => (by[m.group] = by[m.group] || []).push(m));
  const order = [...GAME_GROUPS, ...PLAYER_GROUPS].filter((k) => by[k]);
  const sortM = (a, b) => (a.player || "").localeCompare(b.player || "") || (a.kind > b.kind ? 1 : a.kind < b.kind ? -1 : 0) || (a.side || "").localeCompare(b.side || "") || (a.line ?? 0) - (b.line ?? 0) || (a.n ?? 0) - (b.n ?? 0);
  const sh = $("#sheet"), openSet = new Set(sh.dataset.gid === gid ? [...sh.querySelectorAll("details[open]")].map((x) => x.dataset.k) : []); sh.dataset.gid = gid;   // a price refresh keeps what the user opened
  sh.innerHTML = `<div class="sheet-h"><div><h2 id="sheet-title">${esc(g.home)} vs ${esc(g.away)}</h2>
      <div class="facts"><span>${esc(D.leagues[g.league] || g.league)}</span><span>${tShort(g.start)}${g.startSrc === "approx" ? " (approx)" : ""}</span>${g.lam ? `<span>We expect ${g.lam[0].toFixed(1)} – ${g.lam[1].toFixed(1)} goals</span>` : ""}<span>${anchorTag(g)}</span><span><a href="${esc(gameUrl(g))}" target="_blank" rel="noopener">Kalshi ↗</a></span></div></div>
      <button class="close" type="button" aria-label="Close">×</button></div>
    ${started(g) ? `<div class="panel" style="padding:10px 14px;font-size:13px">⏱️ Match in progress: Kalshi prices are live, and our chance is from before the match. Do not compare them.</div>` : ""}
    ${order.map((k, i) => `<details class="sp-d" ${i < 2 || openSet.has(k) ? "open" : ""} data-k="${esc(k)}"><summary>${esc(TYPES[k] || k)} <small>${by[k].length}</small></summary>${boardTable(by[k].slice().sort(sortM), g)}</details>`).join("")}
    ${(g.bookProps || []).length ? `<div class="sc-grp">🏦 Sportsbooks · player props (${tShort(g.booksAt)})</div><div class="tbl-wrap"><table class="tbl sc-t" style="min-width:0;width:100%"><thead><tr><th class="l">Prop</th><th>Best</th><th>Fair</th><th>EV</th><th>Kalshi</th></tr></thead><tbody>
      ${g.bookProps.slice().sort((a, b) => a.player.localeCompare(b.player) || a.stat.localeCompare(b.stat) || a.n - b.n).map((b) => `<tr style="cursor:default"><td class="l">${esc(bpLabel(b))} <span class="dim">· ${b.nb} books</span></td><td>${dec(b.price)} <span class="dim">${esc(bkName(b.book))}</span></td><td><b>${pct(b.p)}</b></td><td class="${b.out ? "dim" : b.ev >= D.bookMinEv ? "pv-pos" : b.ev <= -0.05 ? "pv-neg" : "dim"}">${b.out ? `<span title="Price 30%+ above the other books: probably different rules or a stale line">⚠️</span> ` : ""}${(b.ev >= 0 ? "+" : "") + (b.ev * 100).toFixed(1)}%</td><td class="dim">${b.kask != null ? cents(b.kask) : "–"}</td></tr>`).join("")}
      </tbody></table></div>` : ""}
    ${g.lineup ? `<p style="font-size:12.5px;margin-top:10px">✅ Line-ups are out: player props use who starts and who is on the bench.</p>` : ""}${g.shareSum ? `<p class="dim" style="font-size:12px;margin-top:10px">Listed scorers' implied share of the goals: ${Math.round(g.shareSum * 100)}%${g.shareSum > 0.97 ? " (over 97%: the goalscorer prices are rich, we scale them down)" : ""}.</p>` : ""}`;
  $("#modal").hidden = false; document.body.style.overflow = "hidden"; sh.scrollTop = 0;
  $(".close", sh).addEventListener("click", closeModal);
}
function closeModal() { $("#modal").hidden = true; document.body.style.overflow = ""; openGid = null; }

/* ---------- Players */
function viewPlayers(app) {
  const q = st.q.trim().toLowerCase();
  const by = new Map();
  games().forEach((g) => g.mk.filter(isPlayer).forEach((m) => {
    if (q && !m.player.toLowerCase().includes(q) && !g.home.toLowerCase().includes(q) && !g.away.toLowerCase().includes(q)) return;
    const k = g.id + "|" + m.player;
    if (!by.has(k)) by.set(k, { g, name: m.player, mk: [] });
    by.get(k).mk.push(m);
  }));
  const P = [...by.values()].map((x) => ({ ...x, best: Math.max(...x.mk.map((m) => (started(x.g) ? -9 : (bestSide(m) || { e: -9 }).e))) })).sort((a, b) => b.best - a.best || a.name.localeCompare(b.name)).slice(0, 120);
  const cell = (x, f) => { const m = x.mk.find(f); return m ? `${kLink(m, cents(m.ask))} <span class="dim">· ${pct(m.p)}</span>` : "–"; };
  const info = (x) => {
    const I = (x.g.players || {})[x.name];
    if (!I) return `<span class="dim">no ESPN history matched</span>`;
    const r = I.per90 || {}, st = I.status === "start" ? `<span class="sc-tag sc-pin">✅ Starting</span> ` : I.status === "bench" ? `<span class="sc-tag sc-live">🪑 Bench</span> ` : "";
    const stat = I.pos === "G" ? `${r.sv ?? "–"} saves/90` : `${r.sh ?? "–"} sh · ${r.sot ?? "–"} SOT · ${r.g ?? "–"} G · ${r.a ?? "–"} A per 90`;
    return `${st}<span class="dim">${esc(I.pos)} · ${I.starts}/${I.apps} starts · ${stat}</span>`;
  };
  app.innerHTML = `<div class="view">${leagueChips()}
    <div class="filters"><label class="fld">Search<input type="search" id="q" value="${esc(st.q)}" placeholder="Player or team…"></label></div>
    <section class="panel"><div class="panel-h"><h2>Player props</h2><span class="sub">Kalshi price · our % — goals from the match model and the goalscorer market; shots, shots on target, assists and saves from each player's ESPN history × the match</span></div>
    <div class="panel-b">${P.length ? `<div class="tbl-wrap"><table class="tbl sc-t" style="min-width:0;width:100%"><thead><tr><th class="l">Player</th><th>Anytime</th><th>2+ goals</th><th>First goal</th><th>Other</th><th>🏦 Books</th><th>Best edge</th></tr></thead><tbody>
      ${P.map((x) => { const other = x.mk.filter((m) => m.group === "Player other"); return `<tr data-gid="${esc(x.g.id)}"><td class="l"><b>${esc(x.name)}</b><br><span class="dim">${esc(x.g.home)} vs ${esc(x.g.away)} · ${tShort(x.g.start)}</span><br>${info(x)}</td>
        <td>${cell(x, (m) => m.kind === "pgoal" && m.n === 1)}</td><td>${cell(x, (m) => m.kind === "pgoal" && m.n === 2)}</td><td>${cell(x, (m) => m.kind === "pfirst")}</td>
        <td style="white-space:normal;font-size:12px">${other.slice(0, 5).map((m) => `${m.n}+ ${esc(m.stat)} ${kLink(m, cents(m.ask))}${m.p != null ? ` <span class="dim">· ${pct(m.p)}</span>` : ""}`).join("<br>") || "–"}</td>
        <td style="white-space:normal;font-size:12px">${(x.g.bookProps || []).filter((b) => b.player === x.name || b.player.toLowerCase() === x.name.toLowerCase()).slice(0, 4).map((b) => `${b.stat === "first" ? "1st goal" : b.n + "+ " + esc(STAT_N[b.stat])} <b>${dec(b.price)}</b> <span class="dim">${esc(bkName(b.book))} · ${pct(b.p)}</span>`).join("<br>") || "–"}</td>
        <td class="${edgeCls(x.best > -1 ? x.best : null)}">${x.best > -1 ? sgn(x.best) : "–"}</td></tr>`; }).join("")}
      </tbody></table></div>` : `<div class="empty">No player props open yet. Kalshi usually lists goalscorers about a day before kickoff.</div>`}</div></section></div>`;
  const inp = $("#q");
  inp.addEventListener("input", () => { st.q = inp.value; const pos = inp.selectionStart; viewPlayers(app); const n = $("#q"); n.focus(); n.setSelectionRange(pos, pos); });
}

/* ---------- Record */
function aggRow(name, a) {
  if (!a || !a.n) return `<tr style="cursor:default"><td class="l">${esc(name)}</td><td colspan="5" class="dim">no settled bets yet</td></tr>`;
  return `<tr style="cursor:default"><td class="l">${esc(name)}</td><td>${a.n}</td><td>${a.won} <span class="dim">(${pct(a.won / a.n)} · we said ${pct(a.avgP)})</span></td>
    <td class="${a.pnl >= 0 ? "pos" : "neg"}"><b>${a.pnl >= 0 ? "+" : ""}${a.pnl.toFixed(2)}</b></td><td class="${(a.roi ?? 0) >= 0 ? "pos" : "neg"}">${a.roi == null ? "–" : (a.roi >= 0 ? "+" : "") + (a.roi * 100).toFixed(1) + "%"}</td>
    <td class="${(a.clv ?? 0) >= 0 ? "pos" : "neg"}">${a.clv == null ? "–" : sgn(a.clv)} <span class="dim">${a.clvN ? `${a.beatClose}/${a.clvN}` : ""}</span></td></tr>`;
}
function viewRecord(app) {
  const R = D.record;
  const head = `<thead><tr><th class="l">Group</th><th>Bets</th><th>Won</th><th>P/L ($1)</th><th>ROI</th><th>CLV</th></tr></thead>`;
  app.innerHTML = `<div class="view">${banner()}
    <section class="panel"><div class="panel-h"><h2>Paper record</h2><span class="sub">Every prop that cleared +${Math.round(D.minEdge * 100)}¢ before kickoff, bought at the ask once (1 contract = $1 payout) · ${R.open} still open</span></div>
      <div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%">${head}<tbody>${aggRow("All picks", R.all)}${aggRow("Anchored to Pinnacle / books", R.pinnacle)}${aggRow("Kalshi-fit only", R.kalshiOnly)}${aggRow("🏦 Sportsbook player props ($1 per bet)", R.books)}${aggRow("🚩 Corners overs (+4¢)", R.corners)}${aggRow("🏦 Corners at the sportsbooks ($1 per bet)", R.cornerBooks)}</tbody></table></div>
      <p class="dim" style="font-size:12.5px;margin-top:8px">CLV = how the price moved from our entry to the last price before kickoff (positive = the market came our way; the best early sign of a real edge, long before the win rate means anything).</p></div></section>
    <section class="panel"><div class="panel-h"><h2>By market</h2></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%">${head}<tbody>${Object.entries(R.byGroup).map(([k, a]) => aggRow(k, a)).join("") || aggRow("–", null)}</tbody></table></div></div></section>
    <section class="panel"><div class="panel-h"><h2>By league</h2></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%">${head}<tbody>${Object.entries(R.byLeague).map(([k, a]) => aggRow(D.leagues[k] || k, a)).join("") || aggRow("–", null)}</tbody></table></div></div></section>
    <section class="panel"><div class="panel-h"><h2>Settled picks</h2></div><div class="panel-b">${R.list.length ? `<div class="tbl-wrap"><table class="tbl sc-t" style="min-width:0;width:100%"><thead><tr><th class="l">Pick</th><th>Paid</th><th>Ours</th><th>Close</th><th>Result</th></tr></thead><tbody>
      ${R.list.map((x) => `<tr style="cursor:default"><td class="l"><b>${esc(x.label)}</b> <span class="${x.side === "YES" ? "sc-yes" : "sc-no"}">${x.side}</span><br><span class="dim">${esc(x.game)} · ${tShort(x.start)}</span></td><td>${x.kind === "book" ? dec(x.price) : cents(x.price)}</td><td>${pct(x.p)}</td><td class="dim">${x.kind === "book" ? (x.actual ?? "–") : cents(x.close)}</td><td>${x.won ? "✅" : "❌"} <span class="${x.pnl >= 0 ? "pos" : "neg"}">${x.kind === "book" ? (x.pnl >= 0 ? "+$" : "−$") + Math.abs(x.pnl).toFixed(2) : sgn(x.pnl)}</span></td></tr>`).join("")}
      </tbody></table></div>` : `<div class="empty">No settled picks yet. Results arrive when Kalshi settles each market.</div>`}</div></section></div>`;
}

/* ---------- Methodology */
function viewMethod(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>How it works</h2></div><div class="panel-b method" style="font-size:13.5px;line-height:1.55;display:grid;gap:8px">
    <p><b>Markets.</b> Every soccer market Kalshi lists for the Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Champions League, Europa League, MLS and Liga MX: result, totals, team totals, handicaps, both teams to score, first team to score, 1st/2nd half, correct score, corners, and player props (goals, first goalscorer, shots, shots on target, assists, score-or-assist, keeper saves).</p>
    <p><b>One model per match.</b> Each team gets an expected-goals number. We fit the two numbers so the model matches the best prices we have: <b>Pinnacle's no-vig 1X2</b> (the sharpest book, from the sportsbook log) when the match is there, otherwise Kalshi's own 1X2, plus Kalshi's totals, team totals and both-teams-to-score. Goals follow a Poisson model with a small Dixon–Coles correction for 0-0 / 1-0 / 1-1. The first half gets 45% of the goals, the second 55%.</p>
    <p><b>Game props.</b> Every other game market (handicaps, correct score, halves, first team to score…) is priced from that same score table. An edge means Kalshi's price for that market does not agree with the rest of the match.</p>
    <p><b>Player props.</b> Each anytime-goalscorer price tells us the player's share of the match goals. All listed shares together may not pass 97% (the rest are own goals and players not listed); if they do, the market is rich and we scale everyone down. From the share we price anytime, 2+ goals and first goalscorer. </p>
    <p><b>Shots, shots on target, assists, goal-or-assist, saves.</b> From each player's ESPN match history (last ~75 days, all 9 leagues): his rate per 90 minutes, pulled toward the average of his position for small samples (3 matches' weight), × his expected minutes (his recent starts, or the confirmed line-up about an hour before kickoff: starter, or ~15 min off the bench) × the match (our expected goals for his team; for keepers, the opponent's). Shots use a negative binomial (they come in bunches), the rest Poisson. These rows carry 📊.</p>
    <p><b>🚩 Corners.</b> Each team's corners won and conceded in its ESPN matches (pulled toward the league average with 5 matches' weight); expected corners = home won × away conceded and away won × home conceded, over the league average. Total corners use a normal curve with variance 1.3 × the mean. A pick is the over only, +4¢ after the fee, price 50–95¢ (study Oct–Dec on 13,000 settled Kalshi soccer markets: the only rule that won in both halves; result, goals and both-teams-to-score lost at every price). Team corners are shown with the Kalshi price only.</p>
    <p><b>🏦 Sportsbooks.</b> About 24 h and 2 h before each match we save the player props of the sportsbooks that list them (The Odds API; the first run checks 20 US and UK/EU books and keeps the 10 with soccer props). Each book's margin is removed (Over/Under as a pair; goalscorer lists through the match goal model; Over-only lines such as shots lose an assumed 12% margin) and the median of the books is the fair %. A book's best price is judged against the <i>other</i> books only (2+ needed); on shots / shots on target / assists, where few books quote, a paper bet also needs our ESPN player model (📊) to see value at that price; a price 30%+ above the others is marked ⚠️ and never bet (different rules or a stale line, not value). When a book lists the same prop as Kalshi, that consensus replaces our model (🏦). The best book price that beats the consensus by ${Math.round(D.bookMinEv * 100)}%+ is a paper bet ($1) graded with ESPN's box score; a player who does not play voids it.</p>
    <p><b>Edge.</b> Our probability minus the price you pay, minus Kalshi's fee (7% × p × (1−p)). YES pays the ask; NO pays 1 − bid. Picks need +${Math.round(D.minEdge * 100)}¢, a spread of ${Math.round(D.maxSpread * 100)}¢ or less, a price between 5¢ and 95¢, and the model within ${Math.round(D.maxGap * 100)} points of the market (a bigger gap is almost always bad data, marked ⚠️). Once a match starts, prices are live and no edge is shown.</p>
    <p><b>Honest limits.</b> No line-ups, injuries, weather or player stats yet; the model can only be as good as the prices it is fitted to. "Kalshi-fit" matches have no sportsbook anchor and are weaker. The Record tab and CLV decide whether any of this is worth money.</p>
  </div></section></div>`;
}

/* ---------- Simple screens (Jan 2): plain words first; the old technical screens stay under "More" */
const MORE = [["analyst", "🚩 Corners and rule tests", "Every corners line, the sportsbooks, and how each rule did in the simulation."], ["picks", "⭐ Most likely results", "The model's surest calls for winner, goals and both teams to score."],
  ["value", "💡 Price differences", "Every market where our chance is above Kalshi's price."], ["games", "📋 All matches, full detail", "Prices, our % and expected goals."],
  ["players", "👟 Players, full table", "Shots, assists, saves and sportsbook prices."], ["record", "🧾 Full record", "Every number of the test, by market and by league."], ["method", "📖 How the model works", "The full method."]];
const whole = (x) => (x == null ? "–" : x > 0 && x < 0.01 ? "<1%" : Math.round(x * 100) + "%");
const usd = (x) => (x < 0 ? "−$" : "+$") + Math.abs(x).toFixed(Math.abs(x) >= 100 ? 0 : 2);
const pays = (p) => "$" + (5 / (p + 0.07 * p * (1 - p))).toFixed(2);
const hour = (iso) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
function dayOf(iso) {
  const d = new Date(iso), k = (x) => x.toDateString(), t = new Date(), n = new Date(Date.now() + 864e5);
  return k(d) === k(t) ? "Today" : k(d) === k(n) ? "Tomorrow" : d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
}
function price3(e) {   // the price in one word
  if (e == null) return ["No price", "sp-g"];
  return e >= D.minEdge ? ["Cheap", "sp-up"] : e >= -0.035 ? ["Fair", "sp-g"] : ["Expensive", "sp-dn"];
}
const say = (x) => x.type === "Total" ? (x.text.startsWith("Over") ? `${Math.ceil(x.m.line)} or more goals` : `${Math.floor(x.m.line)} goals or fewer`)
  : x.type === "BTTS" ? (x.text.endsWith("YES") ? "Both teams score" : "One team does not score") : x.text === "Draw" ? "It ends in a draw" : x.text.replace(/ to win$/, " wins");
function plain(x) {   // a settled bet in words
  const i = x.label.indexOf(": "), who = i > 0 ? x.label.slice(0, i) : "", what = i > 0 ? x.label.slice(i + 2) : x.label, no = x.side === "NO";
  if (who && what === "first goalscorer") return `${who} ${no ? "does not score" : "scores"} the first goal`;
  if (who && /^\d\+ goals$/.test(what)) return what === "1+ goals" ? `${who} ${no ? "does not score" : "scores"}` : `${who} ${no ? "does not score" : "scores"} ${what}`;
  if (who) return no ? `${who}: NOT ${what}` : `${who}: ${what}`;
  return no ? `NOT: ${what}` : what;
}
function total() {   // all Kalshi test bets together (corners are kept apart in the data)
  const R = D.record, A = [R.all, R.corners].filter((a) => a && a.n), cost = A.reduce((s, a) => s + (a.roi ? a.pnl / a.roi : a.n * a.avgPrice), 0);
  const n = A.reduce((s, a) => s + a.n, 0), won = A.reduce((s, a) => s + a.won, 0), pnl = A.reduce((s, a) => s + a.pnl, 0);
  return { n, won, roi: cost ? pnl / cost : 0 };
}
function starTotal() {   // ⭐ bets, past test + new record
  const R = D.record.noStar || {}, A = [R.test, R.live].filter((a) => a && a.n), n = A.reduce((s, a) => s + a.n, 0);
  return n ? { n, won: A.reduce((s, a) => s + a.won, 0), roi: A.reduce((s, a) => s + a.roi * a.n, 0) / n } : { n: 0 };
}
function statusCard() {
  const T = total(), S = starTotal(), good = T.roi > 0.02, even = Math.abs(T.roi) <= 0.02;
  if (!T.n) return `<section class="panel sp-st"><b class="sp-big">⏳ No results yet</b></section>`;
  return `<section class="panel sp-st ${good ? "up" : even ? "" : "dn"}"><b class="sp-big">${good ? "🟢 Winning so far" : even ? "🟡 About even so far" : "🔴 Losing so far"}</b>
    <div class="sp-3"><div><b>${whole(T.won / T.n)}</b><small>Bets won<br>${T.won} of ${T.n}</small></div><div><b class="${T.roi >= 0 ? "pos" : "neg"}">${T.roi >= 0 ? "+" : "−"}${Math.abs(T.roi * 100).toFixed(1)}%</b><small>Return on<br>the money bet</small></div><div><b class="${(S.roi || 0) >= 0 ? "pos" : "neg"}">${S.n ? `${S.won} of ${S.n}` : "–"}</b><small>⭐ Best type<br>${S.n ? `${S.roi >= 0 ? "+" : "−"}${Math.abs(S.roi * 100).toFixed(0)}%` : ""}</small></div></div>
    <p>${good ? "All of these are test bets without money. Start small." : `<b>All the bets together lose money.</b> ${S.n && S.roi > 0 ? "Only the ⭐ type is winning. Use the rest" : "Do not bet here yet. Use it"} to read the matches: who should win, and how many goals to expect.`}</p>
    <a class="sp-l" href="#results">See results by type of bet ›</a></section>`;
}
const starCut = 0.02;   // more than 2¢ above the price of the pick: too late
function starPicks() {
  return ((D.record.noStar || {}).open || []).filter((x) => new Date(x.start).getTime() > Date.now()).sort((a, b) => a.start.localeCompare(b.start)).map((x) => {
    const g = D.games.find((y) => y.mk.some((m) => m.t === x.t)), m = g && g.mk.find((y) => y.t === x.t), now = m && m.bid != null ? Math.round((1 - m.bid) * 100) / 100 : x.price;
    return { x, g, now, late: now > x.price + starCut + 1e-9 || now > 0.95 };
  });
}
function starSection() {
  const R = D.record.noStar; if (!R) return "";
  const P = starPicks(), L = R.live, T = R.test;
  return `<h2 class="sp-h">⭐ Players who will NOT do it<small>${starTotal().roi > 0 ? "The only type of bet winning here: you" : "Losing now, do not bet it. You"} buy <b>NO</b>. Past test: ${T.won} of ${T.n}, +${Math.round(T.roi * 100)}%. ${L.n ? `New record since Jan 2: ${L.won} of ${L.n}, ${L.roi >= 0 ? "+" : "−"}${Math.abs(Math.round(L.roi * 100))}%.` : "New record starts Jan 2."}</small></h2>
    ${P.length ? P.map(({ x, g, now, late }) => `<article class="panel sp-m" ${g ? `data-gid="${esc(g.id)}"` : ""}><div class="sp-mt"><span>${esc(D.leagues[x.league] || x.league)}</span><span>${dayOf(x.start)} ${hour(x.start)}</span></div>
      <h3>${esc(plain(x))}</h3><p class="sp-sub">${esc(x.game)}</p>
      <div class="sp-3"><div><b>${whole(x.p)}</b><small>Our chance</small></div><div><b>${cents(now)}</b><small>Price of NO now</small></div><div><b>${cents(Math.min(0.95, x.price + starCut))}</b><small>Max to pay</small></div></div>
      ${late ? `<p class="sp-sub"><b>The price went up. Skip it unless it comes back down.</b></p>` : `<p class="sp-sub">In Kalshi choose <b>NO</b>. $5 pays ${pays(now)}.</p>`}<a class="sp-cta" href="${esc(kUrl(x.t))}" target="_blank" rel="noopener">Open in Kalshi</a></article>`).join("")
      : `<div class="panel"><div class="empty">No ⭐ bet right now. Kalshi opens the player bets about a day before each match, so look again on match day.</div></div>`}
    <p class="sp-note">Start small: one miss takes away the profit of about 6 wins, and ${T.n} bets can still be luck.</p>`;
}
function matchCard(g, day) {
  const r = Object.fromEntries(g.mk.filter((m) => m.group === "Result" && m.kind === "win").map((m) => [m.side, m])), P = ["H", "T", "A"].map((s) => (r[s] && r[s].p) || 0), live = started(g);
  const sum = P.reduce((a, b) => a + b, 0), rows = live ? [] : gamePicks(g);
  return `<article class="panel sp-m" data-gid="${esc(g.id)}"><div class="sp-mt"><span>${esc(D.leagues[g.league] || g.league)}</span><span>${live ? `<b class="neg">Playing now</b>` : (day === true ? dayOf(g.start) + " " : "") + hour(g.start)}</span></div>
    <h3>${esc(g.home)} <i>vs</i> ${esc(g.away)}</h3>
    ${sum > 0.5 ? `<div class="sp-bar" aria-hidden="true">${P.map((p, i) => `<i class="b${i}" style="flex:${Math.max(p, 0.02)}"></i>`).join("")}</div>
    <div class="sp-bl"><span><b>${whole(P[0])}</b> ${esc(g.home)}</span><span><b>${whole(P[1])}</b> Draw</span><span><b>${whole(P[2])}</b> ${esc(g.away)}</span></div>` : ""}
    ${rows.length ? `<div class="sp-rows"><div class="sp-r h"><span>Most likely</span><span>Chance</span><span>Kalshi</span></div>${rows.map((x) => { const [w, c] = price3(x.e); return `<div class="sp-r"><span>${esc(say(x))}</span><b>${whole(x.p)}</b><span>${x.price != null ? kLink(x.m, cents(x.price)) : "–"} <em class="${c}">${w}</em></span></div>`; }).join("")}</div>` : ""}
    <div class="sp-more">Tap for every bet of this match ›</div></article>`;
}
const words = () => `<p class="sp-note"><b>Cheap</b> = Kalshi costs less than our chance. <b>Fair</b> = about right. <b>Expensive</b> = skip it. Cheap does not mean it will win${total().roi < 0 ? ": so far these bets lose money" : ""}.</p>`;
function viewToday(app) {
  const best = new Map(), K = D.record.corners || { n: 0 };
  cornerPicks().forEach((x) => { const o = best.get(x.g.id); if (!o) best.set(x.g.id, { ...x, more: 0 }); else o.more++; });
  const C = [...best.values()].sort((a, b) => a.g.start.localeCompare(b.g.start)), N = D.games.filter((g) => !started(g) && g.lam).sort((a, b) => a.start.localeCompare(b.start)).slice(0, 5);
  app.innerHTML = `<div class="view">${statusCard()}${starSection()}
    <h2 class="sp-h">🚩 Corners<small>${K.n && Math.abs(K.roi) > 0.02 ? (K.roi > 0 ? "Winning" : "Losing") : "About even"} so far: ${K.n ? `${K.won} of ${K.n}, ${K.roi >= 0 ? "+" : "−"}${Math.abs(K.roi * 100).toFixed(1)}%` : "no results yet"}. Test only, no real money.</small></h2>
    ${C.length ? C.map(({ g, m, more }) => `<article class="panel sp-m" data-gid="${esc(g.id)}"><div class="sp-mt"><span>${esc(D.leagues[g.league] || g.league)}</span><span>${dayOf(g.start)} ${hour(g.start)}</span></div>
      <h3>${m.line != null ? Math.ceil(m.line) : parseInt(m.label, 10)} or more corners</h3><p class="sp-sub">${esc(g.home)} vs ${esc(g.away)}, both teams together${g.clam ? ` · we expect about ${Math.round(g.clam[0] + g.clam[1])}` : ""}</p>
      <div class="sp-3"><div><b>${whole(m.p)}</b><small>Our chance</small></div><div><b>${cents(m.ask)}</b><small>Price now</small></div><div><b>${pays(m.ask)}</b><small>$5 pays</small></div></div>
      <a class="sp-cta" href="${esc(kUrl(m.t))}" target="_blank" rel="noopener">See it in Kalshi</a>${more ? `<p class="sp-sub">${more} more corners line${more > 1 ? "s" : ""} of this match also pass${more > 1 ? "" : "es"}. Tap to see.</p>` : ""}</article>`).join("")
      : `<div class="panel"><div class="empty">No corners bet right now. Kalshi opens corners 2 or 3 days before Premier League, La Liga and Champions League matches.</div></div>`}
    <h2 class="sp-h">⚽ Next matches<small>What should happen, and if Kalshi's price is good.</small></h2>${words()}
    <div class="sp-g">${N.map((g) => matchCard(g, true)).join("")}</div><a class="sp-l" href="#matches">See all matches ›</a></div>`;
}
function viewMatches(app) {
  const G = games().slice().sort((a, b) => a.start.localeCompare(b.start)), cut = Date.now() + 3 * 864e5, near = G.filter((g) => new Date(g.start).getTime() < cut), late = G.filter((g) => new Date(g.start).getTime() >= cut);
  const days = (L) => [...new Set(L.map((g) => dayOf(g.start)))].map((d) => `<h2 class="sp-h">${d}</h2><div class="sp-g">${L.filter((g) => dayOf(g.start) === d).map(matchCard).join("")}</div>`).join("");
  app.innerHTML = `<div class="view">${leagueChips()}${words()}${G.length ? days(near) || `<div class="panel"><div class="empty">No matches in the next 3 days.</div></div>` : `<div class="panel"><div class="empty">No matches open on Kalshi for this league.</div></div>`}
    ${late.length ? (st.late ? days(late) : `<button class="sp-cta" type="button" data-late="1">Show ${late.length} later matches</button>`) : ""}</div>`;
}
function viewScorers(app) {
  const q = st.q.trim().toLowerCase(), cards = [];
  games().slice().sort((a, b) => a.start.localeCompare(b.start)).forEach((g) => {
    const t = `${g.home} ${g.away}`.toLowerCase().includes(q);
    const L = g.mk.filter((m) => m.kind === "pgoal" && m.n === 1 && m.p != null && (!q || t || m.player.toLowerCase().includes(q))).sort((a, b) => b.p - a.p);
    if (!L.length) return;
    const row = (m) => { const s = (((g.players || {})[m.player]) || {}).status, [w, c] = price3(started(g) ? null : m.eYes); return `<div class="sp-r"><span>${esc(m.player)}${s === "start" ? ` <em class="sp-up">Starting</em>` : s === "bench" ? ` <em class="sp-g">Bench</em>` : ""}</span><b>${whole(m.p)}</b><span>${kLink(m, cents(m.ask))}${started(g) ? "" : ` <em class="${c}">${w}</em>`}</span></div>`; };
    cards.push(`<article class="panel sp-m" data-gid="${esc(g.id)}"><div class="sp-mt"><span>${esc(D.leagues[g.league] || g.league)}</span><span>${started(g) ? `<b class="neg">Playing now</b>` : `${dayOf(g.start)} ${hour(g.start)}`}</span></div><h3>${esc(g.home)} <i>vs</i> ${esc(g.away)}</h3>
      <div class="sp-rows"><div class="sp-r h"><span>Scores a goal</span><span>Chance</span><span>${started(g) ? "Kalshi, live" : "Kalshi"}</span></div>${L.slice(0, 8).map(row).join("")}</div>
      <div class="sp-more">${L.length > 8 ? `${L.length - 8} more players. ` : ""}Tap for shots, assists and more ›</div></article>`);
  });
  app.innerHTML = `<div class="view">${leagueChips()}<div class="filters"><label class="fld">Find a player or team<input type="search" id="q" value="${esc(st.q)}" placeholder="Name…"></label></div>${words()}
    ${cards.length ? `<div class="sp-g">${cards.slice(0, 30).join("")}</div>` : `<div class="panel"><div class="empty">${q ? "Nobody found with that name." : "No players yet. Kalshi opens them about a day before each match."}</div></div>`}</div>`;
  const inp = $("#q");
  inp.addEventListener("input", () => { st.q = inp.value; const pos = inp.selectionStart; viewScorers(app); const n = $("#q"); n.focus(); n.setSelectionRange(pos, pos); });
}
const TYPES = { "Player goals": "Player goals", "Player other": "Assists, shots and saves", Corners: "Corners in the match", Goals: "Goals in the match", "Team goals": "Goals of one team", Result: "Who wins", Handicap: "Win by 2 or more", "1st half": "First half", "2nd half": "Second half", "Correct score": "Exact score", "First team to score": "First team to score", "Team shots": "Team shots",
  Sportsbook: "Player bets at the sportsbooks", "Corners (books)": "Corners at the sportsbooks" };
function viewResults(app) {
  const R = D.record, E = Object.entries(R.byGroup).filter(([, a]) => a.n), book = (k) => k === "Sportsbook" || k === "Corners (books)";
  const row = ([k, a]) => { const few = a.n < 30, c = few ? "sp-g" : a.roi > 0.02 ? "sp-up" : a.roi < -0.02 ? "sp-dn" : "sp-g", w = few ? "Few bets" : a.roi > 0.02 ? "Winning" : a.roi < -0.02 ? "Losing" : "Even";
    return `<div class="sp-t"><span><b>${esc(TYPES[k] || k)}</b><small>Won ${a.won} of ${a.n} (${whole(a.won / a.n)})</small></span><em class="${c}">${w}</em><span class="v"><b class="${a.roi >= 0 ? "pos" : "neg"}">${a.roi >= 0 ? "+" : "−"}${Math.abs(a.roi * 100).toFixed(Math.abs(a.roi) < 0.1 ? 1 : 0)}%</b><small>$5 each: ${usd(a.roi * a.n * 5)}</small></span></div>`; };
  const sort = (L) => L.sort((a, b) => (a[1].n < 30) - (b[1].n < 30) || b[1].roi - a[1].roi);
  const win5 = (x) => (x.won ? (x.kind === "book" || x.kind === "cbook" ? x.pnl * 5 : (5 * x.pnl) / (1 - x.pnl)) : -5);
  app.innerHTML = `<div class="view">${statusCard()}
    ${R.noStar && R.noStar.test.n ? `<section class="panel"><div class="panel-h"><h2>⭐ Players who will NOT do it</h2><span class="sub">Buying NO at 80–95¢, when our chance is 5 points or more above the price</span></div><div class="panel-b">${[["Past test", R.noStar.test], ["New, since Jan 2", R.noStar.live]].filter(([, a]) => a && a.n).map(row).join("")}</div></section>` : ""}
    <section class="panel"><div class="panel-h"><h2>Results by type of bet</h2><span class="sub">Bets on Kalshi. "Few bets" = under 30, too early to know.</span></div><div class="panel-b">${sort(E.filter(([k]) => !book(k))).map(row).join("")}</div></section>
    ${E.some(([k]) => book(k)) ? `<section class="panel"><div class="panel-h"><h2>At the sportsbooks</h2><span class="sub">DraftKings, FanDuel and others, not Kalshi. Kept apart.</span></div><div class="panel-b">${sort(E.filter(([k]) => book(k))).map(row).join("")}</div></section>` : ""}
    <section class="panel"><div class="panel-h"><h2>Last results</h2><span class="sub">What $5 on each one would have made</span></div><div class="panel-b">${R.list.slice(0, 40).map((x) => `<div class="sp-t"><span><b>${x.won ? "✅" : "❌"} ${esc(plain(x))}</b><small>${esc(x.game)} · ${new Date(x.start).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · paid ${x.kind === "book" || x.kind === "cbook" ? dec(x.price) : cents(x.price)}</small></span><span class="v"><b class="${x.won ? "pos" : "neg"}">${usd(win5(x))}</b></span></div>`).join("") || `<div class="empty">No results yet.</div>`}</div></section></div>`;
}
function viewMore(app) {
  app.innerHTML = `<div class="view"><h2 class="sp-h">More detail<small>The technical screens, for when you want every number.</small></h2><section class="panel"><div class="panel-b">${MORE.map(([h, t, d]) => `<a class="sp-t" href="#${h}"><span><b>${t}</b><small>${d}</small></span><span class="v">›</span></a>`).join("")}</div></section></div>`;
}

/* ---------- live prices (every minute, through the Cloudflare proxy; the model stays from the last build) */
function reprice(m) {
  if (m.p == null) return;
  m.odd = m.ask != null && m.bid != null && Math.abs(m.p - (m.ask + m.bid) / 2) > D.maxGap;
  m.eYes = !m.odd && m.ask > 0 && m.ask < 1 ? Math.round((m.p - m.ask - kfee(m.ask)) * 1e4) / 1e4 : null;
  m.eNo = !m.odd && m.bid > 0 && m.bid < 1 ? Math.round((m.bid - m.p - kfee(1 - m.bid)) * 1e4) / 1e4 : null;
}
async function refreshLive() {
  if (!D || document.hidden) return;
  const byT = new Map();
  D.games.filter((g) => !started(g)).sort((a, b) => new Date(a.start) - new Date(b.start))
    .forEach((g) => g.mk.forEach((m) => { if (byT.size < MAX_LIVE) byT.set(m.t, m); }));
  const T = [...byT.keys()];
  let n = 0;
  for (let i = 0; i < T.length; i += 150) {
    try {
      const r = await fetch(`${PROXY}/kalshi/markets?limit=1000&tickers=${T.slice(i, i + 150).join(",")}`);
      if (!r.ok) continue;
      ((await r.json()).markets || []).forEach((k) => {
        const m = byT.get(k.ticker); if (!m) return;
        const ask = parseFloat(k.yes_ask_dollars), bid = parseFloat(k.yes_bid_dollars);
        if (k.status !== "active" && k.status !== "open") { m.eYes = m.eNo = null; return; }
        m.ask = ask > 0 ? ask : null; m.bid = bid > 0 ? bid : null; m.vol = parseFloat(k.volume_fp) || m.vol;
        reprice(m); n++;
      });
    } catch (e) { /* offline: keep the build prices */ }
  }
  if (!n) return;
  liveAt = Date.now();
  const typing = document.activeElement && document.activeElement.id === "q";
  if (!typing) route();
  if (openGid && !$("#modal").hidden) { const y = $("#sheet").scrollTop; openGame(openGid); $("#sheet").scrollTop = y; }
  stampLive();
}
function stampLive() {
  const el = $("#live-lbl"); if (!el) return;
  el.textContent = liveAt ? `Live prices ${Math.max(0, Math.round((Date.now() - liveAt) / 1000))}s ago` : "";
}

/* ---------- routing / boot */
function route() {
  let v = (location.hash || "#today").slice(1); if (!VIEWS.includes(v)) v = "today";
  const old = MORE.some(([h]) => h === v);
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + (old ? "more" : v) ? "page" : "false"));
  ({ today: viewToday, matches: viewMatches, scorers: viewScorers, results: viewResults, more: viewMore, analyst: viewAnalyst, picks: viewPicks, value: viewValue, games: viewGames, players: viewPlayers, record: viewRecord, method: viewMethod })[v]($("#app"));
  if (old) $("#app .view").insertAdjacentHTML("afterbegin", `<a class="sp-l" href="#more">‹ Back to More</a>`);
}
document.addEventListener("click", (e) => {
  if (e.target.closest("a")) return;
  if (e.target.closest("[data-late]")) { st.late = true; route(); return; }
  const c = e.target.closest(".sc-chip");
  if (c) {
    if (c.dataset.league) st.league = c.dataset.league;
    if (c.dataset.scope) st.scope = c.dataset.scope;
    if (c.dataset.min) st.minEdge = +c.dataset.min;
    route(); return;
  }
  const el = e.target.closest("[data-gid]");
  if (el && !el.closest("#sheet")) { openGame(el.dataset.gid); return; }
  if (e.target.id === "modal") closeModal();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
const CODE_V = ((document.currentScript && document.currentScript.src) || "").split("?v=")[1] || "";
async function checkCodeVersion() {
  if (!CODE_V) return;
  try { const html = await (await fetch(location.pathname + "?cv=" + Date.now(), { cache: "no-store" })).text(); const v = (html.match(/soccer\.js\?v=([A-Za-z0-9]+)/) || [])[1]; if (v && v !== CODE_V) location.reload(); } catch (e) { /* offline */ }
}
async function boot() {
  try { const t = localStorage.getItem("es-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) { /* private mode */ }
  loadBT().then(() => { if (D && location.hash === "#analyst") route(); });
  try { await load(); } catch (e) { $("#app").innerHTML = `<div class="panel"><div class="empty">No soccer data yet: it is created on the next update.</div></div>`; return; }
  const stamp = () => `<span><span class="live-dot" aria-hidden="true"></span>Updated <b>${new Date(D.generatedAt).toLocaleTimeString("en-US", { timeStyle: "short" })}</b> · <span id="live-lbl"></span></span>`;
  $("#meta").innerHTML = `<button class="theme-btn" id="refresh-btn" type="button">Refresh</button><span id="stamp">${stamp()}</span><button class="theme-btn" id="theme-btn" type="button">Theme</button>`;
  $("#theme-btn").addEventListener("click", () => { const r = document.documentElement; const cur = r.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); r.dataset.theme = cur === "dark" ? "light" : "dark"; try { localStorage.setItem("es-theme", r.dataset.theme); } catch (e) { /* private mode */ } });
  $("#refresh-btn").addEventListener("click", async () => { checkCodeVersion(); try { await load(); $("#stamp").innerHTML = stamp(); route(); } catch (e) { /* keep old data */ } refreshLive(); });
  window.addEventListener("hashchange", () => { closeModal(); route(); window.scrollTo(0, 0); });
  route();
  refreshLive();
  liveTimer = setInterval(refreshLive, LIVE_EVERY);
  setInterval(stampLive, 5e3);
  // new model build every ~20 min (GitHub Actions, triggered by the Cloudflare cron): reload data + code
  setInterval(async () => { if (document.hidden) return; checkCodeVersion(); try { const old = D.generatedAt; await load(); if (D.generatedAt !== old) { $("#stamp").innerHTML = stamp(); route(); refreshLive(); } } catch (e) { /* keep */ } }, 5 * 60e3);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && (!liveAt || Date.now() - liveAt > LIVE_EVERY)) refreshLive(); });
}
boot();
