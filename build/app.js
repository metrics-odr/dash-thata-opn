"use strict";
const DATA = JSON.parse(document.getElementById('payload').textContent);
const B = DATA.build;
/* dois funis na mesma base: 'sessao' (arrays do topo do payload) e 'apd'
   (Aplicação Direta, DATA.apd). setFunnel() troca os arrays ativos. */
let LEADS, META, SALES, AGD;
function setFunnelData(f){
  const src = f==='apd' ? (DATA.apd||{}) : DATA;
  LEADS=src.leads||[]; META=src.meta||[]; SALES=src.sales||[]; AGD=src.agendamentos||[];
  AD_LINKS=src.ad_links||{}; AD_STATUS=src.ad_status||{};
}
const USD_RATE = B.usd_brl_rate || 5.30;   // gasto (meta[].sp) é USD nativo; toggle de moeda converte ao vivo

/* ---------------- format ---------------- */
const nf0=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:0});
const nf1=new Intl.NumberFormat('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1});
const nf2=new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
/* símbolo segue o toggle de moeda (STATE.currency) — a conversão do VALOR em si
   acontece onde o número é calculado (derive/salesOf/gráficos), via curF() —
   gasto e fat (Fat. líquido) são ambos nativos em USD. */
const brl=v=>(v==null||!isFinite(v))?'-':(typeof STATE!=='undefined'&&STATE.currency==='USD'?'US$ ':'R$ ')+nf2.format(v);
const pct=v=>(v==null||!isFinite(v))?'-':nf2.format(v*100)+'%';
const intf=v=>(v==null||!isFinite(v))?'-':nf0.format(v);
const numf=v=>(v==null||!isFinite(v))?'-':nf1.format(v);
const dimf=v=>v==null?'-':String(v);
const norm=s=>(s==null?'':String(s)).trim().toLowerCase();
const brdate=d=>{ if(!d) return '-'; const p=d.split('-'); return p[2]+'/'+p[1]+'/'+p[0]; };
const WD=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
const weekday=d=>{ const dt=new Date(d+'T00:00:00'); return isNaN(dt)?'':WD[dt.getDay()]; };

/* ---------------- date helpers ---------------- */
function pad(n){return String(n).padStart(2,'0');}
function dstr(dt){return dt.getFullYear()+'-'+pad(dt.getMonth()+1)+'-'+pad(dt.getDate());}
function addDays(s,n){const dt=new Date(s+'T00:00:00');dt.setDate(dt.getDate()+n);return dstr(dt);}
const TODAY = B.today || B.date_max;

/* ---------------- STATE ---------------- */
const STATE = {
  funnel:'sessao', page:'geral', from:(()=>{const [y,m]=TODAY.split('-'); return `${y}-${m}-01`;})(), to:TODAY, preset:'mes',
  currency:'BRL',   // 'BRL' | 'USD' — toggle da topbar
  selDays:new Set(),
  mSelC:new Set(), mSelA:new Set(), mSelAd:new Set(),
  sort:{}, colw: JSON.parse(localStorage.getItem('dm_colw')||'{}'),
};
/* meta[].sp é nativo em USD: em modo BRL multiplica pela cotação; em modo USD
   fica como está (multiplicador 1). Usado em toda conta que parte do gasto
   (derive/comboChart/lineChart/mqlByDimChart). */
const curF = ()=> STATE.currency==='BRL' ? USD_RATE : 1;

/* active date test: selDays override the De/Até range */
function dateActive(d){
  if(!d) return false;
  if(STATE.selDays.size) return STATE.selDays.has(d);
  return (!STATE.from || d>=STATE.from) && (!STATE.to || d<=STATE.to);
}
const leadsActive = ()=> LEADS.filter(l=>dateActive(l.d));
const metaActive  = ()=> META.filter(m=>dateActive(m.d));
/* vendas: registro por COMPRA, filtrado pela data REAL da compra (nunca pela
   data da conversa que originou o contato) — ver build.py::process (sales[]). */
const salesActive = ()=> SALES.filter(s=>dateActive(s.d));
/* agendamentos: registro por AGENDAMENTO (Calendly), mesma filosofia de sales[]
   — data REAL do agendamento, camp/adset/ad vêm do lead casado por telefone OU
   e-mail (ver build.py::read_agendamentos). */
const agdActive = ()=> AGD.filter(r=>dateActive(r.d));

/* ---------------- aggregation ---------------- */
function derive(a){
  const g=a.sp*curF(), pv=a.pv||0;
  const la=a.la||0;
  return {gasto:g, impr:a.im, clicks:a.cl, pv, leads:a.leads, mqls:a.mqls, la,
    cpm:a.im?g/a.im*1000:null, ctr:a.im?a.cl/a.im:null, cpc:a.cl?g/a.cl:null,
    cr:a.cl?pv/a.cl:null, cpv:pv?g/pv:null,
    convlp:pv?a.leads/pv:null,
    cpl:a.leads?g/a.leads:null, cpmql:a.mqls?g/a.mqls:null, tx:a.leads?a.mqls/a.leads:null,
    // Lead A: métrica PARALELA ao MQL (nunca substitui) — Tx‑A (Lead A/Leads),
    // CPL‑A (custo por Lead A) e A:MQL (proporção Lead A / MQL).
    cpla:la?g/la:null, txa:a.leads?la/a.leads:null, amql:a.mqls?la/a.mqls:null,
    // HR (Hook Rate) = 3-Second Video Views / Impressions · BR (Body Rate) =
    // Video Views 50% / Impressions (Top Anúncios, aba Relatório).
    hr:a.im?(a.v3||0)/a.im:null, br:a.im?(a.v50||0)/a.im:null};
}
/* --------- FUNIL: MQL → Venda (Vendas/Faturamento já ligados via build.py) ---------
   Funil do cliente: Impressões → Cliques → Leads → MQLs → Vendas → Faturamento.
   `vendas`/`fat` vêm de DATA.sales (build.py cruza Conversas × Compradores
   por telefone) — um registro POR COMPRA, na data REAL da compra (nunca a data da
   conversa). `salesActive()` filtra por essa data e se propaga em
   buildAgg/daily/totals junto com fL/fM, acendendo funil, cards, colunas das
   tabelas e Top/Piores anúncios. Agendamentos/Reuniões Realizadas não têm fonte
   neste cliente — ficam null -> "-" até existir lista do comercial. */
function salesOf(a){
  const g=(a?a.sp:0)*curF();
  const mqls=(a&&a.mqls)||0;
  const agendamentos=(a&&a.agendamentos)||0, reunioes=(a&&a.reunioes)||0;
  const vendas=(a&&a.vendas)||0, fatRaw=(a&&a.fat)||0;
  const fat=fatRaw*curF();   // fat (Fat. líquido) é nativo em USD, igual ao gasto
  const hasAg=agendamentos>0, hasRe=reunioes>0, hasVd=vendas>0||fatRaw>0;
  return {
    // MQL → Agendamento
    agendamentos: hasAg?agendamentos:null,
    txag:         hasAg&&mqls?agendamentos/mqls:null,     // agendamentos / MQLs
    cpag:         hasAg?g/agendamentos:null,               // custo por agendamento
    // Agendamento → Reunião Realizada
    reunioes:     hasRe?reunioes:null,
    txnoshow:     hasRe&&hasAg?1-(reunioes/agendamentos):null,  // no-show = 1 - comparecimento
    cprr:         hasRe?g/reunioes:null,                   // custo por reunião realizada
    // Reunião Realizada → Venda
    vendas:       hasVd?vendas:null,
    txvenda:      hasVd&&hasRe?vendas/reunioes:null,       // vendas / reuniões realizadas
    fat:          hasVd?fat:null,
    cac:          hasVd&&vendas?g/vendas:null,
    roas:         hasVd&&g?fat/g:null,
    tm:           hasVd&&vendas?fat/vendas:null,
    convagd:      hasVd&&agendamentos?vendas/agendamentos:null,   // ConvAGD = Vendas / Agendamentos
  };
}
function buildAgg(fL,fM,fS,dim,fAg){
  const m={};
  const get=k=>m[k]||(m[k]={sp:0,im:0,cl:0,pv:0,v3:0,v50:0,leads:0,mqls:0,la:0,vendas:0,fat:0,agendamentos:0,reunioes:0});
  fM.forEach(r=>{const a=get(r[dim]); a.sp+=r.sp; a.im+=r.im; a.cl+=r.cl; a.pv+=r.pv; a.v3+=r.v3||0; a.v50+=r.v50||0;});
  fL.forEach(r=>{const a=get(r[dim]); a.leads+=1; a.mqls+=r.q; a.la+=r.a||0;});
  fS.forEach(r=>{const a=get(r[dim]); a.vendas+=r.vendas||0; a.fat+=r.fat||0;});
  (fAg||[]).forEach(r=>{const a=get(r[dim]); a.agendamentos+=r.agendamentos||0; a.reunioes+=r.reunioes||0;});
  return m;
}
function totals(fL,fM,fS,fAg){
  let sp=0,im=0,cl=0,pv=0; fM.forEach(r=>{sp+=r.sp;im+=r.im;cl+=r.cl;pv+=r.pv;});
  return {sp, im, cl, pv, leads:fL.length, mqls:fL.reduce((s,r)=>s+r.q,0), la:fL.reduce((s,r)=>s+(r.a||0),0),
    vendas:fS.reduce((s,r)=>s+(r.vendas||0),0), fat:fS.reduce((s,r)=>s+(r.fat||0),0),
    agendamentos:(fAg||[]).reduce((s,r)=>s+(r.agendamentos||0),0),
    reunioes:(fAg||[]).reduce((s,r)=>s+(r.reunioes||0),0)};
}
/* daily aggregation for a source pair. `d` (data da venda/agendamento) é a
   data REAL do evento (aba Compradores/Agendamentos), não a data do lead —
   ver build.py::process. */
function daily(fL,fM,fS,fAg){
  const days={}; const g=d=>days[d]||(days[d]={d, sp:0,im:0,cl:0,pv:0,leads:0,mqls:0,la:0,vendas:0,fat:0,agendamentos:0,reunioes:0});
  fM.forEach(r=>{if(!r.d)return; const a=g(r.d); a.sp+=r.sp; a.im+=r.im; a.cl+=r.cl; a.pv+=r.pv;});
  fL.forEach(r=>{if(!r.d)return; const a=g(r.d); a.leads+=1; a.mqls+=r.q; a.la+=r.a||0;});
  fS.forEach(r=>{if(!r.d)return; const a=g(r.d); a.vendas+=r.vendas||0; a.fat+=r.fat||0;});
  (fAg||[]).forEach(r=>{if(!r.d)return; const a=g(r.d); a.agendamentos+=r.agendamentos||0; a.reunioes+=r.reunioes||0;});
  return Object.values(days).sort((a,b)=>a.d<b.d?-1:1);
}


/* ---------------- generic interactive table ---------------- */
/* cfg: {id, cols:[{key,label,type,dim?,heat?:'gasto'|'leads'|'mqls',cls?}], rows:[{k,cells:{}, raw?}],
        total:{}, selectable, selSet, onSelect } */
// medição de texto (canvas) p/ auto-largura de coluna — "caiba o nome inteiro" (dim)
// e auto-ajuste em duplo-clique na borda, como Google Sheets / Looker Studio.
let _measureCtx=null;
function textWidth(s, font){
  if(!_measureCtx) _measureCtx=document.createElement('canvas').getContext('2d');
  _measureCtx.font=font;
  return _measureCtx.measureText(s==null?'':String(s)).width;
}
const fmtStd=(t,v)=> t==='brl'?brl(v):t==='pct'?pct(v):t==='int'?intf(v):t==='num'?numf(v):t==='date'?brdate(v):t==='html'?'':dimf(v);
const FONT_DIM='500 12.5px "Segoe UI",system-ui,-apple-system,Roboto,sans-serif';
const FONT_NUM='12.5px "Segoe UI",system-ui,-apple-system,Roboto,sans-serif';
const FONT_HEAD='700 11px "Segoe UI",system-ui,-apple-system,Roboto,sans-serif';
function autoDimWidth(cfg,c){
  let max=textWidth(c.label||'',FONT_HEAD);
  (cfg.rows||[]).forEach(r=>{ const w=textWidth(fmtStd(c.type,r.cells[c.key]),FONT_DIM); if(w>max) max=w; });
  if(cfg.total && cfg.total[c.key]!=null){ const w=textWidth(fmtStd(c.type,cfg.total[c.key]),FONT_DIM); if(w>max) max=w; }
  return Math.max(140, Math.min(1000, Math.round(max)+34)); // + padding (10+10) + folga p/ seta de ordenação
}
function autoColWidth(cfg,c){
  if(c.type==='dim') return autoDimWidth(cfg,c);
  let max=textWidth(c.label||'',FONT_HEAD);
  (cfg.rows||[]).forEach(r=>{ const w=textWidth(fmtStd(c.type,r.cells[c.key]),FONT_NUM); if(w>max) max=w; });
  if(cfg.total && cfg.total[c.key]!=null){ const w=textWidth(fmtStd(c.type,cfg.total[c.key]),FONT_NUM); if(w>max) max=w; }
  return Math.max(60, Math.min(260, Math.round(max)+24));
}
function colWidth(cfg,c){ const saved=(STATE.colw[cfg.id]||{})[c.key];
  // dimensão nunca trunca: mesmo com largura salva (redimensionada à mão numa
  // sessão anterior), nunca fica MENOR que o necessário p/ caber o nome mais
  // longo de agora — senão um nome novo/maior que o salvo volta a cortar com "…".
  if(cfg._m && c.type==='dim') return Math.min(autoDimWidth(cfg,c),150);   // mobile: dimensão quebra linha em vez de ocupar a tela
  if(c.type==='dim'){ const auto=autoDimWidth(cfg,c); return saved?Math.max(saved,auto):auto; }
  if(cfg._m && c.type==='date') return 92;
  if(saved && !cfg._m) return saved;
  if(c.w) return c.w;
  if(c.type==='date') return 96;
  if(c.type==='brl') return 110;   // "R$ 1.487,42" não cabia nos 92px padrão (cortava com "…")
  return 92; }
/* colunas sticky (cfg.cols[i].stk === 'l'|'r'): posicionadas com position:sticky
   DENTRO da mesma <table> (1 único container de scroll, nativo) — o offset
   (left/right, em px) é a soma acumulada da largura das colunas sticky que vêm
   antes dela (ver stkOffsets). Isso substitui o antigo esquema de 3 <table>
   lado a lado (renderSplitTable): aquele motor sincronizava o scroll vertical
   das 3 seções via listener de 'scroll' (evento assíncrono, 1 frame depois do
   repaint), o que causava um "degrau" visível durante a rolagem mesmo as 3
   seções terminando alinhadas. Com sticky nativo numa tabela só, não há nada
   para sincronizar — o navegador cuida da posição em todos os frames. */
function stkOffsets(cols, widths){
  const leftIdx=[], rightIdx=[];
  cols.forEach((c,i)=>{ if(c.stk==='l') leftIdx.push(i); else if(c.stk==='r') rightIdx.push(i); });
  const leftOff={}, rightOff={};
  let acc=0; leftIdx.forEach(i=>{ leftOff[i]=acc; acc+=widths[i]; });
  acc=0; for(let j=rightIdx.length-1;j>=0;j--){ const i=rightIdx[j]; rightOff[i]=acc; acc+=widths[i]; }
  return {leftOff, rightOff, lastLeft:leftIdx[leftIdx.length-1], firstRight:rightIdx[0]};
}
/* MOBILE (<=640px): tabelas "fit" (diárias) viram tabelas com scroll lateral e
   colunas legíveis; só a 1ª coluna (Data/dimensão) fica sticky à esquerda.
   Desktop NÃO é afetado (isMobile() = false). */
const MQ_MOBILE=window.matchMedia('(max-width:640px)');
const isMobile=()=>MQ_MOBILE.matches;
function mobileCfg(cfg){
  if(!isMobile() || cfg._m) return cfg;
  const cols=cfg.cols.map((c,i)=>{ const o={...c}; delete o.stk; if(i===0) o.stk='l'; return o; });
  return {...cfg, cols, fit:false, _m:true};
}
function renderTable(cfg){
  cfg=mobileCfg(cfg);
  const table=document.getElementById(cfg.id); if(!table) return;
  table.classList.toggle('dt-m', !!cfg._m);
  table.classList.toggle('dt-center', !!cfg.center);   // Mar01: dados centralizados
  const fit=!!cfg.fit;                                  // fit: cabe 100% da largura, sem scroll
  table.classList.toggle('dt-fit', fit);
  const sortState=STATE.sort[cfg.id];
  let rows=cfg.rows.slice();
  if(sortState){ const {key,dir}=sortState; const c=cfg.cols.find(x=>x.key===key);
    rows.sort((a,b)=>{ let va=a.cells[key], vb=b.cells[key];
      if(c && c.type==='dim'){ va=norm(va); vb=norm(vb); return dir==='asc'?(va<vb?-1:va>vb?1:0):(va>vb?-1:va<vb?1:0); }
      va=(va==null||!isFinite(va))?-Infinity:va; vb=(vb==null||!isFinite(vb))?-Infinity:vb;
      return dir==='asc'?va-vb:vb-va; }); }
  const ext={};
  cfg.cols.forEach(c=>{ if(c.heat){ const vs=rows.map(r=>r.cells[c.key]).filter(v=>v!=null&&isFinite(v)); ext[c.key]=[Math.min(...vs),Math.max(...vs)]; }});
  // métricas de custo sempre com "R$" (mesmo em tabelas densas/fit) — % nas de taxa, sem símbolo nas demais
  const fmt=(t,v)=> t==='brl'?brl(v):t==='pct'?pct(v):t==='int'?intf(v):t==='num'?numf(v):t==='date'?brdate(v):t==='html'?(v==null?'-':String(v)):dimf(v);
  const widths=fit?[]:cfg.cols.map(c=>colWidth(cfg,c)); const totalW=widths.reduce((a,b)=>a+b,0);
  // modo fit: dimensão/data com largura fixa; colunas numéricas dividem o resto por igual
  // colunas numéricas dividem o espaço restante PROPORCIONAL ao conteúdo (R$ > % > inteiros),
  // — assim valores em R$ não ficam espremidos nem causam scroll lateral.
  const fixedW=c=> c.w?c.w : c.type==='date'?68 : c.type==='dim'?(c.big?210:116) : 0;
  const wgt=c=> c.type==='brl'?1.7 : c.type==='pct'?1.25 : 1;
  const fixedSum=fit?cfg.cols.reduce((a,c)=>a+fixedW(c),0):0;
  const wgtSum=fit?cfg.cols.reduce((a,c)=>a+(fixedW(c)?0:wgt(c)),0):0;
  // calc() com % não funciona em <col> (Chrome ignora) -> tudo em %, com base na largura atual do container
  const baseW=fit?(table.parentElement.clientWidth||1000):1000;
  const fitW=c=> fixedW(c)? (fixedW(c)/baseW*100).toFixed(3)+'%' : ((baseW-fixedSum)*wgt(c)/wgtSum/baseW*100).toFixed(3)+'%';
  const colgroup='<colgroup>'+cfg.cols.map((c,i)=>{
    const w=fit?fitW(c):(widths[i]+'px'); return `<col${w?` style="width:${w}"`:''}>`;
  }).join('')+'</colgroup>';
  const esc=s=>String(s==null?'':s).replace(/"/g,'&quot;');
  const stkCls=c=>c.stk?' stk-'+c.stk:'';
  const hasStk=cfg.cols.some(c=>c.stk);
  let STK=hasStk?stkOffsets(cfg.cols, fit?cfg.cols.map(c=>c.w||100):widths):null;
  const stkEdgeCls=(c,i)=> STK&&((c.stk==='l'&&i===STK.lastLeft)||(c.stk==='r'&&i===STK.firstRight)) ? ' stk-edge' : '';
  const stkStyle=(c,i)=> !STK?'' : c.stk==='l'?`left:${STK.leftOff[i]}px;` : c.stk==='r'?`right:${STK.rightOff[i]}px;` : '';
  let thead='<thead><tr>'+cfg.cols.map((c,i)=>{
    const sc = sortState&&sortState.key===c.key ? (sortState.dir==='asc'?'sorted-asc':'sorted-desc') : '';
    return `<th class="${c.type==='dim'?'dim ':''}${sc}${stkCls(c)}${stkEdgeCls(c,i)}" data-k="${c.key}" data-ci="${i}" title="${esc(c.label)}" style="${stkStyle(c,i)}">${c.label}${fit?'':'<span class="rsz"></span>'}</th>`;
  }).join('')+'</tr></thead>';
  // title = valor SEMPRE completo (mesmo em fit, onde a célula pode abreviar/cortar) — passe o mouse p/ ver
  let tbody='<tbody>'+rows.map(r=>{
    const sel = cfg.selectable && cfg.selSet && cfg.selSet.has(r.k);
    const tds=cfg.cols.map((c,i)=>{
      const v=r.cells[c.key]; const style=[];
      if(c.heat && ext[c.key]) style.push(`background:${heat(v,ext[c.key][0],ext[c.key][1],c.heat)}`);
      const ss=stkStyle(c,i); if(ss) style.push(ss);
      const cls=(c.type==='dim'?'dim':'')+(c.cls&&c.cls(r)?' '+c.cls(r):'')+stkCls(c)+stkEdgeCls(c,i);
      const ttl=c.type==='html'?'':` title="${esc(fmtStd(c.type,v))}"`;
      return `<td class="${cls}" style="${style.join(';')}" data-ci="${i}"${ttl}>${fmt(c.type,v)}</td>`;
    }).join('');
    return `<tr class="${sel?'sel':''}" data-k="${encodeURIComponent(r.k)}">${tds}</tr>`;
  }).join('')+'</tbody>';
  let tfoot='';
  if(cfg.total){ tfoot='<tfoot><tr>'+cfg.cols.map((c,i)=>{
    const v=cfg.total[c.key]; const isFirst=i===0&&v==null;
    return `<td class="${c.type==='dim'?'dim':''}${stkCls(c)}${stkEdgeCls(c,i)}" data-ci="${i}" style="${stkStyle(c,i)}" title="${isFirst?'Total Geral':esc(fmtStd(c.type,v))}">${isFirst?'Total Geral':fmt(c.type,v)}</td>`;
  }).join('')+'</tr></tfoot>'; }
  table.style.width=fit?'100%':totalW+'px';
  table.innerHTML=colgroup+thead+tbody+tfoot;
  const cols=table.querySelector('colgroup').children;
  // sort handlers
  table.querySelectorAll('thead th').forEach(th=>{
    th.addEventListener('click',e=>{ if(e.target.classList.contains('rsz'))return;
      const k=th.dataset.k, cur=STATE.sort[cfg.id];
      if(!cur||cur.key!==k) STATE.sort[cfg.id]={key:k,dir:'asc'};
      else if(cur.dir==='asc') STATE.sort[cfg.id]={key:k,dir:'desc'};
      else delete STATE.sort[cfg.id];
      renderTable(cfg);
    });
  });
  // resize handlers (drag right border) -> resize the <col>, grow the table
  if(!fit) table.querySelectorAll('thead th .rsz').forEach(g=>{
    g.addEventListener('mousedown',e=>{ e.preventDefault(); e.stopPropagation();
      const th=g.parentElement, k=th.dataset.k, ci=+th.dataset.ci, x0=e.clientX;
      const w0=cols[ci].offsetWidth, tw0=table.offsetWidth;
      document.body.style.userSelect='none';
      const mv=ev=>{ const nw=Math.max(60,w0+(ev.clientX-x0)); cols[ci].style.width=nw+'px'; table.style.width=(tw0-w0+nw)+'px';
        STATE.colw[cfg.id]=STATE.colw[cfg.id]||{}; STATE.colw[cfg.id][k]=nw;
        if(hasStk){ widths[ci]=nw; STK=stkOffsets(cfg.cols,widths);
          table.querySelectorAll('[data-ci]').forEach(el=>{ const i=+el.dataset.ci, cc=cfg.cols[i];
            if(cc.stk==='l') el.style.left=STK.leftOff[i]+'px'; else if(cc.stk==='r') el.style.right=STK.rightOff[i]+'px'; }); } };
      const up=()=>{ document.removeEventListener('mousemove',mv); document.removeEventListener('mouseup',up); document.body.style.userSelect=''; localStorage.setItem('dm_colw',JSON.stringify(STATE.colw)); };
      document.addEventListener('mousemove',mv); document.addEventListener('mouseup',up);
    });
    // duplo-clique na borda = auto-ajustar largura ao conteúdo (como Sheets/Looker)
    g.addEventListener('dblclick',e=>{ e.preventDefault(); e.stopPropagation();
      const th=g.parentElement, k=th.dataset.k, c=cfg.cols.find(x=>x.key===k);
      const nw=autoColWidth(cfg,c);
      STATE.colw[cfg.id]=STATE.colw[cfg.id]||{}; STATE.colw[cfg.id][k]=nw;
      localStorage.setItem('dm_colw',JSON.stringify(STATE.colw));
      renderTable(cfg);
    });
  });
  // row select
  if(cfg.selectable && cfg.onSelect){
    table.querySelectorAll('tbody tr').forEach(tr=>{
      tr.addEventListener('click',e=>{ cfg.onSelect(decodeURIComponent(tr.dataset.k), e); });
    });
  }
  // hook pós-renderização (roda de novo em CADA re-render, inclusive ao ordenar,
  // pra chips/cores customizados nunca sumirem ao clicar num cabeçalho)
  if(cfg.afterRender) cfg.afterRender(table, rows);
}
/* Heatmap por coluna: cor FIXA por métrica (definida em identidade-visual.css),
   só a OPACIDADE varia com o valor (maior valor = mais vibrante). */
const HEAT_HUE={gasto:'--heat-gasto', leads:'--heat-leads', mqls:'--heat-mqls', roas:'--heat-roas', vendas:'--heat-vendas', la:'--heat-la', cpla:'--heat-cpla', agd:'--heat-agd'};
function heat(v,lo,hi,kind){
  if(v==null||!isFinite(v)||!HEAT_HUE[kind]) return 'transparent';
  // hi===lo (só 1 dia com valor, ou todos iguais — comum em Vendas/ROAS/AGDs,
  // que ficam null nos dias sem ocorrência): trata como intensidade máxima,
  // em vez de sumir o heatmap por falta de variação.
  const t=hi===lo?1:Math.max(0,Math.min(1,(v-lo)/(hi-lo)));
  const c=hx2rgb(cvar(HEAT_HUE[kind]));
  return `rgba(${c[0]},${c[1]},${c[2]},${(0.06+0.5*t).toFixed(3)})`;
}
function toggleSet(set,key,ctrl,others){
  if(ctrl){ set.has(key)?set.delete(key):set.add(key); }
  else { const only=set.has(key)&&set.size===1; set.clear(); if(!only) set.add(key); }
  if(others) others.forEach(s=>s.clear());
}

/* ---------------- funil ---------------- */
function funnelHTML(steps){ return steps.map(s=>`
    <div class="step ${s[3]?'na':''} ${s[4]||''}"><div class="step-main"><div class="m-label">${s[0]}</div><div class="m-val"${s[5]!=null&&isFinite(s[5])?` data-full="${s[1]}" data-raw="${s[5]}"`:''}>${s[1]}</div></div>
    <div class="secs">${s[2].map(x=>`<div><span class="s-label">${x[0]}</span><span class="s-val">${x[1]}</span></div>`).join('')}</div></div>`).join(''); }
/* Valor monetário do funil: mostra INTEIRO quando cabe; só abrevia ("R$ 53,00 mil") se estourar a largura. */
function shortMoney(v){
  const sym=STATE.currency==='USD'?'US$ ':'R$ ', a=Math.abs(v);
  if(a>=1e6) return sym+nf2.format(v/1e6)+' mi';
  if(a>=1e3) return sym+nf2.format(v/1e3)+' mil';
  return null;
}
function fitFunnelValues(){
  document.querySelectorAll('.m-val[data-raw]').forEach(el=>{
    el.textContent=el.dataset.full;
    if(el.scrollWidth>el.clientWidth+1){ const sh=shortMoney(+el.dataset.raw); if(sh) el.textContent=sh; }
  });
}
window.addEventListener('resize',()=>{ try{ fitFunnelValues(); }catch(e){} });
// cruzou o breakpoint mobile/desktop (rotação, resize): re-renderiza p/ trocar o modo das tabelas
MQ_MOBILE.addEventListener('change',()=>{ try{ if(typeof renderAll==='function') renderAll(); }catch(e){} });

/* ---------------- charts ---------------- */
const charts={};
const cvar=n=>getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const hx2rgb=h=>{h=(h||'').replace('#','').trim();if(h.length===3)h=h.split('').map(c=>c+c).join('');const n=parseInt(h||'888888',16);return [(n>>16)&255,(n>>8)&255,n&255];};
const CHART_SERIES=['--cc1','--cc2','--cc3','--cc4','--cc5','--cc6','--cc7','--cc8','--cc9','--cc10'];
const chartPalette=()=>CHART_SERIES.map(v=>cvar(v)||'#888888');
const cmuted=()=>cvar('--muted')||'#6B7280', cink=()=>cvar('--ink')||'#1A1D2E', cgrid=()=>cvar('--grid')||'#EEF0F5';
function destroy(id){ if(charts[id]){ charts[id].destroy(); delete charts[id]; } }
function comboChart(id, d){
  destroy(id); const el=document.getElementById(id); if(!el) return;
  const labels=d.map(x=>x.d.slice(5)), mut=cmuted(), gr=cgrid();
  const cLeads=cvar('--chart-leads'), cMqls=cvar('--chart-mqls'), cGasto=cvar('--chart-gasto'), cCpl=cvar('--chart-cpl')||cink(), cCpmql=cvar('--chart-cpmql');
  charts[id]=new Chart(el,{
    data:{labels, datasets:[
      {type:'bar',label:'Leads',data:d.map(x=>x.leads),backgroundColor:cLeads,yAxisID:'y',borderRadius:3,order:3},
      {type:'bar',label:'MQLs',data:d.map(x=>x.mqls),backgroundColor:cMqls,yAxisID:'y',borderRadius:3,order:3},
      {type:'line',label:'Gasto',data:d.map(x=>+(x.sp*curF()).toFixed(2)),borderColor:cGasto,backgroundColor:cGasto,yAxisID:'y1',borderWidth:2,pointRadius:2,tension:.25,order:1},
      {type:'line',label:'CPL',data:d.map(x=>x.leads?+((x.sp*curF())/x.leads).toFixed(2):null),borderColor:cCpl,backgroundColor:cCpl,yAxisID:'y1',borderWidth:2,pointRadius:2,spanGaps:true,tension:.25,order:0},
      {type:'line',label:'CPMQL',data:d.map(x=>x.mqls?+((x.sp*curF())/x.mqls).toFixed(2):null),borderColor:cCpmql,backgroundColor:cCpmql,yAxisID:'y1',borderWidth:2,pointRadius:2,spanGaps:true,tension:.25,order:0},
    ]},
    options:{responsive:true,maintainAspectRatio:false,interaction:{mode:'index',intersect:false},
      plugins:{legend:{labels:{color:cink(),boxWidth:10,usePointStyle:true,font:{size:11}}},
        tooltip:{callbacks:{label:c=>{const v=c.raw; return c.dataset.label+': '+(c.dataset.yAxisID==='y1'?brl(v):intf(v));}}}},
      scales:{x:{ticks:{color:mut,font:{size:10}},grid:{display:false}},
        y:{position:'left',ticks:{color:mut,font:{size:10}},grid:{color:gr},beginAtZero:true,title:{display:true,text:'Leads / MQLs',color:mut,font:{size:10}}},
        y1:{position:'right',ticks:{color:mut,font:{size:10}},grid:{display:false},beginAtZero:true,title:{display:true,text:'R$',color:mut,font:{size:10}}}}}
  });
}
function hbar(id, items, valFn, colorFn, top, unit){
  destroy(id); const el=document.getElementById(id); if(!el) return;
  unit=unit||'leads';
  let arr=items.slice().sort((a,b)=>valFn(b)-valFn(a)); if(top) arr=arr.slice(0,top);
  const mut=cmuted();
  charts[id]=new Chart(el,{type:'bar', plugins:[barLabels],
    data:{labels:arr.map(x=>x.label), datasets:[{label:unit,data:arr.map(valFn),backgroundColor:arr.map(colorFn||(()=>cvar('--chart-leads'))),borderRadius:3}]},
    options:{indexAxis:'y',responsive:true,maintainAspectRatio:false,layout:{padding:{right:28}},
      plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>intf(c.raw)+' '+unit}}},
      scales:{x:{beginAtZero:true,ticks:{color:mut,precision:0,font:{size:10}},grid:{color:cgrid()}},
              y:{ticks:{color:mut,font:{size:10}},grid:{display:false}}}}});
}
const barLabels={id:'barLabels',afterDatasetsDraw(ch){const{ctx}=ch;ctx.save();ctx.font='600 11px Segoe UI,system-ui';ctx.fillStyle=cmuted();ctx.textBaseline='middle';
  ch.getDatasetMeta(0).data.forEach((el,i)=>{const v=ch.data.datasets[0].data[i]; if(!v)return; ctx.fillText(intf(v),el.x+5,el.y);});ctx.restore();}};
