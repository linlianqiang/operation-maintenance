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
async function event(service,type,detail){events.unshift({time:new Date().toISOString(),service,type,detail});events=events.slice(0,500);await writeFile(`${data}/events.tmp`,JSON.stringify(events));await rename(`${data}/events.tmp`,`${data}/events.json`);}
const demoProcess=index=>({ActiveState:'active',SubState:'running',MainPID:String(12580+index*8),MemoryCurrent:String(536870912-index*157286400),NRestarts:'0',Result:'success',Restart:'on-failure',RestartUSec:'5s',InvocationID:`demo-${index}`});
async function poll(){
  for(const [index,service] of services.entries()){
    try{
      const current=demo?demoProcess(index):await status(service.unit);
      const check=demo?{ok:true,checkedAt:new Date().toISOString()}:await health(service.health);
      const failures=check.ok?0:(healthFailures.get(service.id)||0)+1;
      healthFailures.set(service.id,failures);
      const prev=previous.get(service.id);
      if(prev&&(current.NRestarts!==prev.NRestarts||current.ActiveState!==prev.ActiveState||current.InvocationID!==prev.InvocationID))await event(service.id,'运行事件',{previous:prev.ActiveState,current,logs:demo?'模拟日志':await logs(service.unit).catch(()=>'日志读取失败')});
      if(failures===3)await event(service.id,'健康检查连续失败',{check,current});
      if(check.ok&&states.get(service.id).health?.ok===false)await event(service.id,'健康恢复',check);
      previous.set(service.id,current);
      states.set(service.id,{mode:demo?'demo':'systemd',service:service.id,label:service.label,unit:service.unit,healthUrl:service.health||null,available:true,updatedAt:new Date().toISOString(),process:current,health:check,healthFailures:failures});
    }catch{
      states.set(service.id,{...states.get(service.id),available:false,error:'采集失败，请检查 systemd 和日志读取权限',updatedAt:new Date().toISOString()});
    }
  }
}
await poll();
async function schedule(){await poll();setTimeout(schedule,10000).unref();}
setTimeout(schedule,10000).unref();
function authorized(req){if(demo)return true;const supplied=req.headers.authorization?.replace(/^Bearer /,'')||'';return Buffer.byteLength(supplied)===Buffer.byteLength(token)&&timingSafeEqual(Buffer.from(supplied),Buffer.from(token));}
function json(res,code,value){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));}
const server=http.createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname.startsWith('/api/')){if(!authorized(req))return json(res,401,{error:'请填写正确的访问令牌'});if(req.method!=='GET')return json(res,405,{error:'当前版本为只读监控'});
if(url.pathname==='/api/services')return json(res,200,services.map(({id,label,unit,port,note})=>({id,label,unit,port,note})));
const want=url.searchParams.get('service'),service=want?services.find(s=>s.id===want):services[0];
if(!service)return json(res,404,{error:'服务不存在'});
if(url.pathname==='/api/status')return json(res,200,states.get(service.id));
if(url.pathname==='/api/events')return json(res,200,events.filter(e=>e.service===service.id));
if(url.pathname==='/api/logs')return json(res,200,{text:demo?`${new Date().toISOString()} INFO [demo] ${service.label} 运行正常\n模拟数据，尚未连接服务器`:await logs(service.unit)});
return json(res,404,{error:'接口不存在'});}
const files={'/':'index.html','/app.js':'app.js','/style.css':'style.css'};const file=files[url.pathname];if(!file){res.writeHead(404);return res.end();}res.writeHead(200,{'Content-Type':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html; charset=utf-8','Cache-Control':'no-store','Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff'});res.end(await readFile(new URL(`./public/${file}`,import.meta.url)));}catch{json(res,500,{error:'读取失败，请检查服务器日志及权限'});}});
server.listen(Number(process.env.PORT||3100),'127.0.0.1',()=>console.log(`Monitor: http://127.0.0.1:${process.env.PORT||3100} (${demo?'demo':'systemd'}, ${services.length} services)`));
