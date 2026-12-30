/* eSoccer Radar — UI. Reads data/esoccer.json (built by fetch_esoccer.py). */
"use strict";

const DATA_URL = window.ES_DATA || "data/esoccer.json";
/* sport settings come from the data file (eSoccer or eBasketball) */
let SP = { key: "esoccer", name: "eSoccer Radar", series: "KXESOCCERGAME", kslug: "esoccer-game", draws: true, unit: "goal", drafted: ["valkyrie-cup", "valhalla-cup"], lines: [4.5, 5.5, 6.5] };
const U = () => (SP.unit === "point" ? { one: "point", many: "points", Many: "Points", gf: "PF/G", ga: "PA/G", tot: "Pts/G" } : { one: "goal", many: "goals", Many: "Goals", gf: "GF/G", ga: "GA/G", tot: "Goals/G" });
const FORM = {
  hot:  { label: "Hot",       icon: "🔥", cls: "f-hot",  v: "--hot" },
  up:   { label: "Improving", icon: "▲",  cls: "f-up",   v: "--up" },
  flat: { label: "Steady",    icon: "●",  cls: "f-flat", v: "--flat" },
  down: { label: "Declining", icon: "▼",  cls: "f-down", v: "--down" },
  cold: { label: "Cold",      icon: "❄",  cls: "f-cold", v: "--cold" },
};
const VIEWS = ["summary", "analyst", "fan", "matches", "players", "h2h", "method"];   // "fan": CS2 only (its tab is only in cs2/index.html)
const TAB_INTRO = {
  summary: "Overview: top-rated players, who is hot or cold, the tournaments, and the next matches with the best value against Kalshi.",
  analyst: "For every upcoming match: our win/draw/loss probability, the Kalshi price, and the pick with the most value, with the reasons.",
  matches: "Every upcoming match compared side by side (who is stronger, head-to-head, form, scoring), the model vs Kalshi prices, and the latest results.",
  players: "Every player with record, Elo rating, form, streaks and last 10 results.",
  h2h: "Head-to-head records between players who meet often — in these leagues the same pairs play hundreds of times.",
  fan: "The analyst studies every team like a fan (results since September, map 1, deciders, streaks, rest) and only picks what beat Kalshi's prices in a test on matches it had never seen.",
  method: "Where the data comes from, how the ratings and probabilities are calculated, and a backtest of their accuracy.",
};

let D = null, P = {}, charts = [], modalCharts = [];
const st = { tour: "all", q: "", sort: "elo", dir: -1, h2hA: "", minGames: 20, pvf: "all" };
try { st.pvf = localStorage.getItem("pvf_" + location.pathname) || "all"; } catch (e) { /* storage unavailable */ }

/* ---------------- helpers */
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const pct = (x) => (x == null ? "–" : Math.round(x * 100) + "%");
const cents = (x) => (x == null ? "–" : Math.round(x * 100) + "¢");
const sgn = (x, d = 0) => (x > 0 ? "+" : "") + Number(x).toFixed(d);
const tShort = (iso) => new Date(iso).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
const dtShort = (iso) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const dShort = (iso) => new Date(iso + (iso.length === 10 ? "T12:00:00Z" : "")).toLocaleDateString("en-US", { month: "short", day: "2-digit" });
const initials = (n) => n.slice(0, 2).toUpperCase();
const minsTo = (iso) => Math.round((new Date(iso) - Date.now()) / 60000);
const kUrl = (id) => `https://kalshi.com/markets/${SP.series.toLowerCase()}/${SP.kslug}/${id.toLowerCase()}`;
const kLink = (id) => `<a class="kal-link" href="${esc(kUrl(id))}" target="_blank" rel="noopener" title="Open the match on Kalshi">Kalshi</a>`;
const tourShort = (t) => (t === "?" && hasLook() ? "Other" : t).replace("Valhalla Cup 4", "VC4").replace("Valhalla Cup", "VC").replace("Valkyrie Cup", "VK").replace("Valhalla League", "VL");

function chip(form) { const f = FORM[form] || FORM.flat; return `<span class="chip ${f.cls}"><span class="ic" aria-hidden="true">${f.icon}</span>${f.label}</span>`; }
function chipMini(form) { const f = FORM[form] || FORM.flat; return `<span style="color:var(${f.v})" title="${f.label}">${f.icon}</span>`; }
function av(name, size = "sm") { return hasLook() ? kitAv(name, size) : `<span class="av ${size}" aria-hidden="true">${esc(initials(name))}</span>`; }
function resStrip(s) { return `<span class="st-res">${[...s].map((c) => `<i class="${c === "W" ? "W" : c === "D" ? "OTL" : "L"}" title="${c}"></i>`).join("")}</span>`; }
function edgeCell(ours, ask) {
  if (ours == null || ask == null || ask <= 0) return `<span class="dim">–</span>`;
  const d = Math.round((ours - ask) * 100);
  const cls = d >= 4 ? "edge-pos" : d <= -4 ? "edge-neg" : "edge-flat";
  const net = ours - ask - Math.ceil(0.07 * ask * (1 - ask) * 100 - 1e-9) / 100;
  return `<span class="edge ${cls}" title="Our probability minus the Kalshi Yes price">${d > 0 ? "+" : ""}${d} pts</span>${sweet(net) ? ' <span title="Net edge 8–15 pts after the fee: the best band in the Analyst\'s real record">🎯</span>' : ""}`;
}
// best band of net edge (after the fee) in the real record: 8-15 pts won 63%, +26%; bigger edges often mean news
const sweet = (e) => e != null && e >= 0.08 && e <= 0.15;
const started = (m) => minsTo(m.start) <= 0;
const f2 = (x) => (x == null ? "–" : Number(x).toFixed(2));
const G = (p, k = "all") => (p && p.goals && p.goals[k]) || null;
const scoreTxt = (sc, h1) => (sc ? `${sc[0]}–${sc[1]}${h1 ? ` <span class="dim">(HT ${h1[0]}–${h1[1]})</span>` : ""}` : `<span class="dim">–</span>`);
const inTour = (p) => st.tour === "all" || p.tours.includes(st.tour);
const mInTour = (m) => st.tour === "all" || m.tour === st.tour;

function tourSeg(id) {
  const opts = [["all", "All"], ...D.tournaments.map((t) => [t.name, hasLook() && t.name === "?" ? "Other" : t.name])];
  // many tournaments (CS2): a dropdown instead of a row of buttons
  if (opts.length > 6) return `<label class="fld" style="max-width:100%">Tournament<select id="${id}" style="max-width:100%">${opts.map(([v, l]) => `<option value="${esc(v)}" ${st.tour === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>`;
  return `<div class="seg" id="${id}">${opts.map(([v, l]) => `<button type="button" data-v="${esc(v)}" aria-pressed="${st.tour === v}">${esc(l)}</button>`).join("")}</div>`;
}
function bindTour(id) {
  const el = $("#" + id);
  if (!el) return;
  if (el.tagName === "SELECT") { el.addEventListener("change", () => { st.tour = el.value; route(); }); return; }
  el.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { st.tour = b.dataset.v; route(); } });
}

/* ---------------- charts */
function baseOpts(extra = {}) {
  const grid = css("--chart-grid"), tick = css("--fg-3");
  return Object.assign({
    responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: "index", intersect: false },
    plugins: { legend: { labels: { color: css("--fg-2"), boxWidth: 10, boxHeight: 10, usePointStyle: true, font: { size: 11 } } },
      tooltip: { backgroundColor: css("--panel-2"), titleColor: css("--fg"), bodyColor: css("--fg-2"), borderColor: css("--line"), borderWidth: 1, padding: 10 } },
    scales: { x: { grid: { color: grid, drawTicks: false }, ticks: { color: tick, font: { size: 10.5 }, maxRotation: 0, autoSkipPadding: 10 }, border: { color: grid } },
      y: { grid: { color: grid, drawTicks: false }, ticks: { color: tick, font: { size: 10.5 }, padding: 6 }, border: { display: false } } },
  }, extra);
}
function mk(canvas, cfg, bucket) { const c = new Chart(canvas, cfg); bucket.push(c); return c; }
function destroy(b) { b.forEach((c) => c.destroy()); b.length = 0; }
function candleChart(canvas, candles, bucket) {
  const up = css("--candle-up"), dn = css("--candle-down");
  const isUp = candles.map((c) => c[4] >= c[1]);
  const span = Math.max(1, ...candles.map((c) => c[2] - c[3]));
  const body = candles.map((c) => (Math.abs(c[4] - c[1]) < span * 0.02 ? [c[1] - span * 0.01, c[1] + span * 0.01] : [c[1], c[4]]));
  const o = baseOpts();
  o.plugins.legend = { display: false };
  o.plugins.tooltip.filter = (it) => it.datasetIndex === 1;
  o.plugins.tooltip.callbacks = { title: (it) => dShort(candles[it[0].dataIndex][0]), label: (it) => { const c = candles[it.dataIndex]; return [`Open ${c[1]} · Close ${c[4]}`, `High ${c[2]} · Low ${c[3]}`, `Change ${sgn(c[4] - c[1], 1)}`]; } };
  o.scales.y.beginAtZero = false; o.scales.y.grace = "6%";
  return mk(canvas, { type: "bar", data: { labels: candles.map((c) => dShort(c[0])), datasets: [
    { data: candles.map((c) => [c[3], c[2]]), backgroundColor: isUp.map((u) => (u ? up : dn)), barThickness: 2, grouped: false, order: 2 },
    { data: body, backgroundColor: isUp.map((u) => (u ? up : dn)), borderRadius: 3, barPercentage: 0.6, grouped: false, order: 1 }] }, options: o }, bucket);
}

/* ---------------- boot / routing */
async function boot() {
  try { const r = await fetch(DATA_URL, { cache: "no-cache" }); if (!r.ok) throw 0; D = await r.json(); }
  catch (e) { $("#app").innerHTML = `<div class="panel"><div class="empty">Could not load <code>${DATA_URL}</code>. Run <code>python nhl_dashboard/fetch_esoccer.py</code>.</div></div>`; return; }
  D.players.forEach((p) => (P[p.name] = p));
  if (D.sport) { SP = D.sport; document.title = SP.name; const h = $(".brand h1"); if (h) h.textContent = SP.name; }
  const gen = new Date(D.generatedAt);
  $("#meta").innerHTML = `<span><span class="live-dot" aria-hidden="true"></span>Stats updated <b id="gen-at">${gen.toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })}</b></span>
    <span>Last result <b>${D.lastMatch ? dtShort(D.lastMatch) : "–"}</b></span>
    <span><a class="nhl-link" href="../">NHL Radar ↗</a></span>
    ${[["esoccer", "eSoccer Radar"], ["ebasketball", "eBasketball Radar"], ["cs2", "CS2 Radar"], ["nba", "NBA Radar"]].filter(([k]) => k !== SP.key).map(([k, l]) => `<span><a class="nhl-link" href="../${k}/">${l} ↗</a></span>`).join("")}
    <button class="theme-btn" id="theme-btn" type="button">Theme</button>`;
  $("#theme-btn").addEventListener("click", () => { const r = document.documentElement; const cur = r.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); r.dataset.theme = cur === "dark" ? "light" : "dark"; try { localStorage.setItem("es-theme", r.dataset.theme); } catch (e) {} route(); });
  window.addEventListener("hashchange", route);
  route();
  startLive();
}
try { const t = localStorage.getItem("es-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) {}

function route() {
  let v = (location.hash || "#summary").slice(1);
  if (!VIEWS.includes(v)) v = "summary";
  document.querySelectorAll(".tab").forEach((a) => a.setAttribute("aria-current", a.getAttribute("href") === "#" + v ? "page" : "false"));
  destroy(charts);
  const app = $("#app");
  const keep = [...app.querySelectorAll("[data-keep]")].map((el) => [el.dataset.keep, el.scrollLeft]);   // the live refresh redraws the page
  ({ summary: viewSummary, analyst: SP.key === "cs2" ? viewFan : viewAnalyst, fan: viewFan, matches: viewMatches, players: viewPlayers, h2h: viewH2H, method: viewMethod })[v](app);
  const view = app.querySelector(".view");
  const iv = SP.key === "cs2" && v === "analyst" ? "fan" : v;
  keep.forEach(([k, x]) => { const el = app.querySelector(`[data-keep="${k}"]`); if (el) el.scrollLeft = x; });
  if (hasLook() && view) { if (v !== "summary") view.insertAdjacentHTML("afterbegin", `<header class="tab-hero"><h2>${{ analyst: "Analyst", matches: "Matches", players: "Players", h2h: "Head-to-head", method: "How it works" }[v]}</h2><p>${SP.draws ? TAB_INTRO[iv] || "" : (TAB_INTRO[iv] || "").replace("win/draw/loss", "win/loss")}</p></header>`); }
  else if (view && TAB_INTRO[iv] && iv !== "fan") view.insertAdjacentHTML("afterbegin", `<p class="tab-intro">${SP.draws ? TAB_INTRO[iv] : TAB_INTRO[iv].replace("win/draw/loss", "win/loss")}</p>`);
  app.querySelectorAll("[data-pl]").forEach((el) => el.addEventListener("click", (e) => { if (e.target.closest("a")) return; openPlayer(el.dataset.pl); }));
}

/* Dec 8: the CS2 Elo model's value picks and underdogs lose live: shown as a warning, numbers from the live record */
/* CS2: series-winner value picks and underdogs stopped on Dec 10 (live −20% and −26%); map picks (Strong, overs) stay */
function cs2Stopped() {
  const r = (T) => { const a = T && T.all; return a && a.settled ? `${a.wins}/${a.settled} (${a.roi >= 0 ? "+" : ""}${Math.round(a.roi * 100)}%)` : "–"; };
  return `<div class="panel" style="padding:10px 12px;font-size:12.5px;border-left:4px solid #e05252"><b>⛔ Series-winner picks stopped (Dec 10).</b> The CS2 model's winner picks went ${r(D.picks)} and its underdogs ${r(D.dogs)} live: Kalshi's price was right more often than our model. What still works: the <b>map picks</b> below (Strong and map overs) and the fast-starter rules in the <a href="#analyst">Analyst</a> tab.</div>`;
}
function cs2Warn() {
  if (SP.key !== "cs2") return "";
  const r = (T) => (T && T.all && T.all.settled ? `${T.all.wins}/${T.all.settled} (${T.all.roi >= 0 ? "+" : "−"}${Math.abs(Math.round(T.all.roi * 100))}%)` : "–");
  return `<div class="panel" style="padding:10px 12px;font-size:12.5px;border-left:4px solid #e05252"><b>⚠️ Don't bet these value picks.</b> The CS2 model's value picks went ${r(D.picks)} and its underdogs ${r(D.dogs)} live since Nov 30: Kalshi's price was right more often than our model. They stay here only as a reference. For CS2 bets use the 🧠 Analyst tab (fast-starter rule, its own record).</div>`;
}

/* ---------------- analyst core */
const MIN_NET = 0.03, MIN_NET_DRAW = 0.06;
const kfee = (p) => Math.ceil(0.07 * p * (1 - p) * 100 - 1e-9) / 100;
function analyze(m) {
  const opts = [
    ["A", `${m.a} wins`, m.ma, m.pa.ask],
    ...(SP.draws ? [["T", "Draw", m.md, m.pt.ask]] : []),
    ["B", `${m.b} wins`, m.mb, m.pb.ask],
  ].map(([k, label, p, ask]) => ({ k, label, p, ask, edge: ask != null && ask > 0 && ask < 1 ? p - ask - kfee(ask) : null }));
  const fire = fireSignals(m).length ? (m.ma >= m.mb ? "A" : "B") : null;
  // net edge after Kalshi's fee; draws need a bigger edge; a 🔥 side goes first
  const ok = opts.filter((o) => o.edge != null && !(o.k === "T" && SP.key === "esoccer") && o.edge >= (o.k === "T" ? MIN_NET_DRAW : SP.minNet || MIN_NET) && Math.min(m.na ?? 99, m.nb ?? 99) >= 6
    && (!SP.band || (o.ask >= SP.band[0] && o.ask <= SP.band[1])));   // CS2: only 35-65c (underdogs lost money in the backtest)
  // eSoccer: no edges over 15 pts, and skip players / pairs the data pick is unreliable on (same rule as the stored Analyst)
  const REL = (D.model && D.model.reliability) || {}, badPick = (nm) => REL.pick && REL.pick[nm] && REL.pick[nm][0] < 0;
  const badPair = REL.pair && REL.pair[[m.a, m.b].sort().join(" vs ")] && REL.pair[[m.a, m.b].sort().join(" vs ")][0] < 0;
  const ok2 = SP.key !== "esoccer" ? ok : badPair ? [] : ok.filter((o) => o.edge <= 0.15 && !badPick(o.k === "A" ? m.a : m.b) && !alertsFor(m, o.k).length);
  const best = ok2.sort((x, y) => (y.k === fire) - (x.k === fire) || y.edge - x.edge)[0] || null;
  if (best) best.fire = best.k === fire;
  // eSoccer (Dec 30): only 🔥 picks. The others lost 13% on 354 picks, in both halves of the record (picks.py fire_split)
  if (best && !best.fire && SP.key === "esoccer") return { opts, best: null, passed: best };
  return { opts, best };
}
function rating(edge) { return edge >= 0.06 ? ["Strong", "rt-strong"] : edge >= 0.035 ? ["Good", "rt-good"] : ["Moderate", "rt-mod"]; }
function reasons(m, pick) {
  const A = P[m.a], B = P[m.b];
  const r = [];
  r.push(`<b>Value:</b> our ${pct(pick.p)} vs ${cents(pick.ask)} on Kalshi (${sgn(Math.round(pick.edge * 100))} pts after the ${cents(kfee(pick.ask))} fee).`);
  if (pick.fire) r.push(`🔥 This side meets a signal that historically wins 70%+.`);
  if (A && B) r.push(`Elo ${m.a} ${Math.round(m.ea)} vs ${m.b} ${Math.round(m.eb)} (${sgn(Math.round(m.ea - m.eb))}).`);
  const [hw, hd, hl] = m.h2h; const hn = hw + hd + hl;
  if (hn) r.push(`Head-to-head: ${m.a} ${hw}W ${SP.draws ? hd + "D " : ""}${hl}L in ${hn} meetings.`);
  const ga = G(A, "d24"), gb = G(B, "d24");
  if (ga && gb && ga.n >= 3 && gb.n >= 3) r.push(`Last 24h: ${m.a} scores ${f2(ga.gf)} / concedes ${f2(ga.ga)} per game; ${m.b} ${f2(gb.gf)} / ${f2(gb.ga)}.`);
  const sub = pick.k === "B" ? B : pick.k === "A" ? A : null;
  if (sub) {
    if (sub.form === "hot" || sub.form === "up") r.push(`${FORM[sub.form].icon} ${sub.name} is ${FORM[sub.form].label.toLowerCase()}: last 10 ${sub.l10} (Elo ${sgn(sub.elo7, 0)} in 7 days).`);
    else r.push(`${sub.name} last 10: ${sub.l10}${sub.streak ? ` · streak ${sub.streak}` : ""}.`);
  } else if (SP.draws) r.push(`Draws happen in ${pct(D.tournaments.find((t) => t.name === m.tour)?.drawRate)} of ${esc(m.tour)} matches.`);
  return r;
}
function matchCard(m, withReasons = true) {
  const { opts, best, passed } = analyze(m);
  const mins = minsTo(m.start);
  const when = mins > 0 ? `in ${mins} min · ${tShort(m.start)}` : `started ${-mins} min ago`;
  const show = !!best && SP.key !== "cs2";   // CS2 winner picks stopped Dec 10
  const [rl, rc] = show ? rating(best.edge) : ["", ""];
  return `<article class="pickc">
    ${hasLook() ? `${vsBanner(m, vsMid(m))}<div class="vsb-i"><span class="dim">${esc(tourShort(m.tour))} · ${when}${m.xg ? ` · exp. score ${m.xg[0].toFixed(1)}–${m.xg[1].toFixed(1)}` : ""}</span> ${kLink(m.id)}${show ? `<span class="rt ${rc}">${best.fire ? "🔥 " : ""}${rl}</span>${sweet(best.edge) ? (SP.key === "esoccer" ? ` <span class="rt rt-good">⭐ Best group</span>` : ` <span class="rt rt-strong" title="Net edge 8–15 pts after the fee: in the real record these won 63% (+26%)">🎯 8+</span>`) : ""}` : ""}</div>` : `<div class="pickc-h">${av(m.a)}<div style="min-width:0"><div class="nm"><span data-pl="${esc(m.a)}" style="cursor:pointer">${esc(m.a)}</span>&nbsp;<span class="dim">vs</span>&nbsp;<span data-pl="${esc(m.b)}" style="cursor:pointer">${esc(m.b)}</span> ${kLink(m.id)}</div>
      <div class="dim" style="font-size:12px">${esc(m.tour)} · ${esc(m.ta)} vs ${esc(m.tb)} · ${when}${m.xg ? ` · exp. score ${m.xg[0].toFixed(1)}–${m.xg[1].toFixed(1)}` : ""}</div></div>${show ? `<span class="rt ${rc}">${best.fire ? "🔥 " : ""}${rl}</span>${sweet(best.edge) ? ` <span class="rt rt-strong" title="Net edge 8–15 pts after the fee: in the real record these won 63% (+26%)">🎯 8+</span>` : ""}` : ""}</div>`}
    <div class="tbl-wrap"><table class="tbl" style="min-width:0"><thead><tr><th class="l">Outcome</th><th>Ours</th><th>Kalshi</th><th>Edge</th></tr></thead><tbody>
      ${opts.map((o) => `<tr style="cursor:default${show && o.k === best.k ? ";font-weight:700" : ""}"><td class="l">${esc(o.label)}</td><td class="pct">${pct(o.p)}</td><td>${cents(o.ask)}</td><td>${edgeCell(o.p, o.ask)}</td></tr>`).join("")}</tbody></table></div>
    ${show && withReasons ? `<div class="pickc-m"><span class="mk mk-point">Pick: ${esc(best.label)}</span></div><ul class="why">${reasons(m, best).map((t) => `<li>${t}</li>`).join("")}</ul>` : show ? "" : (() => {
      if (passed) return `<div class="dim" style="font-size:12px">No pick: ${esc(passed.label)} looks cheap, but it has no 🔥. Picks like that have lost money.</div>`;
      // eSoccer: a side can have value on price but carry red flags; say so instead of "no value"
      const flagged = SP.key === "esoccer" ? analyze(m).opts.find((o) => o.k !== "T" && o.edge != null && o.edge >= MIN_NET && o.edge <= 0.15 && alertsFor(m, o.k).length) : null;
      return flagged ? `<div class="dim" style="font-size:12px">${esc(flagged.label)} has value on price (+${Math.round(flagged.edge * 100)} pts), but the Analyst skips it because of the alerts below.</div>` : `<div class="dim" style="font-size:12px">No value: Kalshi prices are at or above our probabilities.</div>`;
    })()}
    ${SP.key === "esoccer" ? alertLine(m, best ? best.k : (m.ma >= m.mb ? "A" : "B")) : ""}
  </article>`;
}
// a market Kalshi left "open" but with nobody quoting it (every Yes ask at 97c+ or every bid at 0-1c) is dead:
// usually a match that was cancelled or not played, where Kalshi shows "Outcome TBD" and you can't bet
const deadBook = (m) => { const sides = [m.pa, m.pb].filter(Boolean); return !sides.length || sides.every((x) => x.ask == null || x.ask >= 0.97) || sides.every((x) => (x.bid || 0) <= 0.01); };
const upcomingOpen = () => D.upcoming.filter((m) => !started(m) && mInTour(m) && !deadBook(m));