function lineChart(id, d){
  destroy(id); const el=document.getElementById(id); if(!el) return;
  const labels=d.map(x=>x.d.slice(5)), mut=cmuted();
  const cCpmql=cvar('--chart-cpmql'), cCpl=cvar('--chart-cpl')||cink();
  charts[id]=new Chart(el,{type:'line',
    data:{labels,datasets:[
      {label:'CPMQL',data:d.map(x=>x.mqls?+((x.sp*curF())/x.mqls).toFixed(2):null),borderColor:cCpmql,backgroundColor:cCpmql,borderWidth:2,pointRadius:2,spanGaps:true,tension:.25},
      {label:'CPL',data:d.map(x=>x.leads?+((x.sp*curF())/x.leads).toFixed(2):null),borderColor:cCpl,backgroundColor:cCpl,borderWidth:2,pointRadius:2,spanGaps:true,tension:.25},
    ]},
    options:{responsive:true,maintainAspectRatio:false,interaction:{mode:'index',intersect:false},
      plugins:{legend:{labels:{color:cink(),boxWidth:10,usePointStyle:true,font:{size:10}}},tooltip:{callbacks:{label:c=>c.dataset.label+': '+brl(c.raw)}}},
      scales:{x:{ticks:{color:mut,font:{size:9}},grid:{display:false}},y:{ticks:{color:mut,font:{size:9}},grid:{color:cgrid()},beginAtZero:true}}}});
}

