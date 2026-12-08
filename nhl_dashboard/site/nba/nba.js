/* NBA Radar: player props (points, rebounds, assists, threes, PRA) vs Kalshi. Own Analyst. */
"use strict";
const DATA_URL = "data/nba.json";
const PROXY = "https://radar-live.kenneth-tp.workers.dev";
const SITE_URL = "https://kennethtp-maker.github.io/Condor_bet3.0/";
const VIEWS = ["analyst", "games", "players", "method"];
const STAT = { pts: "points", reb: "rebounds", ast: "assists", tpm: "threes", pra: "pts+reb+ast" };
const STAT_SHORT = { pts: "PTS", reb: "REB", ast: "AST", tpm: "3PM", pra: "PRA" };
const SERIES = { KXNBAPTS: "pts", KXNBAREB: "reb", KXNBAAST: "ast", KXNBA3PT: "tpm", KXNBAPRA: "pra" };
const MIN_NET = 0.03, MAX_NET = 0.15;
const TAB_INTRO = {
  analyst: "The NBA Analyst picks 1–2 player props per team where our probability beats the Kalshi price by 3+ points after the fee.",
  games: "Every game today and next: the props with the most value, our % vs Kalshi, and how often each player hit that line.",
  players: "Every player this season: averages, minutes and his last 10 games.",
  method: "Where the data comes from, how the probabilities are built and how accurate they have been.",
};

let D = null, PL = {}, MK = new Map();
const st = { stat: "all", q: "", game: null, lines: "useful" };
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pct = (x) => (x == null ? "–" : Math.round(x * 100) + "%");
const cents = (x) => (x == null ? "–" : Math.round(x * 100) + "¢");
const kfee = (p) => Math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100;
const net = (m) => (m.ask && m.ask > 0 && m.ask < 1 ? m.p - m.ask - kfee(m.ask) : null);
const tShort = (iso) => new Date(iso).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
const started = (g) => g && Date.now() >= new Date(g.start).getTime();
const rating = (e) => (e >= 0.06 ? ["Strong", "rt-strong"] : e >= 0.035 ? ["Good", "rt-good"] : ["Moderate", "rt-mod"]);
const frac = ([h, n]) => (n ? `<b>${h}/${n}</b> <span class="dim">(${Math.round((100 * h) / n)}%)</span>` : "–");
const gameOf = (id) => D.games.find((g) => g.id === id);
const isFinal = (g) => g && g.status === "STATUS_FINAL";
const scoreLine = (g) => (g.hs != null && g.as_ != null && started(g) ? `${esc(g.away)} ${g.as_} – ${g.hs} ${esc(g.home)}` : "");
const gameState = (g) => (isFinal(g) ? `<b>Final</b> · ${scoreLine(g)}` : started(g) ? `<span class="kal-live">● live</span>${scoreLine(g) ? " · " + scoreLine(g) : ""}` : tShort(g.start));
// a prop of a started game: the player's stat so far (or final) against the line
function resultCell(m, g) {
  if (m.v == null) return `<span class="dim">${isFinal(g) ? "did not play" : "–"}</span>`;
  if (m.v >= m.line) return `<span class="pos"><b>✓ ${m.v}</b></span>`;
  return isFinal(g) ? `<span class="neg"><b>✗ ${m.v}</b></span>` : `<span class="dim">${m.v} so far</span>`;
}