/* ---------------- views */
/* ---------------- ⚽🏀 Game-night look (eSoccer and eBasketball; styles in ../stadium.css). Shirts are drawn with team colours: no official crests. */
const hasLook = () => SP.key === "esoccer" || SP.key === "ebasketball";
/* team -> [shirt, second colour, pattern: s stripes, h hoops, d halves, b sash/band, "" plain] */
const KITS = {
  "Manchester City": ["#6cabdd", "#fff"], Chelsea: ["#0a3fa8", "#fff"], Arsenal: ["#e0101f", "#fff", "v"], "Paris Saint-Germain": ["#0b2350", "#e0213a", "c"], "Olympique de Marseille": ["#f4f8fc", "#2fa4df"], "Manchester Utd": ["#d81e26", "#111"],
  Spurs: ["#f4f6fa", "#132257"], Montpellier: ["#17357f", "#f0642d", "h"], Everton: ["#1346a0", "#fff"], England: ["#f6f8fb", "#cf1b2b"], France: ["#1d2f6f", "#e8313f"], "OL Lyonnes": ["#f6f8fb", "#1c4aa0"], "Olympique Lyon": ["#f6f8fb", "#d3202f"], "RC Lens": ["#d9202c", "#ffd21f", "s"],
  "FC Bayern": ["#dc052d", "#fff"], Leverkusen: ["#e32219", "#111", "h"], Portugal: ["#b3122a", "#0b7a45"], "United States": ["#f6f8fb", "#c8102e", "h"], "Real Madrid": ["#fbfbfd", "#d9b24c"], Spain: ["#c8102e", "#ffc400"], "Crystal Palace": ["#1b458f", "#c4122e", "s"], Flamengo: ["#c8102e", "#111", "h"],
  Universitario: ["#f3e6c0", "#9b1c2e"], Nantes: ["#ffdd1c", "#0a8f45"], "Werder Bremen": ["#1d9053", "#fff"], Hoffenheim: ["#1c63b7", "#fff"], "Nottingham Forest": ["#dd0000", "#fff"], Sunderland: ["#eb172b", "#fff", "s"], Liverpool: ["#c8102e", "#f6eb61"], "River Plate": ["#fbfbfd", "#e3122b", "b"], "Slavia Praha": ["#d7141a", "#fff", "d"],
  Juventus: ["#fbfbfd", "#111", "s"], "Stade Brestois 29": ["#e2001a", "#fff"], "AS Monaco": ["#e51b22", "#fff", "g"], "Toulouse FC": ["#5b2d90", "#fff"], "Boca Juniors": ["#0b3a82", "#fdb913", "c1"], Palmeiras: ["#0b6b40", "#fff"], "Real Betis": ["#0f9b4e", "#fff", "s"], "RCD Mallorca": ["#d91023", "#111"], "Real Sociedad": ["#1563b0", "#fff", "s"],
  "Sevilla FC": ["#fbfbfd", "#d7192d"], "Getafe CF": ["#1159a8", "#fff"], Rennes: ["#dd1f26", "#111"], "OGC Nice": ["#d5152b", "#111", "s"], Strasbourg: ["#159fe0", "#fff"], Benfica: ["#e01a22", "#fff"], Freiburg: ["#c9101c", "#111"], "1. FC Köln": ["#fbfbfd", "#e3001b"], "FC Koln": ["#fbfbfd", "#e3001b"], "CA Osasuna": ["#cf1126", "#14294f"],
  "FC Barcelona": ["#a5123f", "#1a3f94", "s"], "RB Leipzig": ["#fbfbfd", "#dd0741"], Stuttgart: ["#fbfbfd", "#e32219", "h1"], "Mönchengladbach": ["#fbfbfd", "#0a8a47"], Frankfurt: ["#141414", "#e1000f"], "Newcastle Utd": ["#161616", "#fff", "s"], Girona: ["#cf1126", "#fff", "s"], "RC Celta": ["#8fc6ea", "#d5152b"], Brighton: ["#0b5bbf", "#fff", "s"], Fulham: ["#fbfbfd", "#111"],
  "São Paulo": ["#fbfbfd", "#e1121c", "h1"], Estudiantes: ["#e2142b", "#fff", "s"], Botafogo: ["#141414", "#fff", "s"], "Aston Villa": ["#7a1236", "#95bfe5"], Argentina: ["#79b9e8", "#fff", "s"], Brazil: ["#ffdc02", "#0a8a47"], Germany: ["#fbfbfd", "#111"], Italy: ["#1262b8", "#fff"], Netherlands: ["#f36c21", "#fff"], Dortmund: ["#fde100", "#111"], "Atlético Madrid": ["#cb3524", "#fff", "s"], "AC Milan": ["#d8121f", "#111", "s"], Inter: ["#0b50a5", "#111", "s"], Napoli: ["#17a2e5", "#fff"],
};
/* NBA colours: t = side panels */
Object.assign(KITS, Object.fromEntries(`Atlanta Hawks,e03a3e,fff|Boston Celtics,007a33,fff|Brooklyn Nets,16161a,fff|Charlotte Hornets,00788c,fff|Chicago Bulls,ce1141,111|Cleveland Cavaliers,860038,fdbb30|Dallas Mavericks,0b5fc2,c3ccd6|Denver Nuggets,0e2240,fec524|Detroit Pistons,1d42ba,c8102e|Golden State Warriors,1d5fd0,ffc72c|Houston Rockets,ce1141,fff|Indiana Pacers,fdbb30,0a2c5e|Los Angeles Clippers,c8102e,1d428a|LA Clippers,c8102e,1d428a|Los Angeles Lakers,fdb927,552583|Memphis Grizzlies,5d76a9,12173f|Miami Heat,98002e,f9a01b|Milwaukee Bucks,00471b,eee1c6|Minnesota Timberwolves,0c2340,78be20|New Orleans Pelicans,0c2340,d6b27a|New York Knicks,f58426,1455b4|Oklahoma City Thunder,007ac1,ef3b24|Orlando Magic,0077c0,111|Philadelphia 76ers,006bb6,ed174c|Phoenix Suns,3a2378,e56020|Portland Trail Blazers,e03a3e,111|Sacramento Kings,5a2d81,c4ced4|San Antonio Spurs,c4ced4,111|Toronto Raptors,ce1141,111|Utah Jazz,f9ed32,0c2340|Washington Wizards,002b5c,e31837`.split("|").map((x) => { const [n, a, b] = x.split(","); return [n, ["#" + a, "#" + b, "t"]]; })));
const kitOf = (team) => {
  if (KITS[team]) return KITS[team];
  let h = 7; for (const c of String(team || "")) h = (h * 31 + c.charCodeAt(0)) % 360;
  return [`hsl(${h} 65% 42%)`, `hsl(${(h + 150) % 360} 70% 78%)`, ["", "s", "h", "d"][h % 4]];
};
let KIT_N = 0;
function shirt(team, label = "") {
  const [a, b, p = ""] = kitOf(team), id = "k" + ++KIT_N;
  const tank = isBB(), body = tank ? "M19 4v11q0 8-7 12v33h40V27q-7-4-7-12V4h-6q-7 17-14 0Z" : "M22 5 9 11 1 26l11 7 4-5v31h32V28l4 5 11-7-8-15-13-6q-10 8-20 0Z";
  const bars = (xs, f) => xs.map(f).join("");
  const pat = { t: `<path fill="${b}" d="M0 20h17v44H0zM47 20h17v44H47z"/>`, s: bars([20, 32, 44], (x) => `<path fill="${b}" d="M${x - 2.6} 0h5.2v64h-5.2z"/>`), h: bars([20, 34, 48], (y) => `<path fill="${b}" d="M0 ${y}h64v7H0z"/>`), h1: `<path fill="${b}" d="M0 27h64v8H0z"/>`, c1: `<path fill="${b}" d="M0 25h64v12H0z"/>`, d: `<path fill="${b}" d="M32 0h32v64H32z"/>`, b: `<path fill="${b}" d="M8 6h13l38 54H46z"/>`,
    c: `<path fill="#fff" d="M25 0h14v64H25z"/><path fill="${b}" d="M27.5 0h9v64h-9z"/>`, g: `<path fill="${b}" d="M0 0h64L0 64z"/>`, v: `<path fill="${b}" d="M0 0h14v34H0zM50 0h14v34H50z"/>` }[p] || "";
  return `<svg class="shirt" viewBox="0 0 64 64" aria-hidden="true"><defs><clipPath id="${id}"><path d="${body}"/></clipPath></defs><g clip-path="url(#${id})"><path fill="${a}" d="M0 0h64v64H0z"/>${pat}<path fill="#000" opacity=".16" d="M43 0h21v64H46q4-30-3-64Z"/><path fill="#fff" opacity=".16" d="M16 0h7q-6 30-2 64h-5z"/></g><path fill="none" stroke="${b}" stroke-width="2.4" d="${tank ? "M25 4q7 17 14 0M19 4v11q0 8-7 12M45 4v11q0 8 7 12" : "M22 5q10 8 20 0"}"/><path fill="none" stroke="#000" stroke-opacity=".35" d="${body}"/>${label ? `<text x="32" y="46" text-anchor="middle">${esc(label)}</text>` : ""}</svg>`;
}
const mainTeam = (name) => ((P[name] && P[name].teams && P[name].teams[0]) || [name])[0];
const kitAv = (name, size) => `<span class="av ${size} av-kit" aria-hidden="true">${shirt(mainTeam(name), size === "sm" ? "" : initials(name))}</span>`;
const kitVars = (m) => `--ca:${kitOf(m.ta)[0]};--cb:${kitOf(m.tb)[0]}`;
/* win / draw / win bar with the numbers written on it */
function probBar(m) {
  const t = SP.draws ? Math.round(m.md * 100) : null, a = Math.round(m.ma * 100), b = Math.round(m.mb * 100);
  return `<div class="pbar" role="img" aria-label="Our chance: ${esc(m.a)} ${a}%, ${t == null ? "" : `draw ${t}%, `}${esc(m.b)} ${b}%"><i class="a" style="flex:${a}">${a}%</i>${t == null ? "" : `<i class="t" style="flex:${t}">${t}%</i>`}<i class="b" style="flex:${b}">${b}%</i></div><div class="pbar-l"><span>${esc(m.a)}</span>${t == null ? "" : "<span>Draw</span>"}<span>${esc(m.b)}</span></div>`;
}
/* long names shrink to fit instead of breaking: px wide, max size */
const fit = (n, w, max) => `style="font-size:${Math.min(max, Math.floor(w / (String(n).length * 0.5)))}px"`;
const cdTxt = (iso) => { const s = Math.max(0, Math.round((new Date(iso) - Date.now()) / 1000)), h = Math.floor(s / 3600), p2 = (x) => String(x).padStart(2, "0"); return (h ? h + ":" : "") + p2(Math.floor((s % 3600) / 60)) + ":" + p2(s % 60); };
setInterval(() => document.querySelectorAll("[data-cd]").forEach((el) => { el.textContent = cdTxt(el.dataset.cd); }), 1000);
/* face-off banner used on every match card: colours of both teams, shirts, form; the score or the clock in the middle */
function vsBanner(m, mid) {
  const side = (nm, team, k) => { const p = P[nm]; return `<div class="vsb-s ${k}" data-pl="${esc(nm)}">${shirt(team, initials(nm))}<b ${fit(nm, 98, 23)}>${esc(nm)}</b><small>${esc(team)}</small>${p ? resStrip(p.l10.slice(-5)) : ""}</div>`; };
  return `<div class="vsb" style="${kitVars(m)}">${side(m.a, m.ta, "a")}<div class="vsb-m">${mid}</div>${side(m.b, m.tb, "b")}</div>`;
}
function vsMid(m) {
  const mins = minsTo(m.start);
  if (mins > 0) return `<em>VS</em><span>${tShort(m.start)}</span>${mins < 60 ? `<span class="cd" data-cd="${esc(m.start)}">${cdTxt(m.start)}</span>` : ""}`;
  const r = D.recent.find((x) => x.id === m.id);
  return r && r.score ? `<em class="sc">${r.score[0]}–${r.score[1]}</em><span>Final</span>` : r && r.res ? `<em>FT</em><span>Final</span>` : `<em>VS</em><span class="live">● Live</span>`;
}
const sceneSvg = () => {
  const bb = isBB();   // arena with a wooden court, or football stadium
  let crowd = "", s = 11; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 230; i++) crowd += `<circle cx="${(rnd() * 400).toFixed(0)}" cy="${(64 + rnd() * 62).toFixed(0)}" r="${(0.7 + rnd()).toFixed(1)}" fill="${(bb ? ["#fff", "#c9a6ff", "#ffb35c", "#ff8a2b"] : ["#fff", "#9fc3ff", "#ffc83d", "#2bff88"])[Math.floor(rnd() * 4)]}" opacity="${(0.15 + rnd() * 0.5).toFixed(2)}"/>`;
  const lamp = (x) => `<path d="M${x} 24v56" stroke="#33466b" stroke-width="3"/><rect x="${x - 17}" y="12" width="34" height="14" rx="2" fill="#1d2a45"/>${[-11, 0, 11].map((d) => `<circle cx="${x + d}" cy="19" r="4" fill="#fff"/>`).join("")}`;
  const pitch = `<g fill="#fff" opacity=".07">${[-3, -1, 1, 3].map((i) => `<path d="M${200 + i * 36 - 18} 138h36l${i * 62 + 62} 162h-160z"/>`).join("")}</g>
    <g fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="1.6"><path d="M0 146h400M200 146v154"/><ellipse cx="200" cy="212" rx="88" ry="30"/><path d="M0 172h42l-24 78H0M400 172h-42l24 78h18"/></g><ellipse cx="200" cy="212" rx="3.4" ry="2" fill="#fff"/>`;
  const court = `<g stroke="#5a2a08" stroke-opacity=".28">${Array.from({ length: 15 }, (_, i) => `<path d="M${200 + (i - 7) * 34} 138 ${200 + (i - 7) * 66} 300"/>`).join("")}</g><path fill="#5b2ca8" fill-opacity=".75" d="M154 138h92l18 58H136z"/>
    <g fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="1.8"><path d="M0 143h400M154 138l-18 58h128l-18-58"/><path d="M136 196q64 34 128 0"/><path d="M62 138q-10 116 138 118 148-2 138-118"/></g>
    <g><path stroke="#8d7bb5" stroke-width="5" d="M200 70v72"/><rect x="162" y="51" width="76" height="33" rx="3" fill="#fff" fill-opacity=".16" stroke="#fff" stroke-width="2"/><path fill="none" stroke="#fff" stroke-width="1.6" d="M188 62h24v16h-24z"/><path fill="none" stroke="#fff" stroke-opacity=".8" stroke-width="1.2" d="m187 84 6 20h14l6-20M191 90l16 14M209 90l-16 14"/><ellipse cx="200" cy="83" rx="14" ry="3.6" fill="none" stroke="#ff6a1a" stroke-width="3"/></g>`;
  return `<svg class="stad" viewBox="0 0 400 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><defs><linearGradient id="st-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${bb ? "#12062b" : "#071230"}"/><stop offset="1" stop-color="${bb ? "#43208a" : "#143a78"}"/></linearGradient><linearGradient id="st-gr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${bb ? "#e3a05a" : "#1fa052"}"/><stop offset="1" stop-color="${bb ? "#7a3f14" : "#07401f"}"/></linearGradient><linearGradient id="st-bm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
    <path fill="url(#st-sky)" d="M0 0h400v300H0z"/><path fill="${bb ? "#170b33" : "#0a1429"}" d="M0 72Q200 38 400 72v66H0z"/>${crowd}<path fill="${bb ? "#2a1552" : "#0c1a34"}" d="M0 128h400v10H0z"/>
    <path fill="url(#st-gr)" d="M0 138h400v162H0z"/>${bb ? court : pitch}
    <g class="beam l"><path fill="url(#st-bm)" d="M34 22 70 22 250 290 40 290z"/></g><g class="beam r"><path fill="url(#st-bm)" d="M366 22 330 22 150 290 360 290z"/></g>${lamp(50)}${lamp(350)}</svg>`;
};
let SCENE = "";
const scene = () => (SCENE = SCENE || sceneSvg());
function stadiumHero() {
  const ups = upcomingOpen(), m = ups[0];
  if (!m) return `<section class="hero">${scene()}<div class="hero-in"><div class="hero-t">No matches listed right now</div><p>New ones appear here as soon as Kalshi opens them.</p></div></section>`;
  const side = (nm, team, k) => `<div class="hero-s ${k}" data-pl="${esc(nm)}">${shirt(team, initials(nm))}<b ${fit(nm, 104, 28)}>${esc(nm)}</b><small>${esc(team)}</small></div>`;
  const live = D.upcoming.filter((x) => mInTour(x) && started(x) && minsTo(x.start) > (isBB() ? -25 : -14) && !D.recent.some((r) => r.id === x.id));
  const mini = (x, tag, cls, mid) => `<button type="button" class="tick" data-open-match="${esc(x.id)}" style="${kitVars(x)}"><span class="tk-h ${cls}">${tag}</span><span class="tk-r">${shirt(x.ta)}<b>${esc(x.a)}</b><i>${mid[0]}</i></span><span class="tk-r">${shirt(x.tb)}<b>${esc(x.b)}</b><i>${mid[1]}</i></span></button>`;
  const res = D.recent.filter((r) => mInTour(r) && r.score).slice(-12).reverse();
  return `<section class="hero" style="${kitVars(m)}">${scene()}<div class="hero-in">
      <div class="hero-t"><span>${isBB() ? "Next tip-off" : "Next kick-off"}</span><small>${esc(m.tour === "?" ? SP.name.replace(" Radar", "") : m.tour)}</small></div>
      <div class="hero-g">${side(m.a, m.ta, "a")}<div class="hero-c"><span class="cd" data-cd="${esc(m.start)}">${cdTxt(m.start)}</span><small>${tShort(m.start)}</small></div>${side(m.b, m.tb, "b")}</div>
      <div class="hero-p"><small>Our chance to win</small>${probBar(m)}</div>
      <div class="hero-b"><button type="button" class="cta" data-open-match="${esc(m.id)}">Compare players</button><a class="cta ghost" href="${esc(kUrl(m.id))}" target="_blank" rel="noopener">Open Kalshi ↗</a></div></div></section>
    <section class="strip"><h2>Live and coming up</h2><div class="hs" data-keep="up">${live.slice(0, 5).map((x) => mini(x, "● Live", "live", ["", ""])).join("")}${ups.slice(1, 13).map((x) => mini(x, tShort(x.start), "", [pct(x.ma), pct(x.mb)])).join("")}</div></section>
    ${res.length ? `<section class="strip"><h2>Latest results</h2><div class="hs" data-keep="res">${res.map((x) => `<div class="tick" style="${kitVars(x)}"><span class="tk-h">${tShort(x.start)}</span>${[["a", "ta", 0, "A"], ["b", "tb", 1, "B"]].map(([n, t, i, k]) => `<span class="tk-r ${x.res === k ? "win" : ""}">${shirt(x[t])}<b>${esc(x[n])}</b><i>${x.score[i]}</i></span>`).join("")}</div>`).join("")}</div></section>` : ""}`;
}
/* collectible card: the big number is the real Elo rating */
const g1 = (x) => (isBB() && x != null ? x.toFixed(1) : f2(x));
function playerCard(p, i) {
  const g = G(p), away = (Date.now() - new Date(p.lastPlayed)) / 864e5 > 3;
  const s = [[pct(p.winPct), "WIN"], [g1(g && g.gf), isBB() ? "PTS" : "GOALS"], [g1(g && g.ga), "AGAINST"], [p.gp, "GAMES"]];
  return `<button type="button" class="fut ${i < 3 ? "gold" : "silver"}" data-pl="${esc(p.name)}"><span class="fut-in"><span class="fut-top"><span><b>${Math.round(p.elo)}</b><small>ELO</small></span><em>#${i + 1}</em></span>${shirt(mainTeam(p.name), initials(p.name))}<strong ${fit(p.name, 126, 23)}>${esc(p.name)}</strong><span class="fut-g">${s.map(([v, l]) => `<span><b>${v}</b> ${l}</span>`).join("")}</span><span class="fut-f">${away ? `Last played ${dShort(p.lastPlayed.slice(0, 10))}` : resStrip(p.l10.slice(-5))}</span></span></button>`;
}

/* skill web (radar chart): each corner 0-100 = share of the other players with 20+ matches he beats on that stat */
const WEB = [
  ["Attack", (p) => G(p) && G(p).gf, (v) => `${g1(v)} ${U().many} a game`],
  ["Fast start", (p) => G(p) && G(p).h1gf, (v) => `${g1(v)} first-half ${isBB() ? "pts" : "goals"}`],
  ["Form", (p) => { const n = p.l20w + p.l20d + p.l20l; return n ? p.l20w / n : null; }, (v) => `${pct(v)} won, last 20`],
  ["Level", (p) => p.elo, (v) => `Elo ${Math.round(v)}`],
  ["Wins", (p) => p.winPct, (v) => `${pct(v)} won, 30 days`],
  ["Defense", (p) => G(p) && -G(p).ga, (v) => `${g1(-v)} conceded`],
];
function webOf(p) {
  if (!p || p.gp < 20) return null;
  const out = WEB.map(([, f]) => {
    const v = f(p); if (v == null) return null;
    const xs = D.players.filter((q) => q.gp >= 20 && q.name !== p.name).map(f).filter((x) => x != null);
    return xs.length ? { v, s: Math.round((100 * (xs.filter((x) => x < v).length + xs.filter((x) => x === v).length / 2)) / xs.length) } : null;
  });
  return out.every(Boolean) ? out : null;
}
function webPanel(names, title = "Skill web") {
  if (!hasLook()) return "";
  const S = names.map((n, i) => ({ n, k: "ab"[i], w: webOf(P[n]) })).filter((x) => x.w);
  if (!S.length) return "";
  const R = 96, at = (i, r) => { const a = (Math.PI / 3) * i - Math.PI / 2; return [170 + r * Math.cos(a), 128 + r * Math.sin(a)]; };
  const poly = (rs) => rs.map((r, i) => at(i, r).map((x) => x.toFixed(1)).join()).join(" ");
  const skip = names.filter((n) => !S.some((x) => x.n === n));
  return `<section class="panel web"><div class="panel-h"><h3>${title}</h3><span class="sub">Bigger shape = better</span></div><div class="panel-b">
    ${names.length > 1 ? `<div class="web-l">${S.map((x) => `<span><i class="${x.k}"></i>${esc(x.n)}</span>`).join("")}</div>` : ""}
    <svg viewBox="0 0 340 256" role="img" aria-label="Skill web of ${esc(S.map((x) => x.n).join(" and "))}; the numbers are in the table below">
      ${[25, 50, 75, 100].map((r) => `<polygon class="ring${r === 50 ? " mid" : ""}" points="${poly(WEB.map(() => (R * r) / 100))}"/>`).join("")}${WEB.map((_, i) => { const [x, y] = at(i, R); return `<path class="ring" d="M170 128L${x.toFixed(1)} ${y.toFixed(1)}"/>`; }).join("")}
      ${S.map((x) => `<polygon class="shape ${x.k}" points="${poly(x.w.map((q) => (R * q.s) / 100))}"/>`).join("")}
      ${S.map((x) => x.w.map((q, i) => { const [cx, cy] = at(i, (R * q.s) / 100); return `<circle class="dot ${x.k}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4"><title>${esc(x.n)} · ${WEB[i][0]} ${q.s} · ${WEB[i][2](q.v)}</title></circle>`; }).join("")).join("")}
      ${WEB.map(([l], i) => { const [x, y] = at(i, R + 12); return `<text x="${x.toFixed(1)}" y="${(y + (i === 0 ? 0 : i === 3 ? 9 : 5)).toFixed(1)}" text-anchor="${i % 3 === 0 ? "middle" : i < 3 ? "start" : "end"}">${l}</text>`; }).join("")}</svg>
    <table class="web-t"><thead><tr><th scope="col">Skill</th>${S.map((x) => `<th scope="col">${esc(x.n)}</th>`).join("")}</tr></thead><tbody>${WEB.map(([l, , t], i) => `<tr><th scope="row">${l}</th>${S.map((x) => `<td${S.length > 1 && x.w[i].s > S[1 - S.indexOf(x)].w[i].s ? ' class="best"' : ""}><b>${x.w[i].s}</b><small>${t(x.w[i].v)}</small></td>`).join("")}</tr>`).join("")}</tbody></table>
    <p>80 means better than 80% of the players. It describes them; it is not a bet signal.${skip.length ? ` ${skip.map(esc).join(", ")}: fewer than 20 matches, no web yet.` : ""}</p></div></section>`;
}

