import http from 'node:http';
import {readFile,mkdir,rename} from 'node:fs/promises';
import {resolve} from 'node:path';
import {timingSafeEqual} from 'node:crypto';
import {unit,status,health,logs} from './monitor.mjs';
const demo=process.env.MONITOR_MODE!=='systemd';
const token=process.env.MONITOR_TOKEN;
if(!demo && (!token||token.length<24)) throw Error('MONITOR_TOKEN must contain at least 24 characters');
const data=resolve(process.env.DATA_DIR||'data'); await mkdir(data,{recursive:true});
let snapshot={mode:demo?'demo':'systemd',unit,available:false}, previous=null, healthFailures=0;
let events=[];try{events=JSON.parse(await readFile(`${data}/events.json`,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
async function event(type,detail){events.unshift({time:new Date().toISOString(),type,detail});events=events.slice(0,500);const {writeFile}=await import('node:fs/promises');await writeFile(`${data}/events.tmp`,JSON.stringify(events));await rename(`${data}/events.tmp`,`${data}/events.json`);}
async function poll(){try{const current=demo?{ActiveState:'active',SubState:'running',MainPID:'12580',MemoryCurrent:'536870912',NRestarts:'0',Result:'success',Restart:'on-failure',RestartUSec:'5s',InvocationID:'demo'}:await status();const check=demo?{ok:true,checkedAt:new Date().toISOString()}:await health();healthFailures=check.ok?0:healthFailures+1;
if(previous&&(current.NRestarts!==previous.NRestarts||current.ActiveState!==previous.ActiveState||current.InvocationID!==previous.InvocationID))await event('运行事件',{previous:previous.ActiveState,current,logs:demo?'模拟日志':await logs().catch(()=>'日志读取失败')});
if(healthFailures===3)await event('健康检查连续失败',{check,current});if(check.ok&&snapshot.health?.ok===false)await event('健康恢复',check);
previous=current;snapshot={mode:demo?'demo':'systemd',unit,available:true,updatedAt:new Date().toISOString(),process:current,health:check,healthFailures};
}catch(e){snapshot={...snapshot,available:false,error:'采集失败，请检查 systemd 和日志读取权限',updatedAt:new Date().toISOString()};}}
await poll();
async function schedule(){await poll();setTimeout(schedule,10000).unref();}
setTimeout(schedule,10000).unref();
function authorized(req){if(demo)return true;const supplied=req.headers.authorization?.replace(/^Bearer /,'')||'';return Buffer.byteLength(supplied)===Buffer.byteLength(token)&&timingSafeEqual(Buffer.from(supplied),Buffer.from(token));}
function json(res,code,value){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));}
const server=http.createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');if(url.pathname.startsWith('/api/')){if(!authorized(req))return json(res,401,{error:'请填写正确的访问令牌'});if(req.method!=='GET')return json(res,405,{error:'当前版本为只读监控'});
if(url.pathname==='/api/status')return json(res,200,snapshot);
if(url.pathname==='/api/events')return json(res,200,events);
if(url.pathname==='/api/logs')return json(res,200,{text:demo?`${new Date().toISOString()} INFO [demo] 财务管理服务运行正常\n模拟数据，尚未连接服务器`:await logs()});
return json(res,404,{error:'接口不存在'});}
const files={'/':'index.html','/app.js':'app.js','/style.css':'style.css'};const file=files[url.pathname];if(!file){res.writeHead(404);return res.end();}res.writeHead(200,{'Content-Type':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'self'; style-src 'self'; script-src 'self'; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff'});res.end(await readFile(new URL(`./public/${file}`,import.meta.url)));}catch{json(res,500,{error:'读取失败，请检查服务器日志及权限'});}});
server.listen(Number(process.env.PORT||3100),'127.0.0.1',()=>console.log(`Monitor: http://127.0.0.1:${process.env.PORT||3100} (${demo?'demo':'systemd'})`));
