export function renderPlan(ctx,snap) {
  const box=document.getElementById('plan-settings');
  const {esc,fmtEur}=ctx;
  const {analysis,verification,analyzed,state:{modeConfig:cfg,telegramConfig:tg}}=snap;
  const freq=tg.enabled && tg.autoSendOnDrift ? tg.dailyReports : 0;
  const save=modeConfig=>ctx.savePatch({modeConfig});
  const number=input=>globalThis.GFFundOnboarding.decimal(input.value);
  const names={CURRENCY_RISK_BONDS:'Renta fija con más del 20 % en otras divisas sin cubrir',UNNECESSARY_HEDGE_COST:'Revisar el coste de cobertura de renta variable',OVERLAP:'Solapamiento o índices redundantes'};
  const score=new Map(analysis.catalog.map(p=>[p.isin,p]));
  const fundTable = analysis.rebalancing_plan?.fund_table || [];
  const tgStatus = snap.telegramStatus || {};
  box.innerHTML=`
    ${fundTable.length ? `<details data-details-id="plan-tabla" style="margin-bottom:12px;"><summary>Plan previsto por fondo (actual, objetivo, aportación, traspaso y peso final)</summary>
      <div class="table-wrap" style="margin-top:8px;"><table>
        <thead><tr><th>Fondo</th><th style="text-align:right;">Actual</th><th style="text-align:right;">Objetivo</th><th style="text-align:right;">Aportación</th><th style="text-align:right;">Traspaso</th><th style="text-align:right;">Peso final</th></tr></thead>
        <tbody>${fundTable.map((r) => `<tr>
          <td><strong>${esc(r.name)}</strong> <span class="text-muted" style="font-size:10px;">${esc(r.isin)} · ${esc(r.broker)}</span></td>
          <td style="text-align:right;">${fmtEur(r.current_eur)}</td>
          <td style="text-align:right;">${fmtEur(r.target_eur)} (${r.target_weight_pct}%)</td>
          <td style="text-align:right;" class="${r.contribution_eur > 0 ? 'text-emerald' : 'text-muted'}">${r.contribution_eur > 0 ? '+' : ''}${fmtEur(r.contribution_eur)}</td>
          <td style="text-align:right;" class="${r.transfer_net_eur > 0 ? 'text-sky' : r.transfer_net_eur < 0 ? 'text-amber' : 'text-muted'}">${r.transfer_net_eur > 0 ? '+' : ''}${fmtEur(r.transfer_net_eur)}</td>
          <td style="text-align:right;"><strong>${r.projected_weight_pct}%</strong> <span class="text-muted">(${fmtEur(r.projected_eur)})</span></td>
        </tr>`).join('')}</tbody>
      </table></div>
    </details>` : ''}
    <div class="plan-grid">
      <div>
        <h3>Vista previa de Telegram</h3>
        <pre>${esc(snap.telegramPreview)}</pre>
      </div>
      <div>
        <label>Avisos automáticos · hora de Madrid
          <select class="sel-input" id="daily-reports">
            <option value="0">Desactivados</option><option value="1">Cada día a las 10:00</option>
            <option value="2">Cada día a las 10:00 y a las 19:00</option>
          </select>
        </label>
        <p class="text-muted">${tg.hasBotToken && tg.hasChatId?`Estado: ${esc(tgStatus.label || 'Pendiente')}${tgStatus.lastSentAt ? ' (' + new Date(tgStatus.lastSentAt).toLocaleString('es-ES') + ')' : ''}. El servidor debe estar en marcha.`:'Falta configurar el bot o el chat.'}</p>
        <details data-details-id="confirmar-myinvestor"><summary>Confirmar fondos en MyInvestor</summary>
          <p>Marca solo las clases que hayas comprobado en el banco como disponibles y traspasables. Indica el mínimo en euros. La confirmación dura siete días.</p>
          ${verification.map((p,i)=>{
            const meta = p.negativeVeto ? 'Veto explícito en catálogo'
              : p.manualExpired ? 'Confirmación caducada (>7 días)'
              : p.verified && p.expiresAt ? `Confirmada · vence ${new Date(p.expiresAt).toLocaleDateString('es-ES')}`
              : p.evidenceSource ? `Fuente: ${p.evidenceSource}` : 'Pendiente de confirmar';
            return `<div class="check-fund">
            <label><input type="checkbox" data-verify="${i}" ${p.verified?'checked':''}> ${esc(p.name)} · ${esc(p.isin)}<div class="text-muted" style="font-size:10.5px;">${esc(meta)}</div></label>
            <input aria-label="Mínimo de ${esc(p.isin)} en euros" class="num-input" inputmode="decimal" value="${esc(p.minimum??'')}">
          </div>`;
          }).join('')}
          <button class="btn btn-secondary" id="verify-funds">Guardar confirmaciones</button>
        </details>
        <details data-details-id="pesos-fondo"><summary>Pesos por fondo · ${cfg.targetWeights?'manuales':'automáticos'}</summary>
          <p>Introduce porcentajes que sumen 100. Al cambiar los deslizadores o añadir o eliminar fondos volverás al reparto automático.</p>
          ${analyzed.map(({position:p,targetWeightPct:w},i)=>`<label class="check-fund">${esc(p.name)} · ${esc(p.broker)}
            <input class="num-input" data-target="${i}" inputmode="decimal" value="${w}"></label>`).join('')}
          <button class="btn btn-secondary" id="save-targets">Usar pesos</button>
          <button class="btn btn-secondary" id="reset-targets">Automáticos</button>
        </details>
        <details data-details-id="catalogo-v3"><summary>Catálogo y puntuación por índice</summary>
          <p>Importar sustituye la lista de fichas v3 en formato JSON. Sin datos suficientes, la puntuación queda pendiente.</p>
          <input type="file" id="import-catalog" accept=".json">
          <p>${analysis.catalog.length} fichas · ${analysis.catalog.filter(p=>p.score!=null).length} con puntuación</p>
          ${analyzed.map(({position:p})=>{
            const f=score.get(p.isin);
            return `<p>${esc(p.isin)} · ${esc(f?.failed.length ? f.failed.join(', ') : f?.score!=null ? f.score+' / 100' : 'Pendiente')}</p>`;
          }).join('')}
          ${analysis.portfolio_alerts.filter(a=>names[a.code]).map(a=>`<p class="text-amber">${names[a.code]} · ${esc(a.isin??a.isins.join(' y '))}</p>`).join('')}
          ${analysis.myinvestor_swaps.map(s=>{
            const cb=s.cost_breakdown;
            const cbText=cb?` Ahorro anual est. (no garantizado): ${fmtEur(cb.expected_annual_gain_eur)} · Coste cambio est.: ${fmtEur(cb.estimated_switch_cost_eur)} (${cb.days_out_estimated} d fuera; escenario adverso ${fmtEur(cb.adverse_scenario_cost_eur)})${cb.payback_years!=null?` · Recuperación est.: ${cb.payback_years} años`:''}.`:'';
            return `<p>Alternativa independiente (catálogo v3) · ${esc(s.current_name)} → ${esc(s.recommended_name)} (${esc(s.recommended_isin)}). ${esc(s.reason)}.${esc(cbText)} ${s.type==='TAXABLE_ETF_SALE'?'Venta sujeta a tributación. Impuesto estimado '+fmtEur(s.tax_estimate_eur):'Revisar el traspaso antes de modificar el reparto.'}</p>`;
          }).join('')}
          ${(analysis.rejected_alternatives||[]).map(r=>`<p class="text-muted" style="font-size:11px;">Alternativa descartada (${esc(r.current_isin)} → ${esc(r.recommended_isin)}): ${esc(r.reason)}.</p>`).join('')}
        </details>
      </div>
    </div>`;
  const el=id=>box.querySelector('#'+id);
  const select=el('daily-reports');
  select.value=String(freq);
  select.onchange=()=>ctx.savePatch({telegramConfig:{enabled:+select.value>0,autoSendOnDrift:+select.value>0,dailyReports:+select.value||1}});
  el('verify-funds').onclick=()=>{
    const verifiedFunds={...cfg.verifiedFunds};
    for (const input of box.querySelectorAll('[data-verify]')) {
      const {isin}=verification[input.dataset.verify];
      const minimum=number(input.closest('div').querySelector('.num-input'));
      if (!input.checked) delete verifiedFunds[isin];
      else if (minimum==null || minimum<0) return ctx.showBanner('Revisa los mínimos.',true);
      else verifiedFunds[isin]={minimum,at:Date.now()};
    }
    save({verifiedFunds});
  };
  el('reset-targets').onclick=()=>save({targetWeights:null});
  el('save-targets').onclick=()=>{
    const inputs=[...box.querySelectorAll('[data-target]')];
    save({targetWeights:Object.fromEntries(inputs.map((input,i)=>[analyzed[i].position.id,number(input)]))});
  };
  el('import-catalog').onchange=async e=>{
    const file=e.target.files[0];
    if (!file) return;
    try {
      ctx.setSnap(await ctx.api('/api/catalog','POST',JSON.parse(await file.text())));
      ctx.renderAll();
      ctx.showBanner('Catálogo actualizado.');
    } catch (error) {ctx.showBanner(error.message,true);}
  };
}