function viewSummary(app) {
  const pl = D.players.filter((p) => p.gp >= st.minGames && inTour(p));
  const counts = { hot: 0, up: 0, flat: 0, down: 0, cold: 0 }; pl.forEach((p) => counts[p.form]++);
  const lists = ["hot", "cold"].map((f) => [f, pl.filter((p) => p.form === f).sort((a, b) => (f === "hot" ? b.trend - a.trend : a.trend - b.trend)).slice(0, 8)]);
  const val = upcomingOpen().map((m) => ({ m, a: analyze(m) })).filter((x) => x.a.best).sort((x, y) => y.a.best.fire - x.a.best.fire || y.a.best.edge - x.a.best.edge).slice(0, 4);
  app.innerHTML = `<div class="view">
    <div>${tourSeg("tour-seg")}</div>
    ${hasLook() ? stadiumHero() + (upcomingOpen()[0] ? webPanel([upcomingOpen()[0].a, upcomingOpen()[0].b], "Next match: skill web") : "") : ""}
    <section class="kpis">
      <div class="kpi"><div class="lbl">Players</div><div class="val">${pl.length}</div><div class="hint">${st.minGames}+ matches</div></div>
      <div class="kpi"><div class="lbl">Matches analyzed</div><div class="val">${D.matches.toLocaleString("en-US")}</div><div class="hint">last ${D.days} days</div></div>
      ${SP.draws ? `<div class="kpi"><div class="lbl">Draw rate</div><div class="val">${pct(D.model.drawRate)}</div><div class="hint">all tournaments</div></div>` : `<div class="kpi"><div class="lbl">Typical total</div><div class="val">${SP.lines ? Math.round(SP.lines[1] + 0.5) : "–"}</div><div class="hint">median points per game</div></div>`}
      <div class="kpi"><div class="lbl">Upcoming on Kalshi</div><div class="val">${upcomingOpen().length}</div><div class="hint">not started yet</div></div>
    </section>
    <section class="panel"><div class="panel-h"><h2>Form meter</h2><span class="sub">Elo change over 7 days + results vs expectation, last 10</span></div><div class="panel-b">
      <div style="display:flex;height:16px;border-radius:8px;overflow:hidden;gap:2px">${Object.keys(FORM).map((f) => `<div title="${FORM[f].label}: ${counts[f]}" style="flex:${counts[f]};background:var(${FORM[f].v})"></div>`).join("")}</div>
      <div class="legend" style="margin-top:10px">${Object.keys(FORM).map((f) => `${chip(f)} <span class="num" style="margin-right:8px">${counts[f]}</span>`).join("")}</div></div></section>
    <div class="grid g-main">
      <section class="panel"><div class="panel-h"><h2>Top rated</h2><span class="sub">Elo rating</span><a class="right" href="#players" style="font-size:12px">See all →</a></div>
        <div class="panel-b">${hasLook() ? `<div class="hs futs" data-keep="fut">${pl.slice().sort((a, b) => b.elo - a.elo).slice(0, 12).map(playerCard).join("")}</div>` : `<div class="cands">${pl.slice().sort((a, b) => b.elo - a.elo).slice(0, 12).map((p, i) => `<button class="cand" data-pl="${esc(p.name)}" type="button">${av(p.name, "")}
          <span style="min-width:0"><div class="nm"><span class="rank">${i + 1}</span>${esc(p.name)}</div><div class="sub">${p.tours.map(tourShort).join(", ")} · ${p.w}-${p.d}-${p.l}</div><div class="sub" style="margin-top:3px">${chip(p.form)} ${resStrip(p.l10)}</div></span>
          <span class="score"><b class="num">${Math.round(p.elo)}</b><small>Elo</small></span></button>`).join("")}</div>`}</div></section>
      <section class="panel"><div class="panel-h"><h2>Best value now</h2><a class="right" href="#analyst" style="font-size:12px">All matches →</a></div>
        <div class="panel-b" style="display:grid;gap:10px">${SP.key === "cs2" ? cs2Stopped() : val.length ? val.map((x) => matchCard(x.m, false)).join("") : `<div class="empty">No upcoming match with value at the last update.</div>`}</div></section>
    </div>
    ${SP.key === "cs2" ? mapsAnalystPanel() : ""}
    <div class="grid g2">${lists.map(([f, arr]) => `<section class="panel top-${f}"><div class="panel-h trend-head"><h3>${chip(f)}</h3></div><div class="panel-b"><div class="tlist">
      ${arr.map((p) => `<button class="trow" data-pl="${esc(p.name)}" type="button">${av(p.name)}<span><div class="nm">${esc(p.name)}</div><div class="sub">${p.tours.map(tourShort).join(", ")} · Elo ${Math.round(p.elo)} · streak ${p.streak}</div></span>${resStrip(p.l10)}<span class="delta ${p.elo7 >= 0 ? "pos" : "neg"}">${sgn(p.elo7)}</span></button>`).join("") || `<div class="empty">Nobody right now.</div>`}</div></div></section>`).join("")}</div>
    ${(() => { const rows = pl.filter((p) => G(p, "d24") && G(p, "d24").n >= 5).sort((a, b) => G(b, "d24").gf - G(a, "d24").gf).slice(0, 10);
      return rows.length ? `<section class="panel"><div class="panel-h"><h2>Last 24 hours</h2><span class="sub">Drafted.gg scores · most ${U().many} scored per game (5+ matches)</span></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:560px">
      <thead><tr><th class="l">Player</th><th>Matches</th><th>${U().gf}</th><th>${U().ga}</th><th>${U().tot}</th>${SP.draws ? "<th>BTTS</th>" : ""}<th>O${SP.lines[1]}</th></tr></thead><tbody>
      ${rows.map((p) => { const g = G(p, "d24"); return `<tr data-pl="${esc(p.name)}"><td class="l"><span class="pl">${av(p.name)}<b>${esc(p.name)}</b> <span class="dim">${p.tours.map(tourShort).join(", ")}</span></span></td><td>${g.n}</td><td><b>${f2(g.gf)}</b></td><td>${f2(g.ga)}</td><td>${f2(g.tot)}</td>${SP.draws ? `<td>${pct(g.btts)}</td>` : ""}<td>${pct(g.ov ? g.ov[1] : g.o55)}</td></tr>`; }).join("")}</tbody></table></div></div></section>` : ""; })()}
    <section class="panel"><div class="panel-h"><h2>Tournaments</h2></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:420px"><thead><tr><th class="l">Tournament</th><th>Matches</th><th>Players</th><th>Draw rate</th></tr></thead><tbody>
      ${D.tournaments.map((t) => `<tr style="cursor:default"><td class="l">${esc(hasLook() && t.name === "?" ? "Other" : t.name)}</td><td>${t.matches.toLocaleString("en-US")}</td><td>${t.players}</td><td>${pct(t.drawRate)}</td></tr>`).join("")}</tbody></table></div></div></section>
  </div>`;
  bindTour("tour-seg");
}

/* eBasketball: ⭐ best 🔥 picks and the ↩️ rebound rule (paper). Data: data/patterns.json (ebasketball_patterns.py). */
let REB = null;
const isBB = () => SP.key === "ebasketball";
/* 🔥 hot players / 🚫 losing players: their 🔥 picks at 60–80¢ (picks.py fire_players); same "hot" bar as the Ladder */
function firePlayersPanel() {
  const L = ((D.picks || {}).firePlayers || []).filter((x) => x.n >= 5);
  if (!hasLook() || !L.length) return "";
  const idle = (x) => new Date(D.generatedAt) - new Date(x.last) > 7 * 86400000, on = L.filter((x) => !idle(x)), byRoi = (a, b) => b.roi - a.roi;
  const isHot = (x) => x.won / x.n >= 0.85 && x.roi >= 0.10, bad = (x) => x.roi < 0;
  const row = (x) => `<button type="button" class="hp" data-pl="${esc(x.name)}">${shirt(mainTeam(x.name), initials(x.name))}<span><b>${esc(x.name)}</b><small>${x.won} of ${x.n} won</small></span><em>${pct(x.won / x.n)}</em><i class="${x.roi >= 0 ? "pos" : "neg"}">${x.roi >= 0 ? "+" : "−"}${Math.abs(Math.round(x.roi * 100))}%</i></button>`;
  const group = (t, sub, v, k) => (v.length ? `<div class="hp-g ${k}"><h3>${t}</h3><p>${sub}</p>${v.map(row).join("")}</div>` : "");
  return `<section class="panel"><div class="panel-h"><h2>Hot players</h2><span class="sub">Their 🔥 picks at 60–80¢ since Nov 28</span></div><div class="panel-b hp-w">
    ${group("🔥 Hot", "85%+ won and +10% or better", on.filter(isHot).sort(byRoi), "hot")}
    ${group("👍 Winning", "In profit, below the hot bar", on.filter((x) => !isHot(x) && !bad(x)).sort(byRoi), "")}
    ${group("🚫 Losing", "Losing money so far", on.filter(bad).sort((a, b) => a.roi - b.roi), "bad")}
    ${L.some(idle) ? `<p class="hp-n">No 🔥 pick in the last week: ${L.filter(idle).map((x) => `${esc(x.name)} (${x.won}/${x.n})`).join(", ")}.</p>` : ""}
    <p class="hp-n">This is their past record with a 🔥 pick. Being on the list is not a reason to bet without the 🔥. Players with 5+ picks only.</p></div></section>`;
}
/* eSoccer: what the Analyst picks now and why the rest is gone */
function fireOnlyPanel() {
  const S = (D.picks || {}).split;
  if (SP.key !== "esoccer" || !S || !S.fire.settled) return "";
  const row = (n, sub, r, k) => `<div class="fo ${k}"><span><b>${n}</b><small>${sub}</small></span><em>${pct(r.hit)}</em><i class="${r.roi >= 0 ? "pos" : "neg"}">${r.roi >= 0 ? "+" : "−"}${Math.abs(Math.round(r.roi * 100))}%</i></div>`;
  return `<section class="panel"><div class="panel-h"><h2>Only 🔥 picks</h2><span class="sub">Record since Nov 27, after Kalshi's fee</span></div><div class="panel-b">
    ${S.star8.settled ? row("⭐ Best group", `🔥 with an edge of 8+ pts · ${S.star8.wins} of ${S.star8.settled} won`, S.star8, "top") : ""}
    ${row("🔥 Picks", `${S.fire.wins} of ${S.fire.settled} won`, S.fire, "")}
    ${S.noFire.settled ? row("Without 🔥", `${S.noFire.wins} of ${S.noFire.settled} won · no longer shown`, S.noFire, "off") : ""}
    <p class="hp-n" style="margin-top:12px">⭐ is rare lately, and two players, Elmatador and Mavi, made most of that record. Some days have no pick at all.</p></div></section>`;
}
const starPick = (id) => (isBB() && ((D.picks || {}).recent || []).find((r) => r.key === id && r.status === "open" && r.fire && r.ask >= 0.65 && r.ask <= 0.80)) || null;
const rebPick = (id) => (isBB() && REB && REB.picks.find((p) => p.id === id)) || null;
async function rebInit() {
  if (!isBB()) return;
  const had = !!REB;
  try { const r = await fetch(DATA_URL.replace("ebasketball.json", "patterns.json") + "?t=" + Date.now(), { cache: "no-store" }); if (!r.ok) throw 0; REB = await r.json(); }
  catch (e) { return; }
  const box = $("#bb-box"); if (box) box.innerHTML = bbPanels();
  if (!had && $("#pv-seg")) route();   // the Matches tab was drawn before the badges arrived
}
const roiTxt = (x) => (x == null ? "–" : `<b class="${x >= 0 ? "pos" : "neg"}">${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}%</b>`);
const recRow = (n, won, all, cost, roi) => `<tr style="cursor:default"><td class="l">${n}</td><td>${all ? `${won}/${all}` : "–"}</td><td>${all ? pct(won / all) : "–"}</td><td>${cents(cost)}</td><td>${roiTxt(roi)}</td></tr>`;
const recTable = (rows) => `<div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Record</th><th>Won</th><th>Hit</th><th>Price</th><th>Return</th></tr></thead><tbody>${rows}</tbody></table></div>`;
function starWhy(r) {
  const m = D.upcoming.find((u) => u.id === r.key);
  if (!m) return "";
  const A = r.side === "A", h = m.h2h || [0, 0, 0], w = A ? h[0] : h[2], n = h[0] + h[2];
  const gap = Math.round((m.ea - m.eb) * (A ? 1 : -1));
  return `Why: our chance ${pct(r.p)} · ${gap >= 0 ? "+" : "−"}${Math.abs(gap)} Elo${n ? ` · won ${w} of ${n} against this rival` : ""}`;
}
const bbCard = (id, start, title, buy, why) => `<div style="border:1px solid var(--line-soft);border-radius:10px;padding:9px 12px;font-size:13px"><div><b>${title}</b> <span class="dim">· ${tShort(start)}</span></div><div>${buy} ${kLink(id)}</div><div class="dim" style="font-size:12px">${why}</div></div>`;
function bbPanels() {
  if (!isBB()) return "";
  const S = (D.picks || {}).star, open = ((D.picks || {}).recent || []).filter((r) => !started(r) && starPick(r.key));
  const star = S ? `<section class="panel" style="border-left:4px solid #f2a600"><div class="panel-h"><h2>⭐ Best picks: 🔥 at 65–80¢</h2><span class="sub">The Analyst's most accurate group</span></div>
    <div class="panel-b" style="display:grid;gap:10px">${open.map((r) => bbCard(r.key, r.start, esc(r.label), `<span class="dim">${esc(r.game)}</span> · ${cents(r.ask)} when picked`, starWhy(r))).join("") || `<div class="dim" style="font-size:13px">None open right now. About 5 a day.</div>`}
      ${recTable(recRow("Since Nov 27", S.all.wins, S.all.settled, S.all.avgPrice, S.all.roi) + recRow("New, from Dec 30", S.new.wins, S.new.settled, S.new.avgPrice, S.new.roi))}
      <div class="dim" style="font-size:12px">Small, equal stakes. Review at 100 new picks: under 75% won, it stops.</div></div></section>` : "";
  if (!REB) return star;
  const ro = REB.picks.filter((p) => !started(p)), B = REB.backtest;
  return star + `<section class="panel"><div class="panel-h"><h2>↩️ Rebound</h2><span class="sub">Paper test: do not bet yet</span></div>
    <div class="panel-b" style="display:grid;gap:10px"><div style="font-size:13px;color:var(--fg-2)">Back the player who <b>just lost to the same rival</b>, at ${cents(REB.lo)}–${cents(REB.hi)}, unless they are on 3 straight losses. Kalshi's price leans too far toward the last winner.</div>
      ${ro.slice(0, 5).map((p) => bbCard(p.id, p.start, `${esc(p.player)} wins`, `<span class="dim">vs ${esc(p.opp)}</span> · ${cents(p.ask)} at the last update`, `Why: lost the last one to ${esc(p.opp)}`)).join("") || `<div class="dim" style="font-size:13px">None open right now. About 30 a day, once the previous game ends.</div>`}
      ${ro.length > 5 ? `<div class="dim" style="font-size:12px">+${ro.length - 5} more, marked ↩️ in Matches</div>` : ""}
      ${recTable(recRow("Live (paper)", REB.record.won, REB.record.n, REB.record.cost, REB.record.roi) + recRow("Nov 30 – Dec 18", B.old.won, B.old.n, B.old.cost, B.old.roi) + recRow("Dec 19 – 29", B.new.won, B.new.n, B.new.cost, B.new.roi))}
      <div class="dim" style="font-size:12px">It wins only a bit over half the time: the gain comes from the price. Paying 3–4¢ more erases most of it.</div>
      <div style="font-size:13px"><b>Do players take turns?</b> A little. The last winner repeats 51.8% of the time; chance says 54.9% (2,141 rematches).</div></div></section>`;
}
function bbBadges(m) {
  if (minsTo(m.start) <= 0) return "";
  const s = starPick(m.id), r = rebPick(m.id);
  return (s ? `<div style="font-size:12.5px"><span class="rt rt-good">⭐ ${esc(s.label)}</span> <span class="dim">${starWhy(s)}</span></div>` : "")
    + (r ? `<div style="font-size:12.5px"><span class="rt rt-mod">↩️ Rebound: ${esc(r.player)}</span> <span class="dim">lost the last one to ${esc(r.opp)} · paper test</span></div>` : "");
}

/* Pattern filters (paper test). Data: data/safe.json (esoccer_safe.py). */
let SAFE = null;
async function safeInit() {
  if (SP.key !== "esoccer") return;
  try { const r = await fetch(DATA_URL.replace("esoccer.json", "safe.json") + "?t=" + Date.now(), { cache: "no-store" }); if (!r.ok) throw 0; SAFE = await r.json(); }
  catch (e) { return; }
  const box = $("#safe-box"); if (box) box.innerHTML = safePanel();
}
function safePanel() {
  if (!SAFE) return "";
  const roi = (x) => (x == null ? "–" : (x >= 0 ? "+" : "−") + Math.abs(x * 100).toFixed(1) + "%");
  const row = (n, r) => `<tr style="cursor:default"><td class="l">${n}</td><td>${r.n ? `${r.won}/${r.n}` : "–"}</td><td>${r.n ? pct(r.won / r.n) : "–"}</td><td>${cents(r.cost)}</td><td>${roi(r.roi)}</td></tr>`;
  const block = (rule, title, text, buy, none) => {
    const open = SAFE.picks.filter((p) => p.rule === rule && !started(p) && (st.tour === "all" || p.tour === st.tour));
    const card = (p) => `<div style="border:1px solid var(--line-soft);border-radius:10px;padding:9px 12px;font-size:13px">
      <div><b>${esc(p.player)} ${rule === "list80" ? "wins or draws" : "wins"}</b> <span class="dim">vs ${esc(p.opp)} · ${tShort(p.start)}</span></div>
      <div>${buy(p)} · ${cents(p.ask)} at the last update ${kLink(p.id)}</div></div>`;
    return `<div style="display:grid;gap:8px"><div><b>${title}</b><div style="font-size:13px;color:var(--fg-2)">${text}</div></div>
      ${open.slice(0, 4).map(card).join("") || `<div class="dim" style="font-size:13px">${none}</div>`}
      ${open.length > 4 ? `<details><summary style="cursor:pointer;font-size:13px">${open.length - 4} more</summary><div style="display:grid;gap:8px;margin-top:8px">${open.slice(4).map(card).join("")}</div></details>` : ""}
      <div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Record</th><th>Won</th><th>Hit</th><th>Cost</th><th>Return</th></tr></thead><tbody>
      ${row("Live (paper)", SAFE.record[rule])}${row("Nov 30 – Dec 18", SAFE.backtest[rule].old)}${row("Dec 19 – 29", SAFE.backtest[rule].new)}</tbody></table></div></div>`;
  };
  return `<section class="panel"><div class="panel-h"><h2>🛡️ Pattern filters</h2><span class="sub">Info and paper test: do not bet</span></div>
    <div class="panel-b" style="display:grid;gap:18px">
      ${block("list80", "80% list: wins or draws · info only", "Not picks. Right 80%+ of the time, but the price already knows it, so it does not make money. One loss erases about 6 wins.", (p) => `<b>No on ${esc(p.opp)}</b>`, "No match in the 80–90¢ range right now.")}
      ${block("lotta", "Lotta beats Demi · paper test", "The best filter of about 2,500 tested, ahead of its price in both periods. It can still be luck. The price already went from 52¢ to 66¢, so the edge may be closing.", (p) => `Buy <b>Yes on ${esc(p.player)}</b>`, "They have no open match right now.")}
      <div style="font-size:13px"><b>Do players take turns?</b> No. After winning, the same player won the rematch 46.2% of the time and chance says 46.1%. Draws do not follow draws either (16.9%, chance 18.0%).</div>
    </div></section>`;
}