/* Indicadores por dia (aba Meta Ads): séries de taxas calculadas do `daily()`.
   series: [{label,fn(x)->valor|null,type:'brl'|'pct',axis:'y'|'y1',color}] */
function indChart(id, d, series){
  destroy(id); const el=document.getElementById(id); if(!el) return;
  const mut=cmuted(), dual=series.some(s=>s.axis==='y1');
  const tick=t=>v=>t==='brl'?brl(v):pct(v);
  charts[id]=new Chart(el,{type:'line',
    data:{labels:d.map(x=>x.d.slice(5)), datasets:series.map(s=>({label:s.label,
      data:d.map(x=>{const v=s.fn(x); return v==null||!isFinite(v)?null:v;}),
      borderColor:s.color,backgroundColor:s.color,yAxisID:s.axis||'y',borderWidth:2,pointRadius:2,spanGaps:true,tension:.25}))},
    options:{responsive:true,maintainAspectRatio:false,interaction:{mode:'index',intersect:false},
      plugins:{legend:{labels:{color:cink(),boxWidth:10,usePointStyle:true,font:{size:11}}},
        tooltip:{callbacks:{label:c=>{const s=series[c.datasetIndex]; return s.label+': '+(c.raw==null?'-':(s.type==='brl'?brl(c.raw):pct(c.raw)));}}}},
      scales:Object.assign({x:{ticks:{color:mut,font:{size:10}},grid:{display:false}},
        y:{position:'left',beginAtZero:true,ticks:{color:mut,font:{size:10},callback:tick(series[0].type)},grid:{color:cgrid()}}},
        dual?{y1:{position:'right',beginAtZero:true,ticks:{color:mut,font:{size:10},callback:tick(series.find(s=>s.axis==='y1').type)},grid:{display:false}}}:{})}});
}
function renderIndicadores(d, t){
  const pal=chartPalette(), dd=x=>derive(x);
  indChart('mIndCpmCtr', d, [
    {label:'CPM',fn:x=>dd(x).cpm,type:'brl',axis:'y',color:cvar('--chart-gasto')||pal[2]},
    {label:'CTR',fn:x=>dd(x).ctr,type:'pct',axis:'y1',color:pal[0]}]);
  // Com Landing Page (Page Views no período): Connect Rate + ConvLP.
  // Sem LP: ConvForm = Leads / Cliques (o formulário recebe o clique direto).
  const hasLP=t.pv>0, tEl=document.getElementById('mIndConvT'), hEl=document.getElementById('mIndConvH');
  if(hasLP){
    if(tEl) tEl.textContent='Connect Rate e ConvLP por dia';
    if(hEl) hEl.textContent='CR = Page Views/Cliques · ConvLP = Leads/Page Views';
    indChart('mIndConv', d, [
      {label:'CR',fn:x=>dd(x).cr,type:'pct',color:pal[0]},
      {label:'ConvLP',fn:x=>dd(x).convlp,type:'pct',color:pal[3]}]);
  } else {
    if(tEl) tEl.textContent='ConvForm por dia';
    if(hEl) hEl.textContent='ConvForm = Leads/Cliques (sem Landing Page)';
    indChart('mIndConv', d, [
      {label:'ConvForm',fn:x=>x.cl?x.leads/x.cl:null,type:'pct',color:pal[3]}]);
  }
  // Tx‑MQL só quando há MQL no período
  const mc=document.getElementById('mIndMqlCard'); if(mc) mc.style.display=t.mqls>0?'':'none';
  if(t.mqls>0) indChart('mIndMql', d, [{label:'Tx‑MQL',fn:x=>dd(x).tx,type:'pct',color:pal[1]}]);
  else destroy('mIndMql');
}

