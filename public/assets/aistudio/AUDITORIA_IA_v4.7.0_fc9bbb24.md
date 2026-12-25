# Auditoría del Gestor de Fondos v4.7.0

Revisión actualizada al **21 de diciembre de 2026** sobre `/home/drcotino/Gestor_Fondos_appLinux`. Conserva como referencia histórica [AUDITORIA_IA_v4.6.1.md](AUDITORIA_IA_v4.6.1.md), [AUDITORIA_IA_ANEXO_v4.6.1.md](AUDITORIA_IA_ANEXO_v4.6.1.md), [AUDITORIA_IA_v4.6.2.md](AUDITORIA_IA_v4.6.2.md) y [AUDITORIA_IA_ANEXO_v4.6.2.md](AUDITORIA_IA_ANEXO_v4.6.2.md). La aplicación mantiene estructura plana en raíz, cero dependencias npm, ventana nativa GTK3/WebKit2GTK y estrategia v3 Núcleo (`CARTERA_SOLO` y `FONDO_MAS_LIQUIDO`) ampliada con motor Núcleo–Satélite y Vigilancia Activa.

---

## Cronología evolutiva completa hasta v4.7.0

1. **Línea base previa (`<= v4.5.0`, ref. nov 2026):** origen en extensión MV3 Brave (`~/Documentos/Gestor Fondos`) y port Linux inicial con `public/`, `src/` y `data/`, envoltorio GTK3 (`desktop-app.py`) e instalador `systemd` (`install-linux.sh`).
2. **Alta histórica y revisión semanal (30 nov – 10 dic 2026):** `fund-onboarding.js` (parser decimal español/internacional, dígito de control ISIN, lista de bloqueo `mismatchedTickers`, consulta histórica FT/Yahoo) y `weekly-review.mjs` (comparación FT 8+4 trimestres).
3. **Estrategia v3, estructura plana y estabilidad UX (`v4.6.0`–`v4.6.1`, 16–17 dic 2026):** aplanamiento en raíz, `quant.mjs`, `public-catalog.mjs`, `proposals-engine.mjs`, `analysis.mjs`, `app-plan.js`, `app-help.js`, contraste oscuro WebKit2GTK en `<select>`, tooltips en barra superior, enlace KPI–Reequilibrio y reinicio automático de `gestor-fondos.service` tras renombrar carpeta (`inspect_server()` comprobando `version` + `dir`).
4. **Lotes 1 a 6 de fiabilidad, FIFO y estudio comparativo (`v4.6.2`, 21 dic 2026):**
   - **Identidad y elegibilidad:** identificación por `id` + `broker` aunque coincida el ISIN en varias entidades; `evaluateTransferEligibility()` centralizado; `validateFundValuation()` con rechazo de `navDate` vacía/imposible/futura/`> 8` días y botón **Auto**; `quotePatch()` con comprobación de ISIN/divisa/cobertura; vigencia real de 7 días para `verifiedFunds`.
   - **FIFO, idempotencia y journal:** `operations.mjs` (`consumeLotsFifo`, **Liquidación real…**, sustitución sin duplicar, **Deshacer registro**, claves idempotentes `clientRequestId`, `expectedRevision` `409`, `POST /api/state` estricto y escritura en dos fases `operation-journal.json`).
   - **Rebalanceo, TWR/XIRR y red:** propagación de fecha única `now`, solver `solveTransfers()`, `reserved_breakdown`, `computePersonalPerformance()` (`TWR` y `XIRR`), `calculateFeeProjection()` sin doble descuento y con `feesIncomplete`, riesgo único en `quant.mjs`, estudio fuera de muestra separado (`study.mjs`), cabecera **Qué hacer hoy**, preservación de foco/scroll/`<details>` y concurrencia acotada `<= 6` con backoff `429`.