function viewAnalyst(app) {
  const ups = upcomingOpen();
  const analyzed = ups.map((m) => ({ m, a: analyze(m) }));
  const withVal = analyzed.filter((x) => x.a.best).sort((x, y) => y.a.best.fire - x.a.best.fire || y.a.best.edge - x.a.best.edge);
  app.innerHTML = `<div class="view">
    ${aiCore(`Watching ${ups.length} upcoming matches against Kalshi's prices`)}
    <section class="panel"><div class="panel-b" style="display:grid;gap:10px">
      <div style="font-size:13px;color:var(--fg-2)">For each upcoming match the analyst compares our ${SP.draws ? "win / draw / loss" : "win / loss"} probabilities with the Kalshi Yes prices and picks the outcome with the biggest edge (only if it beats the price by 3+ points after Kalshi's fee; ${SP.key === "esoccer" ? "winners only — draws went 0 for 11; " : SP.draws ? "draws need 6+; " : ""}${SP.key === "esoccer" ? "and only when that side has the 🔥" : "a 🔥 side goes first"}). Prices are a snapshot from the last update; matches start every few minutes, so always open <b>Kalshi</b> for the live price.</div>
      ${tourSeg("tour-seg")}
      <div class="legend"><span class="rt rt-strong">Strong</span> +6 pts or more <span class="rt rt-good">Good</span> +3.5 to +6 <span class="rt rt-mod">Moderate</span> +3 to +3.5 · edges are <b>after Kalshi's fee</b></div>
    </div></section>
    ${SP.key === "cs2" ? `${cs2Stopped()}
    ${mapsAnalystPanel()}
    <section class="panel"><div class="panel-h"><h2>Upcoming matches</h2><span class="sub">Info only: no series-winner picks</span></div>
      <div class="panel-b"><div class="ana-top">${analyzed.map((x) => matchCard(x.m, false)).join("") || `<div class="empty">None.</div>`}</div></div></section>
    <details class="panel" style="padding:10px 12px"><summary style="cursor:pointer;font-weight:600">Old record of the stopped winner picks and underdogs</summary><div style="display:grid;gap:12px;margin-top:10px">${trackPanel()}${dogPanel()}</div></details>`
    : `${isBB() ? `<div id="safe-box">${safePanel()}</div>` : ""}${isBB() ? `<div id="bb-box" style="display:grid;gap:20px">${bbPanels()}</div>` : ""}
    ${fireOnlyPanel()}
    ${isBB() ? firePlayersPanel() : ""}
    <section class="panel"><div class="panel-h"><h2>${SP.key === "esoccer" ? "Picks now" : "Value picks"}</h2><span class="sub">${withVal.length} of ${ups.length} upcoming matches</span></div>
      <div class="panel-b">${isBB() && withVal.some((x) => !x.a.best.fire) ? `<div class="dim" style="font-size:12.5px;margin-bottom:8px">Picks without 🔥 are <b>info only</b>: that group has broken even (48% of 390 won).</div>` : ""}<div class="ana-top">${withVal.map((x) => matchCard(x.m)).join("") || `<div class="empty">${SP.key === "esoccer" ? "No 🔥 pick right now. Check back closer to the next matches." : "No value picks among the upcoming matches. Ask for an update closer to the next matches."}</div>`}</div></div></section>
    ${isBB() ? "" : `${firePlayersPanel()}<div id="safe-box">${safePanel()}</div>`}
    <section class="panel"><div class="panel-h"><h2>Other upcoming matches</h2></div>
      <div class="panel-b"><div class="ana-top">${analyzed.filter((x) => !withVal.includes(x)).map((x) => matchCard(x.m, false)).join("") || `<div class="empty">None.</div>`}</div></div></section>
    ${SP.key === "esoccer" ? "" : dogPanel()}
    ${trackPanel()}
    ${mapsAnalystPanel()}`}
  </div>`;
  safeInit(); rebInit();
  bindTour("tour-seg");
  const L = [`Scanning ${ups.length} upcoming ${SP.key === "esoccer" ? "eSoccer" : "eBasketball"} matches against Kalshi's prices.`];
  if (SP.key === "cs2") { startAi(app, ["Series-winner picks are stopped: they lost live. I only show map picks (Strong and map overs), the ones that won."]); return; }
  withVal.slice(0, 4).forEach(({ m, a }) => L.push(`${m.a} vs ${m.b}: ${a.best.label} at ${cents(a.best.ask)}. Edge +${(a.best.edge * 100).toFixed(1)} pts after the fee · ${rating(a.best.edge)[0]}${a.best.fire ? " 🔥" : ""}.`));
  L.push(withVal.length ? `${withVal.length} value ${withVal.length === 1 ? "pick" : "picks"} right now. I only show a pick when my odds beat Kalshi's price after the fee.` : SP.key === "esoccer" ? "No 🔥 pick right now. I pass on the rest, because they lost money. I keep watching." : "No value right now. I keep watching the prices and update every few minutes.");
  startAi(app, L);
}

/* ---------------- 🤖 AI analyst core: animated "JARVIS" that narrates what the bot sees (rule-based lines from the data) */
let AI_T = null;
function aiCore(sub) {
  return `<section class="panel ai-panel"><div class="panel-b ai-wrap">
    <div class="ai-orb" aria-hidden="true"><svg viewBox="0 0 120 120">
      <circle class="ai-r1" cx="60" cy="60" r="54" /><circle class="ai-r2" cx="60" cy="60" r="44" /><circle class="ai-r3" cx="60" cy="60" r="34" />
      <path class="ai-scan" d="M60 6 A54 54 0 0 1 114 60" /><g class="ai-sat"><circle cx="60" cy="16" r="2.6" /></g><g class="ai-sat2"><circle cx="60" cy="26" r="2" /></g>
      <circle class="ai-core" cx="60" cy="60" r="16" /><circle class="ai-core2" cx="60" cy="60" r="7" /></svg></div>
    <div class="ai-txt"><div class="ai-h"><b>CONDOR · AI ANALYST</b><span class="ai-st"><i></i>online</span></div>
      <div class="ai-sub">${sub}</div>
      <div class="ai-say"><span class="ai-line"></span><span class="ai-cur">▍</span></div>
      <div class="ai-eq" aria-hidden="true">${"<i></i>".repeat(14)}</div></div>
  </div></section>`;
}
function startAi(app, lines) {
  clearTimeout(AI_T);
  const el = app.querySelector(".ai-line"), wrap = app.querySelector(".ai-wrap");
  if (!el || !lines.length) return;
  const still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  let i = 0;
  const say = () => {
    if (!document.body.contains(el)) return;
    const t = lines[i++ % lines.length];
    if (still) { el.textContent = t; AI_T = setTimeout(say, 6000); return; }
    let c = 0; wrap.classList.add("talk");
    const type = () => {
      if (!document.body.contains(el)) return;
      el.textContent = t.slice(0, ++c);
      if (c < t.length) AI_T = setTimeout(type, 18 + Math.random() * 22);
      else { wrap.classList.remove("talk"); AI_T = setTimeout(say, 3200 + t.length * 25); }
    };
    type();
  };
  say();
}

/* ---------------- 🧪 CS2 fan rules (paper test, built by cs2_fan.py) */
let FAN = null;
/* 🗓️ matches today / tomorrow with a fast starter (65%+ map-1 wins, 5+ series): info only */
function fanToday(F) {
  const L = F.today; if (!L) return "";
  const day = (iso) => new Date(iso).toLocaleDateString("en-CA"), td = day(new Date().toISOString());
  const pc = (m) => (m[0] ? Math.round((m[1] / m[0]) * 100) + "%" : "–");
  const side = (r, t, m, q, q1) => `<tr style="cursor:default"><td class="l" style="white-space:normal">${r.strong.includes(t) ? "🗺️ " : ""}<b>${esc(t)}</b>${r.fits.filter((f) => f.team === t).map((f) => ` <span class="pv-tag ok">${f.rule === "ss" ? "💪 series rule" : "🎯 map-1 rule"}</span>`).join("")}<br><span class="dim">map 1 won ${m[1]}/${m[0]} (${pc(m)})</span></td><td><a href="${esc(r.url)}" target="_blank" rel="noopener">${q ? cents(q) : "–"}</a></td><td><a href="${esc(r.url1)}" target="_blank" rel="noopener">${q1 ? cents(q1) : "–"}</a></td></tr>`;
  const block = (r) => `<div><div class="dim" style="font-size:12px;margin-bottom:4px"><b>${dtShort(r.start)}</b> · ${esc(r.tour || "")}</div><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%;table-layout:fixed"><thead><tr><th class="l" style="width:58%">Team</th><th>Series</th><th>Map 1</th></tr></thead><tbody>${side(r, r.a, r.ma, r.qa, r.m1a)}${side(r, r.b, r.mb, r.qb, r.m1b)}</tbody></table></div></div>`;
  const today = L.filter((r) => day(r.start) === td), later = L.filter((r) => day(r.start) !== td);
  return `<section class="panel"><div class="panel-h"><h2>🗓️ Fast starters playing</h2><span class="sub">Matches where a team wins map 1 in 65%+ of its series (5+ series) · prices at the last update · info, not picks</span></div>
    <div class="panel-b" style="display:grid;gap:12px">
      <div style="font-weight:700">Today (${today.length})</div>${today.map(block).join("") || `<div class="empty">No fast starter plays later today.</div>`}
      ${later.length ? `<div style="font-weight:700">Tomorrow (${later.length})</div>${later.map(block).join("")}` : ""}
      <div class="dim" style="font-size:12px">🗺️ = fast starter. A green tag means the match fits one of the new paper rules. Only those tags have a tested edge; the rest is the team's record, not a pick.</div>
    </div></section>`;
}
/* 📝 Dec 8 paper rules: tracked live, not bet, until the Dec 29 review */
function fanPaper(F) {
  const P = F.paper; if (!P) return "";
  const pp = (x) => (x >= 0 ? "+" : "−") + "$" + Math.abs(x).toFixed(2), pc = (x) => Math.round(x * 100) + "%";
  const rec = (k) => { const r = P.record[k] || { n: 0, won: 0, pnl: 0, open: 0 }; return r.n ? `${r.won}/${r.n} · <span class="${r.pnl >= 0 ? "pos" : "neg"}"><b>${pp(r.pnl)}</b></span>${r.open ? ` · ${r.open} open` : ""}` : `no results yet${r.open ? ` · ${r.open} open` : ""}`; };
  const bt = (k) => { const b = P.backtest[k]; return `${b.n} bets, won ${pc(b.won)} at ${Math.round(b.price * 100)}¢, <b class="pos">+${pc(b.roi)}</b> (halves +${pc(b.halves[0])} / +${pc(b.halves[1])})`; };
  const rows = P.open.map((p) => `<tr style="cursor:default"><td class="l">${p.rule === "ss" ? "💪" : "🎯"} <b>${esc(p.team)}</b> <span class="dim">vs ${esc(p.opp)} · ${dtShort(p.start)}</span><br><span class="dim">Bet: ${p.rule === "ss" ? `${esc(p.team)} wins the series` : `${esc(p.team)} wins map 1`} · map 1 won ${p.m1[1]}/${p.m1[0]} vs ${p.om1[1]}/${p.om1[0]}</span></td><td><a href="${esc(p.url)}" target="_blank" rel="noopener">${cents(p.ask)}</a></td></tr>`).join("");
  const done = (P.recent || []).slice(0, 15).map((p) => `<tr style="cursor:default"><td class="l">${p.status === "void" ? "–" : p.won ? "✅" : "❌"} ${p.rule === "ss" ? "💪" : "🎯"} <b>${esc(p.team)}</b> <span class="dim">vs ${esc(p.opp)} · ${dtShort(p.start)}</span></td><td>${cents(p.ask)}</td></tr>`).join("");
  return `<section class="panel" style="border-left:4px solid #d9a400"><div class="panel-h"><h2>📝 New rules · paper only</h2><span class="sub">Since Dec 8 · do not bet · live record reviewed on Dec 29</span></div>
    <div class="panel-b" style="display:grid;gap:10px;font-size:13px;line-height:1.55">
      <div>💪 <b>Stronger starter → series.</b> The team wins map 1 in 70%+ of its series (5+ series each) and 30+ pts more often than the rival. Bet: the series.<br><span class="dim">History (Oct 1 – Dec 5): ${bt("ss")}</span><br>Live: ${rec("ss")}</div>
      <div>🎯 <b>Underrated starter → map 1.</b> The team wins map 1 20+ pts more often than the rival, but Kalshi prices its map 1 under 50¢. Bet: map 1 winner.<br><span class="dim">History: ${bt("m1u")} · few cases, so it needs the live check</span><br>Live: ${rec("m1u")}</div>
      ${rows ? `<div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Paper pick (next 36 h)</th><th>Price</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<div class="empty">No match fits the new rules right now.</div>`}
      ${done ? `<details><summary style="cursor:pointer;font-weight:600">Paper results</summary><div class="tbl-wrap" style="margin-top:8px"><table class="tbl" style="min-width:0;width:100%"><tbody>${done}</tbody></table></div></details>` : ""}
    </div></section>`;
}
async function viewFan(app) {
  if (SP.key !== "cs2") { app.innerHTML = `<div class="view"><div class="empty">Fan rules are only for CS2.</div></div>`; return; }
  if (!FAN) {
    app.innerHTML = `<div class="view"><div class="loading">Loading the analyst…</div></div>`;
    try { const r = await fetch(DATA_URL.replace("cs2.json", "fan.json") + "?t=" + Date.now(), { cache: "no-store" }); if (!r.ok) throw 0; FAN = await r.json(); }
    catch (e) { app.innerHTML = `<div class="view"><div class="empty">The new analyst is not built yet: it appears after the next bot run.</div></div>`; return; }
    if (!["fan", "analyst"].includes((location.hash || "").slice(1))) return;
  }
  const F = FAN, RN = F.rules || {}, RP = F.replay || {}, LV = F.record || {};
  const badge = (k) => `<span class="fan-badge${k === "m1" ? "" : " b2"}">${esc(k === "m1" ? "🗺️ Fast starter" : RN[k] || k)}</span>`;
  const isStar = (p) => p.rules.includes("m1") && p.m1 && p.om1 && p.m1[0] && p.om1[0] && p.m1[1] / p.m1[0] - p.om1[1] / p.om1[0] >= 0.3;
  const ofN = (x) => (x && x[0] ? `${x[1]} of ${x[0]}` : "–");
  const rec = (m) => (m && m[0] ? `${m[1]}/${m[0]}` : "–");
  const pp = (x) => (x == null ? "–" : (x >= 0 ? "+" : "−") + Math.round(Math.abs(x) * 100) + "%");
  const roi = (r) => (r && r.n ? r.pnl / r.n : null);
  const usd5 = (r) => (r && r.n ? (r.pnl >= 0 ? "+" : "−") + "$" + Math.abs(r.pnl * 5).toFixed(0) : "–");
  const why = (p) => p.rules.map((k) => k === "m1" ? `${esc(p.team)} won map 1 in ${ofN(p.m1)} series, ${esc(p.opp)} in ${ofN(p.om1)}` : k === "rest" ? `${esc(p.opp)} already played today, ${esc(p.team)} is rested` : `${esc(p.opp)} won ${rec(p.odec)} map-3 deciders: luck Kalshi pays for`).join(" · ");
  const link = (p) => `https://kalshi.com/markets/${SP.series.toLowerCase()}/${SP.kslug}/${String(p.id).toLowerCase()}`;
  const pickRow = (p) => `<tr style="cursor:default"><td class="l">${p.tier === "star" ? '<span class="fan-star">⭐</span> ' : ""}<b class="fan-vs">${esc(p.team)}</b> <span class="dim">vs ${esc(p.opp)}</span><br><span class="dim">${esc(p.tour || "")} · ${dtShort(p.start)}</span><br>${p.rules.map(badge).join("")}<br><span style="font-size:12px">Bet: <b>${esc(p.team)} wins the series</b></span><br><span class="dim" style="font-size:12px">${why(p)}</span></td>
    <td><a href="${link(p)}" target="_blank" rel="noopener"><b>${cents(p.ask)}</b></a><br><span class="dim">${p.mult}x</span></td></tr>`;
  const tbl = (rows, h) => `<div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">${h}</th><th>Kalshi</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  const main = (F.open || []).filter((p) => p.tier !== "watch"), watch = (F.open || []).filter((p) => p.tier === "watch");
  const m = RP.main || {}, st_ = RP.star || {}, wt = RP.watch || {};
  const prow = (x) => { const c = (r) => (r && r.n ? `<b>${r.won}</b>/${r.n} <span class="${r.pnl >= 0 ? "pos" : "neg"}">${pp(roi(r))}</span>` : "–"); return `<tr style="cursor:default"><td class="l">${esc(x.name)}</td><td>${c(x.main)}</td><td>${c(x.star)}</td><td>${c(x.watch)}</td></tr>`; };
  const lrow = (k, name) => { const r = LV[k] || {}; return `<tr style="cursor:default"><td class="l">${name}</td><td>${r.n ? `<b>${r.won}</b>/${r.n}` : "–"}${r.open ? ` <span class="dim">(+${r.open} open)</span>` : ""}</td><td class="${roi(r) == null ? "" : roi(r) >= 0 ? "pos" : "neg"}">${pp(roi(r))}</td></tr>`; };
  const T = F.teams || {};
  const tl = (arr, fmt) => (arr && arr.length ? arr.map((p) => `<div><b>${esc(p.team)}</b> <span class="dim">${fmt(p)}</span></div>`).join("") : '<div class="dim">–</div>');
  const r2 = (x) => `${x[1]}/${x[0]} (${Math.round((100 * x[1]) / x[0])}%)`;
  const hist = [...(F.recent || []), ...(F.replayRecent || [])].filter((p) => p.rules.includes("m1")).slice(0, 40).map((p) => `<tr style="cursor:default"><td class="l">${p.status === "void" ? "–" : p.won ? "✅" : "❌"} ${isStar(p) ? "⭐ " : ""}<b>${esc(p.team)}</b> <span class="dim">vs ${esc(p.opp)} · ${dtShort(p.start)}${p.replay ? " · replay" : ""}</span></td><td>${cents(p.ask)}</td><td class="${p.won ? "pos" : "neg"}">${p.status === "settled" ? pp(p.pnl) : "void"}</td></tr>`).join("");
  app.innerHTML = `<div class="view">
    <p class="tab-intro">${TAB_INTRO.fan}</p>
    ${aiCore(`Studying every CS2 team · ${F.mapSeries || 0} series of map-by-map results`)}
    <section class="panel"><div class="panel-h"><h2>CS2 analyst · fan rules</h2><span class="sub">🧪 Paper test since Dec 6 · not in Best Bets or the phone alerts yet</span></div>
      <div class="panel-b" style="display:grid;gap:12px">
        <div class="fan-kpis">
          <div class="fan-kpi"><b>${m.n ? Math.round((100 * m.won) / m.n) : "–"}%</b><span>🗺️ fast-starter picks won · ${m.won}/${m.n}</span></div>
          <div class="fan-kpi"><b>${pp(roi(m))}</b><span>per bet · ${usd5(m)} at $5</span></div>
          <div class="fan-kpi"><b>${pp(roi(st_))}</b><span>⭐ picks (30+ pts) · ${st_.won}/${st_.n}</span></div>
          <div class="fan-kpi"><b>${pp(roi(wt))}</b><span>👀 watch list · ${wt.won}/${wt.n}</span></div>
        </div>
        <div class="dim" style="font-size:12px">Replayed Oct 1 – Dec 5 with the bot's own code, at Kalshi's last trade before each match + 1¢. The rules were found on Nov 21 – Dec 5 and then checked on Oct 1 – Nov 20, which was never used to find them.</div>
      </div></section>
    <section class="panel"><div class="panel-h"><h2>Picks now</h2><span class="sub">Next 36 h · price at the last update · each pick counts as it stood at kick-off</span></div>
      <div class="panel-b" style="display:grid;gap:10px">${main.length ? tbl(main.map(pickRow).join(""), "🗺️ Pick · series winner") : '<div class="empty">No fast-starter pick in the next 36 hours.</div>'}
        ${watch.length ? `<details><summary style="cursor:pointer;font-size:13px">👀 Watch list (${watch.length}) · these rules alone only break even</summary><div style="margin-top:8px">${tbl(watch.map(pickRow).join(""), "Watch")}</div></details>` : ""}</div></section>
    <section class="panel"><div class="panel-b" style="font-size:13px;line-height:1.6;display:grid;gap:6px">
      <div>${badge("m1")} <b>The main rule.</b> A fast starter is a team that usually wins the first map of its series (15+ pts more often than its opponent, from Kalshi's map-by-map results). <b>The bet is on the series winner, not on map 1.</b> These teams win the series more often than Kalshi expects. On Kalshi's map-1 market the same picks lost (−20%): there the price is worse, and a good map-1 record does not predict the next map 1. Only at <b>35–55¢</b>: above 55¢ the price already includes it.</div>
      <div>${badge("rest")} the favourite when the underdog already played a series earlier today and the favourite did not.</div>
      <div>${badge("dec")} against a team that won 70%+ of its map-3 deciders: deciders are mostly luck, but Kalshi pays for that reputation.</div>
      <div class="dim">⭐ = a fast starter whose map-1 record is 30+ pts better than the opponent's (65% won, +37% since Oct 1). The two rules above only break even alone (👀 watch list). If rules point at both teams, the match is skipped.</div>
    </div></section>
    ${fanToday(F)}
    ${fanPaper(F)}
    <section class="panel"><div class="panel-h"><h2>History</h2><span class="sub">Replayed, $1 per pick · every period on its own</span></div>
      <div class="panel-b" style="display:grid;gap:10px"><div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Period</th><th>🗺️ Fast starter</th><th>⭐ Star</th><th>👀 Watch</th></tr></thead><tbody>${(RP.periods || []).map(prow).join("")}</tbody></table></div>
        <div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Live record (since Dec 6)</th><th>Won</th><th>Profit</th></tr></thead><tbody>${lrow("main", "🗺️ Fast-starter picks")}${lrow("star", "⭐ Star picks")}${lrow("watch", "👀 Watch list")}</tbody></table></div>
        ${hist ? `<div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Latest fast-starter picks</th><th>Price</th><th>$1 →</th></tr></thead><tbody>${hist}</tbody></table></div>` : ""}</div></section>
    <section class="panel"><div class="panel-h"><h2>Team profiles</h2><span class="sub">Teams active in the last 3 weeks · results since September and Kalshi's map-by-map results (${F.mapSeries || 0} series)</span></div>
      <div class="panel-b" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px;font-size:13px;line-height:1.6">
        <div><h3 style="font-size:13px;margin:0 0 4px">🗺️ Strong starters (map 1)</h3>${tl(T.m1, (p) => r2(p.m1))}</div>
        <div><h3 style="font-size:13px;margin:0 0 4px">🐢 Slow starters (map 1)</h3>${tl(T.m1bad, (p) => r2(p.m1))}</div>
        <div><h3 style="font-size:13px;margin:0 0 4px">💪 Strongest (Elo)</h3>${tl(T.elo, (p) => `${p.elo} · ${Math.round(p.win * 100)}% of ${p.n}`)}</div>
        <div><h3 style="font-size:13px;margin:0 0 4px">🔥 Hot streaks</h3>${tl(T.hot, (p) => `${p.streak} in a row`)}</div>
        <div><h3 style="font-size:13px;margin:0 0 4px">❄️ Cold streaks</h3>${tl(T.cold, (p) => `${-p.streak} losses in a row`)}</div>
        <div><h3 style="font-size:13px;margin:0 0 4px">⚡ Beat stronger teams</h3>${tl(T.up, (p) => r2(p.up))}</div>
        <div><h3 style="font-size:13px;margin:0 0 4px">🎲 "Decider kings" (fade them)</h3>${tl(T.dec, (p) => r2(p.dec))}</div>
      </div></section>
    <section class="panel"><div class="panel-h"><h2>What did not work</h2></div><div class="panel-b" style="font-size:13px;line-height:1.55">
      Hot underdogs on a 3+ win streak (+54% where it was found, then −35% on Oct 1 – Nov 20), betting the "decider kings" (−34%), teams that come back after losing map 1, favourites on a winning streak, tired underdogs, the old Elo analyst (−20%, beat the closing price only 17%) and a model mixing everything (no better than Kalshi's price). Kalshi already prices most of what a fan knows.</div></section>
  </div>`;
  const of2 = (x) => (x && x[0] ? `${x[1]} of ${x[0]}` : "?");
  const L = [`I study every CS2 team like a fan: results since September and ${F.mapSeries || 0} series map by map.`];
  main.forEach((p) => L.push(`${p.tier === "star" ? "⭐ " : ""}${p.team} vs ${p.opp}: bet ${p.team} to win the series at ${cents(p.ask)}. ${p.team} won map 1 in ${of2(p.m1)} series, ${p.opp} in ${of2(p.om1)}.`));
  if (!main.length) L.push("No pick in the next 36 hours. I only bet a fast starter at 35–55¢.");
  if (m.n) L.push(`Replay since Oct 1: ${m.won} of ${m.n} picks won, ${pp(roi(m))} per bet at Kalshi's real prices.`);
  L.push("Kalshi's map-1 market is priced worse: the same picks lost 20% there. I only bet the series winner.");
  startAi(app, L);
}

function dataRecordPanel() {
  const all = D.model && D.model.dataPicks;
  if (!all) return "";
  // follows the tournament filter: the same record for the chosen tournament only
  const one = st.tour !== "all" && all.byTour && all.byTour[st.tour];
  const dp = one ? { ...all, d1: one.d1, d7: one.d7 } : all;
  const c = (x) => (x && x[0] ? `<b>${pct(x[1])}</b> <span class="dim">(${Math.round(x[0] * x[1])}/${x[0]})</span>` : "–");
  const row = (lbl, a, b) => `<tr style="cursor:default"><td class="l">${lbl}</td><td>${c(a)}</td><td>${c(b)}</td></tr>`;
  return `<section class="panel"><div class="panel-h"><h2>Data pick record${one ? ` · ${esc(st.tour)}` : st.tour !== "all" ? ` · all tournaments (no data for ${esc(st.tour)} yet)` : " · all tournaments"}</h2><span class="sub">How the "Data pick" on each card did (no prices, no Analyst) · replayed with only pre-match information</span></div>
    <div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0"><thead><tr><th class="l"></th><th>Last 24 h</th><th>Last ${dp.days} days</th></tr></thead><tbody>
    ${row("Winner pick", dp.d1.win, dp.d7.win)}${dp.d7.total && dp.d7.total[0] ? row(`${U().Many} pick (over/under ${dp.line})`, dp.d1.total, dp.d7.total) : ""}${row("🔥 winner picks", dp.d1.fire, dp.d7.fire)}
    ${["Strong", "Lean", "Toss-up"].map((k) => row(`Winner · ${k}`, dp.d1.byConf && dp.d1.byConf[k], dp.d7.byConf[k])).join("")}
    </tbody></table></div>${SP.draws ? `<div class="dim" style="font-size:12px;margin-top:6px">A draw counts as a miss for a winner pick.</div>` : ""}</div></section>`;
}
function viewMatches(app) {
  if (!REB) rebInit();
  const ups = D.upcoming.filter((m) => mInTour(m) && !(minsTo(m.start) > 0 && deadBook(m)));
  const rec = D.recent.filter(mInTour).slice(-80).reverse();
  const resTxt = (m) => (m.res === "A" ? `<b>${esc(m.a)}</b> won` : m.res === "B" ? `<b>${esc(m.b)}</b> won` : "Draw");
  const all = pvList().slice(0, 40).map((x) => ({ ...x, tag: pvTags(x) }));
  const PVF = [["all", "All"], ["fire", "🔥 Fire"], ["Strong", "Strong"], ["Lean", "Lean"], ["Toss-up", "Toss-up"], ["value", "Value on Kalshi"], ...(isBB() ? [["star", "⭐ Best"], ["reb", "↩️ Rebound"]] : [])];
  const count = (f) => all.filter((x) => pvMatch(x, f)).length;
  // a saved filter with no matches right now must not hide everything: fall back to all
  const emptyFilter = st.pvf !== "all" && count(st.pvf) === 0;
  const pv = all.filter((x) => pvMatch(x, emptyFilter ? "all" : st.pvf)).slice(0, 30);
  app.innerHTML = `<div class="view">
    <div>${tourSeg("tour-seg")}</div>
    ${dataRecordPanel()}
    <section class="panel"><div class="panel-h"><h2>Match previews</h2><span class="sub">Who is stronger in each match · started matches stay 30 min with the result and whether the data pick hit · tap "Full comparison" for every stat</span></div>
      <div class="panel-b" style="display:grid;gap:12px"><div class="seg" id="pv-seg" style="flex-wrap:wrap">${PVF.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${st.pvf === v}">${l} <span class="dim">${count(v)}</span></button>`).join("")}</div>
      ${emptyFilter ? `<div class="dim" style="font-size:12.5px">No matches with "${esc((PVF.find((f) => f[0] === st.pvf) || [, st.pvf])[1])}" right now, so all matches are shown.</div>` : ""}
      <div class="ana-top">${pv.map((x) => previewCard(x.m, x.dp, x.pre)).join("") || `<div class="empty">${st.pvf === "all" ? "No upcoming matches listed right now." : "No matches with this label right now."}</div>`}</div></div></section>
    <section class="panel"><div class="panel-h"><h2>Upcoming</h2><span class="sub">Ours vs Kalshi Yes price · ${SP.draws ? "A / Draw / B" : "A / B"}</span></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:900px">
      <thead><tr><th class="l">Start</th><th class="l">Tournament</th><th class="l">Match</th><th>A ours</th><th>A Kalshi</th>${SP.draws ? "<th>Draw ours</th><th>Draw Kalshi</th>" : ""}<th>B ours</th><th>B Kalshi</th><th class="l">H2H (${SP.draws ? "A-D-B" : "A-B"})</th><th title="Expected score from each player's scoring and conceding averages">Exp. score</th><th class="l"></th></tr></thead>
      <tbody>${ups.map((m) => `<tr data-open-match="${esc(m.id)}" style="cursor:pointer${started(m) ? ";opacity:.55" : ""}"><td class="l">${tShort(m.start)}${started(m) ? ' <span class="kal-live">● live</span>' : ""}</td><td class="l">${tourShort(m.tour)}</td>
        <td class="l"><span data-pl="${esc(m.a)}" style="cursor:pointer;font-weight:600">${esc(m.a)}</span> <span class="dim">(${esc(m.ta)})</span> vs <span data-pl="${esc(m.b)}" style="cursor:pointer;font-weight:600">${esc(m.b)}</span> <span class="dim">(${esc(m.tb)})</span></td>
        <td class="pct">${pct(m.ma)}</td><td>${cents(m.pa.ask)} ${started(m) ? "" : edgeCell(m.ma, m.pa.ask)}</td>${SP.draws ? `<td class="pct">${pct(m.md)}</td><td>${cents(m.pt.ask)} ${started(m) ? "" : edgeCell(m.md, m.pt.ask)}</td>` : ""}<td class="pct">${pct(m.mb)}</td><td>${cents(m.pb.ask)} ${started(m) ? "" : edgeCell(m.mb, m.pb.ask)}</td>
        <td class="l">${SP.draws ? m.h2h.join("-") : m.h2h[0] + "-" + m.h2h[2]}</td><td>${m.xg ? `${m.xg[0].toFixed(1)}–${m.xg[1].toFixed(1)}` : "–"}</td><td class="l">${kLink(m.id)}</td></tr>`).join("") || `<tr><td colspan="12"><div class="empty">No upcoming matches listed.</div></td></tr>`}</tbody></table></div>
      <p class="chart-note">Matches that already started at the last update are dimmed; their prices were in-game.</p></div></section>
    <section class="panel"><div class="panel-h"><h2>Latest results</h2></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:640px">
      <thead><tr><th class="l">Time</th><th class="l">Tournament</th><th class="l">Match</th><th class="l">Score</th><th class="l">Result</th></tr></thead>
      <tbody>${rec.map((m) => `<tr style="cursor:default"><td class="l">${dtShort(m.start)}</td><td class="l">${tourShort(m.tour)}</td><td class="l"><span data-pl="${esc(m.a)}" style="cursor:pointer">${esc(m.a)}</span> <span class="dim">(${esc(m.ta)})</span> vs <span data-pl="${esc(m.b)}" style="cursor:pointer">${esc(m.b)}</span> <span class="dim">(${esc(m.tb)})</span></td><td class="l">${scoreTxt(m.score, m.h1)}</td><td class="l">${resTxt(m)}</td></tr>`).join("")}</tbody></table></div></div></section>
  </div>`;
  bindTour("tour-seg");
  $("#pv-seg")?.addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; st.pvf = b.dataset.v; try { localStorage.setItem("pvf_" + location.pathname, st.pvf); } catch (er) { /* ignore */ } route(); });
}

function COLS_() {
  const u = U();
  return [["rank", "#"], ["name", "Player", "l"], ["tours", "Tournament", "l"], ["gp", "GP"], ["w", "W"], ...(SP.draws ? [["d", "D"]] : []), ["l", "L"], ["winPct", "Win%"], ...(SP.draws ? [["ppg", "Pts/GP"]] : []),
    ["elo", "Elo"], ["elo24", "Elo 24h"], ["elo7", "Elo 7d"], ["gf", u.gf], ["ga", u.ga], ["tot", u.tot], ...(SP.draws ? [["btts", "BTTS"]] : []), ["ovm", "O" + SP.lines[1]],
    ["l10", "Last 10", "l"], ["streak", "Streak"], ["form", "Form", "l"]];
}
const FORD = { hot: 4, up: 3, flat: 2, down: 1, cold: 0 };
function viewPlayers(app) {
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>Players</h2><span class="sub" id="pc"></span></div><div class="panel-b" style="display:grid;gap:14px">
    <div class="filters"><label class="fld">Search<input type="search" id="q" value="${esc(st.q)}" placeholder="Name…"></label><div class="fld">Tournament${tourSeg("tour-seg")}</div>
      <label class="fld">Min. GP <input type="number" id="mg" min="0" value="${st.minGames}" style="width:72px"></label></div>
    <div class="tbl-wrap"><table class="tbl" id="pt"><thead><tr>${COLS_().map(([k, l, a]) => `<th class="${a || ""}" data-k="${k}" ${st.sort === k ? `aria-sort="${st.dir < 0 ? "descending" : "ascending"}"` : ""}>${l}</th>`).join("")}</tr></thead><tbody></tbody></table></div>
  </div></section></div>`;
  const draw = () => {
    const q = st.q.toLowerCase();
    const rows = D.players.filter((p) => inTour(p) && p.gp >= st.minGames && (!q || p.name.toLowerCase().includes(q)));
    const k = st.sort;
    const val = (p) => (k === "form" ? FORD[p.form] : k === "tours" ? p.tours.join() : k === "ovm" ? (G(p) && G(p).ov ? G(p).ov[1] : -1) : ["gf", "ga", "tot", "btts"].includes(k) ? (G(p) ? G(p)[k] : -1) : p[k]);
    rows.sort((a, b) => { const x = val(a), y = val(b); return (typeof x === "string" ? x.localeCompare(y) : x - y) * st.dir; });
    $("#pc").textContent = `${rows.length} players`;
    $("#pt tbody").innerHTML = rows.map((p) => `<tr data-pl="${esc(p.name)}"><td>${p.rank}</td><td class="l"><span class="pl">${av(p.name)}<b>${esc(p.name)}</b></span></td><td class="l">${p.tours.map(tourShort).join(", ")}</td>
      <td>${p.gp}</td><td>${p.w}</td>${SP.draws ? `<td>${p.d}</td>` : ""}<td>${p.l}</td><td><b>${pct(p.winPct)}</b></td>${SP.draws ? `<td>${p.ppg.toFixed(2)}</td>` : ""}<td><b>${Math.round(p.elo)}</b></td>
      <td class="${p.elo24 >= 0 ? "pos" : "neg"}">${sgn(p.elo24)}</td><td class="${p.elo7 >= 0 ? "pos" : "neg"}">${sgn(p.elo7)}</td>
      <td>${f2(G(p)?.gf)}</td><td>${f2(G(p)?.ga)}</td><td><b>${f2(G(p)?.tot)}</b></td>${SP.draws ? `<td>${pct(G(p)?.btts)}</td>` : ""}<td>${pct(G(p)?.ov ? G(p).ov[1] : G(p)?.o55)}</td><td class="l">${resStrip(p.l10)}</td><td>${esc(p.streak)}</td><td class="l">${chip(p.form)}</td></tr>`).join("") || `<tr><td colspan="20"><div class="empty">No players match.</div></td></tr>`;
    $("#pt tbody").querySelectorAll("[data-pl]").forEach((el) => el.addEventListener("click", () => openPlayer(el.dataset.pl)));
  };
  $("#q").addEventListener("input", (e) => { st.q = e.target.value; draw(); });
  $("#mg").addEventListener("input", (e) => { st.minGames = +e.target.value || 0; draw(); });
  $("#pt thead").addEventListener("click", (e) => { const th = e.target.closest("th"); if (!th) return; const k = th.dataset.k; if (st.sort === k) st.dir *= -1; else { st.sort = k; st.dir = ["name", "tours", "rank", "l"].includes(k) ? 1 : -1; } $("#pt thead").querySelectorAll("th").forEach((x) => x.removeAttribute("aria-sort")); th.setAttribute("aria-sort", st.dir < 0 ? "descending" : "ascending"); draw(); });
  bindTour("tour-seg");
  draw();
}

function viewH2H(app) {
  const names = D.players.filter(inTour).map((p) => p.name).sort();
  if (!st.h2hA || !names.includes(st.h2hA)) st.h2hA = names[0] || "";
  const rows = D.h2h.filter((r) => r[0] === st.h2hA || r[1] === st.h2hA).map((r) => (r[0] === st.h2hA ? { opp: r[1], w: r[2], d: r[3], l: r[4] } : { opp: r[0], w: r[4], d: r[3], l: r[2] }))
    .map((r) => ({ ...r, n: r.w + r.d + r.l })).sort((a, b) => b.n - a.n);
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-h"><h2>Head-to-head</h2></div><div class="panel-b" style="display:grid;gap:14px">
    <div class="filters"><div class="fld">Tournament${tourSeg("tour-seg")}</div><label class="fld">Player<select id="ha">${names.map((n) => `<option ${n === st.h2hA ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label></div>
    <div class="tbl-wrap"><table class="tbl" style="min-width:560px"><thead><tr><th class="l">Opponent</th><th>Meetings</th><th>W</th>${SP.draws ? "<th>D</th>" : ""}<th>L</th><th>Win%</th><th class="l">Share</th></tr></thead><tbody>
      ${rows.map((r) => `<tr data-pl="${esc(r.opp)}"><td class="l"><span class="pl">${av(r.opp)}<b>${esc(r.opp)}</b></span></td><td>${r.n}</td><td>${r.w}</td>${SP.draws ? `<td>${r.d}</td>` : ""}<td>${r.l}</td><td><b>${pct(r.w / r.n)}</b></td>
        <td class="l"><span style="display:inline-flex;width:160px;height:10px;border-radius:5px;overflow:hidden;gap:1px"><i style="flex:${r.w};background:var(--up)"></i><i style="flex:${r.d};background:var(--gold)"></i><i style="flex:${r.l};background:var(--down)"></i></span></td></tr>`).join("") || `<tr><td colspan="7"><div class="empty">No opponents with 3+ meetings.</div></td></tr>`}</tbody></table></div>
    <div class="legend"><span class="st-res"><i class="W"></i></span> Win ${SP.draws ? '<span class="st-res"><i class="OTL"></i></span> Draw ' : ""}<span class="st-res"><i class="L"></i></span> Loss</div>
  </div></section></div>`;
  bindTour("tour-seg");
  $("#ha").addEventListener("change", (e) => { st.h2hA = e.target.value; route(); });
}

function viewMethod(app) {
  const M = D.model, c = M.calibration;
  const tb = (rows, title) => `<div class="tbl-wrap" style="margin:8px 0 14px"><table class="tbl" style="min-width:420px"><thead><tr><th class="l">${title}: predicted</th><th>Matches</th><th>Avg. predicted</th><th>Actually happened</th><th>Difference</th></tr></thead>
    <tbody>${rows.map((r) => `<tr style="cursor:default"><td class="l">${Math.round(r[0] * 100)}–${Math.min(100, Math.round(r[1] * 100))}%</td><td>${r[2].toLocaleString("en-US")}</td><td>${pct(r[3])}</td><td><b>${pct(r[4])}</b></td><td class="${Math.abs(r[4] - r[3]) <= 0.03 ? "pos" : "neg"}">${sgn((r[4] - r[3]) * 100, 1)} pts</td></tr>`).join("")}</tbody></table></div>`;
  app.innerHTML = `<div class="view"><section class="panel"><div class="panel-b method">
    <h3>Source</h3>
    <p>Kalshi's public API, series <code>${SP.series}</code> (${SP.unit === "point" ? "eBasketball" : "eSoccer"} Game), settled by Drafted.gg. Every match is one Kalshi event with ${SP.draws ? "three markets (player A wins, player B wins, draw)" : "two markets (player A wins, player B wins)"}. Settled markets give the result; open markets give the current Yes price. We keep the last ${D.days} days: ${D.matches.toLocaleString("en-US")} matches from ${dtShort(D.firstMatch)} to ${dtShort(D.lastMatch)}. ${SP.unit === "point" ? "The Valhalla League plays NBA 2K games around the clock." : "Tournaments are EA Sports FC matches of 2×4 minutes played around the clock."}</p>
    <p>Scores come from Drafted.gg's own results pages (the organizer that settles the Kalshi markets), read hour by hour: final score, ${SP.unit === "point" ? "points per quarter" : "goals per half"} and kick-off time. They are matched to the Kalshi results by players and kick-off time. Last run: ${D.drafted ? `${D.drafted.drafted.toLocaleString("en-US")} Drafted matches, ${D.drafted.matched.toLocaleString("en-US")} matched to Kalshi, result agreement ${D.drafted.matched ? pct(D.drafted.agree / D.drafted.matched) : "–"}` : "not available"}. ${U().Many} stats (${U().gf}, ${U().ga}, totals${SP.draws ? ", both teams to score" : ""}, overs) use only matches with a stored score; ratings and probabilities use every Kalshi result.</p>
    <h3>Elo rating</h3>
    <p>Every player starts at 1500. After each match the winner takes points from the loser in proportion to how surprising the result was (K = ${M.K}, larger for a player's first 20 matches). ${SP.draws ? "A draw moves ratings toward each other." : ""} The <b>Elo 24h / 7d</b> columns are the change over the last day and week.</p>
    <h3>${SP.draws ? "Win / draw / loss" : "Win / loss"} probability</h3>
    <p>The Elo gap gives the expected score.${SP.draws ? ` The draw chance is ${pct(M.d0)} for evenly matched players and shrinks as the gap grows (width ${M.w} Elo).` : ""} Because the same pairs meet hundreds of times, the result is then blended with that pair's own head-to-head record, with a weight of ${M.kPair} matches for the Elo prior. All parameters were chosen by minimizing log-loss on the history (the head-to-head weight on the later half only, out of sample).</p>
    ${M.agree ? `<h3 style="margin-top:14px">How the winner pick performs</h3><p class="dim">Leak-free replay of every match (only information known before kick-off). A draw counts as a miss.</p>
    <div class="tbl-wrap"><table class="tbl" style="min-width:0"><thead><tr><th class="l">When</th><th>Matches</th><th>Winner hit</th></tr></thead><tbody>
    ${[["all", "Every match (model pick)"], ["agree", "Elo and head-to-head agree"], ["all3", "Elo, head-to-head and form all agree"], ["disElo", "Elo and H2H disagree: follow Elo"], ["disH2h", "Elo and H2H disagree: follow H2H"], ["p60", "Model 60% or more"], ["p70", "Model 70% or more"]].filter(([k]) => M.agree[k] && M.agree[k][0]).map(([k, l]) => `<tr style="cursor:default"><td class="l">${l}</td><td>${M.agree[k][0].toLocaleString("en-US")}</td><td class="pct">${pct(M.agree[k][1])}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <h3>Form</h3>
    <p>Combines the Elo change over 7 days with results above or below expectation in the last 10 matches. ${chip("hot")} strong rise, ${chip("up")} rising, ${chip("flat")} steady, ${chip("down")} falling, ${chip("cold")} sharp drop.</p>
    <h3>Analyst and edge</h3>
    <p><b>Edge</b> = our probability − the Kalshi Yes price. The analyst picks the outcome with the largest edge after Kalshi's fee if it is at least +3 points (draws +6; a side with a 🔥 signal goes first): Strong +6 or more, Good +3.5 to +6, Moderate +3 to +3.5.</p>
    <h3>How accurate is it? (backtest)</h3>
    <p>Each match was predicted using only the matches before it (${c.n.toLocaleString("en-US")} predictions, players with 10+ prior matches). Multiclass Brier score: ${c.brier} (lower is better; always guessing the average rates scores ${c.brierBase ?? "–"}). Log-loss: ${M.logloss}.</p>
    ${tb(c.win, "Player A wins")}${SP.draws && c.draw.length ? tb(c.draw, "Draw") : ""}
    <h3>Updates and limits</h3>
    <p>New matches start every few minutes, so the prices here are a snapshot of the last update. Use the <b>Kalshi</b> link for the live price. These are statistical estimates, not guarantees.</p>
  </div></section></div>`;
}

/* ---------------- player sheet */
function openPlayer(name) {
  const p = P[name];
  if (!p) return;
  destroy(modalCharts);
  const next = D.upcoming.filter((m) => (m.a === name || m.b === name) && !started(m)).slice(0, 6);
  const opp = D.h2h.filter((r) => r[0] === name || r[1] === name).map((r) => (r[0] === name ? [r[1], r[2], r[3], r[4]] : [r[0], r[4], r[3], r[2]])).sort((a, b) => b[1] + b[2] + b[3] - (a[1] + a[2] + a[3])).slice(0, 8);
  const sh = $("#sheet");
  sh.innerHTML = `
    <div class="sheet-h">${av(name, "lg")}<div><h2 id="sheet-title">${esc(name)}</h2><div class="facts"><span>${p.tours.map((t) => (hasLook() && t === "?" ? "Other" : t)).join(", ")}</span><span>#${p.rank} by Elo</span>${chip(p.form)}<span>Streak ${esc(p.streak)}</span></div></div>
      <button class="close" type="button" aria-label="Close">×</button></div>
    <div class="statline">${[["GP", p.gp], ...(SP.draws ? [["W-D-L", `${p.w}-${p.d}-${p.l}`], ["Win%", pct(p.winPct)], ["Pts/GP", p.ppg.toFixed(2)]] : [["W-L", `${p.w}-${p.l}`], ["Win%", pct(p.winPct)], [U().gf, p.goals && p.goals.all ? p.goals.all.gf.toFixed(1) : "–"]]), ["Elo", Math.round(p.elo)], ["Elo 24h", sgn(p.elo24)], ["Elo 7d", sgn(p.elo7)], ["Last 20", SP.draws ? `${p.l20w}-${p.l20d}-${p.l20l}` : `${p.l20w}-${p.l20l}`]].map(([l, v]) => `<div><small>${l}</small><b>${v}</b></div>`).join("")}</div>
    ${webPanel([name])}
    ${goalsPanel(p)}
    <section class="panel"><div class="panel-h"><h3>Next matches</h3></div><div class="panel-b"><div class="ana-top">${next.map((m) => matchCard(m)).join("") || `<div class="empty">No upcoming match listed on Kalshi.</div>`}</div></div></section>
    <section class="panel"><div class="panel-h"><h3>Daily Elo candles</h3><span class="sub">Green = rating rose that day</span></div><div class="panel-b"><div class="chart-box"><canvas id="m-c"></canvas></div></div></section>
    <div class="grid g2">
      <section class="panel"><div class="panel-h"><h3>Win% by hour (your time)</h3></div><div class="panel-b"><div class="chart-box short"><canvas id="m-h"></canvas></div></div></section>
      <section class="panel"><div class="panel-h"><h3>Teams used</h3></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0"><thead><tr><th class="l">Team</th><th>W</th>${SP.draws ? "<th>D</th>" : ""}<th>L</th><th>Win%</th></tr></thead><tbody>
        ${p.teams.map((t) => `<tr style="cursor:default"><td class="l">${esc(t[0])}</td><td>${t[1]}</td>${SP.draws ? `<td>${t[2]}</td>` : ""}<td>${t[3]}</td><td><b>${pct(t[1] / (t[1] + t[2] + t[3]))}</b></td></tr>`).join("")}</tbody></table></div></div></section>
    </div>
    <section class="panel"><div class="panel-h"><h3>Most frequent opponents</h3></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0"><thead><tr><th class="l">Opponent</th><th>W</th>${SP.draws ? "<th>D</th>" : ""}<th>L</th><th>Win%</th></tr></thead><tbody>
      ${opp.map((o) => `<tr style="cursor:default"><td class="l">${esc(o[0])}</td><td>${o[1]}</td>${SP.draws ? `<td>${o[2]}</td>` : ""}<td>${o[3]}</td><td><b>${pct(o[1] / (o[1] + o[2] + o[3]))}</b></td></tr>`).join("")}</tbody></table></div></div></section>
    <section class="panel"><div class="panel-h"><h3>Last matches</h3></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0"><thead><tr><th class="l">Time</th><th class="l">Opponent</th><th class="l">Team</th><th class="l">Score</th><th class="l">Result</th></tr></thead><tbody>
      ${p.log.slice(-15).reverse().map((r) => `<tr style="cursor:default"><td class="l">${dtShort(r[0])}</td><td class="l">${esc(r[1])}</td><td class="l">${esc(r[2])}</td><td class="l">${r[5] ? `${r[5][0]}–${r[5][1]}` : "–"}</td><td class="l">${resStrip(r[3])} ${r[3]}</td></tr>`).join("")}</tbody></table></div></div></section>`;
  $("#modal").hidden = false; document.body.style.overflow = "hidden"; sh.scrollTop = 0;
  $(".close", sh).addEventListener("click", closeModal);
  sh.querySelectorAll("[data-pl]").forEach((el) => el.addEventListener("click", (e) => { if (!e.target.closest("a")) openPlayer(el.dataset.pl); }));
  candleChart($("#m-c"), p.candles, modalCharts);
  // hours are stored in UTC; convert to the viewer's local hour
  const off = -new Date().getTimezoneOffset() / 60;
  const byH = Array.from({ length: 24 }, () => [0, 0, 0]);
  p.hours.forEach(([h, w, d, l]) => { const lh = (((h + off) % 24) + 24) % 24; byH[lh][0] += w; byH[lh][1] += d; byH[lh][2] += l; });
  const o = baseOpts(); o.plugins.legend.display = false; o.scales.y.ticks.callback = (v) => v + "%"; o.scales.y.max = 100;
  o.plugins.tooltip.callbacks = { label: (it) => { const r = byH[it.dataIndex]; const n = r[0] + r[1] + r[2]; return n ? `${Math.round((100 * r[0]) / n)}% wins · ${r[0]}-${r[1]}-${r[2]}` : "no matches"; } };
  mk($("#m-h"), { type: "bar", data: { labels: byH.map((_, i) => String(i).padStart(2, "0")), datasets: [{ data: byH.map((r) => { const n = r[0] + r[1] + r[2]; return n ? Math.round((100 * r[0]) / n) : null; }), backgroundColor: byH.map((r) => { const n = r[0] + r[1] + r[2]; return n && r[0] / n >= p.winPct ? css("--candle-up") : css("--candle-down"); }), borderRadius: 3 }] }, options: o }, modalCharts);
}
function goalsPanel(p) {
  if (!p.goals) return `<section class="panel"><div class="panel-b dim">No Drafted.gg scores for this player in the stored window yet.</div></section>`;
  const cols = [["d24", "Last 24 h"], ["l10", "Last 10 scored"], ["all", `All scored (${p.goals.all.n})`]];
  const row = (lbl, f) => `<tr style="cursor:default"><td class="l">${lbl}</td>${cols.map(([k]) => `<td>${p.goals[k] ? f(p.goals[k]) : "–"}</td>`).join("")}</tr>`;
  return `<section class="panel"><div class="panel-h"><h3>${U().Many}</h3><span class="sub">From Drafted.gg match scores</span></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0">
    <thead><tr><th class="l"></th>${cols.map(([, l]) => `<th>${l}</th>`).join("")}</tr></thead><tbody>
    ${row("Matches", (g) => g.n)}${row(`${U().Many} for / game`, (g) => `<b>${f2(g.gf)}</b>`)}${row(`${U().Many} against / game`, (g) => f2(g.ga))}${row(`Total ${U().many} / game`, (g) => `<b>${f2(g.tot)}</b>`)}
    ${row(`1st-half ${U().many} for`, (g) => f2(g.h1gf))}${SP.draws ? row("Both score", (g) => pct(g.btts)) : ""}${SP.lines.map((ln, i) => row("Over " + ln, (g) => pct(g.ov ? g.ov[i] : g[["o45", "o55", "o65"][i]]))).join("")}${SP.draws ? row("Clean sheet", (g) => pct(g.cs)) : ""}
    </tbody></table></div></div></section>`;
}
function closeModal() { destroy(modalCharts); $("#modal").hidden = true; document.body.style.overflow = ""; }
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#modal").hidden) closeModal(); });
document.addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });

/* ---------------- LIVE MODE: Kalshi + Drafted.gg through the radar-live Cloudflare Worker ---------------- */
const PROXY = "https://radar-live.kenneth-tp.workers.dev";
const LIVE = { on: false, last: null, err: null, busy: false, timer: null, ticks: 0 };
const MONTHS = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
let H2H = null;   // "A|B" (sorted) -> [wins first, draws, wins second]

function h2hKey(a, b) { return a < b ? a + "|" + b : b + "|" + a; }
function buildH2H() { H2H = new Map(); D.h2h.forEach((r) => H2H.set(h2hKey(r[0], r[1]), [r[2], r[3], r[4]])); }
function pairRec(a, b) { const r = H2H.get(h2hKey(a, b)) || [0, 0, 0]; return a < b ? r : [r[2], r[1], r[0]]; }
function expected(ra, rb) { return 1 / (1 + Math.pow(10, (rb - ra) / 400)); }
function modelProbs(a, b) {
  const M = D.model, ra = P[a] ? P[a].elo : 1500, rb = P[b] ? P[b].elo : 1500;
  const e = expected(ra, rb), pd0 = M.d0 * Math.exp(-Math.pow((ra - rb) / M.w, 2));
  let pa = Math.max(1e-4, e - pd0 / 2), pb = Math.max(1e-4, 1 - e - pd0 / 2), pd = pd0;
  const s = pa + pb + pd; pa /= s; pb /= s; pd /= s;
  const rec = pairRec(a, b), n = rec[0] + rec[1] + rec[2], k = M.kPair || 40;
  if (n) { pa = (rec[0] + k * pa) / (n + k); pd = (rec[1] + k * pd) / (n + k); pb = (rec[2] + k * pb) / (n + k); }
  return { pa, pd, pb, rec, ra, rb };
}
const money = (x) => (x == null || x === "" ? null : Math.round(parseFloat(x) * 10000) / 10000);

function parseKalshi(markets) {
  const ev = new Map();
  markets.forEach((m) => { const a = ev.get(m.event_ticker) || []; a.push(m); ev.set(m.event_ticker, a); });
  const out = [];
  ev.forEach((ms, et) => {
    const suf = et.split("-")[1] || "";
    if (!/^\d{2}[A-Z]{3}\d{6}[A-Z0-9]+$/.test(suf)) return;
    const rules = ms[0].rules_primary || "";
    const tour = (rules.match(/professional (.+?)(?: (?:January|February|March|April|May|June|July|August|September|October|November|December))? \d{4}\b/) || [0, "?"])[1];
    const tm = rules.match(/scheduled for (\w{3} \d{1,2}, \d{4}) at (\d{1,2}:\d{2} [AP]M) (E[SD]T)/);
    let start;
    if (tm) start = new Date(tm[1] + " " + tm[2] + (tm[3] === "EST" ? " GMT-0500" : " GMT-0400"));
    else start = new Date(Date.UTC(2000 + +suf.slice(0, 2), MONTHS[suf.slice(2, 5)], +suf.slice(5, 7), +suf.slice(7, 9) + 5, +suf.slice(9, 11)));
    let tie = null; const sides = {};
    ms.forEach((m) => {
      const code = m.ticker.split("-").pop();
      if (code === "TIE") { tie = m; return; }
      if (SP.teams) { const tt = (m.title || "").match(/^(.*) wins$/); if (tt) sides[code] = { team: tt[1], player: tt[1], m }; return; }
      const t = (m.title || "").match(/^(.*) \((.+)\) wins$/);
      if (t) sides[code] = { team: t[1], player: t[2], m };
    });
    const codes = Object.keys(sides);
    if (codes.length !== 2 || (SP.draws && !tie)) return;
    tie = tie || {};
    const rv = rules.match(/in the (.+?) \((.+?)\) vs (.+?) \((.+?)\) professional/);
    if (rv) codes.sort((x) => (sides[x].player === rv[2] ? -1 : 1));
    let tourT = null;
    if (SP.teams) { const tr = rules.match(/wins the (.+?): (.+?) vs\.? (.+?) (?:CS2 )?match/); if (tr) { tourT = tr[1]; codes.sort((x) => (sides[x].player === tr[2] ? -1 : 1)); } }
    const A = sides[codes[0]], B = sides[codes[1]];
    const res = A.m.result === "yes" ? "A" : B.m.result === "yes" ? "B" : tie.result === "yes" ? "T" : null;
    const open = [A.m, B.m, tie].some((m) => m && m.status === "active");
    out.push({ id: et, tour: tourT || tour, start: start.toISOString().slice(0, 16) + "Z", a: A.player, b: B.player, ta: A.team, tb: B.team, res, open,
      pa: { ask: money(A.m.yes_ask_dollars), bid: money(A.m.yes_bid_dollars) }, pb: { ask: money(B.m.yes_ask_dollars), bid: money(B.m.yes_bid_dollars) },
      pt: { ask: money(tie.yes_ask_dollars), bid: money(tie.yes_bid_dollars) } });
  });
  return out;
}

async function getJSON(path) { const r = await fetch(PROXY + path, { cache: "no-store" }); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }
async function kalshiMarkets(q) {
  let all = [], cursor = "";
  for (let i = 0; i < 5; i++) {
    const d = await getJSON("/kalshi/markets?series_ticker=" + SP.series + "&limit=1000&" + q + (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""));
    all = all.concat(d.markets || []); cursor = d.cursor;
    if (!cursor || !(d.markets || []).length) break;
  }
  return all;
}

/* apply a newly settled match to ratings, records and lists */
function applyResult(m) {
  const K = D.model.K;
  [m.a, m.b].forEach((n) => { if (!P[n]) { const p = { name: n, tours: [m.tour], gp: 0, w: 0, d: 0, l: 0, winPct: 0, ppg: 0, elo: 1500, elo24: 0, elo7: 0, form: "flat", trend: 0, streak: "", l10: "", l20w: 0, l20d: 0, l20l: 0, teams: [], hours: [], candles: [], log: [], goals: null, rank: 0 }; P[n] = p; D.players.push(p); } });
  const A = P[m.a], B = P[m.b];
  const s = m.res === "A" ? 1 : m.res === "T" ? 0.5 : 0, e = expected(A.elo, B.elo);
  A.elo += K * (s - e); B.elo -= K * (s - e); A.elo24 += K * (s - e); B.elo24 -= K * (s - e); A.elo7 += K * (s - e); B.elo7 -= K * (s - e);
  [[A, m.b, m.ta, s], [B, m.a, m.tb, 1 - s]].forEach(([p, opp, team, sc]) => {
    const r = sc === 1 ? "W" : sc === 0.5 ? "D" : "L";
    p.gp++; p[r === "W" ? "w" : r === "D" ? "d" : "l"]++; p.winPct = p.w / p.gp; p.ppg = (3 * p.w + p.d) / p.gp;
    p.l10 = (p.l10 + r).slice(-10);
    const m2 = p.streak.match(/^([WDL])(\d+)$/); p.streak = m2 && m2[1] === r ? r + (+m2[2] + 1) : r + "1";
    p.log.push([m.start, opp, team, r, m.id, null]); if (p.log.length > 40) p.log.shift();
    p.lastPlayed = m.start;
  });
  const key = h2hKey(m.a, m.b), rec = H2H.get(key) || [0, 0, 0];
  const firstIsA = m.a < m.b; rec[m.res === "T" ? 1 : (m.res === "A") === firstIsA ? 0 : 2]++; H2H.set(key, rec);
  D.recent.push({ id: m.id, tour: m.tour, start: m.start, a: m.a, b: m.b, ta: m.ta, tb: m.tb, res: m.res, score: null, h1: null });
  if (D.recent.length > 400) D.recent.shift();
  D.matches++; D.lastMatch = m.start;
}

/* scores for the current and previous hour from Drafted.gg */
async function liveScores() {
  const now = new Date(), from = new Date(now.getTime() - 2 * 3600e3);
  const df = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate(), from.getUTCHours())).toISOString();
  const dt = now.toISOString();
  for (const slug of SP.drafted) {
    // the page lists at most 10 matches: read the last 2 hours in 20-minute slices
    for (let t = new Date(df).getTime(); t < now.getTime(); t += 20 * 60e3) {
      const a = new Date(t).toISOString(), b = new Date(Math.min(t + 20 * 60e3 - 1000, now.getTime())).toISOString();
      try {
        const r = await fetch(PROXY + "/drafted/" + slug + "?df=" + a + "&dt=" + b, { cache: "no-store" });
        if (!r.ok) continue;
        const html = (await r.text()).replace(/\\"/g, '"');
        const re = /"children":"Match (\d+)"\}\],\["\$","\$L[0-9a-z]+",null,\{"date":"\$D([0-9T:.\-]+Z)"\}\],\["\$","div",null,\{"className":"[^"]*","children":"(\d+) - (\d+)"\}\]/g;
        let m;
        while ((m = re.exec(html))) {
          const when = m[2].slice(0, 16) + "Z", sa = +m[3], sb = +m[4];
          // players: the two names right before this match in the payload
          const before = html.slice(Math.max(0, m.index - 4000), m.index);
          const names = [...before.matchAll(/"uppercase text-3\.5xl[^"]*","children":"([^"]+)"/g)].map((x) => x[1]);
          const after = html.slice(m.index, m.index + 4000);
          const bName = (after.match(/"uppercase text-3\.5xl[^"]*","children":"([^"]+)"/) || [])[1];
          const aName = names[names.length - 1];
          if (!aName || !bName) continue;
          const rec = D.recent.find((x) => !x.score && ((x.a === aName && x.b === bName) || (x.a === bName && x.b === aName)) && Math.abs(new Date(x.start) - new Date(when)) < 7 * 60e3);
          if (rec) rec.score = rec.a === aName ? [sa, sb] : [sb, sa];
        }
      } catch (e) { /* skip slice */ }
    }
  }
}


const SITE_URL = "https://kennethtp-maker.github.io/Condor_bet3.0/";
function toast(msg) {
  let t = $("#toast");
  if (!t) { document.body.insertAdjacentHTML("beforeend", '<div id="toast" class="toast" role="status" aria-live="polite"></div>'); t = $("#toast"); }
  t.innerHTML = msg; t.classList.add("show");
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("show"), 5000);
}
function setGenLabel() { const el = $("#gen-at"); if (el) el.textContent = new Date(D.generatedAt).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }); }