/* Donut de taxa de qualificação (Mar02): verde = MQL · vermelho = desqualificado */
function donutQlf(id, mqls, leads){
  destroy(id); const el=document.getElementById(id); if(!el) return;
  const dsq=Math.max(0,leads-mqls);
  charts[id]=new Chart(el,{type:'doughnut',
    data:{labels:['MQL (qualificado)','Desqualificado'],datasets:[{data:[mqls,dsq],
      backgroundColor:[cvar('--good'),cvar('--bad')],borderColor:cvar('--surface'),borderWidth:2}]},
    options:{responsive:true,maintainAspectRatio:false,cutout:'68%',
      plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>c.label+': '+intf(c.raw)+(leads?' ('+pct(c.raw/leads)+')':'')}}}}});
  const el2=document.getElementById('mQlfPct'); if(el2) el2.textContent=pct(leads?mqls/leads:null);
}
/* Mar03/Mar10: MQLs por dimensão (campanha/conjunto/anúncio) por dia — 1 linha por membro.
   Legenda é um painel HTML próprio (fora do canvas) — a legenda NATIVA do Chart.js
   quebra/trunca nomes longos porque respeita a largura do canvas; a nossa não.
   Formato de cada linha: [quadrado da cor] Nome completo da campanha ... CPMQL.
   Clique numa linha da legenda OU numa linha do gráfico filtra a tabela (selDim);
   quando a tabela já tem seleção (STATE.mSel*), o gráfico plota SÓ as linhas
   selecionadas (a legenda continua listando todas p/ dar pra trocar a seleção). */
function mqlByDimChart(id, fL, fM, agg, dim, selSet){
  destroy(id); const el=document.getElementById(id); const legEl=document.getElementById(id+'Legend');
  if(!el) return;
  const days=[...new Set([...fL,...fM].filter(r=>r.d).map(r=>r.d))].sort();
  // ordena por CPMQL (melhor primeiro; sem MQL/gasto fica no fim) — ordem estável p/ cor e legenda
  const members=[...new Set(fL.map(r=>r[dim]))].sort((a,b)=>{
    const ca=agg[a]?derive(agg[a]).cpmql:null, cb=agg[b]?derive(agg[b]).cpmql:null;
    if(ca==null&&cb==null) return 0; if(ca==null) return 1; if(cb==null) return -1; return ca-cb;
  });
  const pal=chartPalette(), mut=cmuted();
  const dimChar={'camp':'C','adset':'A','ad':'D'}[dim]||'C';
  // com seleção ativa nesta MESMA dimensão, o GRÁFICO plota só as linhas selecionadas
  // (a legenda abaixo continua mostrando todos os membros, pra dar pra trocar a seleção)
  const plotMembers = (selSet&&selSet.size) ? members.filter(m=>selSet.has(m)) : members;
  // métrica do gráfico: CUSTO POR MQL por dia (gasto do dia / MQLs do dia), não contagem
  const dsets=plotMembers.map(mv=>{
    const idx=members.indexOf(mv);
    const spDay={}, mqlDay={}; days.forEach(d=>{spDay[d]=0; mqlDay[d]=0;});
    fM.forEach(r=>{ if(r[dim]===mv && r.d!=null && spDay[r.d]!=null) spDay[r.d]+=r.sp; });
    fL.forEach(r=>{ if(r[dim]===mv && r.d!=null && mqlDay[r.d]!=null) mqlDay[r.d]+=r.q; });
    const data=days.map(d=> mqlDay[d]>0 ? +((spDay[d]*curF())/mqlDay[d]).toFixed(2) : null);
    const col=pal[idx%pal.length];
    return {label:String(mv), data, borderColor:col, backgroundColor:col, borderWidth:2, pointRadius:2, tension:.25, spanGaps:true};
  });
  charts[id]=new Chart(el,{type:'line',
    data:{labels:days.map(d=>d.slice(5)), datasets:dsets},
    options:{responsive:true,maintainAspectRatio:false,interaction:{mode:'nearest',intersect:false},
      // clique em qualquer ponto/linha do gráfico filtra igual clicar na linha da tabela
      onClick:(e,act)=>{ if(act.length){ const idx=act[0].datasetIndex;
        if(idx!=null&&dsets[idx]) selDim(dimChar,dsets[idx].label,false); } },
      plugins:{
        legend:{display:false},   // legenda nativa desligada — usamos o painel HTML abaixo
        // tooltip: nome COMPLETO do dataset (nunca o rótulo do eixo X) + CPMQL do dia.
        // usa array (2 linhas por item) — o Chart.js NUNCA corta/trunca texto do tooltip.
        tooltip:{displayColors:true,
          callbacks:{title:()=>'', label:c=>[c.dataset.label, (c.raw==null?'-':brl(c.raw))+' / MQL']}}
      },
      scales:{x:{ticks:{color:mut,font:{size:9}},grid:{display:false}},
        y:{ticks:{color:mut,font:{size:9},callback:v=>'R$'+nf0.format(v)},grid:{color:cgrid()},beginAtZero:true}}
    }
  });
  // painel de legenda HTML: quadrado da cor | nome completo (1 linha, nunca corta) | CPMQL
  if(legEl){
    legEl.innerHTML = members.map((mv,idx)=>{
      const col=pal[idx%pal.length];
      const cpmql = agg[mv]!=null ? derive(agg[mv]).cpmql : null;
      const sel = !!(selSet && selSet.has(mv));
      return `<div class="cl-row${sel?' sel':''}" data-mv="${escHtml(mv)}" title="${escHtml(mv)}">`
        +`<span class="cl-swatch" style="background:${col}"></span>`
        +`<span class="cl-name">${escHtml(mv)}</span>`
        +`<span class="cl-val">${brl(cpmql)}</span></div>`;
    }).join('');
    legEl.querySelectorAll('.cl-row').forEach(row=>{
      row.addEventListener('click',()=>selDim(dimChar,row.dataset.mv,false));
    });
  }
}

/* ---------------- KPI cards ---------------- */
function kpiCard(k){ return `<div class="kpi ${k.hero?'hero':''}"><div class="kl"><span>${k.label}</span>${k.pill?`<span class="pill q">${k.pill}</span>`:''}</div><div class="kv">${k.val}</div><div class="ka">${k.aux||''}</div></div>`; }

/* ---------------- PAGE 1: Visão Geral ---------------- */
/* IDs dos elementos por página — a Visão Geral e o Relatório compartilham o
   MESMO corpo (renderGeralCore), só mudam os alvos no DOM. */
const GERAL_IDS={funnel:'geralFunnel',kpis2:'geralKpis2',combo:'gCombo',source:'gSource',bucket:'gBucket',plat:'gPlat',prof:'gProf',daily:'gDaily'};
const REL_IDS  ={funnel:'relFunnel', kpis2:'relKpis2', combo:'rCombo',source:'rSource',bucket:'rBucket',plat:'rPlat',prof:'rProf',daily:'rDaily'};
function renderGeral(){ renderGeralCore(GERAL_IDS); }
function renderGeralCore(ids){
  const fL=leadsActive(), fM=metaActive(), fS=salesActive(), fAg=agdActive();
  const t=totals(fL,fM,fS,fAg), dv=derive(t), g=dv.gasto;
  const leadsAds=fL.filter(l=>l.src==='meta'||l.src==='google');
  const nAds=leadsAds.length, mqlsAds=leadsAds.reduce((s,r)=>s+r.q,0);
  const nOrg=fL.filter(l=>l.src==='org').length;
  const semUtm=fL.filter(l=>!l.utm).length, comUtm=t.leads-semUtm;
  const NA='<span class="na-tag">sem dado</span>';
  const s=salesOf(t);
  const steps=[
    ['Gasto Total', brl(g), [], false, 'hl-gasto', g],
    ['Impressões', intf(t.im), [['CPM',brl(dv.cpm)]]],
    ['Cliques', intf(t.cl), [['CTR',pct(dv.ctr)],['CPC',brl(dv.cpc)]]],
    ['Page Views', intf(t.pv), [['CR',pct(dv.cr)],['CPV',brl(dv.cpv)]]],
    ['Leads', intf(t.leads), [['CPL',brl(dv.cpl)],['ConvLP',pct(dv.convlp)]]],
    // MQL e Lead A lado a lado — Lead A é métrica PARALELA (mais qualificada
    // ainda), nunca substitui o MQL. A:MQL = Lead A / MQL.
    ['MQLs', intf(t.mqls), [['Tx‑MQL',pct(dv.tx)],['CPMQL',brl(dv.cpmql)]], false, 'hl-mql'],
    ['Leads A', intf(dv.la), [['Tx‑A',pct(dv.txa)],['A:MQL',dv.amql!=null?nf2.format(dv.amql):'-'],['CPL‑A',brl(dv.cpla)]], false, 'hl-mql'],
    ['Agendamentos', s.agendamentos!=null?intf(s.agendamentos):NA, [['Tx‑Agend.',s.txag!=null?pct(s.txag):NA],['CPAG',s.cpag!=null?brl(s.cpag):NA]], s.agendamentos==null],
    ['Vendas', s.vendas!=null?intf(s.vendas):NA, [['ConvAGD',s.convagd!=null?pct(s.convagd):NA],['CAC',s.cac!=null?brl(s.cac):NA]], s.vendas==null],
    ['Faturamento', s.fat!=null?brl(s.fat):NA, [['ROAS',s.roas!=null?numf(s.roas):NA],['Ticket',s.tm!=null?brl(s.tm):NA]], s.fat==null, 'hl-fat', s.fat],
  ];
  document.getElementById(ids.funnel).innerHTML=funnelHTML(steps); fitFunnelValues();
  // ---- Mar05: métricas secundárias mais úteis (não repetem o funil) ----
  const dd=daily(fL,fM,fS,fAg), nDays=dd.length||1;
  const adAgg=buildAgg(fL,fM,fS,'ad');
  let topAd=null, bestAd=null, nAdsAtivos=0;
  Object.entries(adAgg).forEach(([ad,a])=>{
    if(a.sp>0) nAdsAtivos++;
    if(topAd==null||a.mqls>topAd.m) topAd={ad,m:a.mqls};
    if(a.mqls>0){ const cq=(a.sp*curF())/a.mqls; if(bestAd==null||cq<bestAd.v) bestAd={ad,v:cq}; }
  });
  const nCampAtivas=Object.values(buildAgg(fL,fM,fS,'camp')).filter(a=>a.sp>0).length;
  const concTop=(t.mqls&&topAd)?topAd.m/t.mqls:null;
  const adShort=s=>{ s=String(s||'—'); return s.length>22?s.slice(0,21)+'…':s; };
  const k2=[
    {label:'MQLs por dia (média)',val:numf(t.mqls/nDays),aux:numf(t.leads/nDays)+' leads/dia'},
    {label:'Leads A por dia (média)',val:numf(dv.la/nDays),aux:'A:MQL '+(dv.amql!=null?nf2.format(dv.amql):'-')},
    {label:'Melhor CPMQL (anúncio)',val:bestAd?brl(bestAd.v):'-',aux:bestAd?adShort(bestAd.ad):'—'},
    {label:'Top anúncio (MQLs)',val:topAd?intf(topAd.m):'-',aux:topAd?adShort(topAd.ad):'—'},
    {label:'Concentração top anúncio',val:pct(concTop),aux:'% dos MQLs no melhor anúncio'},
    {label:'Anúncios ativos',val:intf(nAdsAtivos),aux:intf(nCampAtivas)+' campanhas c/ gasto'},
    {label:'% Eficácia Rastr.',val:pct(t.leads?comUtm/t.leads:null),aux:'Leads c/ UTM / Leads'},
    {label:'Leads Orgânicos',val:intf(nOrg),aux:'sem fonte paga'},
    {label:'Proporção Org:Ads',val:nOrg?numf(nAds/nOrg)+':1':(nAds?'∞':'-'),aux:'Ads por orgânico'},
  ];
  document.getElementById(ids.kpis2).innerHTML=k2.map(kpiCard).join('');
  comboChart(ids.combo, daily(fL,fM,fS,fAg));
  // por origem
  const srcName={meta:'Meta Ads',google:'Google Ads',org:'Orgânico',outros:'Outros'};
  const bySrc={}; fL.forEach(l=>{const k=srcName[l.src]||l.src; bySrc[k]=(bySrc[k]||0)+1;});
  hbar(ids.source, Object.entries(bySrc).map(([label,leads])=>({label,leads})), x=>x.leads, ()=>cvar('--chart-leads'));
  // por Funil (Thata: sem coluna de especialidade nesta planilha — usamos a
  // coluna "Funil" da Central de Leads como dimensão; verde = MQL, cinza = não)
  const byB={}; fL.forEach(l=>{byB[l.bucket]=byB[l.bucket]||{label:l.bucket,leads:0,q:l.q}; byB[l.bucket].leads++;});
  const bArr=Object.values(byB).sort((a,b)=>(a.label==='Sem resposta')-(b.label==='Sem resposta')||b.leads-a.leads);
  hbar(ids.bucket, bArr, x=>x.leads, x=>x.q?cvar('--bar-q'):cvar('--bar-noq'));
  // por plataforma
  const platName={ig:'Instagram',fb:'Facebook','—':'Orgânico/—'};
  const byP={}; fL.forEach(l=>{const k=platName[l.plat]||l.plat; byP[k]=(byP[k]||0)+1;});
  hbar(ids.plat, Object.entries(byP).map(([label,leads])=>({label,leads})), x=>x.leads, ()=>cvar('--chart-leads'));
  // por Página (Thata: sem coluna de profissão — usamos a coluna "Página" da Central de Leads; top 10)
  const byPr={}; fL.forEach(l=>{byPr[l.prof]=(byPr[l.prof]||0)+1;});
  hbar(ids.prof, Object.entries(byPr).map(([label,leads])=>({label,leads})), x=>x.leads, ()=>cvar('--chart-mqls'), 10);
  // tabela diaria (todos os leads), ultimo dia no topo + heatmap
  const dl=daily(fL,fM,fS,fAg).slice().reverse();
  renderTable({id:ids.daily, cols:DAILY_COLS, center:true, fit:true,
    rows:dl.map(x=>{const d=derive(x); return {k:x.d, cells:dailyCells(x,d)};}),
    total:(()=>{const d=derive(t);return dailyCells({...t,d:null},d,true);})(),
    selectable:true, selSet:STATE.selDays,
    onSelect:(k,e)=>{ toggleSet(STATE.selDays,k,e&&(e.ctrlKey||e.metaKey)); syncDateInputs(); renderAll(); },
  });
}
/* ---------------- PAGE 3: Relatório ----------------
   Espelha a Visão Geral (renderGeralCore com IDs próprios) e, abaixo, acrescenta
   Top Anúncios · Piores Anúncios · Briefing do Gestor. */
