import http from 'node:http';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {timingSafeEqual} from 'node:crypto';
import {loadServices,status,health,logs} from './monitor.mjs';
const demo=process.env.MONITOR_MODE!=='systemd';
const token=process.env.MONITOR_TOKEN;
if(!demo && (!token||token.length<24)) throw Error('MONITOR_TOKEN must contain at least 24 characters');
const services=await loadServices(process.env.SERVICES_FILE||fileURLToPath(new URL('./services.json',import.meta.url)));
const data=resolve(process.env.DATA_DIR||'data'); await mkdir(data,{recursive:true});
const first=services[0].id;
const states=new Map(services.map(s=>[s.id,{mode:demo?'demo':'systemd',service:s.id,label:s.label,unit:s.unit,healthUrl:s.health||null,available:false}]));
const previous=new Map(), healthFailures=new Map(services.map(s=>[s.id,0]));
let events=[];try{events=JSON.parse(await readFile(`${data}/events.json`,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
events=events.filter(e=>e&&e.time).map(e=>({...e,service:e.service||first}));

// 内存采样：每分钟一个点，保留 1440 个点（约 24 小时），落盘以便部署重启后曲线不丢
const MAX_POINTS=1440;
const history=new Map(services.map(s=>[s.id,[]]));
try{const raw=JSON.parse(await readFile(`${data}/memory.json`,'utf8'));for(const s of services){const arr=raw?.[s.id];if(Array.isArray(arr))history.set(s.id,arr.filter(p=>Array.isArray(p)&&p.length===2&&Number.isFinite(p[0])&&Number.isFinite(p[1])).slice(-MAX_POINTS));}}catch(e){if(e.code!=='ENOENT')throw e;}
let historyDirty=false, historySavedAt=0;
function demoHistory(index){const id=services[index].id;if(history.get(id).length)return;const base=560-index*160,now=Date.now(),arr=[];for(let i=239;i>=0;i--)arr.push([now-i*60000,Math.round(base+Math.sin(i/9)*4+i*0.02+((i*37)%7))]);history.set(id,arr);}
function recordMemory(id,bytes){const mb=Number(bytes)/1048576;if(!Number.isFinite(mb)||mb<=0)return;const arr=history.get(id);const now=Date.now();const last=arr[arr.length-1];if(last&&now-last[0]<55000){last[0]=now;last[1]=Math.round(mb);}else{arr.push([now,Math.round(mb)]);if(arr.length>MAX_POINTS)arr.shift();}history.set(id,arr);historyDirty=true;}
async function saveHistory(){if(!historyDirty||Date.now()-historySavedAt<60000)return;historySavedAt=Date.now();historyDirty=false;const snapshot=Object.fromEntries(history);try{await writeFile(`${data}/memory.tmp`,JSON.stringify(snapshot));await rename(`${data}/memory.tmp`,`${data}/memory.json`);}catch{}}
function trend(id){const arr=history.get(id)||[],values=arr.map(p=>p[1]);if(!values.length)return {points:0};const cutoff=Date.now()-86400000;const day=arr.filter(p=>p[0]>=cutoff).map(p=>p[1]);const scope=day.length?day:values;const base=scope[0],latest=values[values.length-1];return {points:values.length,min:Math.min(...scope),max:Math.max(...scope),first:base,last:latest,deltaMB:latest-base,deltaPct:base>0?Math.round((latest-base)/base*1000)/10:0,spanHours:Math.round((arr[arr.length-1][0]-arr[0][0])/360000)/10};}
function startInfo(process){const raw=String(process?.ExecMainStartTimestamp||process?.ActiveEnterTimestamp||'').replace(/^@/,'');const seconds=Number(raw);if(!Number.isFinite(seconds)||seconds<=0)return {startAt:null,uptimeSeconds:null};return {startAt:new Date(seconds*1000).toISOString(),uptimeSeconds:Math.max(0,Math.round(Date.now()/1000-seconds))};}

async function event(service,type,detail){events.unshift({time:new Date().toISOString(),service,type,detail});events=events.slice(0,500);await writeFile(`${data}/events.tmp`,JSON.stringify(events));await rename(`${data}/events.tmp`,`${data}/events.json`);}
const demoProcess=index=>({ActiveState:'active',SubState:'running',MainPID:String(12580+index*8),MemoryCurrent:String(536870912-index*157286400),NRestarts:'0',Result:'success',Restart:'on-failure',RestartUSec:'5s',InvocationID:`demo-${index}`,ExecMainStartTimestamp:`@${Math.round(Date.now()/1000)-(index?1551600:65600)}`});
async function poll(){
  for(const [index,service] of services.entries()){
    try{
      const current=demo?demoProcess(index):await status(service.unit);
      const check=demo?{ok:true,checkedAt:new Date().toISOString(),latencyMs:12+index*7}:await health(service.health);
      const failures=check.ok?0:(healthFailures.get(service.id)||0)+1;
      healthFailures.set(service.id,failures);
      if(demo)demoHistory(index);
      recordMemory(service.id,current.MemoryCurrent);
      const prev=previous.get(service.id);
      if(prev&&(current.NRestarts!==prev.NRestarts||current.ActiveState!==prev.ActiveState||current.InvocationID!==prev.InvocationID))await event(service.id,'运行事件',{previous:prev.ActiveState,current,logs:demo?'模拟日志':await logs(service.unit).catch(()=>'日志读取失败')});
      if(failures===3)await event(service.id,'健康检查连续失败',{check,current});
      if(check.ok&&states.get(service.id).health?.ok===false)await event(service.id,'健康恢复',check);
      previous.set(service.id,current);
      const memoryMB=Number(current.MemoryCurrent)>0?Math.round(Number(current.MemoryCurrent)/1048576):null;
      states.set(service.id,{mode:demo?'demo':'systemd',service:service.id,label:service.label,unit:service.unit,healthUrl:service.health||null,available:true,updatedAt:new Date().toISOString(),process:current,health:check,healthFailures:failures,...startInfo(current),memoryMB,memoryTrend:trend(service.id)});
    }catch{
      states.set(service.id,{...states.get(service.id),available:false,error:'采集失败，请检查 systemd 和日志读取权限',updatedAt:new Date().toISOString()});
    }
  }
  await saveHistory();
}
await poll();
async function schedule(){await poll();setTimeout(schedule,10000).unref();}
setTimeout(schedule,10000).unref();
function authorized(req){if(demo)return true;const supplied=req.headers.authorization?.replace(/^Bearer /,'')||'';return Buffer.byteLength(supplied)===Buffer.byteLength(token)&&timingSafeEqual(Buffer.from(supplied),Buffer.from(token));}
function json(res,code,value){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));}
const server=http.createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname.startsWith('/api/')){if(!authorized(req))return json(res,401,{error:'请填写正确的访问令牌'});if(req.method!=='GET')return json(res,405,{error:'当前版本为只读监控'});
if(url.pathname==='/api/services')return json(res,200,services.map(({id,label,unit,port,note,health})=>({id,label,unit,port,note,health:health||null})));
const want=url.searchParams.get('service'),service=want?services.find(s=>s.id===want):services[0];
if(!service)return json(res,404,{error:'服务不存在'});
if(url.pathname==='/api/status')return json(res,200,states.get(service.id));
if(url.pathname==='/api/events')return json(res,200,events.filter(e=>e.service===service.id));
if(url.pathname==='/api/metrics')return json(res,200,{service:service.id,unit:'MB',series:history.get(service.id)||[],trend:trend(service.id)});
if(url.pathname==='/api/logs')return json(res,200,{text:demo?`${new Date().toISOString()} INFO [demo] ${service.label} 运行正常\n模拟数据，尚未连接服务器`:await logs(service.unit)});
return json(res,404,{error:'接口不存在'});}
const files={'/':'index.html','/app.js':'app.js','/style.css':'style.css'};const file=files[url.pathname];if(!file){res.writeHead(404);return res.end();}res.writeHead(200,{'Content-Type':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff'});res.end(await readFile(new URL(`./public/${file}`,import.meta.url)));}catch{json(res,500,{error:'读取失败，请检查服务器日志及权限'});}});
server.listen(Number(process.env.PORT||3100),'127.0.0.1',()=>console.log(`Monitor: http://127.0.0.1:${process.env.PORT||3100} (${demo?'demo':'systemd'}, ${services.length} services)`));
