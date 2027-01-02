/* Top 3 of the day: shows top3.json (rule and record in top3.py). The live Kalshi price is read in the page; the rule never changes here. */
"use strict";
const UNIT = 5, LIVE = "https://radar-live.kenneth-tp.workers.dev/kalshi/markets?event_ticker=";
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const cents = (x) => (x == null ? "–" : Math.round(x * 100) + "¢");
const pct = (x) => (x == null ? "–" : Math.round(x * 100) + "%");
const money = (x) => (x < 0 ? "−" : "+") + "$" + Math.abs(x).toFixed(2);
const ms = (iso) => new Date(iso).getTime();
let D = null, PRICE = {};

/* same shirts and arena as the eBasketball Radar (site/esoccer/esoccer.js) */
const KITS = Object.fromEntries(`Atlanta Hawks,e03a3e,fff|Boston Celtics,007a33,fff|Brooklyn Nets,16161a,fff|Charlotte Hornets,00788c,fff|Chicago Bulls,ce1141,111|Cleveland Cavaliers,860038,fdbb30|Dallas Mavericks,0b5fc2,c3ccd6|Denver Nuggets,0e2240,fec524|Detroit Pistons,1d42ba,c8102e|Golden State Warriors,1d5fd0,ffc72c|Houston Rockets,ce1141,fff|Indiana Pacers,fdbb30,0a2c5e|Los Angeles Clippers,c8102e,1d428a|LA Clippers,c8102e,1d428a|Los Angeles Lakers,fdb927,552583|Memphis Grizzlies,5d76a9,12173f|Miami Heat,98002e,f9a01b|Milwaukee Bucks,00471b,eee1c6|Minnesota Timberwolves,0c2340,78be20|New Orleans Pelicans,0c2340,d6b27a|New York Knicks,f58426,1455b4|Oklahoma City Thunder,007ac1,ef3b24|Orlando Magic,0077c0,111|Philadelphia 76ers,006bb6,ed174c|Phoenix Suns,3a2378,e56020|Portland Trail Blazers,e03a3e,111|Sacramento Kings,5a2d81,c4ced4|San Antonio Spurs,c4ced4,111|Toronto Raptors,ce1141,111|Utah Jazz,f9ed32,0c2340|Washington Wizards,002b5c,e31837`.split("|").map((x) => { const [n, a, b] = x.split(","); return [n, ["#" + a, "#" + b]]; }));
const WK = [["#c8102e", "#fff"], ["#1d5fd0", "#ffc72c"], ["#0b7a3e", "#fff"], ["#5a2d81", "#fdbb30"], ["#e56020", "#12173f"], ["#0c2340", "#c3ccd6"], ["#860038", "#fdbb30"], ["#007ac1", "#fff"]];   // college teams: a fixed colour per name
const wkit = (n) => WK[[...String(n)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 9973, 7) % WK.length];
const kitOf = (t) => KITS[t] || (D && D.women && D.women.picks.some((x) => x.player === t || x.opp === t) ? wkit(t) : null) || ["#5b3f96", "#ffb35c"];
let KIT_N = 0;
function shirt(team, label) {
  const [a, b] = kitOf(team), id = "k" + ++KIT_N, body = "M19 4v11q0 8-7 12v33h40V27q-7-4-7-12V4h-6q-7 17-14 0Z";
  return `<svg class="shirt" viewBox="0 0 64 64" aria-hidden="true"><defs><clipPath id="${id}"><path d="${body}"/></clipPath></defs><g clip-path="url(#${id})"><path fill="${a}" d="M0 0h64v64H0z"/><path fill="${b}" d="M0 20h17v44H0zM47 20h17v44H47z"/><path fill="#000" opacity=".16" d="M43 0h21v64H46q4-30-3-64Z"/><path fill="#fff" opacity=".16" d="M16 0h7q-6 30-2 64h-5z"/></g><path fill="none" stroke="${b}" stroke-width="2.4" d="M25 4q7 17 14 0M19 4v11q0 8-7 12M45 4v11q0 8 7 12"/><path fill="none" stroke="#000" stroke-opacity=".35" d="${body}"/><text x="32" y="46" text-anchor="middle">${esc(label)}</text></svg>`;
}
const scene = () => {
  const bb = true, pitch = "";
  let crowd = "", s = 11; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 230; i++) crowd += `<circle cx="${(rnd() * 400).toFixed(0)}" cy="${(64 + rnd() * 62).toFixed(0)}" r="${(0.7 + rnd()).toFixed(1)}" fill="${(bb ? ["#fff", "#c9a6ff", "#ffb35c", "#ff8a2b"] : ["#fff", "#9fc3ff", "#ffc83d", "#2bff88"])[Math.floor(rnd() * 4)]}" opacity="${(0.15 + rnd() * 0.5).toFixed(2)}"/>`;
  const lamp = (x) => `<path d="M${x} 24v56" stroke="#33466b" stroke-width="3"/><rect x="${x - 17}" y="12" width="34" height="14" rx="2" fill="#1d2a45"/>${[-11, 0, 11].map((d) => `<circle cx="${x + d}" cy="19" r="4" fill="#fff"/>`).join("")}`;
  const court = `<g stroke="#5a2a08" stroke-opacity=".28">${Array.from({ length: 15 }, (_, i) => `<path d="M${200 + (i - 7) * 34} 138 ${200 + (i - 7) * 66} 300"/>`).join("")}</g><path fill="#5b2ca8" fill-opacity=".75" d="M154 138h92l18 58H136z"/>
    <g fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="1.8"><path d="M0 143h400M154 138l-18 58h128l-18-58"/><path d="M136 196q64 34 128 0"/><path d="M62 138q-10 116 138 118 148-2 138-118"/></g>
    <g><path stroke="#8d7bb5" stroke-width="5" d="M200 70v72"/><rect x="162" y="51" width="76" height="33" rx="3" fill="#fff" fill-opacity=".16" stroke="#fff" stroke-width="2"/><path fill="none" stroke="#fff" stroke-width="1.6" d="M188 62h24v16h-24z"/><path fill="none" stroke="#fff" stroke-opacity=".8" stroke-width="1.2" d="m187 84 6 20h14l6-20M191 90l16 14M209 90l-16 14"/><ellipse cx="200" cy="83" rx="14" ry="3.6" fill="none" stroke="#ff6a1a" stroke-width="3"/></g>`;
  return `<svg class="stad" viewBox="0 0 400 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><defs><linearGradient id="st-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${bb ? "#12062b" : "#071230"}"/><stop offset="1" stop-color="${bb ? "#43208a" : "#143a78"}"/></linearGradient><linearGradient id="st-gr" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${bb ? "#e3a05a" : "#1fa052"}"/><stop offset="1" stop-color="${bb ? "#7a3f14" : "#07401f"}"/></linearGradient><linearGradient id="st-bm" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".5"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>
    <path fill="url(#st-sky)" d="M0 0h400v300H0z"/><path fill="${bb ? "#170b33" : "#0a1429"}" d="M0 72Q200 38 400 72v66H0z"/>${crowd}<path fill="${bb ? "#2a1552" : "#0c1a34"}" d="M0 128h400v10H0z"/>
    <path fill="url(#st-gr)" d="M0 138h400v162H0z"/>${bb ? court : pitch}
    <g class="beam l"><path fill="url(#st-bm)" d="M34 22 70 22 250 290 40 290z"/></g><g class="beam r"><path fill="url(#st-bm)" d="M366 22 330 22 150 290 360 290z"/></g>${lamp(50)}${lamp(350)}</svg>`;
};
const fit = (n, w, max) => `style="font-size:${Math.min(max, Math.floor(w / (String(n).length * 0.5)))}px"`;
const clock = (iso) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const cdTxt = (iso) => { const s = Math.max(0, Math.round((ms(iso) - Date.now()) / 1000)), h = Math.floor(s / 3600), p2 = (x) => String(x).padStart(2, "0"); return (h ? h + ":" : "") + p2(Math.floor((s % 3600) / 60)) + ":" + p2(s % 60); };
/* the rule's own day (UTC-5), so the page and the record always agree */
const ruleNow = () => new Date(Date.now() + D.utcOffset * 3600000);
const today = () => ruleNow().toISOString().slice(0, 10);
const dayName = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const state = (x) => (x.status === "settled" ? (x.won ? "won" : "lost") : x.status === "void" ? "void" : ms(x.start) > Date.now() ? "open" : "live");