async function reloadBase() {
  const r = await fetch(DATA_URL + "?t=" + Date.now(), { cache: "no-store" });
  if (!r.ok) return false;
  const nd = await r.json();
  if (nd.generatedAt === D.generatedAt) return false;
  D = nd; P = {}; H2H = null;
  D.players.forEach((p) => (P[p.name] = p));
  if (D.sport) SP = D.sport;
  setGenLabel();
  return true;
}

/* home-screen apps keep old code in memory: if a newer version was published, reload the page */
const CODE_V = ((document.currentScript && document.currentScript.src) || "").split("?v=")[1] || "";
async function checkCodeVersion() {
  if (!CODE_V) return;
  try {
    const html = await (await fetch(location.pathname + "?cv=" + Date.now(), { cache: "no-store" })).text();
    const v = (html.match(/(?:app|esoccer)\.js\?v=([A-Za-z0-9]+)/) || [])[1];
    if (v && v !== CODE_V) location.reload();
  } catch (e) { /* offline: keep going */ }
}
async function liveTick(manual) {
  if (LIVE.busy) return;
  LIVE.busy = true; paintLive("updating…");
  const btn = $("#refresh-btn");
  if (manual && btn) { btn.disabled = true; btn.textContent = "Refreshing…"; }
  let base = false, newRes = 0, changed = 0, newMatches = 0;
  try {
    if (manual || LIVE.ticks % 30 === 0) base = await reloadBase().catch(() => false);
    if (!H2H) buildH2H();
    const since = Math.floor((new Date(D.lastMatch || Date.now() - 3600e3).getTime() - 10 * 60e3) / 1000);
    const [openM, closedM] = await Promise.all([kalshiMarkets("status=open"), kalshiMarkets("min_close_ts=" + since)]);
    const seen = new Set(D.recent.map((m) => m.id));
    const fresh = parseKalshi(closedM).filter((m) => m.res && !seen.has(m.id)).sort((x, y) => x.start.localeCompare(y.start));
    fresh.forEach(applyResult); newRes = fresh.length;
    const prev = new Map(D.upcoming.map((m) => [m.id, m]));
    D.upcoming = parseKalshi(openM).filter((m) => m.open && !m.res).sort((x, y) => x.start.localeCompare(y.start)).map((m) => {
      const old = prev.get(m.id);
      if (!old) newMatches++;
      else if (old.pa.ask !== m.pa.ask || old.pb.ask !== m.pb.ask || (old.pt && m.pt && old.pt.ask !== m.pt.ask)) changed++;
      const pr = modelProbs(m.a, m.b);
      const ga = P[m.a] && P[m.a].goals && P[m.a].goals.all, gb = P[m.b] && P[m.b].goals && P[m.b].goals.all;
      return Object.assign(m, { ma: pr.pa, md: pr.pd, mb: pr.pb, h2h: pr.rec, ea: pr.ra, eb: pr.rb, xg: ga && gb ? [(ga.gf + gb.ga) / 2, (gb.gf + ga.ga) / 2] : null });
    });
    D.h2h = [...H2H.entries()].filter(([, v]) => v[0] + v[1] + v[2] >= 3).map(([k, v]) => [...k.split("|"), ...v]);
    D.players.sort((a, b) => b.elo - a.elo).forEach((p, i) => (p.rank = i + 1));
    if (manual || LIVE.ticks % 3 === 0) await liveScores();
    LIVE.on = true; LIVE.err = null; LIVE.last = Date.now(); LIVE.ticks++;
    if ($("#modal").hidden && !document.activeElement?.matches?.("input, select")) route();
    if (manual) toast(`✓ Updated · ${D.upcoming.length} upcoming matches · ${changed} prices changed · ${newMatches} new · ${newRes} new results${base ? " · new stats loaded" : ""}`);
  } catch (e) {
    LIVE.err = String(e.message || e);
    if (manual) toast(LIVE.on ? `Could not reach live data (${esc(LIVE.err)}). Try again in a moment.` : `Live refresh works on the website: <a href="${SITE_URL}${SP.key}/" target="_blank" rel="noopener">open the live ${esc(SP.name)} ↗</a>`);
  } finally {
    LIVE.busy = false; paintLive();
    if (btn) { btn.disabled = false; btn.textContent = "Refresh"; }
  }
}
function paintLive(msg) {
  const el = $("#live-st"); if (!el) return;
  if (msg) { el.textContent = msg; return; }
  if (LIVE.err && !LIVE.on) { el.textContent = "snapshot only"; el.title = "Live data unavailable here: " + LIVE.err; return; }
  const s = LIVE.last ? Math.round((Date.now() - LIVE.last) / 1000) : null;
  el.innerHTML = `<span class="kal-live">●</span> Live · ${s == null ? "–" : s < 60 ? s + " s ago" : Math.round(s / 60) + " min ago"}`;
}
function startLive() {
  const meta = $("#meta");
  meta.insertAdjacentHTML("afterbegin", `<span id="live-st">connecting…</span><button class="theme-btn" id="refresh-btn" type="button">Refresh</button>`);
  $("#refresh-btn").addEventListener("click", () => { checkCodeVersion(); liveTick(true); });
  liveTick(true);
  checkCodeVersion();
  LIVE.timer = setInterval(() => { if (!document.hidden) liveTick(false); }, 20000);

  const resume = () => { if (!document.hidden) checkCodeVersion(); if (!document.hidden && LIVE.on && Date.now() - (LIVE.last || 0) > 10000) liveTick(true); };
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("pageshow", (e) => { if (e.persisted) resume(); });
  window.addEventListener("focus", resume);
  setInterval(paintLive, 1000);
}

