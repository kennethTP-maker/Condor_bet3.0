/* Condor Bet home: what to do right now (by the user's clock) and a shortcut to every app, with a live line each. */
"use strict";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ms = (iso) => new Date(String(iso).endsWith("Z") || String(iso).includes("+") ? iso : iso + "Z").getTime();
const usd = (x) => "$" + (Math.round(x * 100) / 100).toFixed(2);
const tm = (iso) => new Date(ms(iso)).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
async function J(u) { try { const r = await fetch(u + "?t=" + Date.now(), { cache: "no-store" }); return r.ok ? await r.json() : null; } catch (e) { return null; } }

function firesSoon(d, hours) {   // 🔥 picks (and 🔥 matches) starting in the next `hours`
  if (!d) return [];
  const now = Date.now(), end = now + hours * 3600e3, out = {};
  ((d.picks || {}).recent || []).forEach((p) => { const t = ms(p.start); if (p.fire && p.status === "open" && t > now && t < end) out[p.key || p.label + p.start] = { label: p.label, start: p.start, ask: p.ask }; });
  (d.upcoming || []).forEach((u) => { const s = (u.fire || [])[0], t = u.start ? ms(u.start) : 0; if (s && t > now && t < end && !out[u.id]) out[u.id] = { label: (s === "A" ? u.a : u.b) + " wins", start: u.start }; });
  return Object.values(out).sort((a, b) => ms(a.start) - ms(b.start));
}
function tile(t) {
  return `<a class="tile" href="${t.href}"><div class="ic" style="background:${t.bg}">${t.icon}</div><div style="min-width:0">
    <div class="t">${esc(t.name)}${t.badge ? `<span class="badge ${t.badge[0]}">${esc(t.badge[1])}</span>` : ""}</div>
    <div class="d">${esc(t.desc)}</div>${t.live ? `<div class="live">${t.live}</div>` : ""}</div></a>`;
}
/* 🟢 Jan 2: the apps in profit right now, apart from the rest. best.json only lists apps whose live record makes money. */
const HREF = { ebasketball: "../ebasketball/", esoccer: "../esoccer/", nba: "../nba/", nhl: "../", top3: "../top3/", cs2: "../cs2/", parlays: "../parlays/", ladder: "../ladder/", soccer: "../soccer/", totals: "../totals/", combos: "../combos/" };
function winners(B, apps) {
  const A = ((B && B.apps) || []).map((a) => ({ ...a, t: apps.find((t) => t.href === HREF[a.id]) })).filter((a) => a.t);
  if (!A.length) return "";
  const row = (main, sub) => (a, i) => `<a class="wr" href="${a.t.href}"><span class="wn">${i + 1}</span><span class="ic" style="background:${a.t.bg}">${a.t.icon}</span>
    <span class="wt"><b>${esc(a.t.name)}</b><small>${esc(a.what)}${a.few ? ` · <i>few bets yet</i>` : ""}</small></span><span class="wv"><b>${main(a)}</b><small>${sub(a)}</small></span></a>`;
  const pct = (x) => Math.round(x * 100) + "%", rank = (k) => (a, b) => a.few - b.few || b[k] - a[k];
  const box = (h, s, xs, f) => `<div class="win"><div class="wh">${h}<small>${s}</small></div>${xs.map(f).join("")}</div>`;
  return `<div class="sec up">🟢 Best apps right now</div><div class="wins">
    ${box("💰 Most profit", "profit on every dollar bet", [...A].sort(rank("roi")), row((a) => `+${pct(a.roi)}`, (a) => `$5 each: +$${Math.round(a.usd5)}`))}
    ${box("🎯 Most accurate", "how often they win", A.filter((a) => a.hit >= 0.6).sort(rank("hit")), row((a) => pct(a.hit), (a) => `${a.won} of ${a.n}`))}</div>
    <p class="wp">Live results at Kalshi's real prices. An app leaves this list by itself when it stops making money.</p>`;
}
async function boot() {
  const [es, eb, cs, lad, par, lin, ud, sp, rad, cb, best] = await Promise.all(["../esoccer/data/esoccer.json", "../ebasketball/data/ebasketball.json", "../cs2/data/cs2.json",
    "../ladder/data/ladder.json", "../parlays/data/parlays.json", "../lines/data/lines.json", "../underdog/data/underdog.json", "../soccer/data/soccer.json", "../radar/data/radar.json", "../combos/data/combos.json", "data/best.json"].map(J));
  const h = new Date().getHours();
  const night = h < 11;
  $("#hello").textContent = (h < 5 ? "Late night" : h < 12 ? "Good morning" : h < 19 ? "Good afternoon" : "Good evening") + " · " + new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

  const esF = firesSoon(es, 2), ebF = firesSoon(eb, 3);
  const nx = [...esF.map((x) => ({ ...x, s: "⚽" })), ...ebF.map((x) => ({ ...x, s: "🏀" }))].sort((a, b) => ms(a.start) - ms(b.start)).slice(0, 4);
  $("#now").innerHTML = `<div class="big">${night ? "🌙 Best time of day" : "☀️ Daytime: go small"}</div>
    <ul>${night ? `<li><b>eSoccer 🔥</b> wins most before 11 am (71% won, +5% over 2 weeks). This is when to use the alerts.</li>`
                : `<li><b>eSoccer 🔥</b> lost −11% between 11 am and midnight. Day alerts now carry ⚠️ (skip), 👀 (maybe) or 🌙 (small or pass).</li>`}
      <li><b>eBasketball 🔥</b> works any time of day (15 min – 3 h before the game).</li>
      <li>Big sports (NBA, NFL, NHL, soccer): Kalshi's prices are as good as the best sportsbooks; no edge found there.</li></ul>
    ${nx.length ? `<div style="margin-top:10px;font-size:13px"><b>Next 🔥 coming up:</b> ${nx.map((x) => `${x.s} ${esc(x.label)} <span class="dim">${tm(x.start)}</span>`).join(" · ")}</div>`
                : `<div class="dim" style="margin-top:10px;font-size:13px">No 🔥 pick in the next hours yet. Alerts reach your phone when one is ready to enter.</div>`}`;

  const C = lad && lad.current, P = par && par.track && par.track.all, today = new Date().toDateString();
  const lockToday = par ? (par.cards || []).filter((c) => c.lock && ms(c.first) > Date.now()).length : 0;
  const L = lin || {};
  const groups = [
    ["Bet with these", [
      { name: "Top 3 of the day", href: "../top3/", icon: "🏆", bg: "#ff8a2b22", badge: ["b-edge", "NEW"], desc: "Up to three picks a day in eBasketball and in women's college basketball, each with the highest price worth paying." },
      { name: "Alert Picks", href: "../alerts/", icon: "📲", bg: "#0aac2322", badge: ["b-edge", "EDGE"], desc: "The bot's picks with the live price. Your phone gets an alert when one is ready.",
        live: `⚽ ${esF.length} eSoccer 🔥 in the next 2 h · 🏀 ${ebF.length} eBasketball 🔥 in 3 h` },
      { name: "Best Bets", href: "../best/", icon: "⭐", bg: "#f2a60022", desc: "Only the picks that follow the bot rules, with results (✅ Results tab)." },
      { name: "Opportunity Radar", href: "../radar/", icon: "🛰️", bg: "#0e749022", badge: ["b-edge", "NEW"], desc: "One list of every bet type that is making money live (all apps), plus a sure-profit scan of all Kalshi markets.",
        live: rad ? `${rad.types.length} proven types · ${rad.types.reduce((n, t) => n + t.picks.length, 0)} open picks · sure-profit scan: ${(rad.arb && rad.arb.found || []).length} found` : "" },
      { name: "Totals Desk", href: "../totals/", icon: "📊", bg: "#b4530922", badge: ["b-edge", "NEW"], desc: "Overs/unders of every sport, only in the price bands that won: 🟢 NFL team overs 40–60¢, plus almost-sure and lotto bands on paper." },
      { name: "Ladder Challenge", href: "../ladder/", icon: "🪜", bg: "#15803d22", desc: "$5 → $100, the whole bank on one safe pick at a time.",
        live: C ? `Bank now <b>${usd(C.bank)}</b> · ${C.steps.length} win${C.steps.length === 1 ? "" : "s"} in a row · ${lad.summary.goal} of ${lad.summary.attempts} ladders reached $100` : "" },
    ]],
    ["Radars (the models)", [
      { name: "eSoccer Radar", href: "../esoccer/", icon: "⚽", bg: "#6cc6ff22", badge: ["b-edge", "NIGHT"], desc: "FIFA 8-minute matches: players, form, 🔥 picks." },
      { name: "eBasketball Radar", href: "../ebasketball/", icon: "🏀", bg: "#f4723022", badge: ["b-edge", "EDGE"], desc: "NBA 2K matches: 🔥 picks, totals." },
      { name: "CS2 Radar", href: "../cs2/", icon: "🔫", bg: "#dc3c3d22", desc: "Counter-Strike 2: team ratings, picks at 45–65¢." },
      { name: "NHL Radar", href: "../", icon: "🏒", bg: "#4aa8ff22", desc: "Hockey: player props and underdogs under 35¢." },
      { name: "Soccer Props", href: "../soccer/", icon: "🥅", bg: "#0b7a3e22", badge: ["b-test", "TEST"], desc: "Real soccer: who should win, how many goals and who scores, next to Kalshi's price. Test only.",
        live: sp ? `${sp.games.filter((g) => !g.live).length} matches · ${sp.games.reduce((n, g) => n + g.mk.length, 0)} props open` : "" },
      { name: "NBA Radar", href: "../nba/", icon: "🏀", bg: "#8b97a822", badge: ["b-info", "INFO"], desc: "NBA players and Kalshi props (no edge found: info only)." },
    ]],
    ["Combos and experiments", [
      { name: "Parlay Radar", href: "../parlays/", icon: "🎟️", bg: "#0a6fb822", desc: "Kalshi combos. 💎 Value 5x/10x lead the record; 🔒 = first card of the day.",
        live: P ? `Record: ${P.won} of ${P.settled} cards won · <span class="${P.pnl >= 0 ? "pos" : "neg"}">${P.pnl >= 0 ? "+" : ""}${P.pnl} units</span>${lockToday ? ` · ${lockToday} 🔒 card${lockToday > 1 ? "s" : ""} today` : ""}` : "" },
      { name: "Line Shop", href: "../lines/", icon: "💱", bg: "#7c3aed22", badge: ["b-test", "TEST"], desc: "Best price across Kalshi, Polymarket, Novig, Underdog and the books.",
        live: L.games ? `${L.games.length} NBA game${L.games.length === 1 ? "" : "s"} priced today${L.games.some((g) => g.win && g.win.arb) ? " · ⚡ arbitrage found" : ""}` : "" },
      { name: "Underdog Picks", href: "../underdog/", icon: "🐶", bg: "#f5a62322", badge: ["b-test", "TEST"], desc: "Parlay Radar players as OVER points on Underdog (backtest 60%).",
        live: ud ? `${(ud.picks || []).length} pick${(ud.picks || []).length === 1 ? "" : "s"} today · record ${ud.record.n ? `${ud.record.won} of ${ud.record.n}` : "starting"}` : "" },
      { name: "Combo Analyst", href: "../combos/", icon: "🧩", bg: "#22c55e22", badge: ["b-test", "NEW"], desc: "Same-player Kalshi combos whose legs move together (NFL + NBA season backtest +7% to +31%).",
        live: cb ? `${(cb.picks || []).filter((p) => p.lane === "lock").length} 🎯 70%+ · ${(cb.picks || []).length} combo${(cb.picks || []).length === 1 ? "" : "s"} open` : "" },
    ]],
  ];
  const win = $("#best").innerHTML = winners(best, groups.flatMap(([, ts]) => ts)), up = new Set(win ? best.apps.map((a) => HREF[a.id]) : []);
  $("#tiles").innerHTML = groups.map(([g, ts]) => [win ? g.replace("Bet with these", "Tools") : g, ts.filter((t) => !up.has(t.href))]).filter(([, ts]) => ts.length).map(([g, ts]) => `<div class="sec">${esc(g)}</div><div class="grid">${ts.map(tile).join("")}</div>`).join("");
}
$("#theme-btn").addEventListener("click", () => { const r = document.documentElement; const cur = r.dataset.theme || (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"); r.dataset.theme = cur === "dark" ? "light" : "dark"; try { localStorage.setItem("es-theme", r.dataset.theme); } catch (e) {} });
try { const t = localStorage.getItem("es-theme"); if (t) document.documentElement.dataset.theme = t; } catch (e) {}
boot();
document.addEventListener("visibilitychange", () => { if (!document.hidden) boot(); });
