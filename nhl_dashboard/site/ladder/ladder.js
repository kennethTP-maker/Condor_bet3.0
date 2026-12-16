/* Ladder Challenge: $5 → $100, the whole bank on one safe pick at a time. Data from ladder.py (replays every settled pick). */
"use strict";
const VIEWS = ["ladder", "coach", "history", "how"];
const COACH_API = "https://radar-live.kenneth-tp.workers.dev/coach";
let CO = null;
const LIVE = "https://radar-live.kenneth-tp.workers.dev/kalshi/";
const ICON = { esoccer: "⚽", ebasketball: "🏀", cs2: "🔫" };
const NAME = { esoccer: "eSoccer", ebasketball: "eBasketball", cs2: "CS2" };
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const usd = (x) => "$" + (Math.round(x * 100) / 100).toFixed(2);
const ms = (iso) => new Date(iso.endsWith("Z") || iso.includes("+") ? iso : iso + "Z").getTime();
const tShort = (iso) => new Date(ms(iso)).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" });
const dShort = (iso) => new Date(ms(iso)).toLocaleDateString("en-US", { month: "short", day: "numeric" });
let D = null, LP = {};

let NB = null;   // 🏀 NBA paper ladder (fetch_parlays.py)
async function load() {
  const r = await fetch("data/ladder.json?t=" + Date.now(), { cache: "no-store" });
  if (!r.ok) throw new Error("no data");
  D = await r.json();
  try { const n = await fetch("data/ladder_nba.json?t=" + Date.now(), { cache: "no-store" }); if (n.ok) NB = await n.json(); } catch (e) { /* optional */ }
  await Promise.all([live(), loadCoach()]);
}
async function live() {   // Kalshi's live price for the next pick
  const x = (D.next || [])[0];
  if (!x || !x.link) return;
  const ev = x.link.split("/").pop().toUpperCase();
  try {
    const j = await (await fetch(LIVE + "markets?event_ticker=" + encodeURIComponent(ev))).json();
    const nm = x.label.replace(/ wins$/, "").toLowerCase();
    const m = (j.markets || []).filter((m) => (m.yes_sub_title || "").toLowerCase().includes(nm));
    if (m.length === 1) LP[x.label + x.start] = parseFloat(m[0].yes_ask_dollars);
  } catch (e) { /* keep */ }
}
function bar(bank) {
  const f = Math.max(0, Math.min(1, Math.log(Math.max(bank, D.start) / D.start) / Math.log(D.goal / D.start)));
  return `<div style="height:12px;border-radius:6px;background:#8883;overflow:hidden"><div style="height:100%;width:${Math.round(f * 100)}%;background:#15803d"></div></div>
    <div class="dim" style="display:flex;justify-content:space-between;font-size:12px;margin-top:4px"><span>${usd(D.start)}</span><span>${usd(D.goal)}</span></div>`;
}
const stepRow = (s, i) => `<tr style="cursor:default"><td class="l">${s.won === true ? "✅" : s.won === false ? "❌" : "⏳"} <b>Step ${i + 1}: ${ICON[s.sport]} ${esc(s.label)}</b><br><span class="dim">${esc(NAME[s.sport])} · ${esc(s.game)} · ${tShort(s.start)}</span></td>
  <td>${Math.round(s.ask * 100)}¢<br><span class="dim" style="font-size:11px">${s.live === false ? "Analyst's price" : s.live ? "live price" : ""}</span></td><td><b>${usd(s.before)}</b>${s.after != null ? `<br><span class="${s.won ? "pos" : "neg"}">→ ${usd(s.after)}</span>` : ""}</td></tr>`;
const steps = (v) => `<div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Pick</th><th>Entered</th><th>Bank</th></tr></thead><tbody>${v.map(stepRow).join("")}</tbody></table></div>`;