/* ---------------- analyst: same rules as picks.nba_props */
/* when the market prices nearly every prop of a player far below us, it knows something (injury, role): skip him */
let NEWS = new Set();
function computeNews() {
  const by = new Map();
  D.markets.forEach((m) => { const e = net(m); if (e != null) { const a = by.get(m.pid) || []; a.push(e); by.set(m.pid, a); } });
  NEWS = new Set([...by].filter(([, a]) => a.length >= 3 && a.sort((x, y) => x - y)[Math.floor(a.length / 2)] > 0.1).map(([pid]) => pid));
}
// ESPN injury report: 🚑 Out / Suspended (red), ⚕️ Day-To-Day (questionable)
function injTag(pid, status) {
  const pl = PL[pid] || {}, st = status || (pl.inj && pl.inj.status);
  if (!st) return "";
  const note = (pl.inj && pl.inj.note) || st;
  return ` <span class="pv-tag ${st === "Day-To-Day" ? "" : "ko"}" style="font-size:11px" title="${esc(note)}">${st === "Day-To-Day" ? "⚕️ Questionable" : st === "Suspension" ? "🚫 Suspended" : "🚑 Out"}</span>`;
}
function roleTag(m) {
  if (m.lu === "B") return ' <span class="pv-tag ko" style="font-size:11px" title="ESPN lineup: off the bench today">🪑 Bench</span>';
  if (m.lu === "S" && m.role !== "start") return ' <span class="pv-tag" style="font-size:11px" title="ESPN lineup: starting today">✅ Starter</span>';
  if (m.role === "mixed" && !m.lu) return ` <span class="pv-tag" style="font-size:11px" title="Started ${m.st5} of his last 5 games: he may come off the bench. Left out of the picks until ESPN confirms him as a starter (around tip-off)">🔄 Role?</span>`;
  return "";
}
function eligible(m) {
  const g = gameOf(m.gid), e = net(m);
  return g && !started(g) && e != null && e >= MIN_NET && e <= MAX_NET && (m.gp || 0) >= 8 && !(m.missed > 0) && !NEWS.has(m.pid) && !m.inj && m.lu !== "B" && !(m.role === "mixed" && m.lu !== "S")
    && m.ask >= 0.35 && m.ask <= 0.65 && (m.s === "pts" || m.s === "pra");   // backtest vs real prices: cheap props and reb/ast/3PM lost money
}
function teamPicks(gid, team) {
  const c = D.markets.filter((m) => m.gid === gid && m.team === team && eligible(m))
    .map((m) => ({ m, e: net(m), score: net(m) * 100 + m.p * 8 })).sort((a, b) => b.score - a.score);
  const out = [], used = new Set();
  for (const x of c) { if (used.has(x.m.pid)) continue; out.push(x); used.add(x.m.pid); if (out.length === 2) break; }
  return out;
}
function reasons(m) {
  const p = PL[m.pid] || {};
  const r = [`<b>Value:</b> our ${pct(m.p)} vs ${cents(m.ask)} on Kalshi (${net(m) >= 0 ? "+" : ""}${Math.round(net(m) * 100)} pts after the ${cents(kfee(m.ask))} fee).`];
  if (p.avg) r.push(`Season ${STAT_SHORT[m.s]} ${p.avg[m.s]} per game · expected tonight ${m.mu}.`);
  if (p.l10 && p.l10[m.s]) r.push(`Last 10: ${p.l10[m.s].join(", ")}.`);
  if (p.mpg) r.push(`${p.mpg} minutes per game · ${p.gp} games.`);
  return r;
}
function recBox(m) {
  return `<div class="pick-rec"><div class="dim" style="font-size:11px;text-transform:uppercase;letter-spacing:.05em">${m.line}+ ${STAT[m.s]} in</div>
    <div class="pick-rec-row"><span><span class="dim">Season</span> ${frac(m.season)}</span><span><span class="dim">Last 10</span> ${frac(m.l10)}</span>${m.vs && m.vs[1] ? `<span><span class="dim">vs ${esc(m.opp)}</span> ${frac(m.vs)}</span>` : ""}</div></div>`;
}
function pickCard(x) {
  const m = x.m, [rl, rc] = rating(x.e), g = gameOf(m.gid);
  return `<article class="pickc"><div class="pickc-h"><div style="min-width:0"><div class="nm"><span class="pl-link" data-pid="${esc(m.pid)}">${esc(m.name)}</span>&nbsp; <a style="font-size:13px;font-weight:600" href="${esc(m.url)}" target="_blank" rel="noopener">Kalshi</a></div>
      <div class="dim" style="font-size:12px">${esc(m.team)} ${g && g.home === m.team ? "vs" : "@"} ${esc(m.opp)} · ${g ? tShort(g.start) : ""}</div></div><span class="rt ${rc}">${rl}</span></div>
    <div class="pickc-m"><span class="mk mk-point">${m.line}+ ${STAT[m.s]}</span><span class="pickc-p num">${pct(m.p)}</span><span class="dim num" style="font-size:12px">Kalshi ${cents(m.ask)}</span></div>
    ${(PL[m.pid] || {}).mpg >= 28 ? `<div><span class="pv-tag ok" title="History: ~75% lines hit 85% for starters (28+ min) vs 77% for role players">⭐ Starter: more reliable</span></div>` : ""}
    ${recBox(m)}<ul class="why">${reasons(m).map((t) => `<li>${t}</li>`).join("")}</ul></article>`;
}
function trackPanel() {
  const T = D.picks; if (!T) return "";
  const a = T.all, money = (x) => (x == null ? "–" : (x >= 0 ? "+" : "−") + "$" + Math.abs(x).toFixed(2)), cls = (x) => (x == null ? "" : x >= 0 ? "pos" : "neg");
  const row = (name, r) => `<tr style="cursor:default"><td class="l">${name}</td><td>${r.picks}</td><td>${r.settled}</td><td><b>${pct(r.hit)}</b></td><td>${pct(r.avgProb)}</td><td class="${cls(r.settled ? r.pnl : null)}"><b>${money(r.settled ? r.pnl : null)}</b></td><td class="${cls(r.roi)}">${r.roi == null ? "–" : (r.roi >= 0 ? "+" : "") + Math.round(r.roi * 100) + "%"}</td></tr>`;
  const stt = (r) => (r.status === "open" ? `<span class="dim">pending</span>` : r.status === "void" ? `<span class="dim">void (did not play)</span>` : r.won ? `<span class="pos"><b>✓ won</b></span>` : `<span class="neg"><b>✗ lost</b></span>`);
  return `<section class="panel"><div class="panel-h"><h2>NBA Analyst track record</h2><span class="sub">Every pick saved before tip-off with its price${T.since ? " · since " + new Date(T.since).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : ""} · $1 per pick after Kalshi fees</span></div>
  <div class="panel-b" style="display:grid;gap:12px"><div style="font-size:13px" title="Closing line value: the Kalshi price just before the start minus the price when the pick was made. Beating the close consistently is the pros' main sign of a real edge, long before profits show it."><b>Beat the close:</b> ${a.clvBeat == null ? "measuring (needs started picks)" : `${Math.round(a.clvBeat * 100)}% of ${a.clvN} picks${a.clvAvg != null ? ` · avg ${a.clvAvg >= 0 ? "+" : ""}${Math.round(a.clvAvg * 100)}¢` : ""}`} <span class="dim">· the closing price vs the pick's price</span></div><div class="tbl-wrap"><table class="tbl" style="min-width:560px"><thead><tr><th class="l"></th><th>Picks</th><th>Settled</th><th>Hit</th><th>Expected</th><th>Profit</th><th>Return</th></tr></thead><tbody>
    ${["Strong", "Good", "Moderate"].map((k) => row(`<span class="rt ${rating(k === "Strong" ? 0.07 : k === "Good" ? 0.04 : 0.03)[1]}">${k}</span>`, T.byRating[k])).join("")}
    ${Object.entries(T.byMarket || {}).map(([k, r]) => row(STAT[k] || k, r)).join("")}${row("<b>All</b>", a)}</tbody></table></div>
    ${T.recent.length ? `<details><summary style="cursor:pointer;font-weight:600">Latest picks (${T.recent.length})</summary><div class="tbl-wrap" style="margin-top:8px"><table class="tbl" style="min-width:620px"><thead><tr><th class="l">Game</th><th class="l">Pick</th><th>Ours</th><th>Price</th><th class="l">Result</th><th>Profit</th></tr></thead><tbody>
      ${T.recent.map((r) => `<tr style="cursor:default"><td class="l">${esc(r.game)} · ${new Date(r.start).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</td><td class="l">${esc(r.label)}</td><td>${pct(r.p)}</td><td>${cents(r.ask)}</td><td class="l">${stt(r)}</td><td class="${cls(r.pnl)}">${r.pnl == null ? "–" : money(r.pnl)}</td></tr>`).join("")}</tbody></table></div></details>` : ""}
  </div></section>`;
}
function viewAnalyst(app) {
  const games = D.games.filter((g) => !started(g));
  const all = [];
  const blocks = games.map((g) => {
    // Dec 8: only Strong picks are shown (Strong -1.5% vs Good 34% hit, negative); Good/Moderate are still recorded below
    const a = teamPicks(g.id, g.away).filter((x) => x.e >= 0.06), h = teamPicks(g.id, g.home).filter((x) => x.e >= 0.06);
    all.push(...a, ...h);
    if (!a.length && !h.length) return "";
    return `<section class="panel"><div class="panel-h"><h2>${esc(g.away)} @ ${esc(g.home)}</h2><span class="sub">${tShort(g.start)}</span></div>
      <div class="panel-b"><div class="ana-top">${[...a, ...h].map(pickCard).join("")}</div></div></section>`;
  }).join("");
  const top = all.sort((x, y) => y.score - x.score).slice(0, 5);
  const onIds = new Set(D.games.filter(started).map((g) => g.id));
  const todays = ((D.picks || {}).recent || []).filter((r) => onIds.has(r.gid));
  const mOf = (r) => D.markets.find((m) => m.gid === r.gid && m.pid === r.pid && m.s === r.market && m.line === r.line);
  const todayPanel = todays.length ? `<section class="panel"><div class="panel-h"><h2>Today's picks: how they're going</h2><span class="sub">The Analyst's picks for games that already started · stays until 3 hours after the day's last game</span></div>
    <div class="panel-b"><div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Pick</th><th>Ours</th><th>Price</th><th>Now</th></tr></thead><tbody>
      ${todays.map((r) => { const g = gameOf(r.gid), m = mOf(r); return `<tr style="cursor:default"><td class="l"><b class="pl-link" data-pid="${esc(r.pid)}">${esc(r.label)}</b><br><span class="dim">${g ? gameState(g) : esc(r.game)}</span></td><td>${pct(r.p)}</td><td>${cents(r.ask)}</td><td>${r.status === "settled" ? (r.won ? `<span class="pos"><b>✓ won</b></span>` : `<span class="neg"><b>✗ lost</b></span>`) : m ? resultCell(m, g) : '<span class="dim">–</span>'}</td></tr>`; }).join("")}
    </tbody></table></div></div></section>` : "";
  app.innerHTML = `<div class="view">
    <div class="panel" style="padding:12px 14px;font-size:13px;border-left:4px solid #d9a400"><b>📝 Paper mode (not bets).</b> Since Dec 1 the NBA Analyst only keeps measuring itself: its record was −30% and it beat Kalshi's closing price only 37% of the time, a sign of no real edge. Its picks stay here to keep the record honest, but they are no longer in ⭐ Best Bets. Parlay Radar's Safe NBA legs use a different rule and are not affected. <b>Since Dec 8 only Strong picks are shown</b> (Strong −1.5%; Good hit 34% and lost); the others are still recorded in the track record below.</div>
    <section class="panel"><div class="panel-h"><h2>Top 5 of the day · paper</h2><span class="sub">${games.length} games still to start · Strong only · points and PRA only · net edge 6–15 pts · price 35–65¢ · 8+ games · no recent absences</span></div>
      <div class="panel-b"><div class="ana-top">${top.map(pickCard).join("") || `<div class="empty">No props with enough value right now. Kalshi opens player props on game day.</div>`}</div></div></section>
    ${todayPanel}${blocks}${trackPanel()}</div>`;
}

