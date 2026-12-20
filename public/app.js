const $=id=>document.getElementById(id);
let token='',log='',services=[],current=null,timer=null,metrics=null,metricsAt=0;

function authHeaders(){return token?{Authorization:`Bearer ${token}`}:{};}
async function api(path){const q=current?`${path}${path.includes('?')?'&':'?'}service=${encodeURIComponent(current)}`:path;const res=await fetch(`./api/${q}`,{credentials:'same-origin',headers:authHeaders()});const body=await res.json().catch(()=>({error:`请求失败（HTTP ${res.status}）`}));if(!res.ok)throw Error(res.status===401&&!token?'网关鉴权未通过，请重新打开页面登录':body.error||`请求失败（HTTP ${res.status}）`);return body;}

function fmtDur(seconds){if(seconds===null||seconds===undefined)return '—';if(seconds<60)return `${seconds} 秒`;const m=Math.floor(seconds/60);if(m<60)return `${m} 分钟`;const h=Math.floor(m/60);if(h<48)return `${h} 小时 ${m%60} 分`;return `${Math.floor(h/24)} 天 ${h%24} 小时`;}

function verdictOf(s){
  const p=s.process||{};
  if(!s.available)return {level:'bad',title:'采集不可用',text:'监控读不到 systemd 状态，先看下方的红色提示'};
  if(p.ActiveState==='failed')return {level:'bad',title:'服务已停止',text:'systemd 报告 failed，进程没有在跑，需要登录服务器处理'};
  if(p.ActiveState!=='active'||p.SubState!=='running')return {level:'warn',title:'服务不在正常运行状态',text:`当前状态是 ${p.ActiveState}/${p.SubState}`};
  if(!s.health?.ok)return {level:'warn',title:'接口健康检查没通过',text:`健康地址已连续失败 ${s.healthFailures||1} 次，进程活着但可能无法正常响应请求`};
  if(Number(p.NRestarts)>0)return {level:'warn',title:'发生过自动重启',text:`systemd 自动拉起过 ${p.NRestarts} 次，建议看下方日志和故障记录`};
  if(s.uptimeSeconds!==null&&s.uptimeSeconds!==undefined&&s.uptimeSeconds<3600)return {level:'warn',title:'最近重启过',text:`已运行 ${fmtDur(s.uptimeSeconds)}，如果是你自己重启的就忽略`};
  const t=s.memoryTrend||{};
  if(t.deltaPct>=10&&t.deltaMB>=20)return {level:'warn',title:'内存明显在涨',text:`最近 ${t.spanHours??'—'} 小时涨了 ${t.deltaMB} MB（${t.deltaPct}%），留意是否持续单向爬升`};
  return {level:'good',title:'运行稳定',text:`已连续运行 ${fmtDur(s.uptimeSeconds)}，健康检查通过（${s.health?.latencyMs??'—'} ms），期间没有自动重启`};
}

function renderNav(){const nav=$('servicenav');nav.replaceChildren();for(const s of services){const b=document.createElement('button');b.className=s.id===current?'svc active':'svc';b.textContent=s.label;if(s.note){const small=document.createElement('small');small.textContent=s.note;b.append(small);}b.onclick=()=>{if(current===s.id)return;current=s.id;log='';metrics=null;metricsAt=0;$('logtext').textContent='等待日志…';renderNav();renderMeta();refresh();};nav.append(b);}}
function renderMeta(){const s=services.find(x=>x.id===current);if(!s)return;$('title').textContent=s.label;$('subtitle').textContent=`${s.unit}${s.port?` · 端口 ${s.port}`:''}`;$('unit').textContent=s.unit;$('healthurl').textContent=s.health||'未配置';}

function renderLogs(){$('logtext').textContent=log.split('\n').filter(x=>x.toLowerCase().includes($('filter').value.toLowerCase())).join('\n');}
function renderLogSummary(){
  const lines=log.split('\n').filter(Boolean);
  const errors=lines.filter(l=>/\b(ERROR|SEVERE|FATAL)\b/.test(l)).length;
  const warn=lines.filter(l=>/\bWARN\b/.test(l)).length;
  const exc=lines.filter(l=>/Exception|Caused by|\bat [a-z0-9_.]+\.[A-Z]/.test(l)).length;
  $('logsummary').textContent=`当前 ${lines.length} 行里：ERROR/SEVERE ${errors} 条 · WARN ${warn} 条 · 异常堆栈行 ${exc} 行`;
}

