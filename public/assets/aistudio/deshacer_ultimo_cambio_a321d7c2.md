# Deshacer último cambio · Reversión segura de v4.7.0 a v4.6.2

> **Distinción importante:**
> - Para **deshacer una operación financiera local** registrada por error (sin cambiar el programa), usa el botón **Deshacer registro** en *Reequilibrio de la cartera → Historial local de operaciones* (solo revierte la cartera local y conserva la trazabilidad).
> - Este documento describe cómo **revertir los archivos del programa de `v4.7.0` a `v4.6.2`** sin tocar tu cartera ni tus datos privados (`portfolio-state.json`, `counterfactual-history.json`, `telegram-meta.json`, `bogleheads-cache.json`).

## Origen verificado de respaldo

- **Versión actual:** `v4.7.0` (21 dic 2026)
- **Versión de origen restaurable:** `v4.6.2` (21 dic 2026)
- **Copia verificable:** `.backups/v4.6.2/` con sumas criptográficas en `.backups/v4.6.2/SHA256SUMS` (`32` archivos exclusivos de código y documentación de `v4.6.2`; no contiene carteras ni credenciales).

## Archivos afectados al revertir a `v4.6.2`

- **Archivos nuevos añadidos en `v4.7.0` (a retirar):** `satellite-engine.mjs`, `app-satellite.js`, `AUDITORIA_IA_v4.7.0.md`, `AUDITORIA_IA_ANEXO_v4.7.0.md`, `ANTES_Y_DESPUES_v4.7.0.md`, y la caché generada en runtime `satellite-cache.json` si existiera.
- **Archivos de código y documentación a restaurar desde `.backups/v4.6.2/`:**
  los `32` archivos listados en `.backups/v4.6.2/SHA256SUMS` (`analysis.mjs`, `ANTES_Y_DESPUES_v4.6.2.md`, `app-charts.js`, `app-help.js`, `app-plan.js`, `app-sections.js`, `app-ui.js`, `ARCHITECTURE_AI.md`, `AUDITORIA_IA_ANEXO_v4.6.2.md`, `AUDITORIA_IA_v4.6.2.md`, `config-seed.mjs`, `deshacer_ultimo_cambio.md`, `desktop-app.py`, `ESTRATEGIA_V3.md`, `fund-onboarding.js`, `index.html`, `install-linux.sh`, `market-feeds.mjs`, `math-engine.mjs`, `operations.mjs`, `proposals-engine.mjs`, `public-catalog.mjs`, `quant.mjs`, `server.mjs`, `start-app.sh`, `storage-notify.mjs`, `strategy.test.mjs`, `study.mjs`, `styles.css`, `telegram.mjs`, `weekly-review.mjs`, `weekly-review.test.mjs`).
- **Datos protegidos (NO se sobrescriben nunca):** `portfolio-state.json`, `counterfactual-history.json`, `telegram-meta.json`, `operation-journal.json`, `bogleheads-cache.json`, `yahoo-cache.json`, `catalog-cache.json`.

## Pasos exactos para restaurar `v4.6.2` manualmente

```bash
cd /home/drcotino/Gestor_Fondos_appLinux

# 1. Verificar integridad de la copia v4.6.2 antes de copiar
(cd .backups/v4.6.2 && sha256sum -c SHA256SUMS)

# 2. (Opcional) Respaldar datos actuales antes de revertir
mkdir -p .backups/pre_undo_$(date +%Y%m%d_%H%M%S)
cp -p portfolio-state.json counterfactual-history.json telegram-meta.json .backups/pre_undo_*/ 2>/dev/null || true

# 3. Retirar los módulos, caché y documentos exclusivos de v4.7.0
rm -f satellite-engine.mjs app-satellite.js satellite-cache.json \
  AUDITORIA_IA_v4.7.0.md AUDITORIA_IA_ANEXO_v4.7.0.md ANTES_Y_DESPUES_v4.7.0.md

# 4. Restaurar los 32 archivos de v4.6.2 desde .backups/v4.6.2/
while IFS= read -r line; do
  f="${line#*  }"
  cp -p ".backups/v4.6.2/$f" "./$f"
done < .backups/v4.6.2/SHA256SUMS

# 5. Verificar pruebas y servicio en modo v4.6.2
node --test strategy.test.mjs weekly-review.test.mjs
./install-linux.sh
```

## Prompt listo para otra IA (si prefieres pedir la reversión)

```text
Actúa sobre /home/drcotino/Gestor_Fondos_appLinux para revertir el programa de v4.7.0 a v4.6.2 utilizando la copia verificada en .backups/v4.6.2/:
1. Verifica (cd .backups/v4.6.2 && sha256sum -c SHA256SUMS).
2. NO sobrescribas ni modifiques portfolio-state.json, counterfactual-history.json, telegram-meta.json, operation-journal.json ni cachés privadas del usuario.
3. Elimina satellite-engine.mjs, app-satellite.js, satellite-cache.json, AUDITORIA_IA_v4.7.0.md, AUDITORIA_IA_ANEXO_v4.7.0.md y ANTES_Y_DESPUES_v4.7.0.md.
4. Restaura los 32 archivos listados en .backups/v4.6.2/SHA256SUMS desde .backups/v4.6.2/ hacia la raíz.
5. Comprueba en copia temporal aislada (GF_OFFLINE=1 y puerto alternativo) que GET /api/health devuelve version "4.6.2", GET /api/state lee la cartera sin errores y node --test strategy.test.mjs weekly-review.test.mjs supera las 31 pruebas.
```