/* ---------------- games */
function viewGames(app) {
  const stats = ["all", "pts", "reb", "ast", "tpm", "pra"];
  const rank = (g) => (isFinal(g) ? 2 : started(g) ? 0 : 1);   // live first, then upcoming, then finished
  const games = D.games.slice().sort((a, b) => rank(a) - rank(b) || a.start.localeCompare(b.start));
  const card = (g) => {
    const ms = D.markets.filter((m) => m.gid === g.id && (st.stat === "all" || m.s === st.stat));
    // "useful" lines: priced 35-65c (the range the Analyst plays) or lines the model gives 60-85%;
    // long shots (high lines at a few cents) go last: they lost money in the backtest
    const useful = (m) => (m.ask != null && m.ask >= 0.35 && m.ask <= 0.65) || (m.p >= 0.6 && m.p <= 0.85);
    const pool = st.lines === "all" ? ms : ms.filter(useful);
    const rows = pool.map((m) => ({ m, e: net(m) }))
      .sort((a, b) => ((b.e != null && b.e <= MAX_NET ? b.e : -9) - (a.e != null && a.e <= MAX_NET ? a.e : -9)) || b.m.p - a.m.p).slice(0, 12);
    const on = started(g);
    return `<section class="panel"><div class="panel-h"><h2>${esc(g.away)} @ ${esc(g.home)}</h2><span class="sub">${gameState(g)} · ${ms.length} props</span></div>
      <div class="panel-b">${on ? `<div class="dim" style="font-size:12px;margin-bottom:6px">${isFinal(g) ? "Finished" : "In progress"}: prices and edges are from before tip-off. Result = the player's stat ${isFinal(g) ? "in the game" : "so far"}.</div>` : ""}${rows.length ? `<div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Prop</th><th>Ours</th><th>Kalshi</th><th>Edge</th>${on ? "<th>Result</th>" : "<th>L10</th>"}</tr></thead><tbody>
        ${rows.map(({ m, e }) => `<tr style="cursor:default"><td class="l"><b class="pl-link" data-pid="${esc(m.pid)}">${esc(m.name)}</b>${(PL[m.pid] || {}).mpg >= 28 ? ' <span title="Starter (28+ min): data picks more reliable">⭐</span>' : ""}${injTag(m.pid, m.inj)}${roleTag(m)}${m.missed > 0 || NEWS.has(m.pid) ? ` <span title="${m.missed > 0 ? "Missed his team's last games" : "Kalshi prices all his props far below us: probably news (injury, minutes)"}">⚠︎</span>` : ""}<br><span class="dim">${esc(m.team)} · ${m.line}+ ${STAT_SHORT[m.s]}</span></td><td><b>${pct(m.p)}</b></td><td><a href="${esc(m.url)}" target="_blank" rel="noopener">${cents(m.ask)}</a></td>
          ${`<td class="${e == null || e > MAX_NET || NEWS.has(m.pid) || m.missed > 0 ? "dim" : e >= MIN_NET ? "pv-pos" : e <= -0.02 ? "pv-neg" : "dim"}">${e == null ? "–" : (e > 0 ? "+" : "") + Math.round(e * 100)}${e != null && (e > MAX_NET || NEWS.has(m.pid)) ? "?" : ""}</td>`}${on ? `<td>${resultCell(m, g)}</td>` : `<td class="dim">${m.l10[1] ? m.l10[0] + "/" + m.l10[1] : "–"}</td>`}</tr>`).join("")}</tbody></table></div>`
        : `<div class="empty">${on ? "No props were saved before tip-off for this game." : "No Kalshi props for this game yet."}</div>`}</div></section>`;
  };
  const DR = D.model.dataRecord;
  const drPanel = DR ? `<section class="panel"><div class="panel-h"><h2>Data pick record</h2><span class="sub">Last ${DR.days} days, no prices: for each player (20+ min) the line the model gave about 70–80%, replayed with only earlier games</span></div>
    <div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Stat</th><th>Picks</th><th>Model said</th><th>Hit</th></tr></thead><tbody>
    ${Object.entries(DR.byStat).map(([k, v]) => `<tr style="cursor:default"><td class="l">${STAT[k]}</td><td>${v[0]}</td><td>${pct(v[2])}</td><td><b>${pct(v[1])}</b></td></tr>`).join("")}
    </tbody></table></div></div></section>` : "";
  app.innerHTML = `<div class="view"><div class="seg" id="stat-seg" style="flex-wrap:wrap">${stats.map((s) => `<button type="button" data-v="${s}" aria-pressed="${st.stat === s}">${s === "all" ? "All props" : STAT_SHORT[s]}</button>`).join("")}</div>
    <div class="seg" id="line-seg"><button type="button" data-v="useful" aria-pressed="${st.lines === "useful"}">Useful lines</button><button type="button" data-v="all" aria-pressed="${st.lines === "all"}">All lines (incl. long shots)</button></div>${drPanel}
    ${games.map(card).join("") || `<section class="panel"><div class="empty">No games scheduled in the next days.</div></section>`}</div>`;
  $("#stat-seg").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { st.stat = b.dataset.v; route(); } });
  $("#line-seg").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { st.lines = b.dataset.v; route(); } });
}

/* ---------------- players */
function viewPlayers(app) {
  const q = st.q.toLowerCase();
  const rows = D.players.filter((p) => p.gp >= 3 && (!q || p.name.toLowerCase().includes(q) || p.team.toLowerCase() === q)).slice(0, 250);
  app.innerHTML = `<div class="view"><div class="filters"><label class="fld">Search<input type="search" id="q" value="${esc(st.q)}" placeholder="Name or team (e.g. LAL)…"></label></div>
    <section class="panel"><div class="panel-h"><h2>Players</h2><span class="sub">${rows.length} shown · season averages</span></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:640px">
    <thead><tr><th class="l">Player</th><th>GP</th><th>MIN</th><th>PTS</th><th>REB</th><th>AST</th><th>3PM</th><th>PRA</th><th class="l">Last 10 PTS</th></tr></thead><tbody>
    ${rows.map((p) => `<tr style="cursor:pointer" data-pid="${esc(p.id)}"><td class="l"><b class="pl-link">${esc(p.name)}</b> <span class="dim">${esc(p.team)} ${esc(p.pos)}</span></td><td>${p.gp}</td><td>${p.mpg}</td><td><b>${p.avg.pts}</b></td><td>${p.avg.reb}</td><td>${p.avg.ast}</td><td>${p.avg.tpm}</td><td>${p.avg.pra}</td><td class="l dim">${p.l10.pts.join(" ")}</td></tr>`).join("")}
    </tbody></table></div></div></section></div>`;
  const qi = $("#q");
  qi.addEventListener("input", () => { st.q = qi.value; clearTimeout(qi._t); qi._t = setTimeout(() => { route(); const n = $("#q"); n.focus(); n.setSelectionRange(n.value.length, n.value.length); }, 250); });
}

/* ---------------- method */
function viewMethod(app) {
  const M = D.model;
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>Data and model</h2></div><div class="panel-b" style="font-size:13.5px;line-height:1.5;display:grid;gap:8px">
    <p><b>Box scores:</b> ESPN's public NBA API, every game of the ${esc(D.season)} season (${M.gamesCounted} games so far).</p>
    <p><b>Expected value:</b> for each player and stat, 50% season average, 30% last 10, 20% last 5 (shrunk to the league average when he has few games), times his recent minutes trend and the opponent's defence against that stat.</p>
    <p><b>Probability of N+:</b> a negative binomial count around that expected value, with a calibration step fitted on a leak-free backtest (each game predicted only from earlier games).</p>
    <p><b>Kalshi:</b> open markets of player points, rebounds, assists, threes and PRA, matched to players by name and team. Prices update live while the page is open.</p>
    <p><b>Analyst:</b> 1–2 props per team with a net edge of 3–15 points after Kalshi's fee and a Kalshi price between 35¢ and 65¢, on points and PRA only (in a backtest against real pre-game prices, cheaper props and rebounds, assists and threes lost money even when the model liked them). It skips players with fewer than 8 games, players who missed their team's last games, and players whose props Kalshi prices far below us almost across the board (⚠︎): that usually means news the model cannot see (injury, minutes limit, new role). An edge shown with "?" is too big to trust.</p></div></section>
    <section class="panel"><div class="panel-h"><h2>Calibration</h2><span class="sub">When the model said X%, how often the player reached the line (backtest)</span></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Stat</th><th>Model</th><th>Real</th><th>Cases</th></tr></thead><tbody>
    ${Object.entries(M.params).map(([s, p]) => p.calib.map((c) => `<tr style="cursor:default"><td class="l">${STAT[s]}</td><td>${pct(c[3])}</td><td><b>${pct(c[4])}</b></td><td class="dim">${c[2].toLocaleString("en-US")}</td></tr>`).join("")).join("")}
    </tbody></table></div></div></section>${trackPanel()}</div>`;
}

/* ---------------- live prices */
const LIVE = { on: false, last: null, busy: false };
async function liveTick(manual) {
  if (LIVE.busy) return; LIVE.busy = true;
  const btn = $("#refresh-btn"); if (manual && btn) { btn.disabled = true; btn.textContent = "Refreshing…"; }
  let changed = 0;
  try {
    for (const s of Object.keys(SERIES)) {
      let cur = "";
      do {
        const r = await fetch(`${PROXY}/kalshi/markets?series_ticker=${s}&status=open&limit=1000${cur ? "&cursor=" + cur : ""}`, { cache: "no-store" });
        if (!r.ok) throw new Error("HTTP " + r.status);
        const j = await r.json();
        (j.markets || []).forEach((k) => { const m = MK.get(k.ticker); if (m && !started(gameOf(m.gid))) { const a = k.yes_ask_dollars != null ? +k.yes_ask_dollars : null; if (a !== m.ask) changed++; m.ask = a; m.bid = k.yes_bid_dollars != null ? +k.yes_bid_dollars : null; } });
        cur = j.cursor || "";
      } while (cur);
    }
    LIVE.on = true; LIVE.last = Date.now();
    computeNews();
    if (manual) toast(`✓ Updated · ${changed} prices changed`);
    if ($("#app") && !document.activeElement?.matches?.("input")) route();
  } catch (e) { if (manual) toast(`Could not reach live prices (${esc(e.message || e)}). Try again in a moment.`); }
  finally { LIVE.busy = false; paintLive(); if (btn) { btn.disabled = false; btn.textContent = "Refresh"; } }
}
function paintLive() { const el = $("#live-st"); if (!el) return; const s = LIVE.last ? Math.round((Date.now() - LIVE.last) / 1000) : null; el.innerHTML = `<span class="kal-live">●</span> Live prices · ${s == null ? "–" : s < 60 ? s + " s ago" : Math.round(s / 60) + " min ago"}`; }
function toast(msg) { let t = $("#toast"); if (!t) { document.body.insertAdjacentHTML("beforeend", '<div id="toast" class="toast" role="status" aria-live="polite"></div>'); t = $("#toast"); } t.innerHTML = msg; t.classList.add("show"); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("show"), 5000); }
const CODE_V = ((document.currentScript && document.currentScript.src) || "").split("?v=")[1] || "";
async function checkCodeVersion() {
  if (!CODE_V) return;
  try { const html = await (await fetch(location.pathname + "?cv=" + Date.now(), { cache: "no-store" })).text(); const v = (html.match(/nba\.js\?v=([A-Za-z0-9]+)/) || [])[1]; if (v && v !== CODE_V) location.reload(); } catch (e) { /* offline */ }
}
async function reloadBase() {
  try { const r = await fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" }); if (!r.ok) return; const nd = await r.json(); if (nd.generatedAt !== D.generatedAt) { setData(nd); route(); } } catch (e) { /* keep */ }
}

/* ---------------- player sheet: season, last 15 games and his open props */
function openPlayer(pid) {
  const p = PL[pid];
  if (!p) return;
  const props = D.markets.filter((m) => m.pid === pid).sort((a, b) => (a.s > b.s ? 1 : a.s < b.s ? -1 : a.line - b.line));
  const g = props.length ? gameOf(props[0].gid) : null;
  const games = p.log.slice().reverse();
  const hit = (s, line) => { const v = p.l10[s] || []; return v.length ? `${v.filter((x) => x >= line).length}/${v.length}` : "–"; };
  const sh = $("#sheet");
  sh.innerHTML = `
    <div class="sheet-h"><span class="av lg" aria-hidden="true">${esc(p.name.split(" ").map((w) => w[0]).join("").slice(0, 2))}</span>
      <div><h2 id="sheet-title">${esc(p.name)}</h2><div class="facts"><span>${esc(p.team)}</span><span>${esc(p.pos || "")}</span><span>${p.gp} games</span><span>${p.mpg} min</span>${p.mpg >= 28 ? '<span class="pv-tag ok">⭐ Starter</span>' : ""}${p.inj ? `<span class="pv-tag ${p.inj.status === "Day-To-Day" ? "" : "ko"}" title="${esc(p.inj.note)}">${p.inj.status === "Day-To-Day" ? "⚕️ Questionable" : p.inj.status === "Suspension" ? "🚫 Suspended" : "🚑 Out"}: ${esc(p.inj.note)}</span>` : ""}${g ? `<span>Next: ${esc(g.away)} @ ${esc(g.home)} · ${tShort(g.start)}</span>` : ""}</div></div>
      <button class="close" type="button" aria-label="Close">×</button></div>
    <section class="panel"><div class="panel-h"><h3>Season averages</h3></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th>PTS</th><th>REB</th><th>AST</th><th>3PM</th><th>PRA</th><th>MIN</th></tr></thead>
      <tbody><tr style="cursor:default"><td><b>${p.avg.pts}</b></td><td>${p.avg.reb}</td><td>${p.avg.ast}</td><td>${p.avg.tpm}</td><td>${p.avg.pra}</td><td>${p.mpg}</td></tr></tbody></table></div></div></section>
    ${props.length ? `<section class="panel"><div class="panel-h"><h3>His props on Kalshi</h3><span class="sub">Our % vs Kalshi · how often he reached the line${g && started(g) ? " · game in progress: Kalshi prices are live, no edge shown" : ""}</span></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%">
      <thead><tr><th class="l">Prop</th><th>Ours</th><th>Kalshi</th><th>Edge</th><th>L10</th><th>Szn</th></tr></thead><tbody>
      ${props.map((m) => { const e = started(gameOf(m.gid)) ? null : net(m); return `<tr style="cursor:default"><td class="l" style="white-space:nowrap">${m.line}+ ${STAT_SHORT[m.s]}</td><td><b>${pct(m.p)}</b></td><td><a href="${esc(m.url)}" target="_blank" rel="noopener">${cents(m.ask)}</a></td>
        <td class="${e == null || e > MAX_NET ? "dim" : e >= MIN_NET ? "pv-pos" : e <= -0.02 ? "pv-neg" : "dim"}">${e == null ? "–" : (e > 0 ? "+" : "") + Math.round(e * 100)}</td><td class="dim">${hit(m.s, m.line)}</td><td class="dim">${m.season[1] ? m.season[0] + "/" + m.season[1] : "–"}</td></tr>`; }).join("")}
      </tbody></table></div></div></section>` : ""}
    <section class="panel"><div class="panel-h"><h3>Last ${games.length} games</h3></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%">
      <thead><tr><th class="l">Date</th><th class="l">Opp</th><th>MIN</th><th>PTS</th><th>REB</th><th>AST</th><th>3PM</th><th>PRA</th></tr></thead><tbody>
      ${games.map((r) => `<tr style="cursor:default"><td class="l">${new Date(r[0] + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" })}</td><td class="l">${r[2] ? "vs" : "@"} ${esc(r[1])}</td><td>${r[3]}</td><td><b>${r[4]}</b></td><td>${r[5]}</td><td>${r[6]}</td><td>${r[7]}</td><td>${r[4] + r[5] + r[6]}</td></tr>`).join("")}
      </tbody></table></div></div></section>`;
  $("#modal").hidden = false; document.body.style.overflow = "hidden"; sh.scrollTop = 0;
  $(".close", sh).addEventListener("click", closeModal);
}
function closeModal() { $("#modal").hidden = true; document.body.style.overflow = ""; }
document.addEventListener("click", (e) => {
  if (e.target.closest("a")) return;
  const el = e.target.closest("[data-pid]");
  if (el && !el.closest("#sheet")) { openPlayer(el.dataset.pid); return; }
  if (e.target.id === "modal") closeModal();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });

/* ---------------- boot */
function setData(d) {
  D = d; PL = {}; MK = new Map();
  D.players.forEach((p) => (PL[p.id] = p));
  D.markets.forEach((m) => MK.set(m.t, m));
  computeNews();
  const g = $("#gen-at"); if (g) g.textContent = new Date(D.generatedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}
function route() {
  let v = (location.hash || "#analyst").slice(1); if (!VIEWS.includes(v)) v = "analyst";
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v ? "page" : "false"));
  const app = $("#app");
  ({ analyst: viewAnalyst, games: viewGames, players: viewPlayers, method: viewMethod })[v](app);
  const view = app.querySelector(".view"); if (view && TAB_INTRO[v]) view.insertAdjacentHTML("afterbegin", `<p class="tab-intro">${TAB_INTRO[v]}</p>`);
}
async function boot() {
  try { const r = await fetch(DATA_URL, { cache: "no-cache" }); if (!r.ok) throw 0; setData(await r.json()); }
  catch (e) { $("#app").innerHTML = `<div class="panel"><div class="empty">Could not load the NBA data.</div></div>`; return; }
  $("#meta").innerHTML = `<span id="live-st">connecting…</span><button class="theme-btn" id="refresh-btn" type="button">Refresh</button>
    <span><span class="live-dot" aria-hidden="true"></span>Stats updated <b id="gen-at">${new Date(D.generatedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</b></span>
    <span><a class="nhl-link" href="../">NHL Radar ↗</a></span><span><a class="nhl-link" href="../esoccer/">eSoccer Radar ↗</a></span><span><a class="nhl-link" href="../ebasketball/">eBasketball Radar ↗</a></span><span><a class="nhl-link" href="../cs2/">CS2 Radar ↗</a></span><span><a class="nhl-link" href="../parlays/">Parlay Radar ↗</a></span>
    <button class="theme-btn" id="theme-btn" type="button">Theme</button>`;
  $("#theme-btn").addEventListener("click", () => { const r = document.documentElement; const cur = r.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); r.dataset.theme = cur === "dark" ? "light" : "dark"; try { localStorage.setItem("es-theme", r.dataset.theme); } catch (e) {} route(); });
  $("#refresh-btn").addEventListener("click", () => { checkCodeVersion(); reloadBase(); liveTick(true); });
  window.addEventListener("hashchange", route);
  route();
  liveTick(false); checkCodeVersion();
  setInterval(() => { if (!document.hidden) liveTick(false); }, 30000);
  setInterval(() => { if (!document.hidden) reloadBase(); }, 10 * 60000);
  setInterval(paintLive, 1000);
  const resume = () => { if (!document.hidden) { checkCodeVersion(); if (Date.now() - (LIVE.last || 0) > 10000) { reloadBase(); liveTick(false); } } };
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("pageshow", (e) => { if (e.persisted) resume(); });
}
try { const t = localStorage.getItem("es-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
boot();