function nbaPanel() {
  if (!NB) return "";
  const C = NB.current, S = NB.summary, L = NB.legs, nx = (NB.next || [])[0];
  const f = Math.max(0, Math.min(1, Math.log(Math.max(C.bank, NB.start) / NB.start) / Math.log(NB.goal / NB.start)));
  const row = (s, i) => `<tr style="cursor:default"><td class="l">${s.won ? "✅" : "❌"} <b>Step ${i + 1}: ${esc(s.label)}</b><br><span class="dim">${esc(s.game)} · ${tShort(s.start)}</span></td><td>${Math.round(s.ask * 100)}¢</td><td><b>${usd(s.before)}</b><br><span class="${s.won ? "pos" : "neg"}">→ ${usd(s.after)}</span></td></tr>`;
  let next;
  if (C.pending) next = `<p style="font-size:14px">⏳ <b>Playing now:</b> ${esc(C.pending.label)} (${esc(C.pending.game)}) with ${usd(C.pending.before)}.</p>`;
  else if (nx) next = `<article class="pickc"><div class="nm">Step ${C.steps.length + 1}: the whole ${usd(C.bank)} (paper)</div>
      <div style="font-size:16px;margin:6px 0">🏀 <b>${esc(nx.label)}</b></div>
      <div class="dim" style="font-size:12.5px">${esc(nx.game)} · ${tShort(nx.start)} · 10/10 last games · our model ${Math.round(nx.p * 100)}% · edge +${Math.round(nx.edge * 100)}</div>
      <div style="font-size:13.5px;margin-top:6px">Price seen <a href="${esc(nx.url || "#")}" target="_blank" rel="noopener"><b>${Math.round(nx.ask * 100)}¢</b></a></div></article>
      ${NB.next.length > 1 ? `<div class="dim" style="font-size:12.5px">Other candidates: ${NB.next.slice(1).map((x) => `${esc(x.label)} (${tShort(x.start)}, ${Math.round(x.ask * 100)}¢)`).join(" · ")}</div>` : ""}`;
  else next = `<div class="empty">No NBA prop fits the rule yet: they appear when tonight's Kalshi props are priced.</div>`;
  return `<section class="panel" style="border-left:4px solid #d9a400"><div class="panel-h"><h2>🏀 NBA ladder · ${usd(C.bank)}</h2><span class="sub">📝 Paper only, do not bet yet · goal ${usd(NB.goal)} · since ${dShort(NB.since)}</span></div>
    <div class="panel-b" style="display:grid;gap:10px">
      <div style="height:12px;border-radius:6px;background:#8883;overflow:hidden"><div style="height:100%;width:${Math.round(f * 100)}%;background:#d9a400"></div></div>
      <div class="dim" style="display:flex;justify-content:space-between;font-size:12px;margin-top:-6px"><span>${usd(NB.start)}</span><span>${usd(NB.goal)}</span></div>
      ${next}
      ${C.steps.length ? `<div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><tbody>${C.steps.map(row).join("")}</tbody></table></div>` : ""}
      <div style="font-size:13px"><b>Paper record:</b> ${S.attempts} ladders finished · ${S.goal} reached ${usd(NB.goal)} · ${usd(S.spent)} → <b class="${S.won >= S.spent ? "pos" : "neg"}">${usd(S.won)}</b>${L.n ? ` · steps won ${L.won}/${L.n} (${Math.round((100 * L.won) / L.n)}%, needs ${Math.round(L.need * 100)}%)` : ""}</div>
      <div class="dim" style="font-size:12.5px">Rule: NBA props the player cleared in all of his last 10 games, at 60–92¢, with our model 2+ pts above the price after the fee. One step at a time (a game ~3 h). Backtest Nov 15 – Dec 1: steps won 92% (83% needed), $5 → $25 reached 6 of 14 tries (+$103). Small sample: tracked on paper until the Dec 22 review.</div>
    </div></section>`;
}
function viewLadder(app) {
  const C = D.current, S = D.summary, n = C.steps.length, nx = (D.next || []).find((x) => !x.coach);
  const cs = (D.next || []).filter((x) => x.coach && (!nx || ms(x.start) < ms(nx.start)));
  let next = "";
  if (C.pending) next = `<p style="font-size:14px">⏳ <b>Playing now:</b> ${ICON[C.pending.sport]} ${esc(C.pending.label)} (${esc(C.pending.game)}) with ${usd(C.pending.before)}. Wait for the result before the next step.</p>`;
  else if (nx) {
    const lp = LP[nx.label + nx.start], c = lp ? Math.round(lp * 100) : null;
    const st = c == null ? `<span class="dim">Live price: tap the price to check Kalshi</span>` : c <= nx.top ? `<span class="pos"><b>✅ Live ${c}¢: enter</b></span>` : `<span class="neg"><b>⏳ Live ${c}¢: too expensive, wait (or skip to the next)</b></span>`;
    next = `<article class="pickc"><div class="nm">Step ${n + 1}: bet the whole ${usd(C.bank)}</div>
      <div style="font-size:16px;margin:6px 0">${ICON[nx.sport]} <b>${esc(nx.label)}</b></div>
      <div class="dim" style="font-size:12.5px">${esc(NAME[nx.sport])} · ${esc(nx.game)} · ${tShort(nx.start)} · our model ${Math.round(nx.p * 100)}%</div>
      <div style="font-size:13.5px;margin-top:6px">Enter up to <a href="${esc(nx.link || "#")}" target="_blank" rel="noopener"><b>${nx.top}¢</b></a> · ${st}</div></article>
      ${cs.length ? `<div style="font-size:12.5px;margin-top:8px">🧠 <b>Coach skipped:</b> ${cs.map((x) => `${ICON[x.sport]} ${esc(x.label)} (${tShort(x.start)}): ${esc(x.coach)}`).join(" · ")}</div>` : ""}
      ${D.next.length > 1 ? `<div class="dim" style="font-size:12.5px;margin-top:8px">After it: ${D.next.filter((x) => x !== nx && !x.coach && ms(x.start) > ms(nx.start)).map((x) => `${ICON[x.sport]} ${esc(x.label)} (${tShort(x.start)}, up to ${x.top}¢)`).join(" · ")}</div>` : ""}`;
  } else next = `<div class="empty">No ladder pick coming up yet: they appear as the Radars find 🔥 eSoccer / eBasketball picks at 60–80¢ (no Valkyrie Cup).</div>`;
  app.innerHTML = `<div class="view">
    <section class="panel"><div class="panel-h"><h2>🪜 Current ladder: ${usd(C.bank)}</h2><span class="sub">${n ? `${n} win${n > 1 ? "s" : ""} in a row since the last restart` : "Starting from " + usd(D.start)} · goal ${usd(D.goal)}</span></div>
      <div class="panel-b" style="display:grid;gap:10px">${bar(C.bank)}${next}${n ? steps(C.steps) : ""}</div></section>
    ${playersPanel()}
    ${nbaPanel()}
    <section class="panel"><div class="panel-h"><h2>How far it got (simulated since ${dShort(D.since)})</h2><span class="sub">Every settled pick replayed at Kalshi's live price when the app showed it</span></div>
      <div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><tbody>
        <tr><td class="l">Ladders started</td><td><b>${S.attempts + 1}</b> <span class="dim">(${S.attempts} finished + this one)</span></td></tr>
        <tr><td class="l">Reached ${usd(D.goal)}</td><td class="pos"><b>${S.goal}</b></td></tr>
        <tr><td class="l">Highest bank</td><td><b>${usd(S.best)}</b> <span class="dim">· ${S.bestWins} wins in a row</span></td></tr>
        ${D.skipped != null ? `<tr><td class="l">Picks skipped: too expensive</td><td>${D.skipped} <span class="dim">(never traded at or under "enter up to")</span></td></tr>` : ""}
        <tr><td class="l">Average before losing</td><td>${S.avgWins} wins</td></tr>
        <tr><td class="l">Money in → out</td><td>${usd(S.spent)} → <b class="${S.won >= S.spent ? "pos" : "neg"}">${usd(S.won)}</b> <span class="dim">(${S.attempts} × ${usd(D.start)} started; cashing out at ${usd(D.goal)})</span></td></tr>
      </tbody></table></div>
      <p class="dim" style="font-size:12px">Only ${Math.round((Date.now() - ms(D.since)) / 864e5)} days of data. Each step uses Kalshi's live price when the app showed it as the next step (you buy right away and never skip one). Expect most ladders to end after 1–4 wins.</p></div></section></div>`;
}
async function loadCoach() {
  try { const r = await fetch(COACH_API, { cache: "no-store" }); if (r.ok) CO = await r.json(); } catch (e) { /* keep */ }
}
function viewCoach(app) {   // 🧠 what the coach learned + your bets vs the ladder (counts only)
  const K = D.coach;
  if (!K) { app.innerHTML = `<div class="view"><div class="panel"><div class="empty">The coach appears after the next bot run.</div></div></div>`; return; }
  const pts = (x) => (x == null ? "–" : (x >= 0 ? "+" : "−") + Math.abs(Math.round(x * 100)) + " pts");
  const w = (s) => (s && s.n ? `${s.won}/${s.n} (${Math.round((100 * s.won) / s.n)}%)` : "–");
  const on = K.rules.filter((r) => r.on), sus = K.rules.filter((r) => !r.on);
  const rrow = (r) => `<tr style="cursor:default"><td class="l">${r.on ? "⛔" : "👀"} <b>${esc(r.text)}</b></td><td>${w(r.find)}<br><span class="neg">${pts(r.find.vs)}</span></td><td>${w(r.check)}<br><span class="${r.check.vs != null && r.check.vs <= K.checkVs ? "neg" : "dim"}">${pts(r.check.vs)}</span></td></tr>`;
  const P = K.replay.plain, Q = K.replay.coach;
  const cmp = (name, a, b) => `<tr style="cursor:default"><td class="l" style="white-space:normal">${name}</td><td>${a}</td><td><b>${b}</b></td></tr>`;
  const Y = CO && CO.ready ? CO : null;
  const yrow = (k, name) => `<tr style="cursor:default"><td class="l">${name}</td><td>${Y.week[k] || 0}</td><td>${Y.all[k] || 0}</td></tr>`;
  app.innerHTML = `<div class="view">
    <section class="panel"><div class="panel-h"><h2>🧠 What the coach learned</h2><span class="sub">${K.studied.toLocaleString("en-US")} favourites at 60–80¢ since ${dShort(K.since)}, each at Kalshi's price just before the start · relearned every 20 min</span></div>
      <div class="panel-b" style="display:grid;gap:10px;font-size:13.5px">
        <div>${on.length ? `⛔ <b>${on.length} skip rule${on.length > 1 ? "s" : ""} on:</b> the ladder passes over these picks.` : "✅ <b>No skip rule is on right now.</b> Nothing held on both the recent days and the older days, so the ladder takes every pick as before."}</div>
        ${K.rules.length ? `<div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Rule (skip when…)</th><th>Last ${K.findDays} days</th><th>Older days</th></tr></thead><tbody>${on.map(rrow).join("")}${sus.map(rrow).join("")}</tbody></table></div>
        <div class="dim" style="font-size:12px">pts = how much worse than the price those picks did, compared with the other picks. ⛔ on = ${pts(K.findVs)} or worse recently <b>and</b> ${pts(K.checkVs)} or worse on the older days (${K.minN}+ picks each). 👀 = looked bad recently but not before: probably luck, watched.</div>` : ""}
      </div></section>
    <section class="panel"><div class="panel-h"><h2>Would it have helped?</h2><span class="sub">The ladder replayed with the coach learning day by day (only what it knew before each day)</span></div>
      <div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l"></th><th>Without</th><th>With coach</th></tr></thead><tbody>
        ${cmp("Steps won", `${P.stepsWon}/${P.steps}`, `${Q.stepsWon}/${Q.steps}`)}${cmp("Reached " + usd(D.goal), P.goal, Q.goal)}${cmp("Average before losing", P.avgWins + " wins", Q.avgWins + " wins")}${cmp("Money in → out", `${usd(P.spent)} →<br>${usd(P.won)}`, `${usd(Q.spent)} →<br>${usd(Q.won)}`)}
      </tbody></table></div>
      <p class="dim" style="font-size:12px">${K.replay.daysWithRules ? `The coach had rules on ${K.replay.daysWithRules} day(s) and skipped ${K.replay.skipped.length} step(s).` : "No rule was ever on, so both ladders are the same so far. Kalshi already prices most of what the coach can see; it keeps checking."}</p></div></section>
    <section class="panel"><div class="panel-h"><h2>🎯 Your bets vs the ladder</h2><span class="sub">Your real eSoccer / eBasketball / CS2 buys on Kalshi, checked ~40 min after each one · counts only · the detail of each one goes to your Discord channel</span></div>
      <div class="panel-b" style="display:grid;gap:10px">${Y ? `<div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l"></th><th>7 days</th><th>All</th></tr></thead><tbody>
        ${yrow("checked", "Buys checked")}${yrow("ok", "✅ Followed the ladder")}${yrow("offLadder", "Not a ladder pick")}${yrow("otherSide", "The other side of a ladder pick")}${yrow("late", "Bought after the start")}${yrow("overpaid", "Paid over \"enter up to\"")}${yrow("notStep", "Not the ladder's step at that time")}
      </tbody></table></div><div class="dim" style="font-size:12px">Checking since ${dShort(Y.since)}${Y.waiting ? ` · ${Y.waiting} buy(s) waiting to be checked` : ""}. A buy can have more than one mistake.</div>`
      : `<div class="empty">Starting: your next buys will be checked here.</div>`}</div></section>
  </div>`;
}
// 🔥 / 🚫 players (Dec 16): hot players pass even from a skipped league; blocked ones are skipped
function playersPanel() {
  const P = D.players; if (!P || !(P.hot.length || P.blocked.length)) return "";
  const row = (x) => `${ICON[x.sport] || ""} <b>${esc(x.name)}</b> <span class="dim">${x.won}/${x.n} · ${x.roi >= 0 ? "+" : "−"}${Math.abs(Math.round(x.roi * 100))}%</span>`;
  return `<section class="panel"><div class="panel-h"><h2>🔥 Hot players · 🚫 blocked</h2><span class="sub">Their 🔥 picks at 60–80¢ since ${dShort(D.since)} · hot = ${D.hotRule.n}+ picks, ${Math.round(D.hotRule.hit * 100)}%+ won, +${Math.round(D.hotRule.roi * 100)}%+</span></div>
    <div class="panel-b" style="display:grid;gap:8px;font-size:13.5px">
      <div>🔥 <b>Always in</b> (even from a league the ladder skips): ${P.hot.map(row).join(" · ") || "none"}</div>
      <div>🚫 <b>Blocked</b> (they kept breaking ladders): ${P.blocked.map(row).join(" · ") || "none"}</div></div></section>`;
}
function totalBox() {   // 💰 the whole challenge so far: every $5 put in vs every cash-out at the goal
  const S = D.summary, C = D.current, inC = C.steps.length || C.pending ? D.start : 0;
  const put = S.spent + inC, net = S.won - S.spent;
  const box = (title, big, sub, cls) => `<div style="flex:1;min-width:140px;border:1px solid var(--line);border-radius:10px;padding:10px 12px"><div class="dim" style="font-size:12px">${title}</div>
    <div class="${cls || ""}" style="font-size:24px;font-weight:800;line-height:1.2">${big}</div><div class="dim" style="font-size:12px">${sub}</div></div>`;
  return `<section class="panel"><div class="panel-h"><h2>💰 Total so far</h2><span class="sub">Simulated since ${dShort(D.since)} · ${usd(D.start)} per ladder, cashing out at ${usd(D.goal)}</span></div>
    <div class="panel-b" style="display:flex;flex-wrap:wrap;gap:10px">
      ${box("Profit (finished ladders)", (net >= 0 ? "+" : "−") + usd(Math.abs(net)), `${usd(S.spent)} in → ${usd(S.won)} out · ${S.goal} of ${S.attempts} reached ${usd(D.goal)}`, net >= 0 ? "pos" : "neg")}
      ${box("Ladder in progress", usd(C.bank), inC ? `started with ${usd(D.start)} · ${C.steps.length} win${C.steps.length === 1 ? "" : "s"} so far` : "not started yet")}
      ${box("Money put in", usd(put), `${S.attempts + (inC ? 1 : 0)} ladders × ${usd(D.start)}`)}
    </div></section>`;
}
function projBox() {   // 📈 30-day projection from ladder.py (simulated months at the current pace and win rate, and lower ones)
  const P = D.projection;
  if (!P) return "";
  const pc = (x) => Math.round(x * 100) + "%";
  const m = (x) => (x >= 0 ? "+" : "−") + "$" + Math.abs(x).toLocaleString("en-US");
  const row = (r) => `<tr style="cursor:default${r.now ? ";font-weight:700" : ""}"><td class="l">${pc(r.win)}${r.now ? " <span class=\"dim\">(now)</span>" : ""}</td><td class="${r.median >= 0 ? "pos" : "neg"}">${m(r.median)}</td><td><span class="${r.bad >= 0 ? "pos" : "neg"}">${m(r.bad)}</span><br><span class="${r.good >= 0 ? "pos" : "neg"}">${m(r.good)}</span></td><td>${pc(r.pLoss)}</td></tr>`;
  return `<section class="panel"><div class="panel-h"><h2>📈 Projection: next ${P.days} days</h2><span class="sub">Thousands of simulated months from the ladder's own ${P.steps} steps · recalculated every update</span></div>
    <div class="panel-b" style="display:grid;gap:10px">
      <div style="font-size:13.5px">At the current pace (<b>${P.perDay} steps a day</b>) and win rate (<b>${pc(P.win)}</b>, ${P.won}/${P.steps}): about <b class="${P.rows[0].median >= 0 ? "pos" : "neg"}">${m(P.rows[0].median)}</b> in a month, with ~${P.rows[0].goals} ladders reaching ${usd(D.goal)} (${usd(P.rows[0].put)} put in).</div>
      <div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Steps<br>won</th><th>Likely</th><th>Bad<br>good</th><th>Lose<br>money</th></tr></thead><tbody>${P.rows.map(row).join("")}</tbody></table></div>
      <div class="dim" style="font-size:12px;line-height:1.5">⚖️ <b>Break-even: about ${pc(P.breakeven)} of the steps</b> (average price ${Math.round(P.avgAsk * 100)}¢ + Kalshi's fee). With only ${P.steps} steps, the real win rate could be anywhere from ${pc(P.ci[0])} to ${pc(P.ci[1])}, so the rows below "now" matter. Assumes you play every step as it appears, at that price. Bad / good month = 1 in 10.</div>
    </div></section>`;
}
function viewHistory(app) {
  app.innerHTML = `<div class="view">${totalBox()}${projBox()}${(D.runs || []).map((r, i) => `<section class="panel"><div class="panel-h"><h2>${r.goal ? "🏆" : "❌"} Ladder #${D.runs.length - i} · ${r.goal ? "reached " + usd(r.best) : r.wins + " win" + (r.wins === 1 ? "" : "s") + ", top " + usd(r.best)}</h2><span class="sub">${dShort(r.steps[0].start)}${r.steps.length > 1 ? " → " + dShort(r.end) : ""} · ${r.steps.length} step${r.steps.length > 1 ? "s" : ""}</span></div>
    <div class="panel-b">${steps(r.steps)}</div></section>`).join("") || `<div class="panel"><div class="empty">No finished ladder yet.</div></div>`}</div>`;
}
function viewHow(app) {
  const R = D.rules;
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>The ladder rules</h2></div><div class="panel-b" style="font-size:13.5px;line-height:1.5;display:grid;gap:8px">
    <p>🪜 Start with <b>${usd(D.start)}</b>. Bet the <b>whole bank</b> on one pick. If it wins, the next step bets everything again. Stop when the bank reaches <b>${usd(D.goal)}</b> (cash out) or at the first loss (start again with ${usd(D.start)}).</p>
    <p><b>Only the safest picks:</b> ⚽ eSoccer and 🏀 eBasketball 🔥 picks at ${R.esoccer[0] * 100}–${R.esoccer[1] * 100}¢. Cheaper picks pay more but lose too often for a ladder.</p>
    <p><b>Since Dec 16: no CS2 and no eSoccer Valkyrie Cup.</b> Valkyrie Cup steps won 58% at ~65¢ (−13%). Replayed since Nov 28 without them: 7 goals and +$537 instead of 6 and +$401, positive in both halves, and the worst losing streak drops from 26 ladders to 13. Steps before Dec 16 are kept as they were.</p>
    <p><b>Players (since Dec 16):</b> 🚫 blocked: Nyvex, Tyler, Francesco and Millie, who kept breaking ladders (Millie alone broke 16, Nyvex 9). 🔥 A player on a hot run (5+ 🔥 picks at 60–80¢, 85%+ won, +10% or better) always passes, even from a league the ladder skips, and even if blocked. Note: a version of this rule that picked the players by itself, day by day, did not beat the plain ladder in the replay; the block list is a live trial, reviewed with the rest.</p>
    <p><b>One at a time:</b> the next step is the first ladder pick that starts after the last game is over (about ${D.dur.esoccer} min for eSoccer, ${D.dur.ebasketball} for eBasketball, ${D.dur.cs2 / 60} h for CS2).</p>
    <p><b>Enter up to</b> = our probability − Kalshi's fee − 3 points. If the live price is higher, wait or skip to the next pick.</p>
    <p><b>Prices in the history:</b> each step shows the live Kalshi price when the app showed it as the next step (the first trade from that moment), not the price the Analyst saw when the pick was made. If nothing traded before the start, the Analyst's price is used and the step says so.</p>
    <p><b>Be realistic:</b> a ladder needs many wins in a row, so most end early. Only put in what you'd be fine losing, and cash out at the goal.</p></div></section></div>`;
}
function route() {
  let v = (location.hash || "#ladder").slice(1); if (!VIEWS.includes(v)) v = "ladder";
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v ? "page" : "false"));
  ({ ladder: viewLadder, coach: viewCoach, history: viewHistory, how: viewHow })[v]($("#app"));
}
const CODE_V = ((document.currentScript && document.currentScript.src) || "").split("?v=")[1] || "";
async function checkCodeVersion() {
  if (!CODE_V) return;
  try { const html = await (await fetch(location.pathname + "?cv=" + Date.now(), { cache: "no-store" })).text(); const v = (html.match(/ladder\.js\?v=([A-Za-z0-9]+)/) || [])[1]; if (v && v !== CODE_V) location.reload(); } catch (e) { /* offline */ }
}
async function boot() {
  try { await load(); } catch (e) { $("#app").innerHTML = `<div class="panel"><div class="empty">Could not load the ladder.</div></div>`; return; }
  $("#meta").innerHTML = `<button class="theme-btn" id="refresh-btn" type="button">Refresh</button>
    <span><span class="live-dot" aria-hidden="true"></span>Updated <b>${new Date(D.generatedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</b></span>
    <span><a class="nhl-link" href="../alerts/">📲 Alert Picks ↗</a></span><span><a class="nhl-link" href="../best/">Best Bets ↗</a></span>
    <button class="theme-btn" id="theme-btn" type="button">Theme</button>`;
  $("#theme-btn").addEventListener("click", () => { const r = document.documentElement; const cur = r.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); r.dataset.theme = cur === "dark" ? "light" : "dark"; try { localStorage.setItem("es-theme", r.dataset.theme); } catch (e) {} });
  $("#refresh-btn").addEventListener("click", async () => { checkCodeVersion(); try { await load(); route(); } catch (e) { /* keep */ } });
  window.addEventListener("hashchange", route);
  route(); checkCodeVersion();
  setInterval(async () => { if (!document.hidden) { try { await load(); route(); } catch (e) { /* keep */ } } }, 3 * 60000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { checkCodeVersion(); load().then(route).catch(() => {}); } });
}
try { const t = localStorage.getItem("es-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
boot();