let AD_LINKS = {}, AD_STATUS = {};
setFunnelData('sessao');
const SAMPLE_MIN_SPEND = (B.sample_min_spend!=null?B.sample_min_spend:100);
const SAMPLE_MIN_MQLS  = (B.sample_min_mqls!=null?B.sample_min_mqls:3);
const escHtml=s=>String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

/* ---- Metas & parâmetros (painel editável) — ajusta cores/amostra AO VIVO ----
   Defaults vêm do build.py; o usuário edita no painel (persistido em
   localStorage 'dm_metas') e as tabelas de anúncio recoram CPMQL/CAC e reavaliam
   a amostra na hora. Meta null = "não definida" (métrica fica sem cor). */
const METAS_DEFAULT = {
  cpmql: (B.meta_cpmql!=null?B.meta_cpmql:null),
  cac:   (B.meta_cac!=null?B.meta_cac:null),
  volMin:(B.volume_min_amostral!=null?B.volume_min_amostral:SAMPLE_MIN_MQLS),
  nDias: (B.n_dias_corte!=null?B.n_dias_corte:5),
};
function loadMetas(){
  let saved={}; try{ saved=JSON.parse(localStorage.getItem('dm_metas')||'{}'); }catch(e){}
  const m={...METAS_DEFAULT};
  ['cpmql','cac'].forEach(k=>{ if(saved[k]!=null&&isFinite(saved[k])) m[k]=saved[k]; else if(k in saved && saved[k]===null) m[k]=null; });
  if(saved.volMin!=null&&isFinite(saved.volMin)&&saved.volMin>=1) m.volMin=saved.volMin;
  if(saved.nDias!=null&&isFinite(saved.nDias)&&saved.nDias>=1) m.nDias=saved.nDias;
  return m;
}
const METAS = loadMetas();
function saveMetas(){ try{ localStorage.setItem('dm_metas', JSON.stringify(METAS)); }catch(e){} }
/* código de cor de um CUSTO vs meta (menor=melhor): verde ≤ meta; amarelo até
   meta×1,3 (atenção); vermelho acima (teto). Meta não definida => sem cor. */
function metaColorClass(v, meta){
  if(meta==null||v==null||!isFinite(v)||!isFinite(meta)||meta<=0) return '';
  if(v<=meta) return 'mc-green';
  if(v<=meta*1.3) return 'mc-yellow';
  return 'mc-red';
}

function adLinkCell(name){ const u=AD_LINKS[name];
  return u?`<a class="rel-adlink" href="${escHtml(u)}" target="_blank" rel="noopener">Abrir ▸</a>`:'<span class="rel-adlink off">—</span>'; }

/* status ATIVO/PAUSADO do anúncio no Meta Ads (coluna "Ad Status" da
   planilha) — usado na tabela "Anúncios" (Captura Meta Ads), separado do
   status de performance (Escalar/Manter/Observar/Cortar) do Relatório. */
function adStatusBadge(name){
  const st=norm(AD_STATUS[name]||'');
  if(!st) return '<span class="na-tag">—</span>';
  const active=st==='active';
  return `<span class="ad-status ${active?'on':'off'}">${active?'Ativo':'Pausado'}</span>`;
}
/* "Prévia": ícone de olho (sem texto) linkando o criativo no Instagram. */
function adPreviewCell(name){ const u=AD_LINKS[name];
  return u?`<a class="ad-preview" href="${escHtml(u)}" target="_blank" rel="noopener" title="Ver anúncio">👁</a>`:'<span class="ad-preview off">—</span>'; }

/* ad -> (campanha, conjunto) dominantes por gasto no Meta (fallback: lead).
   Um anúncio pode rodar em mais de uma campanha/conjunto; fica com a combinação
   de maior gasto. */
function adStructMap(fM,fL){
  const acc={};
  fM.forEach(r=>{ const byCamp=acc[r.ad]=acc[r.ad]||{};
    const byAdset=byCamp[r.camp]=byCamp[r.camp]||{};
    byAdset[r.adset]=(byAdset[r.adset]||0)+r.sp; });
  const out={};
  Object.entries(acc).forEach(([ad,byCamp])=>{
    let best=null;
    Object.entries(byCamp).forEach(([camp,byAdset])=>{
      Object.entries(byAdset).forEach(([adset,sp])=>{
        if(!best||sp>best.sp) best={camp,adset,sp};
      });
    });
    out[ad]={camp:best.camp,adset:best.adset};
  });
  fL.forEach(r=>{ if(!out[r.ad]) out[r.ad]={camp:r.camp,adset:r.adset}; });
  return out;
}
/* amostra relevante para JULGAR o anúncio (senão: "Em observação"). O limiar de
   MQLs vem do painel de metas (volume mínimo amostral), editável ao vivo. */
function adSampleOk(a){ return a.sp>=SAMPLE_MIN_SPEND && a.mqls>=METAS.volMin; }
/* qualidade pelo resultado MAIS PROFUNDO disponível (venda>reunião>agendamento>MQL>lead):
   tier alto = etapa mais profunda; dentro do tier, mais volume e menor custo = melhor. */
function adQuality(a){
  const d=derive(a), s=salesOf(a);
  if(s.vendas!=null)        return {tier:4, vol:s.vendas,       cost:s.cac==null?Infinity:s.cac};
  if(s.reunioes!=null)      return {tier:3, vol:s.reunioes,     cost:s.cprr==null?Infinity:s.cprr};
  if(s.agendamentos!=null)  return {tier:2, vol:s.agendamentos, cost:s.cpag==null?Infinity:s.cpag};
  if(a.mqls>0)              return {tier:1, vol:a.mqls,         cost:d.cpmql==null?Infinity:d.cpmql};
  return                           {tier:0, vol:a.leads,        cost:d.cpl==null?Infinity:d.cpl};
}
function cmpBest(a,b){ const qa=adQuality(a), qb=adQuality(b);   // <0 => a antes (melhor)
  if(qa.tier!==qb.tier) return qb.tier-qa.tier;
  if(qa.vol!==qb.vol)   return qb.vol-qa.vol;
  return qa.cost-qb.cost; }

/* 22 colunas pedidas pelo cliente + coluna própria de Status (amostra).
   Anúncio/Status ficam FIXOS à esquerda e Link FIXO à direita (position:sticky
   em .rel-adt), então dão pra ver sem rolar lateralmente — só as métricas do
   meio rolam. Larguras em px casam com o CSS (.rel-adt .stk-*). */
function adRowCells(ad,a,struct){
  const d=derive(a), s=salesOf(a);
  return {ad, camp:struct.camp, adset:struct.adset,
    gasto:d.gasto, hr:d.hr, br:d.br, ctr:d.ctr,
    leads:a.leads, cpl:d.cpl, mqls:a.mqls, tx:d.tx, cpmql:d.cpmql,
    la:d.la, txa:d.txa, amql:d.amql, cpla:d.cpla,
    convagd:s.convagd, vendas:s.vendas, cac:s.cac, fat:s.fat, roas:s.roas,
    link:adLinkCell(ad),
    _cpmql:d.cpmql, _cac:s.cac, status:null};   // valores crus p/ colorir vs meta
}
/* status do anúncio (Top Anúncios) vs. metas de CPMQL/CAC do painel — usa o
   resultado mais profundo disponível (CAC quando já há venda, senão CPMQL).
   Sem amostra relevante => "Observar"; com amostra, a cor de metaColorClass
   (verde/amarelo/vermelho vs meta) mapeia para Escalar/Manter/Cortar; sem
   meta definida (metaColorClass vazio) fica "Manter" (neutro). */
function adStatusState(a){
  if(!adSampleOk(a)) return 'observar';
  const s=salesOf(a), d=derive(a);
  const useCac = s.vendas!=null;
  const mc = metaColorClass(useCac?s.cac:d.cpmql, useCac?METAS.cac:METAS.cpmql);
  if(mc==='mc-green') return 'escalar';
  if(mc==='mc-red') return 'cortar';
  return 'manter';
}
const STATUS_CHIP={
  escalar:'<span class="rel-chip c-green">Escalar</span>',
  manter:'<span class="rel-chip c-blue">Manter</span>',
  observar:'<span class="rel-chip c-yellow">Observar</span>',
  cortar:'<span class="rel-chip c-red">Cortar</span>',
};
const statusChip=state=>STATUS_CHIP[state]||STATUS_CHIP.observar;
function relRenderAdTable(id,list){
  const el=document.getElementById(id); if(!el) return;
  const cols=[
    {key:'ad',label:'Anúncio',type:'dim',big:true,stk:'l'},{key:'status',label:'Status',type:'dim',w:110},
    {key:'camp',label:'Campanha',type:'dim',big:true},{key:'adset',label:'Conjunto',type:'dim',big:true},
    {key:'gasto',label:'Gasto',type:'brl'},
    {key:'hr',label:'HR',type:'pct'},{key:'br',label:'BR',type:'pct'},{key:'ctr',label:'CTR',type:'pct'},
    {key:'leads',label:'Leads',type:'int'},{key:'cpl',label:'CPL',type:'brl'},
    {key:'mqls',label:'MQLs',type:'int'},{key:'tx',label:'Tx‑MQL',type:'pct'},
    {key:'cpmql',label:'CPMQL',type:'brl'},
    // Lead A: métrica PARALELA ao MQL — CPL‑A/Tx‑A/A:MQL
    {key:'la',label:'Leads A',type:'int'},{key:'txa',label:'Tx‑A',type:'pct'},{key:'amql',label:'A:MQL',type:'num'},{key:'cpla',label:'CPL‑A',type:'brl'},
    {key:'convagd',label:'ConvAGD',type:'pct'},
    {key:'vendas',label:'Vendas',type:'int'},
    {key:'cac',label:'CAC',type:'brl'},
    {key:'fat',label:'Faturamento',type:'brl'},
    {key:'roas',label:'ROAS',type:'num'},
    {key:'link',label:'Link',type:'html',w:90,stk:'r'},
  ];
  const rows=list.map(item=>{
    const cells=adRowCells(item.ad,item.a,item.struct);
    cells.status='';  // placeholder textual; o chip real entra via afterRender
    return {k:item.ad, cells, _state:adStatusState(item.a), _cpmql:cells._cpmql, _cac:cells._cac};
  });
  renderTable({
    id, cols, rows, center:true,   // Mar10: só as MÉTRICAS centralizam; dim fica à esquerda (CSS .dt-center)
    // roda em TODA renderização (inclusive ao ordenar por um cabeçalho) — chip de
    // status e cores de meta (CPMQL/CAC) nunca mais somem ao clicar pra ordenar
    afterRender:(table,sortedRows)=>{
      table.querySelectorAll('tbody tr').forEach((tr,idx)=>{
        const item=sortedRows[idx]; if(!item) return;
        const tds=tr.querySelectorAll('td');
        cols.forEach((c,ci)=>{
          if(ci>=tds.length) return;
          const td=tds[ci];
          if(c.key==='status') td.innerHTML=statusChip(item._state);
          if(c.key==='cpmql'){ const mc=metaColorClass(item._cpmql,METAS.cpmql); if(mc) td.classList.add(mc); }
          if(c.key==='cac'){ const mc=metaColorClass(item._cac,METAS.cac); if(mc) td.classList.add(mc); }
        });
      });
    }
  });
}