function card(x, W) {
  const st = state(x), now = PRICE[x.id], dear = st === "open" && now != null && now > x.max + 1e-9;
  const tag = { won: ["won", "✓ Won"], lost: ["lost", "✕ Lost"], void: ["", "Void"], live: ["", "Playing now"], open: dear ? ["", "Wait"] : ["go", "Enter"] }[st];
  const side = (n, t, k) => `<div class="vsb-s ${k}">${shirt(t, n.slice(0, 2).toUpperCase())}<b ${fit(n, 98, 23)}>${esc(n)}</b><small>${esc(W ? "" : t || "")}</small></div>`;
  const mid = st === "open" ? `<em>VS</em><span>${clock(x.start)}</span><span class="cd" data-cd="${esc(x.start)}">${cdTxt(x.start)}</span>` : `<em>VS</em><span>${st === "live" ? "Started" : "Final"}</span>`;
  if (W) x = { ...x, team: x.player, oppTeam: x.opp };
  const url = `https://kalshi.com/markets/${W ? "kxncaawbgame/women-s-college-basketball-game" : "kxebasketballgame/ebasketball-game"}/${x.id.toLowerCase()}`;
  return `<article class="t3"><div class="t3-n">Pick ${x.slot}<span class="${tag[0]}">${tag[1]}</span></div>
    <div class="vsb" style="--ca:${kitOf(x.team)[0]};--cb:${kitOf(x.oppTeam)[0]}">${side(x.player, x.team, "")}<div class="vsb-m">${mid}</div>${side(x.opp, x.oppTeam, "opp")}</div>
    <div class="t3-b"><h3>${esc(x.player)} to win</h3>
      <div class="t3-p"><div><b>${pct(W ? D.women.record.replay.won / D.women.record.replay.n : x.p)}</b><small>${W ? "Won in test" : "Our chance"}</small></div><div class="${dear ? "hi" : ""}"><b>${cents(st === "open" && now != null ? now : x.ask)}</b><small>${st === "open" && now != null ? "Price now" : "Price seen"}</small></div><div class="mx"><b>${cents(x.max)}</b><small>Max to pay</small></div></div>
      ${st === "open" ? `${dear ? `<p class="stop">Kalshi asks ${cents(now)}, above our ${cents(x.max)} max. Skip it unless the price comes down.</p>` : ""}<a class="cta ${dear ? "ghost" : ""}" href="${esc(url)}" target="_blank" rel="noopener">Open in Kalshi</a>`
        : x.pnl != null ? `<p>$${UNIT} at ${cents(x.ask)}: <b class="${x.won ? "pos" : "neg"}">${money(x.pnl * UNIT)}</b></p>` : ""}</div></article>`;
}
function emptySlot(n, all, W) {
  if (W) return `<article class="t3 empty-s"><div class="t3-n">${all ? "No picks yet" : `Pick ${n}`}<span>Waiting</span></div><p>${all ? "Picks show here in the last 90 minutes before a game. Some days have one, two or none." : "No game has passed the rule for this spot yet."}</p></article>`;
  const h = ruleNow().getUTCHours(), early = h < D.fromHour;
  return `<article class="t3 empty-s"><div class="t3-n">${all ? "No picks yet" : `Pick ${n}`}<span>Waiting</span></div><p>${early ? `Picks count for matches from ${D.fromHour} am (New York winter time).` : all ? "No match has passed the rule today. Up to three will show here, usually about an hour before they start. Some days have one, two or none." : "No match has passed the rule for this spot yet. Some days only one or two do."}</p></article>`;
}
function render() {
  const T = D.picks.filter((x) => x.day === today()), W = D.women, WT = W ? W.picks.filter((x) => x.day === today()) : [], R = D.record.replay, L = D.record.live, both = [...T, ...WT], done = both.filter((x) => x.status === "settled");
  const slots = !T.length ? emptySlot(1, true) : Array.from({ length: D.slots }, (_, i) => T[i] ? card(T[i]) : emptySlot(i + 1)).join("");
  const wslots = !W ? "" : !WT.length ? emptySlot(1, true, true) : WT.map((x) => card(x, true)).join("") + (WT.length < W.slots ? emptySlot(WT.length + 1, false, true) : "");
  const all = [...D.picks, ...(W ? W.picks : [])];
  const days = [...new Set(all.filter((x) => x.day < today()).map((x) => x.day))].reverse().slice(0, 14);
  const sum = done.length ? `${done.filter((x) => x.won).length} of ${done.length} won today` : both.length ? `${both.length} pick${both.length > 1 ? "s are" : " is"} in` : "Waiting for the first pick";
  $("#app").innerHTML = `<div class="view">
    <section class="hero">${scene()}<div class="hero-in"><div class="hero-t">${dayName(today())}<small>${sum}</small></div>
      <p style="font-weight:700;color:#fff">🏀 eBasketball</p><div class="t3-k"><div><b>${pct(R.won / R.n)}</b><small>Won in the test</small></div><div><b>+${Math.round(R.roi * 100)}%</b><small>Return per bet</small></div><div><b>${(R.n / R.days).toFixed(1)}</b><small>Picks a day</small></div></div>
      <p style="font-size:13px;color:#e4dcff">Test on ${R.n} past picks, Dec 1–27. ${L.n ? `Live since Dec 30: ${L.won} of ${L.n} won.` : "The live record starts Dec 30."}</p></div></section>
    <h2 class="t3-h">🏀 eBasketball<small>${L.n ? `Live: ${L.won} of ${L.n} won` : "Live record starting"}</small></h2>
    <div class="t3-list">${slots}</div>
    ${W ? `<h2 class="t3-h">👩 Women's college basketball<small>${W.record.live.n ? `Live: ${W.record.live.won} of ${W.record.live.n} won` : "New: live record starting"} · Test: ${W.record.replay.won} of ${W.record.replay.n}, +${Math.round(W.record.replay.roi * 100)}%</small></h2>
    <div class="t3-list">${wslots}</div>` : ""}
    <section class="panel"><div class="panel-h"><h2>Last days</h2><span class="sub">$${UNIT} on each pick</span></div><div class="panel-b t3-d">${days.map((d) => { const v = all.filter((x) => x.day === d), n = v.reduce((a, x) => a + (x.pnl || 0), 0) * UNIT; return `<div class="t3-r"><b>${dayName(d)}</b><div class="m">${v.map((x) => `<span>${x.won ? "✅" : x.won === false ? "❌" : "➖"} ${esc(x.player)}</span>`).join("")}</div><b class="${n >= 0 ? "pos" : "neg"}">${money(n)}</b></div>`; }).join("")}</div></section>
    <section class="panel"><div class="panel-h"><h2>How it works</h2></div><div class="panel-b t3-how">
      <p><b>eBasketball:</b> the first ${D.slots} eBasketball 🔥 picks of the day priced at 65–80¢, for matches from ${D.fromHour} am to midnight (New York winter time). Once a pick is in, it stays.</p>
      ${W ? `<p><b>Women's college basketball:</b> each Kalshi game is checked once, in the last ${W.window} minutes before it starts. If a team costs ${Math.round(W.band[0] * 100)}–${Math.round(W.band[1] * 100)}¢, it is a pick. First ${W.slots} of the day. The test has only ${W.record.replay.n} games, so start with small bets.</p>` : ""}
      <p><b>How to bet:</b> the same amount on each one, and never above the max price.</p>
      <p><b>What to expect:</b> about 8 of 10 win, and losing days happen: the worst eBasketball run in the test was 3 losses in a row. The test uses past matches, so the live record is the one to trust.</p></div></section></div>`;
}
async function prices() {
  await Promise.all([...D.picks, ...(D.women ? D.women.picks : [])].filter((x) => x.day === today() && state(x) === "open").map(async (x) => {
    try {
      const r = await (await fetch(LIVE + encodeURIComponent(x.id), { cache: "no-store" })).json();
      const m = (r.markets || []).filter((k) => x.t ? k.ticker === x.t : String(k.yes_sub_title || "").toLowerCase().includes(x.player.toLowerCase()));
      const a = m.length === 1 ? parseFloat(m[0].yes_ask_dollars) : NaN;
      if (a > 0 && a < 1) PRICE[x.id] = a; else delete PRICE[x.id];
    } catch (e) { delete PRICE[x.id]; }
  }));
}
async function load() {
  D = await (await fetch("data/top3.json?t=" + Date.now(), { cache: "no-store" })).json();
  await prices(); render();
  $("#meta").innerHTML = `<span><span class="live-dot" aria-hidden="true"></span>Updated <b>${clock(D.generatedAt)}</b></span><span><a class="nhl-link" href="../ebasketball/">eBasketball ↗</a></span><span><a class="nhl-link" href="../home/">All apps ↗</a></span>`;
}
const refresh = () => load().catch(() => { if (!D) $("#app").innerHTML = `<div class="panel"><div class="empty">Could not load the picks. Check your connection and reload.</div></div>`; });
try { const t = localStorage.getItem("es-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) { /* private mode */ }
refresh();
setInterval(() => document.querySelectorAll("[data-cd]").forEach((el) => { el.textContent = cdTxt(el.dataset.cd); }), 1000);
setInterval(() => { if (!document.hidden) refresh(); }, 60000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
