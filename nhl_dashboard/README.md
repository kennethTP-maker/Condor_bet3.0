# NHL Radar

Panel web con **todos los jugadores activos de los 32 equipos de la NHL**, sus estadísticas oficiales partido a partido, tendencias de forma (🔥 En racha, ▲ Mejorando, ● Estable, ▼ Empeorando, ❄ Frío), velas semanales de rendimiento, Índice de Fuerza y probabilidades estimadas de gol / punto para el próximo partido.

## Datos
Fuente única: APIs públicas oficiales de la NHL (`api-web.nhle.com` y `api.nhle.com/stats`), las mismas que alimentan NHL.com. El script descarga cada partido de cada jugador (patinadores, golpes/bloqueos/robos y porteros), la clasificación, las plantillas actuales y el calendario de la semana, y calcula todo lo demás. Sin claves ni dependencias: solo Python 3.9+.

```bash
python nhl_dashboard/fetch_nhl.py           # genera nhl_dashboard/site/data/nhl.json (~10-20 s)
cd nhl_dashboard/site && python -m http.server 8000   # abrir http://localhost:8000
```

## Jugador vs portero
`nhl_dashboard/h2h.py` lee el play-by-play oficial de cada partido de las últimas 3 temporadas (regular + playoffs, sin penales) y registra tiros, goles y asistencias de cada jugador contra cada portero que estaba en la red. Resultado en `site/data/h2h.json`; la pestaña **Vs portero** muestra los mejores duelos de la semana, cada partido con el portero elegible y un explorador libre. La caché `nhl_dashboard/cache/` hace que la ejecución diaria solo descargue los partidos nuevos (la primera ejecución completa tarda ~2-3 min).

## Kalshi y precisión
`nhl_dashboard/kalshi.py` lee los mercados abiertos de Kalshi (ganador, goleador, puntos, asistencias, paradas), los empareja con cada jugador por equipo + inicial + apellido y guarda el precio del Sí y el enlace al mercado. `nhl_dashboard/model.py` calcula P(gol)/P(punto) y las calibra con un backtest sin mirar el futuro; la tabla de calibración aparece en Metodología.

## Actualización cada 24 h
`.github/workflows/nhl-dashboard.yml` se ejecuta a las 10:17 UTC (estadísticas del día anterior) y cada hora de 15:47 a 06:47 UTC durante la franja de partidos (porteros confirmados, precios de Kalshi y partidos que van terminando): vuelve a descargar los datos, los guarda en el repo y publica la web en GitHub Pages.

Para activarlo una sola vez:
1. Fusiona esta rama en `main` (los workflows programados solo corren desde la rama por defecto).
2. En GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. **Actions → "NHL Radar - actualización diaria" → Run workflow** para la primera publicación.

La web quedará en `https://<usuario>.github.io/<repo>/`.

## Métricas
La pestaña **Metodología** del panel explica cada fórmula (IMP, tendencia, forma, Fuerza, velas y probabilidades). Las probabilidades son estimaciones estadísticas para ordenar candidatos, no garantías: no incluyen lesiones del día ni alineaciones confirmadas.

## Soccer Props Radar (`site/soccer/`)
`nhl_dashboard/fetch_soccer.py` lee **todos los mercados de fútbol de Kalshi** (Premier, LaLiga, Serie A, Bundesliga, Ligue 1, Champions, Europa League, MLS y Liga MX):
- **Game props:** 1X2, totales, goles por equipo, hándicap (gana por 2+…), ambos anotan, primer equipo en anotar, 1.ª/2.ª mitad, marcador exacto, córners.
- **Player props:** goleador en cualquier momento, 2+ goles, primer goleador (con modelo); tiros, tiros a puerta, asistencias, gol o asistencia, paradas (solo precio).

Cada partido tiene un modelo de goles (Poisson + corrección Dixon-Coles) ajustado al 1X2 sin margen de **Pinnacle** (del log de `fetch_odds.py`) o, si no está, al 1X2 de Kalshi, más totales y BTTS. Con ese modelo se valoran todos los demás mercados; el "edge" es nuestra probabilidad menos el precio y la comisión de Kalshi. Hora de inicio y estado en vivo vienen de ESPN; en vivo no se muestran edges y el modelo queda congelado. Los picks (+3¢) se registran en papel en `cache/soccer_picks.json` y se liquidan con los resultados de Kalshi, con CLV. Sin claves ni créditos. Prueba sin red: `python nhl_dashboard/fetch_soccer.py --offline`.