function relBriefKey(){ if(STATE.selDays.size) return null; return STATE.preset||null; }

/* Nota de saúde do funil: cor por faixa (mesmas faixas de build/relatorio_lib.py::_classificacao) */
function healthClass(nota){
  if(nota==null) return 'rh-none';
  if(nota>=8) return 'rh-excelente';
  if(nota>=6.5) return 'rh-saudavel';
  if(nota>=5) return 'rh-atencao';
  if(nota>=3) return 'rh-critico';
  return 'rh-critico-grave';
}

function renderHealthBadge(ns){
  if(!ns) return '';
  const cls=healthClass(ns.nota);
  const notaTxt = ns.nota==null ? '—/10' : nf1.format(ns.nota)+'/10';
  const prov = ns.provisoria ? '<span class="rh-prov">Nota provisória</span>' : '';
  const motivo = ns.motivo ? `<p class="rh-motivo">${ns.motivo}</p>` : '';
  const subnotas = ns.subnotas ? Object.entries(ns.subnotas)
    .map(([k,v])=>`<span class="rh-sub">${k.replace(/_/g,' ')}: ${v==null?'—':nf1.format(v)}</span>`).join('') : '';
  return `<div class="rel-health ${cls}">
    <div class="rh-top"><span class="rh-nota">${notaTxt}</span><span class="rh-classe">${ns.classificacao||''}</span>${prov}</div>
    ${motivo}
    <div class="rh-subs">${subnotas}</div>
  </div>`;
}

function renderWhatsappBlock(texto){
  if(!texto) return '';
  const esc=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  return `<div class="rel-wa">
    <div class="rel-wa-head"><b>Bloco para copiar (WhatsApp)</b>
      <button type="button" class="rel-wa-copy" onclick="copyWhatsappBlock(this)">Copiar</button>
    </div>
    <pre class="rel-wa-box" id="relWaText">${esc(texto)}</pre>
  </div>`;
}

function copyWhatsappBlock(btn){
  const el=document.getElementById('relWaText'); if(!el) return;
  const text=el.textContent;
  const done=()=>{ const old=btn.textContent; btn.textContent='Copiado!'; setTimeout(()=>{btn.textContent=old;},1500); };
  if(navigator.clipboard && navigator.clipboard.writeText){ navigator.clipboard.writeText(text).then(done).catch(()=>fallbackCopy(text,done)); }
  else fallbackCopy(text,done);
}
function fallbackCopy(text,done){
  const ta=document.createElement('textarea'); ta.value=text; ta.style.position='fixed'; ta.style.opacity='0';
  document.body.appendChild(ta); ta.select();
  try{ document.execCommand('copy'); done(); }catch(e){}
  document.body.removeChild(ta);
}

const QUAD_TITLES={
  quadro1_resumo:'1 · Resumo executivo e saúde do funil',
  quadro2_diagnostico:'2 · Diagnóstico do funil',
  quadro3_campeoes:'3 · Campanhas, estruturas e anúncios campeões',
  quadro4_acoes:'4 · Ações priorizadas',
};

function renderRelBrief(){
  const wrap=document.getElementById('relBrief'), stampEl=document.getElementById('relBriefStamp');
  const bf=DATA.briefings||{}, per=bf.periodos||{}, key=relBriefKey();
  stampEl.textContent = bf.generated_at ? `Insights gerados por IA · última atualização ${bf.generated_at} · atualiza 1×/dia (23h59 BRT)` : '';
  if(!Object.keys(per).length){
    wrap.innerHTML='<div class="rel-brief-empty">Os insights por IA ainda não foram gerados. São atualizados automaticamente 1×/dia.</div>'; return; }
  if(!key || !per[key]){
    wrap.innerHTML='<div class="rel-brief-empty">Insights disponíveis para os períodos predefinidos (Hoje, Ontem, 3, 7, 14, 30 dias, Este mês, Mês passado, Todo período). Selecione um desses no seletor de período.</div>'; return; }
  const item=per[key];

  // Schema novo (4 quadrantes + nota de saúde + bloco WhatsApp)
  const temQuadrantes = item.quadro1_resumo || item.quadro2_diagnostico || item.quadro3_campeoes || item.quadro4_acoes;
  if(temQuadrantes){
    const quads = Object.keys(QUAD_TITLES).map(k=>
      `<div class="rel-quad-card"><h4>${QUAD_TITLES[k]}</h4><div class="rel-quad-body rel-brief">${item[k]||'<p>—</p>'}</div></div>`
    ).join('');
    wrap.innerHTML = renderHealthBadge(item.nota_saude) + renderWhatsappBlock(item.whatsapp) +
      `<div class="rel-quad-grid">${quads}</div>`;
    return;
  }

  // Fallback: schema antigo (bloco único de html/texto), enquanto a última
  // geração real ainda não tiver rodado no novo formato.
  wrap.innerHTML = item.html || item.texto || '<div class="rel-brief-empty">Sem conteúdo.</div>';
}

/* Top Anúncios (separado p/ recolorir sem re-renderizar os gráficos quando o
   usuário edita as metas). Considera todos os leads + gasto do período.
   Mar10: NÃO força um número fixo de linhas preenchendo com anúncios sem
   resultado — mostra TODOS os anúncios com gasto (ordenados: campeões com
   amostra relevante primeiro, depois pela qualidade). Só os que têm amostra
   relevante (adSampleOk) recebem o status "Avaliável" (campeão); o resto fica
   "Em observação" — o pill do título mostra quantos são campeões DE quantos
   anúncios no total, pra não sugerir que 10 linhas = 10 vencedores. */
function renderRelAds(){
  const fL=leadsActive(), fM=metaActive(), fS=salesActive(), fAg=agdActive();
  const struct=adStructMap(fM,fL);
  const agg=buildAgg(fL,fM,fS,'ad',fAg);
  const pool=Object.entries(agg).filter(([ad,a])=>a.sp>0).map(([ad,a])=>({ad, a, struct:struct[ad]||{camp:'—',adset:'—'}}));

  const all=pool.slice().sort((x,y)=>{ const sx=adSampleOk(x.a), sy=adSampleOk(y.a);
    if(sx!==sy) return sx?-1:1; return cmpBest(x.a,y.a); });
  const avaliados=all.filter(it=>adSampleOk(it.a)).length;

  relRenderAdTable('relTop',all);
  document.getElementById('relTopCount').textContent =
    avaliados+' avaliado'+(avaliados===1?'':'s')+' de '+all.length+' anúncio'+(all.length===1?'':'s')+' com gasto';
}

/* nota de referência do painel de metas (mostra as metas ativas + legenda de cor) */
function renderMetasNote(){
  const el=document.getElementById('relMetasNote'); if(!el) return;
  const cpmql=METAS.cpmql==null?'<b>não definida</b>':('<b>'+brl(METAS.cpmql)+'</b>');
  const cac=METAS.cac==null?'<b>não definida</b>':('<b>'+brl(METAS.cac)+'</b>');
  const semMeta=(METAS.cpmql==null||METAS.cac==null);
  el.innerHTML=`Referência ativa — Meta CPMQL: ${cpmql} · Meta CAC: ${cac} · Amostra mínima: <b>${intf(METAS.volMin)} MQLs</b> · Corte após <b>${intf(METAS.nDias)} dias</b> acima do teto. `
    +(semMeta?'Preencha as metas para colorir CPMQL/CAC nas tabelas de anúncio.':'')
    +' Código de cor (CPMQL/CAC): <span class="mc-lg mc-green">verde ≤ meta</span> <span class="mc-lg mc-yellow">amarelo até +30%</span> <span class="mc-lg mc-red">vermelho acima</span>.';
}
function syncMetasInputs(){
  const set=(id,v)=>{ const el=document.getElementById(id); if(el) el.value=(v==null?'':v); };
  set('metaCpmql',METAS.cpmql); set('metaCac',METAS.cac); set('metaVolMin',METAS.volMin); set('metaNdias',METAS.nDias);
  renderMetasNote();
}

function renderRelatorio(){
  renderGeralCore(REL_IDS);   // espelho da Visão Geral (funil, KPIs, gráficos, tabela diária)

  // cabeçalho do período
  const pr=PRESETS.find(p=>p[0]===STATE.preset);
  document.getElementById('relPeriodName').textContent = STATE.selDays.size?'Dias selecionados':(pr?pr[1]:'Personalizado');
  let rangeTxt='';
  if(STATE.from&&STATE.to){ const nD=Math.round((new Date(STATE.to+'T00:00:00')-new Date(STATE.from+'T00:00:00'))/86400000)+1;
    rangeTxt=`${brdate(STATE.from)} a ${brdate(STATE.to)}`+(nD>0?` · ${nD} dia${nD>1?'s':''}`:''); }
  document.getElementById('relPeriodRange').textContent=rangeTxt;

  renderMetasNote();
  renderRelAds();
  renderRelBrief();
}

/* colunas padrão das tabelas de heatmap por dia (ordem pedida) */
const DAILY_COLS=[
  {key:'date',label:'Data',type:'date'},{key:'wd',label:'Dia',type:'dim',w:46},
  {key:'gasto',label:'Gasto',type:'brl',heat:'gasto'},{key:'cpm',label:'CPM',type:'brl'},
  {key:'ctr',label:'CTR',type:'pct'},{key:'cr',label:'CR',type:'pct'},{key:'convlp',label:'ConvLP',type:'pct'},
  {key:'leads',label:'Leads',type:'int',heat:'leads'},{key:'cpl',label:'CPL',type:'brl'},
  {key:'tx',label:'Tx‑MQL',type:'pct'},{key:'mqls',label:'MQLs',type:'int',heat:'mqls'},{key:'cpmql',label:'CPMQL',type:'brl'},
  // Lead A: métrica PARALELA ao MQL (mais qualificado ainda) — CPL‑A/Tx‑A
  // heatmap: Leads A laranja · CPL‑A cinza claro (ver --heat-la/--heat-cpla)
  {key:'la',label:'Leads A',type:'int',heat:'la'},{key:'txa',label:'Tx‑A',type:'pct'},{key:'cpla',label:'CPL‑A',type:'brl',heat:'cpla'},
  {key:'agd',label:'AGDs',type:'int',heat:'agd'},{key:'txagd',label:'Tx‑AGD',type:'pct'},
  {key:'convagd',label:'ConvAGD',type:'pct'},{key:'vendas',label:'Vendas',type:'int',heat:'vendas'},{key:'cac',label:'CAC',type:'brl'},
  {key:'fat',label:'Fat.',type:'brl'},{key:'roas',label:'ROAS',type:'num',heat:'roas'},
];
function dailyCells(x,d,isTotal){
  const s=salesOf(x);
  return {date:isTotal?null:x.d, wd:isTotal?'':weekday(x.d), gasto:d.gasto, cpm:d.cpm, ctr:d.ctr, cr:d.cr, convlp:d.convlp,
    leads:x.leads, cpl:d.cpl, tx:d.tx, mqls:x.mqls, cpmql:d.cpmql,
    la:d.la, txa:d.txa, cpla:d.cpla,
    agd:s.agendamentos, txagd:s.txag,
    convagd:s.convagd, vendas:s.vendas, cac:s.cac, fat:s.fat, roas:s.roas};
}

/* ---------------- PAGE 2: Captura Meta Ads ---------------- */
/* Mar04: considera TODOS os leads e TODO o gasto de todas as fontes de tráfego
   (sem filtrar por atribuição). Hoje só há Meta; quando vier google/tiktok/orgânico
   etc., já entram automaticamente. */
/* página Meta Ads = SÓ mídia paga: leads/vendas/agendamentos orgânicos (src 'org',
   sem campanha/UTM) ficam só na Visão Geral. */
const paidOnly = r=>r.src!=='org';
function metaScope(ex){ let fL=leadsActive().filter(paidOnly), fM=metaActive(), fS=salesActive().filter(paidOnly), fAg=agdActive().filter(paidOnly);
  if(ex!=='C'&&STATE.mSelC.size){ fL=fL.filter(r=>STATE.mSelC.has(r.camp)); fM=fM.filter(r=>STATE.mSelC.has(r.camp)); fS=fS.filter(r=>STATE.mSelC.has(r.camp)); fAg=fAg.filter(r=>STATE.mSelC.has(r.camp)); }
  if(ex!=='A'&&STATE.mSelA.size){ fL=fL.filter(r=>STATE.mSelA.has(r.adset)); fM=fM.filter(r=>STATE.mSelA.has(r.adset)); fS=fS.filter(r=>STATE.mSelA.has(r.adset)); fAg=fAg.filter(r=>STATE.mSelA.has(r.adset)); }
  if(ex!=='D'&&STATE.mSelAd.size){ fL=fL.filter(r=>STATE.mSelAd.has(r.ad)); fM=fM.filter(r=>STATE.mSelAd.has(r.ad)); fS=fS.filter(r=>STATE.mSelAd.has(r.ad)); fAg=fAg.filter(r=>STATE.mSelAd.has(r.ad)); }
  return {fL,fM,fS,fAg}; }