5. **Entrega `v4.7.0` — Arquitectura Núcleo–Satélite, Candidatos e Intervalo de Compra y Vigilancia Activa de Cartera (21 dic 2026 — actual):**
   - **Universo y configuración Núcleo–Satélite (`config-seed.mjs`, `server.mjs`):** añade `DEFAULT_SATELLITE_CONFIG` (`coreTargetPct: 85`, `satelliteTargetPct: 15`, `topK: 2`, `excludeLastMonthInMomentum: false`, `buyIntervalDays: 14`, `estimatedSpreadPct: 0.15`, `brokerCommissionEur: 0`, `dividendDropThresholdPct: 10`, `dividendOverdueFactor: 1.6`) y `SATELLITE_UNIVERSE` con 13 fondos UCITS traspasables y ETFs temáticos/sectoriales verificados por checksum ISIN (incluyendo mapeo de equivalencia fondo/ETF, consultas GDELT y CIKs bellwether SEC EDGAR de 2.º orden). Validación estricta de parámetros en `POST /api/state`.
   - **Motor cuantitativo `satellite-engine.mjs` (`evaluateCoreSatellite`):**
     - **Capa fiscal española (art. 94 LIRPF):** `resolvePreferredVehicle()` prioriza fondos UCITS traspasables (`TRASPASO_FONDO` / `ADQUISICION_FONDO`) cuando existe equivalente al ETF (`LU1681038243` frente a `IE00B53SZB19`, `IE00BYX5NX33` frente a `IE00B4L5Y983`). Si es ETF sin fondo equivalente (`COMPRA_ETF`), evalúa fricción fiscal y spread/comisión al rotar.
     - **4 estrategias para adquisición de candidatos:**
       1. *Momentum Compuesto + SMA200 (`computeMomentumAndTrend`):* `Mᵢ = (R₃ₘ + R₆ₘ + R₁₂ₘ)/3` (u opción clásica `R₁₂ₘ₋₁ₘ`), requiriendo `Pₜ > SMA₂₀₀` y `Mᵢ > 0`.
       2. *Contrarian `Z-Score` (`evaluateContrarian`):* detecta `Z < -1,0` sobre múltiplos históricos (`CAPE`, `PE`, `PB`, `DY`) exigiendo filtro anti-trampa (`r3mPct > -2%` y revisiones EPS no negativas) y marcando toma de beneficios al alcanzar `Z >= 0`.
       3. *Capex YoY + Flujos netos (`evaluateCapexAndFlows`):* capta señales tempranas por crecimiento `Capex YoY >= +10 %` o flujos positivos sostenidos `FlujoNetoₜ = (Sharesₜ - Sharesₜ₋₁)·NAVₜ` durante `>= 4` semanas.
       4. *Veto de Saturación (`evaluateSaturationVeto`):* bloquea el candidato (`vetoedCandidates`) si concurren `>= 2` de 3 banderas rojas (`>= 3` lanzamientos en 6–12m, expansión pura de múltiplos `ΔP₁₂ₘ - ΔEPS_fwd >= 25 pp`, o atención mediática `> +2σ`).
     - **Intervalo de compra concreto (`buildPurchaseInterval`):** para ETFs calcula rango límite alrededor del último cierre/`SMA₂₀`/`SMA₂₀₀` en la divisa real del ticker (`priceCurrency`), vigencia en días y fraccionamiento en tramos; para fondos indexados indica orden por importe a VL de cierre `D / D+1` mientras se mantenga `SMA₂₀₀`.
     - **Vigilancia activa en cartera (`surveillance` + `evaluateDividendHealth`):** supervisa todas las posiciones de `state.funds` (fondos y ETFs) generando estado `MANTENER`, `VIGILAR`, `VENDER_O_TRASPASAR` o `SIN_DATOS_SERIE`. Alerta ante rotura `Pₜ < SMA₂₀₀`, momentum compuesto negativo, reversión/saturación satélite, recorte de dividendos TTM YoY (`> 10 %` configurable), suspensión, retraso `> 1,6x` respecto al intervalo habitual entre pagos o payout `> 95 %`, estimando peaje IRPF (0 € en traspaso exento hacia líder/monetario `FR0000989626`) + spread en ETFs.
   - **Adquisición de datos gratuita y resistente (`market-feeds.mjs`):** añade caché `satellite-cache.json` (`0o600`), descarga diaria `2y` + dividendos reales (`events=div`) en Yahoo Finance (`fetchYahooDailySeriesAndDividends`), histórico diario (~440 días) en Financial Times para fondos UCITS (`fetchFtDailySeries`), índice de euforia mediática 12m en GDELT Doc 2.0 (`fetchGdeltMediaZScore`), Capex trimestral YoY en SEC EDGAR CompanyFacts XBRL (`fetchSecEdgarCapexYoY` con `User-Agent` identificativo), hooks opcionales (`GF_SATELLITE_URL`) e importación manual JSON (`importSatelliteData` / `POST /api/satellite-data`). Respeta concurrencia `<= 6`, deduplicación y espera `429`, conservando las series válidas previas ante errores.
   - **Integración API, UI, cabecera Hoy y Telegram (`analysis.mjs`, `server.mjs`, `app-satellite.js`, `app-ui.js`, `telegram.mjs`, `app-help.js`):**
     - `analyze()` incorpora `analysis.satellite` y `summary.satelliteAlerts` sin modificar las decisiones ni modos existentes del Núcleo.
     - `server.mjs` añade `POST /api/sync-satellite`, `POST /api/satellite-data`, validación de `modeConfig.satelliteConfig` y refresco periódico en `tick()` y `POST /api/sync-yahoo` (y corrige la importación explícita de `reviewMarketData`).
     - Nueva sección `#sec-satellite` (`app-satellite.js`), acceso rápido en `#sec-today` cuando existen alertas críticas de salida/dividendo, inclusión en `Motivos` de `telegramReport()` manteniendo el encabezado `Gestor de Fondos`, y actualización de versión `4.7.0` en HTML, Python, script Linux y guías.