/* ---------------- Analyst track record (built by picks.py) ---------------- */
/* CS2 map markets (experimental, own Analyst): over 2.5 maps, 2-0, map winner */
function mapPickOk(x) {
  const m = D.upcoming.find((u) => u.id === x.id);
  if (!m || started(m) || x.ask == null || x.bid == null || x.ask - x.bid > 0.06 || x.ask < 0.35 || x.ask > 0.65) return false;
  return x.p - x.ask - kfee(x.ask) >= 0.05;
}
function mapsTable(rows, withGame) {
  return `<div class="tbl-wrap"><table class="tbl nba-t" style="min-width:0;width:100%"><thead><tr><th class="l">Market</th><th>Ours</th><th>Kalshi</th><th>Edge</th></tr></thead><tbody>
    ${rows.map((x) => { const e = x.ask != null ? x.p - x.ask - kfee(x.ask) : null; const m = withGame ? D.upcoming.find((u) => u.id === x.id) : null;
      return `<tr style="cursor:default"><td class="l"><b>${esc(x.label)}</b>${m ? `<br><span class="dim">${esc(m.a)} vs ${esc(m.b)} · ${tShort(m.start)}</span>` : ""}</td><td><b>${pct(x.p)}</b></td><td><a href="${esc(x.url)}" target="_blank" rel="noopener">${cents(x.ask)}</a>${x.bid != null && x.ask != null && x.ask - x.bid > 0.06 ? '<br><span class="dim" style="font-size:11px">thin</span>' : ""}</td><td class="${e == null ? "dim" : e >= 0.05 ? "pv-pos" : e <= -0.02 ? "pv-neg" : "dim"}">${e == null ? "–" : (e > 0 ? "+" : "") + Math.round(e * 100)}</td></tr>`; }).join("")}</tbody></table></div>`;
}
function mapsAnalystPanel() {
  if (!SP.teams || !D.mapProps) return "";
  const picks = D.mapProps.filter(mapPickOk).sort((a, b) => (b.p - b.ask) - (a.p - a.ask)).slice(0, 12);
  const T = D.mapPicks && D.mapPicks.all;
  return `<section class="panel"><div class="panel-h"><h2>Map markets · experimental Analyst</h2><span class="sub">Over 2.5 maps, 2-0 and map winners from our series model · only real books (spread ≤ 6¢), price 35–65¢, net edge 5+ · its own record</span></div>
    <div class="panel-b" style="display:grid;gap:10px">${picks.length ? mapsTable(picks, true) : `<div class="empty">No map market with enough value and a real book right now.</div>`}
    ${T ? `<div class="dim" style="font-size:12.5px">Record: ${T.picks} picks · ${T.settled} settled · hit ${pct(T.hit)} · ${T.settled ? (T.pnl >= 0 ? "+" : "−") + "$" + Math.abs(T.pnl).toFixed(2) : "–"} ($1 per pick). These markets are thin, so treat them as a test.</div>` : ""}</div></section>`;
}
/* ---------------- Underdog Analyst (CS2 real, eBasketball paper test) */
function dogRule(m) {
  if (SP.key === "esoccer") {   // paper test: 20-35c underdog on a good day vs a favourite on a bad day
    if (Math.min(m.na ?? 0, m.nb ?? 0) < 6) return null;
    const qa = m.pa && m.pa.ask, qb = m.pb && m.pb.ask;
    if (!qa || !qb || qa === qb) return null;
    const k = qa < qb ? "A" : "B", q = k === "A" ? qa : qb;
    if (q < 0.2 || q >= 0.35) return null;
    const dog = k === "A" ? m.a : m.b, fav = k === "A" ? m.b : m.a, dr = dayRecord(dog, m.start), fr = dayRecord(fav, m.start);
    if (!dr || !fr || dr.n < 3 || fr.n < 3 || !(dr.w > dr.l) || !(fr.l > fr.w)) return null;
    const p = k === "A" ? m.ma : m.mb;
    return { k, team: dog, opp: fav, p, q, e: p - q - kfee(q), why: `${dog} ${dr.w}-${dr.d}-${dr.l} today vs ${fav} ${fr.w}-${fr.d}-${fr.l}` };
  }
  if (!["cs2", "ebasketball"].includes(SP.key) || Math.min(m.na ?? 0, m.nb ?? 0) < 6) return null;
  const qa = m.pa && m.pa.ask, qb = m.pb && m.pb.ask;
  if (!qa || !qb || qa === qb) return null;
  const k = qa < qb ? "A" : "B", q = k === "A" ? qa : qb, p = k === "A" ? m.ma : m.mb;
  if (q < 0.35 || q >= 0.5) return null;
  const e = p - q - kfee(q), h = m.h2h || [0, 0, 0], dw = k === "A" ? h[0] : h[2], dl = k === "A" ? h[2] : h[0];
  let why = null;
  if (SP.key === "cs2") { if (e >= 0.05) why = `our model ${pct(p)} vs ${cents(q)} (+${Math.round(e * 100)} after fee)`; }
  else if (p >= 0.5) why = `our model makes them the favourite (${pct(p)})`;
  else if (dw + dl >= 3 && dw > dl && e >= 0.03) why = `they lead the head-to-head ${dw}-${dl} (+${Math.round(e * 100)} edge)`;
  return why ? { k, team: k === "A" ? m.a : m.b, opp: k === "A" ? m.b : m.a, p, q, e, why } : null;
}
function dogPanel() {
  if (!["cs2", "ebasketball", "esoccer"].includes(SP.key)) return "";
  const paper = SP.key !== "cs2", T = D.dogs;
  const list = upcomingOpen().map((m) => ({ m, d: dogRule(m) })).filter((x) => x.d);
  const money = (x) => (x == null ? "–" : (x >= 0 ? "+" : "−") + "$" + Math.abs(x).toFixed(2));
  const st = (r) => (r.status === "open" ? `<span class="dim">pending</span>` : r.status === "void" ? `<span class="dim">void</span>` : r.won ? `<span class="pos"><b>✓ won</b></span>` : `<span class="neg"><b>✗ lost</b></span>`);
  const a = T && T.all;
  const pays = (q) => "$" + (1 / (q + kfee(q))).toFixed(2);
  return `<section class="panel"><div class="panel-h"><h2>🐶 Underdog Analyst${paper ? " · test" : ""}</h2><span class="sub">${paper ? "Paper test only, do not bet yet: few past cases, tracked live first" : "Underdogs at 35–50¢ that our model rates 5+ pts above the price"}</span></div>
  <div class="panel-b" style="display:grid;gap:12px">
    <div class="dim" style="font-size:12.5px">${SP.key === "esoccer"
      ? "Rule: underdog at 20–35¢ that is on a good day (more wins than losses today, 3+ games) while the favourite is on a bad day. Search of 84 filters on 5,781 underdogs (Nov 14–30): won 43% at 32¢ (+51% / +6% in the two halves). Weak evidence: tracked first, don't bet yet."
      : paper
      ? "Rule: underdog at 35–50¢ that our model makes the favourite, or that leads the head-to-head (3+ meetings) with a 3+ pt edge. Past 2 weeks: won 60–67% at ~48¢ (+20–35%), but only 24–47 cases."
      : "Past month: won 52% when Kalshi said 41% (+20% per dollar, 146 bets, positive in both halves). Cheaper underdogs (under 35¢) did not work. These picks often also appear among the value picks above."}</div>
    ${list.length ? `<div class="tbl-wrap"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Underdog</th><th>Ours</th><th>Kalshi</th><th>$1 pays</th></tr></thead><tbody>
      ${list.map(({ m, d }) => `<tr style="cursor:default"><td class="l">🐶 <b>${esc(d.team)}</b> <span class="dim">vs ${esc(d.opp)}</span><br><span class="dim">${new Date(m.start).toLocaleString("en-US", { weekday: "short", hour: "numeric", minute: "2-digit" })} · ${esc(d.why)}</span></td><td><b>${pct(d.p)}</b></td><td><a href="${esc(kUrl(m.id))}" target="_blank" rel="noopener">${cents(d.q)}</a></td><td>${pays(d.q)}</td></tr>`).join("")}
    </tbody></table></div>` : `<div class="empty">No underdog that fits the rule among the upcoming matches.</div>`}
    ${a ? `<div style="font-size:13px"><b>Record${paper ? " (paper)" : ""}:</b> ${a.picks} picks · ${a.settled} settled · hit ${a.hit == null ? "–" : Math.round(a.hit * 100) + "%"} · <span class="${a.settled ? (a.pnl >= 0 ? "pos" : "neg") : ""}"><b>${a.settled ? money(a.pnl) : "–"}</b></span> at $1 per pick after fees</div>
    ${T.recent.length ? `<details><summary style="cursor:pointer;font-weight:600">Latest underdog picks (${T.recent.length})</summary><div class="tbl-wrap" style="margin-top:8px"><table class="tbl" style="min-width:0;width:100%"><thead><tr><th class="l">Pick</th><th>Price</th><th class="l">Result</th></tr></thead><tbody>
      ${T.recent.map((r) => `<tr style="cursor:default"><td class="l"><b>${esc(r.label)}</b><br><span class="dim">${esc(r.game || "")} · ${new Date(r.start).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span></td><td>${Math.round(r.ask * 100)}¢</td><td class="l">${st(r)}</td></tr>`).join("")}</tbody></table></div></details>` : ""}` : ""}
  </div></section>`;
}
function trackPanel() {
  const T = D.picks;
  if (!T) return "";
  const pctv = (x) => (x == null ? "–" : Math.round(x * 100) + "%");
  const money = (x) => (x == null ? "–" : (x >= 0 ? "+" : "−") + "$" + Math.abs(x).toFixed(2));
  const cls = (x) => (x == null ? "" : x >= 0 ? "pos" : "neg");
  // eSoccer: draw bets were stopped on Nov 28 (0 of 11); the headline shows the winner picks the Analyst makes today
  const drawOld = SP.key === "esoccer" && T.byMarket && T.byMarket.T && T.byMarket.T.picks ? T.byMarket.T : null;
  const fo = SP.key === "esoccer" && T.split && T.split.fire.settled ? T.split : null;   // headline = the picks shown today
  const a = fo ? fo.fire : drawOld && T.byMarket.Win ? T.byMarket.Win : T.all;
  const row = (name, r) => `<tr style="cursor:default"><td class="l">${name}</td><td>${r.picks}</td><td>${r.settled}</td><td><b>${pctv(r.hit)}</b></td><td>${pctv(r.avgProb)}</td><td>${r.avgPrice == null ? "–" : Math.round(r.avgPrice * 100) + "¢"}</td><td class="${cls(r.settled ? r.pnl : null)}"><b>${money(r.settled ? r.pnl : null)}</b></td><td class="${cls(r.roi)}">${r.roi == null ? "–" : (r.roi >= 0 ? "+" : "") + Math.round(r.roi * 100) + "%"}</td></tr>`;
  const st = (r) => (r.status === "open" ? `<span class="dim">pending</span>` : r.status === "void" ? `<span class="dim">void</span>` : r.won ? `<span class="pos"><b>✓ won</b></span>` : `<span class="neg"><b>✗ lost</b></span>`);
  return `<section class="panel"><div class="panel-h"><h2>Track record</h2><span class="sub">Every Analyst pick with a Kalshi price, saved before the game${T.since ? " · since " + new Date(T.since).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : ""}</span></div>
  <div class="panel-b" style="display:grid;gap:14px">
    <section class="kpis">
      <div class="kpi"><div class="lbl">Picks</div><div class="val">${a.picks}</div><div class="hint">${a.open} pending</div></div>
      <div class="kpi"><div class="lbl">Hit rate</div><div class="val">${pctv(a.hit)}</div><div class="hint">expected ${pctv(a.avgProb)} · price ${a.avgPrice == null ? "–" : Math.round(a.avgPrice * 100) + "¢"}</div></div>
      <div class="kpi"><div class="lbl">Profit</div><div class="val ${cls(a.settled ? a.pnl : null)}">${money(a.settled ? a.pnl : null)}</div><div class="hint">$1 per pick, after Kalshi fees${fo ? " · 🔥 picks only" : drawOld ? ` · winners only (old draw bets: ${drawOld.wins}/${drawOld.settled}, ${money(drawOld.pnl)})` : ""}</div></div>
      <div class="kpi"><div class="lbl">Beat the close</div><div class="val ${a.clvAvg == null ? "" : a.clvAvg > 0 ? "pos" : "neg"}">${a.clvBeat == null ? "–" : Math.round(a.clvBeat * 100) + "%"}</div><div class="hint" title="Closing line value: the mid of the last Kalshi quote before kick-off minus the price when the pick was made. Beating the close consistently is the pros' main sign of a real edge, long before profits show it.">${a.clvAvg == null ? "closing mid price vs pick price" : `avg ${a.clvAvg >= 0 ? "+" : ""}${Math.round(a.clvAvg * 100)}¢ · ${a.clvN} picks`}</div></div>
      <div class="kpi"><div class="lbl">Return</div><div class="val ${cls(a.roi)}">${a.roi == null ? "–" : (a.roi >= 0 ? "+" : "") + Math.round(a.roi * 100) + "%"}</div><div class="hint">${a.settled} settled</div></div>
    </section>
    <div class="tbl-wrap"><table class="tbl" style="min-width:620px"><thead><tr><th class="l">Rating</th><th>Picks</th><th>Settled</th><th>Hit</th><th>Expected</th><th>Avg price</th><th>Profit</th><th>Return</th></tr></thead>
      <tbody>${["Strong", "Good", "Moderate"].map((k) => row(`<span class="rt ${k === "Strong" ? "rt-strong" : k === "Good" ? "rt-good" : "rt-mod"}">${k}</span>`, T.byRating[k])).join("")}${fo ? row("<b>🔥 Shown now</b>", a) + row("Without 🔥", fo.noFire) : ""}${row(fo ? "All" : "<b>All</b>", fo ? T.all : a)}</tbody></table></div>
    ${T.recent.length ? `<details><summary style="cursor:pointer;font-weight:600">Latest picks (${T.recent.length})</summary><div class="tbl-wrap" style="margin-top:8px"><table class="tbl" style="min-width:680px"><thead><tr><th class="l">Start</th><th class="l">Game</th><th class="l">Pick</th><th>Ours</th><th>Price</th><th>Close</th><th class="l">Rating</th><th class="l">Result</th><th>Profit</th></tr></thead>
      <tbody>${T.recent.map((r) => `<tr style="cursor:default"><td class="l">${new Date(r.start).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td><td class="l">${esc(r.game || "")}</td><td class="l">${esc(r.label)}</td><td>${pctv(r.p)}</td><td>${Math.round(r.ask * 100)}¢</td><td class="${r.clv == null ? "dim" : r.clv > 0 ? "pos" : r.clv < 0 ? "neg" : "dim"}">${r.close == null ? "–" : Math.round(r.close * 100) + "¢"}</td><td class="l">${r.rating}</td><td class="l">${st(r)}</td><td class="${cls(r.pnl)}">${r.pnl == null ? "–" : money(r.pnl)}</td></tr>`).join("")}</tbody></table></div></details>` : ""}
    <p class="chart-note" style="margin:0">Picks are recorded at each data update with the price at that moment, so your own entry price can differ. Results fill in as games finish. A few days of picks are needed before the numbers mean much.</p>
  </div></section>`;
}

/* ---------------- Match preview: who is stronger, side by side ---------------- */
function sideStats(name, team, startIso) {
  const p = P[name];
  if (!p) return null;
  const hourUtc = +startIso.slice(11, 13);
  const tr = (p.teams || []).find((t) => t[0] === team) || null;
  const hr = (p.hours || []).find((h) => h[0] === hourUtc) || null;
  const now = Date.now();
  const d24 = p.log.filter((r) => now - new Date(r[0]).getTime() < 864e5);
  const cnt = (rs) => ({ w: rs.filter((r) => r[3] === "W").length, d: rs.filter((r) => r[3] === "D").length, l: rs.filter((r) => r[3] === "L").length, n: rs.length });
  const g24 = G(p, "d24"), gall = G(p, "all");
  return { p, team: tr, hour: hr, d24: cnt(d24), l10: cnt(p.log.slice(-10)), g: g24 && g24.n >= 3 ? g24 : gall, gLbl: g24 && g24.n >= 3 ? "last 24 h" : "all scored" };
}
const recTxt = (r) => (!r ? "–" : SP.draws ? `${r.w}-${r.d}-${r.l}` : `${r.w}-${r.l}`);
const winRate = (r) => (r && r.n ? r.w / r.n : null);
function meetings(a, b, n = 10) {
  return (P[a] ? P[a].log : []).filter((r) => r[1] === b).slice(-n).reverse();
}
function compareRows(m, A, B) {
  const rows = [];
  const add = (label, va, vb, fmt, better = "high") => {
    const ok = better !== "none" && va != null && vb != null && va !== vb;
    const aw = ok && (better === "high" ? va > vb : va < vb), bw = ok && !aw;
    rows.push({ label, a: fmt(va), b: fmt(vb), aw, bw, counts: ok });
  };
  const pc = (x) => (x == null ? "–" : Math.round(x * 100) + "%");
  add("Our win chance", m.ma, m.mb, pc);
  add("Kalshi price", m.pa.ask, m.pb.ask, (x) => (x == null ? "–" : Math.round(x * 100) + "¢"), "none");
  add("Elo rating", A.p.elo, B.p.elo, (x) => Math.round(x));
  add("Elo last 7 days", A.p.elo7, B.p.elo7, (x) => sgn(x));
  add("Win % (all)", A.p.winPct, B.p.winPct, pc);
  add("Win % last 24 h", winRate(A.d24), winRate(B.d24), pc);
  rows.push({ label: "Record last 24 h", a: recTxt(A.d24), b: recTxt(B.d24) });
  rows.push({ label: "Last 10", a: resStrip(A.p.l10), b: resStrip(B.p.l10) });
  rows.push({ label: "Streak", a: esc(A.p.streak || "–"), b: esc(B.p.streak || "–") });
  add(`With ${esc(m.ta)} / ${esc(m.tb)}`, A.team ? A.team[1] / (A.team[1] + A.team[2] + A.team[3]) : null, B.team ? B.team[1] / (B.team[1] + B.team[2] + B.team[3]) : null, (x) => (x == null ? "–" : pc(x)));
  add("Win % at this hour", A.hour ? A.hour[1] / (A.hour[1] + A.hour[2] + A.hour[3]) : null, B.hour ? B.hour[1] / (B.hour[1] + B.hour[2] + B.hour[3]) : null, pc);
  const u = U();
  add(`${u.Many} for / game`, A.g && A.g.gf, B.g && B.g.gf, (x) => (x == null ? "–" : x.toFixed(1)));
  add(`${u.Many} against / game`, A.g && A.g.ga, B.g && B.g.ga, (x) => (x == null ? "–" : x.toFixed(1)), "low");
  add(`Total ${u.many} / game`, A.g && A.g.tot, B.g && B.g.tot, (x) => (x == null ? "–" : x.toFixed(1)), "none");
  return rows;
}
function verdict(m, rows) {
  const counted = rows.filter((r) => r.counts);
  const aw = counted.filter((r) => r.aw).length, bw = counted.filter((r) => r.bw).length;
  const [hw, hd, hl] = m.h2h; const hn = hw + hd + hl;
  const fav = m.ma >= m.mb ? m.a : m.b;
  const lead = aw === bw ? "Even on the indicators" : `${aw > bw ? m.a : m.b} is ahead in ${Math.max(aw, bw)} of ${counted.length} indicators`;
  const h2hTxt = hn ? ` · head-to-head ${m.a} ${hw}${SP.draws ? "-" + hd : ""}-${hl} ${m.b}` : "";
  return `<b>${esc(fav)}</b> is the favourite (${pct(Math.max(m.ma, m.mb))}) · ${lead}${h2hTxt}`;
}
function h2hBar(m) {
  const [w, d, l] = m.h2h, n = w + d + l;
  if (!n) return `<span class="dim">First meeting in our data</span>`;
  return `<span style="display:flex;width:100%;max-width:260px;height:10px;border-radius:5px;overflow:hidden;gap:1px"><i style="flex:${w};background:var(--up)"></i>${SP.draws ? `<i style="flex:${d};background:var(--gold)"></i>` : ""}<i style="flex:${l};background:var(--down)"></i></span>
    <span class="dim" style="display:block;font-size:12px;margin-top:4px">Head-to-head: ${esc(m.a)} ${w} · ${SP.draws ? `draws ${d} · ` : ""}${esc(m.b)} ${l} (${n} meetings)</span>`;
}

/* Analyst pick from data only (price ignored) */
function overRate(g, i) { if (!g) return null; const v = g.ov ? g.ov[i] : g[["o45", "o55", "o65"][i]]; return v == null ? null : v; }
// eSoccer: the player's record earlier the same (US) day, before this match. Backtest (9,431 matches, Nov 2026):
// a "Strong" favourite with 3+ games today and more losses than wins won 50% when the model said 60%
// (both halves); every other Strong pick won 62% vs 63%. Using the day's form for every pick made things worse.
// eSoccer red flags for picking side k. Live record Nov 27-30: 0 flags won 68% (+22%), 1 flag 44%, 2+ flags 32%;
// and picks made under 30 min before kick-off won 38% vs 63% earlier (the price has already caught up)
function alertsFor(m, k) {
  if (SP.key !== "esoccer" || (k !== "A" && k !== "B")) return [];
  const me = k === "A" ? m.a : m.b, op = k === "A" ? m.b : m.a, out = [];
  const ea = m.ea ?? (P[m.a] ? P[m.a].elo : null), eb = m.eb ?? (P[m.b] ? P[m.b].elo : null);
  if (ea != null && eb != null && (k === "A" ? ea - eb : eb - ea) < 75) out.push("small Elo lead");
  const h = m.h2h || [0, 0, 0], w = k === "A" ? h[0] : h[2], l = k === "A" ? h[2] : h[0];
  if (w + l + h[1] >= 3 && w < l) out.push("loses the head-to-head");
  const md = dayRecord(me, m.start), od = dayRecord(op, m.start);
  if (md && md.n >= 3 && md.l > md.w) out.push("bad day");
  if (od && od.n >= 3 && od.w > od.l) out.push("rival on a good day");
  return out;
}
const LATE_MIN = 30;
function alertLine(m, k) {
  if (SP.key !== "esoccer" || (k !== "A" && k !== "B")) return "";
  const a = alertsFor(m, k), mins = minsTo(m.start);
  const late = mins > 0 && mins < LATE_MIN ? ` <span class="pv-tag ko" title="Under 30 min to kick-off: picks this late won 38% vs 63% earlier, the price has already adjusted">⏰ Late: price already adjusted</span>` : "";
  return `<div style="display:flex;flex-wrap:wrap;gap:6px">${a.length
    ? `<span class="pv-tag ko" title="Picks with alerts lost most of the time in the live record (1 alert won 44%, 2+ won 32%)">⚠ ${a.length} alert${a.length > 1 ? "s" : ""}: ${a.map(esc).join(" · ")}</span>`
    : `<span class="pv-tag ok" title="No red flag: in the live record these won 68%">✅ 0 alerts</span>`}${late}</div>`;
}
function dayRecord(name, startIso) {
  const pl = P[name];
  if (!pl || !pl.log) return null;
  const usDay = (t) => new Date(new Date(t).getTime() - 8 * 3600e3).toISOString().slice(0, 10);
  const d = usDay(startIso), t0 = new Date(startIso).getTime();
  const rs = pl.log.filter((r) => usDay(r[0]) === d && new Date(r[0]).getTime() < t0).map((r) => r[3]);
  return { n: rs.length, w: rs.filter((x) => x === "W").length, d: rs.filter((x) => x === "D").length, l: rs.filter((x) => x === "L").length };
}
function dataPick(m, A, B, rows) {
  const opts = [["A", `${m.a} wins`, m.ma], ...(SP.draws ? [["T", "Draw", m.md]] : []), ["B", `${m.b} wins`, m.mb]].sort((x, y) => y[2] - x[2]);
  const [k, label, p] = opts[0];
  const hi = SP.draws ? [0.55, 0.45] : [0.65, 0.56];
  let conf = p >= hi[0] ? ["Strong", "rt-strong"] : p >= hi[1] ? ["Lean", "rt-good"] : ["Toss-up", "rt-mod"];
  const counted = rows.filter((r) => r.counts);
  const agree = k === "T" ? null : counted.filter((r) => (k === "A" ? r.aw : r.bw)).length;
  const why = [];
  why.push(`Our model: ${esc(label)} ${pct(p)}${opts[1] ? ` (next: ${esc(opts[1][1])} ${pct(opts[1][2])})` : ""}.`);
  if (agree != null) why.push(`${esc(k === "A" ? m.a : m.b)} is better in ${agree} of ${counted.length} indicators.`);
  const [hw, hd, hl] = m.h2h, hn = hw + hd + hl;
  if (hn >= 3) why.push(`Head-to-head ${esc(m.a)} ${hw}${SP.draws ? "-" + hd : ""}-${hl} ${esc(m.b)}.`);
  const S = k === "A" ? A : k === "B" ? B : null;
  if (S) why.push(`${esc(S.p.name)}: ${FORM[S.p.form].label.toLowerCase()}, last 24 h ${recTxt(S.d24)}.`);
  let total = null;
  const i = 1, ln = SP.lines && SP.lines[i];
  const oa = overRate(A.g, i), ob = overRate(B.g, i);
  if (ln != null && oa != null && ob != null) {
    const po = (oa + ob) / 2, over = po >= 0.5, pp = over ? po : 1 - po;
    const exp = m.xg ? m.xg[0] + m.xg[1] : null;
    total = { label: `${over ? "Over" : "Under"} ${ln}`, p: pp, over, line: ln };
    why.push(`${U().Many}: ${over ? "over" : "under"} ${ln} in ${pct(pp)} of their recent games${exp ? ` · expected total ${exp.toFixed(1)}` : ""}.`);
  }
  const ai = agreeInfo(m);
  why.splice(1, 0, ai.text);
  let badDay = null;
  if (SP.key === "esoccer" && k !== "T" && conf[0] === "Strong") {
    const dr = dayRecord(k === "A" ? m.a : m.b, m.start);
    if (dr && dr.n >= 3 && dr.l > dr.w) {
      badDay = dr;
      conf = ["Lean", "rt-good"];
      why.push(`⚠ Bad day: ${esc(k === "A" ? m.a : m.b)} is ${dr.w}-${dr.d}-${dr.l} today. Strong favourites on a bad day won only 50% (model said 60%), so this pick is lowered to Lean.`);
    }
  }
  return { k, label, p, conf, total, why, agree: { tag: ai.tag, cls: ai.cls }, badDay };
}

/* do Elo, head-to-head and form point the same way? (hit rates from the leak-free backtest) */
function agreeInfo(m) {
  const ag = (D.model && D.model.agree) || {};
  const hr = (k) => (ag[k] && ag[k][1] != null ? pct(ag[k][1]) : "–");
  const elo = (m.ea != null && m.eb != null ? m.ea >= m.eb : (P[m.a] ? P[m.a].elo : 0) >= (P[m.b] ? P[m.b].elo : 0)) ? "A" : "B";
  const [hw, , hl] = m.h2h || [0, 0, 0];
  const h2 = hw + hl + (m.h2h ? m.h2h[1] : 0) < 3 || hw === hl ? null : hw > hl ? "A" : "B";
  const sc = (n) => { const l = (P[n] && P[n].l10) || ""; return l.length ? [...l].reduce((t, c) => t + (c === "W" ? 1 : c === "D" ? 0.5 : 0), 0) / l.length : null; };
  const fa = sc(m.a), fb = sc(m.b), fm = fa == null || fb == null || fa === fb ? null : fa > fb ? "A" : "B";
  const nm = (k) => (k === "A" ? m.a : m.b);
  if (!h2) return hw + hl + (m.h2h ? m.h2h[1] : 0) >= 3
    ? { kind: "noh2h", side: elo, cls: "", tag: "H2H even", text: `Head-to-head is level (${hw}-${hl}): Elo decides.` }
    : { kind: "noh2h", side: elo, cls: "", tag: "No H2H yet", text: "Fewer than 3 meetings: Elo decides alone." };
  if (h2 === elo && fm === elo) return { kind: "all3", side: elo, cls: "ok", tag: "Elo + H2H + form agree", text: `Elo, head-to-head and last-10 form all favour ${nm(elo)}. Historically this pick wins ${hr("all3")}.` };
  if (h2 === elo) return { kind: "agree", side: elo, cls: "ok", tag: "Elo + H2H agree", text: `Elo and head-to-head both favour ${nm(elo)}. Historically this pick wins ${hr("agree")}.` };
  return { kind: "dis", side: h2, cls: "ko", tag: "Elo vs H2H disagree", text: `Elo favours ${nm(elo)} but the head-to-head favours ${nm(h2)}. Historically the Elo side wins ${hr("disElo")} and the H2H side ${hr("disH2h")}: risky, consider skipping.` };
}

/* 🔥 when the pick meets a signal that historically wins 70%+ (same rules as the builder backtest) */
const SIG_LABEL = { m70: "Model 70%+", m65: "Model 65%+", m65all3: "Model 65%+ and Elo, H2H, form agree", m60all3: "Model 60%+ and Elo, H2H, form agree", elo200: "Elo gap 200+", elo150: "Elo gap 150+", h2h70: "Wins 70%+ of 10+ meetings", hotcold: "Model 60%+, Hot vs Cold" };
function fireSignals(m) {
  const sg = D.model && D.model.agree && D.model.agree.signals;
  if (!sg) return [];
  const pickA = m.ma >= m.mb, pp = Math.max(m.ma, m.mb);
  const ea = m.ea != null ? m.ea : P[m.a] ? P[m.a].elo : 1500, eb = m.eb != null ? m.eb : P[m.b] ? P[m.b].elo : 1500;
  const eloIsPick = (ea >= eb) === pickA, gap = Math.abs(ea - eb);
  const [hw, hd, hl] = m.h2h || [0, 0, 0], hn = hw + hd + hl, h2r = hn ? (pickA ? hw : hl) / hn : 0;
  const ai = agreeInfo(m), all3 = ai.kind === "all3" && (ai.side === "A") === pickA;
  const fp = (P[pickA ? m.a : m.b] || {}).form, fo = (P[pickA ? m.b : m.a] || {}).form;
  const on = { m70: pp >= 0.7, m65: pp >= 0.65, m65all3: pp >= 0.65 && all3, m60all3: pp >= 0.6 && all3, elo200: eloIsPick && gap >= 200, elo150: eloIsPick && gap >= 150, h2h70: hn >= 10 && h2r >= 0.7, hotcold: pp >= 0.6 && fp === "hot" && fo === "cold" };
  return Object.keys(on).filter((k) => on[k] && sg[k] && sg[k][1] >= 0.7).map((k) => ({ k, label: SIG_LABEL[k], hit: sg[k][1], n: sg[k][0] })).sort((x, y) => y.hit - x.hit);
}
function fireBadge(m) {
  const f = fireSignals(m);
  if (!f.length) return "";
  const who = m.ma >= m.mb ? m.a : m.b;
  const tip = `${who}: ` + f.map((x) => `${x.label} (won ${pct(x.hit)} of ${x.n.toLocaleString("en-US")})`).join(" · ");
  return `<span class="pv-fire" title="${esc(tip)}" aria-label="${esc(tip)}">🔥</span>`;
}
/* how the picked player has done: last 10, last 24 h, vs this opponent, and the data pick on him (7 days) */
function pickRecordES(m, dp) {
  if (!dp || dp.k === "T") return "";
  const me = dp.k === "A" ? m.a : m.b, opp = dp.k === "A" ? m.b : m.a, p = P[me];
  if (!p) return "";
  const w = (s) => [...(s || "")].filter((c) => c === "W").length;
  const now = Date.now();
  const d24 = p.log.filter((r) => now - new Date(r[0]).getTime() < 864e5);
  const vs = p.log.filter((r) => r[1] === opp);
  const [hw, , hl] = m.h2h || [0, 0, 0], hn = (m.h2h || [0, 0, 0]).reduce((a, b) => a + b, 0);
  const meW = dp.k === "A" ? hw : hl;
  const rec = D.model && D.model.dataPicks && D.model.dataPicks.byPlayer ? D.model.dataPicks.byPlayer[me] : null;
  const cell = (lbl, h, n) => (n ? `<span><span class="dim">${lbl}</span> <b>${h}/${n}</b> <span class="dim">(${Math.round((100 * h) / n)}%)</span></span>` : "");
  return `<div class="pick-rec"><div class="dim" style="font-size:11px;text-transform:uppercase;letter-spacing:.05em">${esc(me)} won</div>
    <div class="pick-rec-row">${cell("Last 10", w(p.l10), (p.l10 || "").length)}${cell("Last 24 h", d24.filter((r) => r[3] === "W").length, d24.length)}${cell("vs " + esc(opp), meW, hn)}
    ${rec && rec[0] ? `<span><span class="dim">Data pick on ${esc(me)} (7 d)</span> <b>${Math.round(rec[0] * rec[1])}/${rec[0]}</b></span>` : ""}</div></div>`;
}
/* identifiers from the history (added, nothing replaced): groups / players / pairs / days where the data pick is
   more or less reliable than usual, in both halves of the history */
const DOWN = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
function relBadges(m, dp) {
  const R = D.model && D.model.reliability;
  const nw = [[m.a, m.na], [m.b, m.nb]].filter(([, n]) => n != null && n < 10);
  const newTag = nw.map(([nm, n]) => `<span class="pv-tag ko" title="Only ${n} finished matches: the model still rates him as average and has no head-to-head, so its pick here means little. The Analyst skips players with fewer than 6 matches.">🆕 ${esc(nm)}: new (${n} ${n === 1 ? "match" : "matches"})</span>`).join("");
  if (!R || !dp) return newTag ? `<div style="display:flex;flex-wrap:wrap;gap:6px">${newTag}</div>` : "";
  const b = newTag ? [newTag] : [], base = R.base;
  const add = (f, txt, why) => { if (!f) return; b.push(`<span class="pv-tag ${f[0] > 0 ? "ok" : "ko"}" title="${esc(why)}: data pick hit ${pct(f[2])} in ${f[1]} matches (usual ${pct(base)})">${f[0] > 0 ? "⭐" : "⚠"} ${esc(txt)}</span>`); };
  const t = R.tour && R.tour[m.tour]; add(t, t && t[0] > 0 ? "Reliable group" : "Unpredictable group", m.tour);
  if (dp.k !== "T") { const pk = dp.k === "A" ? m.a : m.b, f = R.pick && R.pick[pk]; add(f, f && f[0] > 0 ? `${pk} reliable` : `${pk} unreliable`, `When the data pick is ${pk}`); }
  const pr = [m.a, m.b].sort().join(" vs "), fp = R.pair && R.pair[pr]; add(fp, fp && fp[0] > 0 ? "Reliable matchup" : "Tricky matchup", pr);
  const dow = (new Date(m.start).getUTCDay() + 6) % 7, fd = R.dow && R.dow[String(dow)]; add(fd, fd && fd[0] > 0 ? `Good on ${DOWN[dow]}` : `Weak on ${DOWN[dow]}`, DOWN[dow]);
  return b.length ? `<div style="display:flex;flex-wrap:wrap;gap:6px">${b.join("")}</div>` : "";
}
function dataPickLine(dp) {
  return `<div class="pv-pick"><span class="dim">Data pick</span> <b>${esc(dp.label)}</b> <span class="rt ${dp.conf[1]}">${dp.conf[0]}</span>${dp.agree ? ` <span class="pv-tag ${dp.agree.cls}">${esc(dp.agree.tag)}</span>` : ""}${dp.badDay ? ` <span class="pv-tag ko" title="Strong favourites with more losses than wins earlier the same day won 50% (model said 60%)">⚠ Bad day ${dp.badDay.w}-${dp.badDay.d}-${dp.badDay.l}</span>` : ""}${dp.total ? ` <span class="dim">·</span> <b>${esc(dp.total.label)}</b> <span class="dim">${pct(dp.total.p)}</span>` : ""}</div>`;
}
/* keep each preview (and the pick as it stood before kick-off) until 30 min after the start */
const PV_KEEP = 30;
let PVS = null;
function pvLoad() {
  PVS = new Map();
  try { const raw = JSON.parse(localStorage.getItem("pv_" + SP.key) || "[]"); raw.forEach((x) => PVS.set(x.m.id, x)); } catch (e) { /* storage unavailable */ }
}
function pvSave() {
  const cut = Date.now() - 60 * 60e3;
  for (const [id, x] of PVS) if (new Date(x.m.start).getTime() < cut) PVS.delete(id);
  try { localStorage.setItem("pv_" + SP.key, JSON.stringify([...PVS.values()])); } catch (e) { /* storage unavailable */ }
}
function pvFreeze() {
  if (!PVS) pvLoad();
  const snap = (m, force) => {
    if (!force && PVS.has(m.id)) return;
    const A = sideStats(m.a, m.ta, m.start), B = sideStats(m.b, m.tb, m.start);
    if (!A || !B) return;
    const dp = dataPick(m, A, B, compareRows(m, A, B));
    PVS.set(m.id, { pre: !started(m), m: JSON.parse(JSON.stringify(m)), dp: { k: dp.k, label: dp.label, conf: dp.conf, p: dp.p, total: dp.total, agree: dp.agree } });
  };
  D.upcoming.forEach((m) => snap(m, !started(m)));           // before kick-off: keep the latest numbers
  (D.justStarted || []).forEach((m) => snap(m, false));      // settled already: pre-match numbers from the server
  pvSave();
}
function pvList() {
  pvFreeze();
  // not-started matches with a dead book (cancelled / not tradable on Kalshi) are hidden
  return [...PVS.values()].filter((x) => minsTo(x.m.start) > -PV_KEEP && mInTour(x.m) && !(minsTo(x.m.start) > 0 && deadBook(x.m))).sort((x, y) => x.m.start.localeCompare(y.m.start));
}
function pvStatus(m, dp) {
  const mins = minsTo(m.start);
  if (mins > 0) return { head: `in ${mins} min · ${tShort(m.start)}`, line: "" };
  const r = D.recent.find((x) => x.id === m.id);
  const ago = `started ${-mins} min ago · leaves in ${PV_KEEP + mins} min`;
  if (!r || !r.res) return { head: `<span class="kal-live">● Live</span> · ${ago}`, line: `<div class="pv-res"><span class="kal-live">●</span> In play · pick: <b>${esc(dp.label)}</b>${dp.total ? ` · <b>${esc(dp.total.label)}</b>` : ""} <span class="dim">(result shows here when it's in)</span></div>` };
  const winTxt = r.res === "T" ? "Draw" : `${r.res === "A" ? m.a : m.b} won`;
  const sc = r.score ? ` · ${m.a} ${r.score[0]}–${r.score[1]} ${m.b}` : "";
  const hit = r.res === dp.k;
  const tag = (ok, lbl) => `<span class="pv-tag ${ok == null ? "" : ok ? "ok" : "ko"}">${ok == null ? "…" : ok ? "✓" : "✗"} ${esc(lbl)}</span>`;
  let tot = "";
  if (dp.total) tot = r.score ? tag((r.score[0] + r.score[1] > dp.total.line) === dp.total.over, `${dp.total.label} (total ${r.score[0] + r.score[1]})`) : tag(null, `${dp.total.label} · waiting for score`);
  return { head: `<b>Final</b> · ${ago}`, line: `<div class="pv-res"><b>${esc(winTxt)}${sc}</b> ${tag(hit, dp.label)} ${tot}</div>` };
}
/* a Kalshi quote is only meaningful with a tight book: a wide bid-ask (e.g. asks adding up to 2x) means nobody is really trading */
function kq(pr) {
  if (!pr || pr.ask == null) return "–";
  const wide = pr.bid == null || pr.ask - pr.bid > 0.12;
  return wide ? `<span title="Bid ${cents(pr.bid)} / ask ${cents(pr.ask)}: almost no one trading, not a real price">thin</span>` : cents(pr.ask);
}
function kalLine(m, k, pre) {
  const pr = (o) => (k === "A" ? o.pa : k === "B" ? o.pb : o.pt);
  if (!started(m)) return `Kalshi ${kq(pr(m))}`;
  const live = D.upcoming.find((x) => x.id === m.id);
  const at = pre ? `kick-off ${kq(pr(m))}` : "";
  const lv = live ? `<span class="kal-live">live</span> ${kq(pr(live))}` : "";
  return [at, lv].filter(Boolean).join(" · ") || "Kalshi –";
}
/* Model vs Kalshi, one column per outcome: the same units (60% = 60¢) so they compare directly */
function priceTable(m, pre) {
  const cols = [["A", m.a, m.ma, "pa"], ...(SP.draws ? [["T", "Draw", m.md, "pt"]] : []), ["B", m.b, m.mb, "pb"]];
  const thin = (pr) => !pr || pr.ask == null || pr.bid == null || pr.ask - pr.bid > 0.12;
  const buy = (pr) => (!pr || pr.ask == null ? `<span class="dim">–</span>` : thin(pr) ? `<span class="dim" title="Bid ${cents(pr && pr.bid)} / ask ${cents(pr && pr.ask)}: almost no one trading, not a real price">no market</span>` : cents(pr.ask));
  const diff = (p, pr) => {
    if (thin(pr)) return `<span class="dim">–</span>`;
    const d = Math.round((p - pr.ask) * 100);
    return `<span class="${d >= 2 ? "pv-pos" : d <= -2 ? "pv-neg" : "dim"}">${d > 0 ? "+" : ""}${d}${d >= 2 ? " value" : ""}</span>`;
  };
  const st = started(m), live = st ? D.upcoming.find((x) => x.id === m.id) : null;
  const kRef = !st || pre ? m : null;   // price we can compare with the model: before kick-off, or the one captured at kick-off
  const row = (lbl, f) => `<tr><td class="l">${lbl}</td>${cols.map((c) => `<td>${f(c)}</td>`).join("")}</tr>`;
  return `<div class="tbl-wrap"><table class="tbl pv-pt" style="min-width:0;width:100%"><thead><tr><th class="l"></th>${cols.map((c) => `<th>${esc(c[1])}</th>`).join("")}</tr></thead><tbody>
    ${row(st ? "Model (at kick-off)" : "Model", (c) => `<b>${pct(c[2])}</b>`)}
    ${kRef ? row(st ? "Kalshi at kick-off" : "Kalshi (buy Yes)", (c) => buy(kRef[c[3]])) + row("Model − Kalshi", (c) => diff(c[2], kRef[c[3]])) : ""}
    ${live ? row(`<span class="kal-live">●</span> Kalshi live`, (c) => buy(live[c[3]])) : ""}
  </tbody></table></div>${st ? `<div class="dim" style="font-size:11px">Live prices move with the score: compare the model with the kick-off price, not the live one.</div>` : ""}`;
}
/* labels of a preview for the filter: data-pick confidence, 🔥 signal, value vs Kalshi */
function pvTags(x) {
  const m = x.m, A = sideStats(m.a, m.ta, m.start), B = sideStats(m.b, m.tb, m.start);
  if (!A || !B) return {};
  const dp = started(m) && x.dp ? x.dp : dataPick(m, A, B, compareRows(m, A, B));
  return { conf: dp.conf && dp.conf[0], fire: dp.k !== "T" && fireSignals(m).length > 0, value: !started(m) && !!analyze(m).best };
}
function pvMatch(x, f) {
  if (f === "all") return true;
  if (f === "fire") return !!x.tag.fire;
  if (f === "value") return !!x.tag.value;
  if (f === "star") return !started(x.m) && !!starPick(x.m.id);
  if (f === "reb") return !started(x.m) && !!rebPick(x.m.id);
  return x.tag.conf === f;
}
function previewCard(m, frozen, pre) {
  const A = sideStats(m.a, m.ta, m.start), B = sideStats(m.b, m.tb, m.start);
  if (!A || !B) return "";
  const rows = compareRows(m, A, B);
  const mins = minsTo(m.start);
  const dp = frozen && mins <= 0 ? frozen : dataPick(m, A, B, rows);
  const st = pvStatus(m, dp);
  const side = (S, nm, team, prob, k) => `<div class="pv-side"><div class="nm" data-pl="${esc(nm)}" style="cursor:pointer">${esc(nm)}</div>
    <div class="dim" style="font-size:12px">${esc(team)}</div><div style="margin:4px 0">${chip(S.p.form)}</div>${resStrip(S.p.l10)}
    <div class="pv-num"><b class="num">${pct(prob)}</b><small>model chance</small></div><div class="dim" style="font-size:12px">Elo ${Math.round(S.p.elo)} · 24 h ${recTxt(S.d24)}</div></div>`;
  return `<article class="pickc pv" data-match="${esc(m.id)}">${fireBadge(m)}${bbBadges(m)}
    <div class="dim" style="font-size:12px;display:flex;gap:8px;flex-wrap:wrap">${esc(tourShort(m.tour))} · ${st.head} ${kLink(m.id)}</div>
    ${st.line}
    ${hasLook() ? `${vsBanner(m, vsMid(m))}<div>${probBar(m)}</div><div class="vsb-e"><span>${chip(A.p.form)} Elo ${Math.round(A.p.elo)}</span><span>${chip(B.p.form)} Elo ${Math.round(B.p.elo)}</span></div>` : `<div class="pv-grid">${side(A, m.a, m.ta, m.ma, "A")}<div class="pv-vs">vs${SP.draws ? `<small>Draw ${pct(m.md)}</small>` : ""}</div>${side(B, m.b, m.tb, m.mb, "B")}</div>`}
    ${priceTable(m, pre)}
    <div>${h2hBar(m)}</div>
    <div style="font-size:12.5px">${verdict(m, rows)}</div>
    ${(() => { const b = mins > 0 ? analyze(m).best : null; return b && sweet(b.edge) && !alertsFor(m, b.k).length ? `<div><span class="rt rt-strong" title="Net edge 8–15 pts after the fee: the best band in the Analyst's real record (63% won, +26%)">🎯 8+ value: ${esc(b.label)} · our ${pct(b.p)} vs ${cents(b.ask)} (+${Math.round(b.edge * 100)} pts)</span></div>` : ""; })()}
    ${dataPickLine(dp)}${mins > 0 ? alertLine(m, dp.k) : ""}${relBadges(m, dp)}${pickRecordES(m, dp)}${mins <= 0 ? `<div class="dim" style="font-size:11px">Pick and % frozen at kick-off.</div>` : ""}
    <button class="theme-btn" type="button" data-open-match="${esc(m.id)}">Full comparison →</button>
  </article>`;
}
function openMatch(id) {
  const m = (PVS && PVS.has(id) && started(PVS.get(id).m) ? PVS.get(id).m : null) || D.upcoming.find((x) => x.id === id) || (PVS && PVS.get(id) && PVS.get(id).m);
  if (!m) return;
  const A = sideStats(m.a, m.ta, m.start), B = sideStats(m.b, m.tb, m.start);
  if (!A || !B) return;
  destroy(modalCharts);
  const rows = compareRows(m, A, B);
  const meet = meetings(m.a, m.b);
  const sh = $("#sheet");
  sh.innerHTML = `
    <div class="sheet-h"><span class="av lg" aria-hidden="true">VS</span><div><h2 id="sheet-title">${esc(m.a)} vs ${esc(m.b)}</h2>
      <div class="facts"><span>${esc(m.tour)}</span><span>${esc(m.ta)} vs ${esc(m.tb)}</span><span>${new Date(m.start).toLocaleString("en-US", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span>${kLink(m.id)}</div></div>
      <button class="close" type="button" aria-label="Close">×</button></div>
    ${hasLook() ? vsBanner(m, vsMid(m)) + webPanel([m.a, m.b]) : ""}
    <section class="panel"><div class="panel-b" style="font-size:14px">${verdict(m, rows)}</div></section>
    ${(() => { const live = dataPick(m, A, B, rows), fz = started(m) && PVS && PVS.get(m.id) ? PVS.get(m.id).dp : null; const dp = fz ? Object.assign({}, live, fz, { why: live.why }) : live; return `<section class="panel"><div class="panel-h"><h3>Analyst pick from data</h3><span class="sub">${started(m) ? "Frozen at kick-off · " : ""}Price ignored: what the stats alone favour. Not a value bet unless Kalshi's price is below our %.</span></div><div class="panel-b" style="display:grid;gap:8px">${dataPickLine(dp)}<ul class="why">${dp.why.map((t) => `<li>${t}</li>`).join("")}</ul></div></section>`; })()}
    <section class="panel"><div class="panel-h"><h3>Side by side</h3><span class="sub">Green = better side for that indicator · ${U().many} from ${A.gLbl}</span></div><div class="panel-b"><div class="tbl-wrap"><table class="tbl" style="min-width:0">
      <thead><tr><th class="l"></th><th>${esc(m.a)}</th><th>${esc(m.b)}</th></tr></thead><tbody>
      ${rows.map((r) => `<tr style="cursor:default"><td class="l">${r.label}</td><td class="${r.aw ? "pv-win" : ""}">${r.a}</td><td class="${r.bw ? "pv-win" : ""}">${r.b}</td></tr>`).join("")}
      </tbody></table></div></div></section>
    <section class="panel"><div class="panel-h"><h3>Head-to-head</h3></div><div class="panel-b" style="display:grid;gap:10px">${h2hBar(m)}
      ${meet.length ? `<div class="tbl-wrap"><table class="tbl" style="min-width:0"><thead><tr><th class="l">When</th><th class="l">${esc(m.a)} played</th><th class="l">Score</th><th class="l">Result for ${esc(m.a)}</th></tr></thead><tbody>
        ${meet.map((r) => `<tr style="cursor:default"><td class="l">${dtShort(r[0])}</td><td class="l">${esc(r[2])}</td><td class="l">${r[5] ? `${r[5][0]}–${r[5][1]}` : "–"}</td><td class="l">${resStrip(r[3])} ${r[3]}</td></tr>`).join("")}</tbody></table></div>` : `<div class="dim">No recent meetings stored.</div>`}
    </div></section>
    <section class="panel"><div class="panel-h"><h3>Model vs Kalshi</h3></div><div class="panel-b">${matchCard(m)}</div></section>
    ${SP.teams && D.mapProps && D.mapProps.some((x) => x.id === m.id) ? `<section class="panel"><div class="panel-h"><h3>Map markets</h3><span class="sub">From our series model · experimental</span></div><div class="panel-b">${mapsTable(D.mapProps.filter((x) => x.id === m.id), false)}</div></section>` : ""}`;
  $("#modal").hidden = false; document.body.style.overflow = "hidden"; sh.scrollTop = 0;
  $(".close", sh).addEventListener("click", closeModal);
  sh.querySelectorAll("[data-pl]").forEach((el) => el.addEventListener("click", (e) => { if (!e.target.closest("a")) openPlayer(el.dataset.pl); }));
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-open-match]");
  if (b) { e.stopPropagation(); openMatch(b.dataset.openMatch); }
});

boot();