/* selecao multipla: Ctrl adiciona (OR) sem sumir as demais linhas; clique simples troca a ancora */
function selDim(dim,key,ctrl){
  const sets={C:STATE.mSelC,A:STATE.mSelA,D:STATE.mSelAd}, s=sets[dim];
  if(ctrl){ s.has(key)?s.delete(key):s.add(key); }
  else { const sole=s.has(key)&&s.size===1&&!Object.entries(sets).some(([k2,x])=>k2!==dim&&x.size);
    Object.values(sets).forEach(x=>x.clear()); if(!sole) s.add(key); }
  renderMeta();
}
function renderMeta(){
  const F=metaScope(null), fL=F.fL, fM=F.fM, fS=F.fS, fAg=F.fAg;   // KPIs, funil, graficos e tabela diaria
  const t=totals(fL,fM,fS,fAg), dv=derive(t), g=dv.gasto;
  const NA='<span class="na-tag">sem dado</span>';
  const s=salesOf(t);
  const steps=[
    ['Gasto Total', brl(g), [], false, 'hl-gasto', g],
    ['Impressões', intf(t.im), [['CPM',brl(dv.cpm)],['Frequência',NA]]],
    ['Cliques', intf(t.cl), [['CTR',pct(dv.ctr)],['CPC',brl(dv.cpc)]]],
    ['Page Views', intf(t.pv), [['CR',pct(dv.cr)],['CPV',brl(dv.cpv)]]],
    ['Leads', intf(t.leads), [['CPL',brl(dv.cpl)],['ConvLP',pct(dv.convlp)]]],
    ['MQLs', intf(t.mqls), [['Tx‑MQL',pct(dv.tx)],['CPMQL',brl(dv.cpmql)]], false, 'hl-mql'],
    ['Leads A', intf(dv.la), [['Tx‑A',pct(dv.txa)],['A:MQL',dv.amql!=null?nf2.format(dv.amql):'-'],['CPL‑A',brl(dv.cpla)]], false, 'hl-mql'],
    ['Agendamentos', s.agendamentos!=null?intf(s.agendamentos):NA, [['Tx‑Agend.',s.txag!=null?pct(s.txag):NA],['CPAG',s.cpag!=null?brl(s.cpag):NA]], s.agendamentos==null],
    ['Vendas', s.vendas!=null?intf(s.vendas):NA, [['ConvAGD',s.convagd!=null?pct(s.convagd):NA],['CAC',s.cac!=null?brl(s.cac):NA]], s.vendas==null],
    ['Faturamento', s.fat!=null?brl(s.fat):NA, [['ROAS',s.roas!=null?numf(s.roas):NA],['Ticket',s.tm!=null?brl(s.tm):NA]], s.fat==null, 'hl-fat', s.fat],
  ];
  document.getElementById('metaFunnel').innerHTML=funnelHTML(steps); fitFunnelValues();

  const dMeta=daily(fL,fM,fS,fAg);
  comboChart('mCombo', dMeta);
  renderIndicadores(dMeta, t);
  // Mar02: barras de MQLs por anúncio (não leads)
  const mqlByAd={}; fL.forEach(l=>{ mqlByAd[l.ad]=(mqlByAd[l.ad]||0)+l.q; });
  hbar('mMqlAd', Object.entries(mqlByAd).map(([label,leads])=>({label,leads})), x=>x.leads, ()=>cvar('--chart-mqls'), 10, 'MQLs');
  // Mar02: donut de taxa de qualificação (verde = MQL, vermelho = desqualificado)
  donutQlf('mQlfDonut', t.mqls, t.leads);
  // Compilado dos Anúncios (CAC/Fat/ROAS "-" até conectar compradores; ordena por CPMQL como proxy)
  const adAggM=buildAgg(fL,fM,fS,'ad');
  const topCacRows=Object.entries(adAggM).map(([ad,a])=>{const d=derive(a),s=salesOf(a);
    return {k:ad, cells:{dim:ad,mqls:a.mqls,cpmql:d.cpmql,la:d.la,vendas:s.vendas,cac:s.cac,fat:s.fat,roas:s.roas},
      _ord:(s.cac!=null?s.cac:(d.cpmql!=null?d.cpmql:Infinity))};})
    .sort((a,b)=>a._ord-b._ord).slice(0,10);
  // sem fit: 7 colunas não cabem legíveis dividindo 1/3 da página (.trio) —
  // largura automática por coluna + scroll horizontal dentro do próprio card
  // (mesmo padrão das tabelas hierárquicas), em vez de espremer tudo.
  renderTable({id:'mTopCac', center:true,
    cols:[{key:'dim',label:'Anúncios',type:'dim',big:true},{key:'mqls',label:'MQLs',type:'int'},
      {key:'cpmql',label:'CPMQL',type:'brl'},{key:'la',label:'Leads A',type:'int'},{key:'vendas',label:'Vendas',type:'int'},
      {key:'cac',label:'CAC',type:'brl'},{key:'fat',label:'Fat.',type:'brl'},{key:'roas',label:'ROAS',type:'num'}],
    rows:topCacRows});

  const dl=daily(fL,fM,fS,fAg).slice().reverse();
  renderTable({id:'tDaily', cols:DAILY_COLS, center:true, fit:true,
    rows:dl.map(x=>{const d=derive(x); return {k:x.d, cells:dailyCells(x,d)};}),
    total:(()=>{const d=derive(t);return dailyCells({...t,d:null},d,true);})(),
    selectable:true, selSet:STATE.selDays,
    onSelect:(k,e)=>{ toggleSet(STATE.selDays,k,e&&(e.ctrlKey||e.metaKey)); syncDateInputs(); renderAll(); },
  });

  // hierarquia — cada tabela vem do escopo que exclui a PRÓPRIA dimensão,
  // então todas as linhas irmãs continuam visíveis para multi-seleção (Ctrl).
  // dim+Gasto ficam sticky (stk:'l') na borda esquerda; as demais colunas
  // rolam horizontalmente dentro da MESMA tabela (ver stkOffsets em renderTable).
  const hcols=[
    {key:'dim',label:'',type:'dim',big:true,stk:'l'},{key:'gasto',label:'Gasto',type:'brl',stk:'l',heat:'gasto'},
    {key:'cpm',label:'CPM',type:'brl'},
    {key:'ctr',label:'CTR',type:'pct'},{key:'cr',label:'CR',type:'pct'},{key:'convlp',label:'ConvLP',type:'pct'},
    {key:'leads',label:'Leads',type:'int'},{key:'cpl',label:'CPL',type:'brl',heat:'leads'},
    {key:'tx',label:'Tx‑MQL',type:'pct'},
    {key:'mqls',label:'MQLs',type:'int'},{key:'cpmql',label:'CPMQL',type:'brl',heat:'mqls'},
    {key:'la',label:'Leads A',type:'int'},{key:'txa',label:'Tx‑A',type:'pct'},{key:'amql',label:'A:MQL',type:'num'},{key:'cpla',label:'CPL‑A',type:'brl'},
    {key:'cpag',label:'CPAGD',type:'brl',heat:'agd'},
    {key:'convagd',label:'ConvAGD',type:'pct'},{key:'vendas',label:'Vendas',type:'int'},{key:'cac',label:'CAC',type:'brl'},
    {key:'fat',label:'Fat.',type:'brl'},{key:'roas',label:'ROAS',type:'num'},
  ];
  // colunas extras só da tabela "Anúncios": status Ativo/Pausado (Ad Status
  // do Meta Ads) e Prévia (ícone de olho, linka o criativo), fixa à direita.
  const adExtraCols=[{key:'adStatus',label:'Status',type:'html',w:96},{key:'preview',label:'Prévia',type:'html',w:56,stk:'r'}];
  function hierRows(map,extra){ return Object.entries(map).map(([k,a])=>{const d=derive(a),s=salesOf(a);
    return {k, cells:{dim:k,gasto:d.gasto,cpm:d.cpm,ctr:d.ctr,cr:d.cr,convlp:d.convlp,leads:a.leads,cpl:d.cpl,tx:d.tx,mqls:a.mqls,cpmql:d.cpmql,
      la:d.la,txa:d.txa,amql:d.amql,cpla:d.cpla,
      cpag:s.cpag,convagd:s.convagd,vendas:s.vendas,cac:s.cac,fat:s.fat,roas:s.roas,
      ...(extra?extra(k):{})}};}); }
  function totRowOf(tt){const d=derive(tt),s=salesOf(tt);return{dim:null,gasto:d.gasto,cpm:d.cpm,ctr:d.ctr,cr:d.cr,convlp:d.convlp,leads:tt.leads,cpl:d.cpl,tx:d.tx,mqls:tt.mqls,cpmql:d.cpmql,
    la:d.la,txa:d.txa,amql:d.amql,cpla:d.cpla,
    cpag:s.cpag,convagd:s.convagd,vendas:s.vendas,cac:s.cac,fat:s.fat,roas:s.roas};}
  const Sc=metaScope('C'), Sa=metaScope('A'), Sd=metaScope('D');
  const aggC=buildAgg(Sc.fL,Sc.fM,Sc.fS,'camp',Sc.fAg), aggA=buildAgg(Sa.fL,Sa.fM,Sa.fS,'adset',Sa.fAg), aggD=buildAgg(Sd.fL,Sd.fM,Sd.fS,'ad',Sd.fAg);
  // Tabelas hierárquicas: NÃO usam "fit" — a dimensão (campanha/conjunto/anúncio)
  // tem largura automática p/ caber o nome INTEIRO por padrão, nunca quebra linha,
  // é redimensionável (arrastar borda) e 2 cliques na borda auto-ajusta (Sheets/Looker).
  renderTable({id:'tCamp', cols:hcols.map((c,i)=>i===0?{...c,label:'Campanha'}:c), rows:hierRows(aggC), total:totRowOf(totals(Sc.fL,Sc.fM,Sc.fS,Sc.fAg)),
    selectable:true, selSet:STATE.mSelC, onSelect:(k,e)=>selDim('C',k,e&&(e.ctrlKey||e.metaKey))});
  renderTable({id:'tAdset', cols:hcols.map((c,i)=>i===0?{...c,label:'Conjunto',big:true}:c), rows:hierRows(aggA), total:totRowOf(totals(Sa.fL,Sa.fM,Sa.fS,Sa.fAg)),
    selectable:true, selSet:STATE.mSelA, onSelect:(k,e)=>selDim('A',k,e&&(e.ctrlKey||e.metaKey))});
  renderTable({id:'tAd', cols:[...hcols.map((c,i)=>i===0?{...c,label:'Anúncio'}:c),...adExtraCols],
    rows:hierRows(aggD,k=>({adStatus:adStatusBadge(k),preview:adPreviewCell(k)})),
    total:{...totRowOf(totals(Sd.fL,Sd.fM,Sd.fS,Sd.fAg)),adStatus:null,preview:null},
    selectable:true, selSet:STATE.mSelAd, onSelect:(k,e)=>selDim('D',k,e&&(e.ctrlKey||e.metaKey))});

  // Mar03/Mar10: cada gráfico varia a dimensão da sua tabela — MQLs por dia, 1 linha
  // por membro, com legenda própria (cor · nome completo · CPMQL) e filtro bidirecional
  // com a tabela (STATE.mSel* determina quais linhas o gráfico plota).
  mqlByDimChart('chCamp', Sc.fL, Sc.fM, aggC, 'camp', STATE.mSelC);
  mqlByDimChart('chAdset', Sa.fL, Sa.fM, aggA, 'adset', STATE.mSelA);
  mqlByDimChart('chAd', Sd.fL, Sd.fM, aggD, 'ad', STATE.mSelAd);

  // qualified leads
  const q=fL.filter(l=>l.q).sort((a,b)=>(a.d<b.d?1:-1));
  document.getElementById('qCount').textContent=q.length+' leads';
  renderTable({id:'tQual',
    cols:[{key:'d',label:'Data',type:'date'},{key:'nm',label:'Nome',type:'dim'},{key:'prof',label:'Profissão',type:'dim'},
      {key:'bucket',label:'Faixa',type:'dim'},{key:'camp',label:'Campanha',type:'dim',big:true},{key:'us',label:'UTM Source',type:'dim',w:130},{key:'em',label:'E‑mail',type:'dim',w:200},{key:'ph',label:'Telefone',type:'dim',w:110}],
    rows:q.map((l,i)=>({k:'q'+i, cells:{d:l.d,nm:l.nm,prof:l.prof,bucket:l.bucket,camp:l.camp,us:l.us,em:l.em,ph:l.ph}}))});
}