---

## Mapa de archivos y contratos (v4.7.0)

| Área / Capacidad | Archivos en raíz (`v4.7.0`) |
| --- | --- |
| Universo y parámetros Núcleo–Satélite | `config-seed.mjs` |
| Motor cuantitativo Satélite, intervalos y dividendos | `satellite-engine.mjs` |
| Feeds Yahoo `2y+div`, FT diario, GDELT, SEC EDGAR y JSON | `market-feeds.mjs` |
| Orquestación de análisis, servidor REST y caché segura | `analysis.mjs`, `server.mjs`, `storage-notify.mjs` |
| Panel `#sec-satellite`, cabecera Hoy, Telegram y Ayuda | `app-satellite.js`, `app-ui.js`, `telegram.mjs`, `app-help.js`, `index.html`, `styles.css` |
| Base Core v3, FIFO, TWR/XIRR, estudio y pruebas | `math-engine.mjs`, `quant.mjs`, `proposals-engine.mjs`, `public-catalog.mjs`, `operations.mjs`, `study.mjs`, `weekly-review.mjs`, `fund-onboarding.js`, `strategy.test.mjs`, `weekly-review.test.mjs` |

**Contratos nuevos/ampliados en `v4.7.0`:**
- `modeConfig.satelliteConfig` (opcional y retrocompatible): `{ coreTargetPct, satelliteTargetPct, topK, excludeLastMonthInMomentum, buyIntervalDays, estimatedSpreadPct, brokerCommissionEur, dividendDropThresholdPct, dividendOverdueFactor }`.
- `fund.portfolioBlock` (opcional `'NUCLEO'` / `'SATELITE'`) e `income` (opcional `'Accumulation'` / `'Distribution'`).
- `satellite-cache.json` (`0o600` generado en runtime): `{ updatedAt, instruments: { [isin]: { prices, dividends, income, priceCurrency, valuation, capexYoYPct, netFlowWeeksPositive, sharesHistory, epsPayoutPct, saturation, source, fetchedAt, syncError } } }`.

> Continúa en [AUDITORIA_IA_ANEXO_v4.7.0.md](AUDITORIA_IA_ANEXO_v4.7.0.md) con los resultados verificados de pruebas, ensayo de reversión y limitaciones conocidas.