function renderSpark(){
  const svg=$('spark');svg.replaceChildren();
  const series=(metrics&&metrics.series)||[];
  const t=(metrics&&metrics.trend)||{};
  if(series.length<2){$('memrange').textContent='样本不足';$('memdesc').textContent='刚开始采集，攒够两个采样点后这里会出现曲线（每分钟一个点，最多保留 24 小时）。';return;}
  const W=600,H=140,P=12,NS='http://www.w3.org/2000/svg';
  const xs=series.map(p=>p[0]),ys=series.map(p=>p[1]);
  const x0=Math.min(...xs),x1=Math.max(...xs),y0=Math.min(...ys),y1=Math.max(...ys);
  const spanX=(x1-x0)||1,spanY=(y1-y0)||1;
  const px=v=>P+(v-x0)/spanX*(W-2*P),py=v=>H-P-(v-y0)/spanY*(H-2*P);
  const pts=series.map(([x,y])=>`${px(x).toFixed(1)},${py(y).toFixed(1)}`).join(' ');
  const area=document.createElementNS(NS,'polygon');
  area.setAttribute('class','area');area.setAttribute('points',`${px(x0).toFixed(1)},${H-P} ${pts} ${px(x1).toFixed(1)},${H-P}`);
  const line=document.createElementNS(NS,'polyline');
  line.setAttribute('class','line');line.setAttribute('points',pts);
  const dot=document.createElementNS(NS,'circle');
  dot.setAttribute('class','dot');dot.setAttribute('cx',px(xs[xs.length-1]).toFixed(1));dot.setAttribute('cy',py(ys[ys.length-1]).toFixed(1));dot.setAttribute('r','3.5');
  const top=document.createElementNS(NS,'text');
  top.setAttribute('x',P);top.setAttribute('y',P+2);top.textContent=`最高 ${y1} MB`;
  const bottom=document.createElementNS(NS,'text');
  bottom.setAttribute('x',P);bottom.setAttribute('y',H-2);bottom.textContent=`最低 ${y0} MB`;
  svg.append(area,line,dot,top,bottom);
  $('memrange').textContent=`${t.spanHours??'—'} 小时 · ${series.length} 个采样点`;
  $('memdesc').textContent=`最近 ${t.spanHours??'—'} 小时：最低 ${t.min} MB，最高 ${t.max} MB，当前 ${t.last} MB（${t.deltaMB>=0?'+':''}${t.deltaMB} MB / ${t.deltaPct}%）。曲线突然断掉或长时间水平不动，说明服务可能刚重启或监控中断。`;
}

async function refresh(){
  try{
    const s=await api('status');
    $('mode').textContent=s.mode==='demo'?'演示模式 · 模拟数据':'已连接服务器';
    $('error').textContent='';
    const stale=s.updatedAt&&Date.now()-new Date(s.updatedAt).getTime()>35000;
    const v=verdictOf(s);
    if(stale){v.level='warn';v.title='数据已过期';v.text='超过 35 秒没有新采样，监控进程可能停了或采集失败';}
    $('verdict').className='verdict '+v.level;$('verdictTitle').textContent=v.title;$('verdictText').textContent=v.text;
    const p=s.process||{};
    $('state').textContent=s.available?({active:'运行中',inactive:'已停止',failed:'失败',activating:'启动中'}[p.ActiveState]||p.ActiveState):'未知';
    $('sub').textContent=s.available?`状态 ${p.SubState}`:'采集不可用';
    $('uptime').textContent=fmtDur(s.uptimeSeconds);
    $('startat').textContent=s.startAt?`启动于 ${new Date(s.startAt).toLocaleString()}`:'启动时间未知';
    $('health').textContent=s.available?(s.health?.ok?'通过':'失败'):'未知';
    $('latency').textContent=s.available?(s.health?.ok?`响应 ${s.health.latencyMs??'—'} ms · 连续失败 ${s.healthFailures||0} 次`:`连续失败 ${s.healthFailures||0} 次`):'—';
    $('memory').textContent=s.memoryMB?`${s.memoryMB} MB`:'—';
    const t=s.memoryTrend||{};
    $('memtrend').textContent=t.points>1?`近 ${t.spanHours} 小时 ${t.deltaMB>=0?'+':''}${t.deltaMB} MB（${t.deltaPct}%）`:'攒够采样点后显示趋势';
    $('restarts').textContent=s.available?`${p.NRestarts} 次`:'—';
    $('restartnote').textContent=`策略 ${p.Restart||'—'} / ${p.RestartUSec||'—'}，手动重启会清零`;
    $('pid').textContent=s.available?p.MainPID:'—';
    $('restart').textContent=s.available?`${p.Restart} / ${p.RestartUSec}`:'—';
    $('updated').textContent=s.updatedAt?`采集于 ${new Date(s.updatedAt).toLocaleTimeString()}`:'';
    if(!metrics||Date.now()-metricsAt>60000){metrics=await api('metrics');metricsAt=Date.now();renderSpark();}
    const events=await api('events');$('eventlist').replaceChildren();
    if(!events.length)$('eventlist').textContent='暂无事件，服务状态变化后会自动记录。';
    for(const e of events){const d=document.createElement('details'),summary=document.createElement('summary'),pre=document.createElement('pre');summary.textContent=`${new Date(e.time).toLocaleString()} · ${e.type}`;pre.textContent=JSON.stringify(e.detail,null,2);d.append(summary,pre);$('eventlist').append(d);}
    if($('follow').checked){log=(await api('logs')).text;renderLogs();renderLogSummary();}
  }catch(e){$('error').textContent=e.message;$('verdict').className='verdict bad';$('verdictTitle').textContent='读取失败';$('verdictText').textContent=e.message;$('state').textContent='未知';$('health').textContent='未知';$('mode').textContent='连接失败 · 数据可能已过期';}
}

async function boot(){token=$('token').value;try{const list=await api('services');services=Array.isArray(list)?list:[];if(!services.length)throw Error('服务清单为空');if(!current||!services.find(s=>s.id===current)){current=services[0].id;metrics=null;metricsAt=0;}renderNav();renderMeta();await refresh();clearInterval(timer);timer=setInterval(refresh,10000);}catch(e){$('error').textContent=e.message;$('verdict').className='verdict bad';$('verdictTitle').textContent='读取失败';$('verdictText').textContent=e.message;$('mode').textContent='连接失败 · 数据可能已过期';}}

$('connect').onclick=boot;$('refresh').onclick=refresh;$('filter').oninput=renderLogs;boot();