/* ---------------- date presets ---------------- */
const PRESETS=[
  ['hoje','Hoje',()=>[TODAY,TODAY]],
  ['ontem','Ontem',()=>[addDays(TODAY,-1),addDays(TODAY,-1)]],
  ['3d','3 dias',()=>[addDays(TODAY,-2),TODAY]],
  ['7d','7 dias',()=>[addDays(TODAY,-6),TODAY]],
  ['14d','14 dias',()=>[addDays(TODAY,-13),TODAY]],
  ['30d','30 dias',()=>[addDays(TODAY,-29),TODAY]],
  ['mes','Este mês',()=>{const [y,m]=TODAY.split('-');return [`${y}-${m}-01`,TODAY];}],
  ['mespass','Mês passado',()=>{const dt=new Date(TODAY+'T00:00:00');const f=new Date(dt.getFullYear(),dt.getMonth()-1,1);const l=new Date(dt.getFullYear(),dt.getMonth(),0);return [dstr(f),dstr(l)];}],
  ['todo','Todo período',()=>[B.date_min,B.date_max]],
];
/* rótulo do botão de período — mostra o intervalo aplicado dentro do próprio botão */
function syncDateInputs(){
  const el=document.getElementById('periodBtnLabel'); if(!el) return;
  if(STATE.selDays.size){ el.textContent=STATE.selDays.size+(STATE.selDays.size>1?' dias selecionados':' dia selecionado'); return; }
  const pr=PRESETS.find(p=>p[0]===STATE.preset);
  if(STATE.from&&STATE.to) el.textContent=brdate(STATE.from)+' – '+brdate(STATE.to)+(pr?' · '+pr[1]:'');
  else el.textContent='Selecionar período';
}
function applyPreset(id){ const p=PRESETS.find(x=>x[0]===id); if(!p)return; const [f,t]=p[2]();
  STATE.from=f; STATE.to=t; STATE.preset=id; STATE.selDays.clear(); ppClose(); syncDateInputs(); renderAll(); }

/* ---- popover do seletor de período (estilo Data Studio) ---- */
const MONTHS_PT=['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
const DOW_PT=['D','S','T','Q','Q','S','S'];
const PP={from:null,to:null,preset:'',fromView:'',toView:''};
function ymView(ds){ return (ds||TODAY).slice(0,7); }
function shiftView(view,delta){ const [y,m]=view.split('-').map(Number); const dt=new Date(y,m-1+delta,1); return dt.getFullYear()+'-'+pad(dt.getMonth()+1); }
function ppIsOpen(){ const pop=document.getElementById('periodPop'); return pop && !pop.hidden; }
function ppOpen(){
  PP.from=STATE.from; PP.to=STATE.to; PP.preset=STATE.selDays.size?'':STATE.preset;
  PP.fromView=ymView(STATE.from); PP.toView=ymView(STATE.to);
  document.getElementById('periodPop').hidden=false;
  document.getElementById('periodBtn').setAttribute('aria-expanded','true');
  ppRenderAll();
}
function ppClose(){ const pop=document.getElementById('periodPop'); if(pop) pop.hidden=true;
  const b=document.getElementById('periodBtn'); if(b) b.setAttribute('aria-expanded','false'); }
function ppRenderAll(){ ppRenderPresets(); ppRenderCal('from'); ppRenderCal('to'); ppRenderRange(); }
function ppRenderPresets(){
  const host=document.getElementById('ppPresets');
  host.innerHTML=PRESETS.map(p=>`<button class="pp-preset ${PP.preset===p[0]?'active':''}" data-p="${p[0]}">${p[1]}</button>`).join('');
  host.querySelectorAll('.pp-preset').forEach(c=>c.addEventListener('click',()=>{
    const p=PRESETS.find(x=>x[0]===c.dataset.p); const [f,t]=p[2]();
    PP.from=f; PP.to=t; PP.preset=p[0]; PP.fromView=ymView(f); PP.toView=ymView(t); ppRenderAll();
  }));
}
function ppRenderCal(side){
  const host=document.getElementById(side==='from'?'ppCalFrom':'ppCalTo');
  const view=side==='from'?PP.fromView:PP.toView;
  const [y,m]=view.split('-').map(Number);
  const startDow=new Date(y,m-1,1).getDay(), dim=new Date(y,m,0).getDate();
  let cells='';
  for(let i=0;i<startDow;i++) cells+='<span class="pp-day empty"></span>';
  for(let d=1;d<=dim;d++){
    const ds=view+'-'+pad(d);
    const inR=PP.from&&PP.to&&ds>=PP.from&&ds<=PP.to, isEdge=(ds===PP.from||ds===PP.to);
    const cls=['pp-day']; if(inR) cls.push('in'); if(ds===PP.from) cls.push('edge-l'); if(ds===PP.to) cls.push('edge-r'); if(isEdge) cls.push('sel');
    cells+=`<button class="${cls.join(' ')}" data-side="${side}" data-d="${ds}">${d}</button>`;
  }
  host.innerHTML=`<div class="pp-cal-head"><span class="pp-cal-title">${side==='from'?'Data de início':'Data de término'}</span></div>
    <div class="pp-cal-nav"><button class="pp-nav" data-nav="-1">‹</button><span class="pp-cal-month">${MONTHS_PT[m-1]} ${y}</span><button class="pp-nav" data-nav="1">›</button></div>
    <div class="pp-dow">${DOW_PT.map(x=>`<span>${x}</span>`).join('')}</div>
    <div class="pp-grid">${cells}</div>`;
  host.querySelectorAll('.pp-nav').forEach(b=>b.addEventListener('click',()=>{
    const nv=shiftView(view,+b.dataset.nav); if(side==='from') PP.fromView=nv; else PP.toView=nv; ppRenderCal(side);
  }));
  host.querySelectorAll('.pp-day[data-d]').forEach(b=>b.addEventListener('click',()=>ppPickDay(side,b.dataset.d)));
}
function ppPickDay(side,ds){
  PP.preset='';
  if(side==='from'){ PP.from=ds; if(PP.to&&PP.from>PP.to) PP.to=PP.from; }
  else { PP.to=ds; if(PP.from&&PP.to<PP.from) PP.from=PP.to; }
  ppRenderAll();
}
function ppRenderRange(){
  const el=document.getElementById('ppRange');
  if(PP.from&&PP.to){ const n=Math.round((new Date(PP.to+'T00:00:00')-new Date(PP.from+'T00:00:00'))/86400000)+1;
    el.textContent=brdate(PP.from)+' – '+brdate(PP.to)+(n>0?' · '+n+(n>1?' dias':' dia'):''); }
  else el.textContent='Selecione as datas';
}
function ppApply(){
  if(!PP.from||!PP.to){ ppClose(); return; }
  STATE.from=PP.from; STATE.to=PP.to; STATE.preset=PP.preset||''; STATE.selDays.clear();
  ppClose(); syncDateInputs(); renderAll();
}

/* ---------------- navigation & boot ---------------- */
const PAGE_TITLES={geral:'Visão Geral', meta:'Meta Ads', rel:'Insights de IA'};
const FUNNEL_TITLES={sessao:'Sessão Estratégica', apd:'Aplicação Direta'};
function setPage(p,f){
  f = f||STATE.funnel; if(f==='apd' && p==='rel') p='geral';   // Insights só existe na Sessão
  if(f!==STATE.funnel){ STATE.funnel=f; setFunnelData(f);
    STATE.mSelC.clear(); STATE.mSelA.clear(); STATE.mSelAd.clear(); STATE.selDays.clear(); }
  STATE.page=p;
  document.querySelectorAll('.nav-item').forEach(n=>n.classList.toggle('active',n.dataset.page===p&&n.dataset.funnel===f));
  document.getElementById('page-geral').classList.toggle('active',p==='geral');
  document.getElementById('page-meta').classList.toggle('active',p==='meta');
  document.getElementById('page-rel').classList.toggle('active',p==='rel');
  document.getElementById('ptitle').textContent = (f==='apd'?FUNNEL_TITLES.apd+' · ':'')+PAGE_TITLES[p];
  document.getElementById('navToggle').checked=false;
  history.replaceState(null,'', '#'+(f==='apd'?'apd-':'')+p);
  renderAll();
}
function renderAll(){ if(STATE.page==='meta') renderMeta(); else if(STATE.page==='rel') renderRelatorio(); else renderGeral(); }

function applyTheme(){ const t=localStorage.getItem('dm_theme'); if(t==='light') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme','dark'); }
applyTheme();
document.getElementById('themeBtn').addEventListener('click',()=>{ const dark=document.documentElement.getAttribute('data-theme')==='dark'; localStorage.setItem('dm_theme',dark?'light':'dark'); applyTheme(); renderAll(); });

document.querySelectorAll('.nav-item').forEach(n=>n.addEventListener('click',()=>setPage(n.dataset.page,n.dataset.funnel)));
/* toggle de moeda BRL/USD. Gasto do
   Meta Ads é nativo em USD (meta[].sp); "on" = BRL (multiplica pela cotação
   B.usd_brl_rate), "off" = USD nativo. */
(function wireCurrencyToggle(){
  const el=document.getElementById('currencyToggle'); if(!el) return;
  const opts=[...el.querySelectorAll('.cur-opt')];
  const fxEl=document.getElementById('fxRate');
  if(fxEl) fxEl.textContent='1 USD = '+nf2.format(USD_RATE)+' BRL';
  const sync=()=>{ opts.forEach(b=>b.classList.toggle('active',b.dataset.cur===STATE.currency)); };
  sync();
  opts.forEach(b=>b.addEventListener('click',function(){ if(STATE.currency===this.dataset.cur) return; STATE.currency=this.dataset.cur; sync(); renderAll(); }));
})();
/* seletor de período: abre/fecha popover, aplicar/cancelar, fechar ao clicar fora/Esc */
document.getElementById('periodBtn').addEventListener('click',e=>{ e.stopPropagation(); ppIsOpen()?ppClose():ppOpen(); });
document.getElementById('ppApply').addEventListener('click',ppApply);
document.getElementById('ppCancel').addEventListener('click',ppClose);
document.getElementById('periodPop').addEventListener('click',e=>e.stopPropagation());
document.addEventListener('click',()=>{ if(ppIsOpen()) ppClose(); });
document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&ppIsOpen()) ppClose(); });
document.getElementById('clearBtn').addEventListener('click',()=>{ STATE.mSelC.clear();STATE.mSelA.clear();STATE.mSelAd.clear();STATE.selDays.clear(); applyPreset('mes'); });
document.getElementById('refreshBtn').addEventListener('click',function(){ this.classList.add('loading'); location.href=location.pathname+'?t='+Date.now()+location.hash; });

/* painel de Metas & parâmetros — edita ao vivo, salva em localStorage e recolore
   as tabelas de anúncio (sem re-renderizar os gráficos) */
(function wireMetas(){
  const num=el=>{ const s=(el&&el.value||'').trim(); if(s==='') return null; const n=parseFloat(s.replace(',','.')); return isFinite(n)?n:null; };
  const onEdit=()=>{
    METAS.cpmql=num(document.getElementById('metaCpmql'));
    METAS.cac=num(document.getElementById('metaCac'));
    const vm=num(document.getElementById('metaVolMin')); METAS.volMin=(vm!=null&&vm>=1)?Math.round(vm):METAS_DEFAULT.volMin;
    const nd=num(document.getElementById('metaNdias')); METAS.nDias=(nd!=null&&nd>=1)?Math.round(nd):METAS_DEFAULT.nDias;
    saveMetas(); renderMetasNote();
    if(STATE.page==='rel') renderRelAds();   // só as tabelas, sem mexer nos gráficos
  };
  ['metaCpmql','metaCac','metaVolMin','metaNdias'].forEach(id=>{ const el=document.getElementById(id); if(el) el.addEventListener('input',onEdit); });
  const rb=document.getElementById('relMetasReset');
  if(rb) rb.addEventListener('click',()=>{ METAS.cpmql=METAS_DEFAULT.cpmql; METAS.cac=METAS_DEFAULT.cac; METAS.volMin=METAS_DEFAULT.volMin; METAS.nDias=METAS_DEFAULT.nDias;
    try{ localStorage.removeItem('dm_metas'); }catch(e){} syncMetasInputs(); if(STATE.page==='rel') renderRelAds(); });
  syncMetasInputs();
})();

document.getElementById('updated').innerHTML='Última atualização:<br>'+B.generated_at_brt+' (BRT)';
document.getElementById('buildFoot').textContent='build __BUILD_ID__';
document.getElementById('buildFoot2').textContent='· build __BUILD_ID__';

syncDateInputs();
{ const h=location.hash.replace('#',''), f=h.startsWith('apd-')?'apd':'sessao', pg=h.replace('apd-','');
  setPage(PAGE_TITLES[pg]?pg:'geral', f); }

/* auto-refresh com cache-bust ~30 min */
setTimeout(()=>{ location.href=location.pathname+'?t='+Date.now()+location.hash; }, 30*60*1000);
