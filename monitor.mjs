import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {readFile} from 'node:fs/promises';
const exec = promisify(execFile);
export const run=async (cmd,args)=> (await exec(cmd,args,{timeout:8000,maxBuffer:1024*1024})).stdout;
export const DEFAULT_SERVICES=[{id:'financial-management',label:'财务管理服务',unit:'finacial-management.service',port:8081,health:'http://127.0.0.1:8081/actuator/health',note:'Java 17'}];
export function parseProperties(text){return Object.fromEntries(text.trim().split('\n').filter(x=>x.includes('=')).map(x=>{const i=x.indexOf('=');return [x.slice(0,i),x.slice(i+1)];}));}
const ID=/^[a-z0-9][a-z0-9-]{0,31}$/;
const UNIT=/^[A-Za-z0-9:_.@\\-]+\.service$/;
const HEALTH=/^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?\/[A-Za-z0-9._~\-/%?=&]*$/;
export function normalizeServices(input){
  if(!Array.isArray(input)||!input.length)throw Error('services.json 必须是非空数组');
  const seen=new Set();
  return input.map((item,index)=>{
    const id=String(item?.id??''),unit=String(item?.unit??'');
    if(!ID.test(id))throw Error(`services.json 第 ${index+1} 项 id 非法：${id}`);
    if(seen.has(id))throw Error(`services.json 存在重复 id：${id}`);
    seen.add(id);
    if(!UNIT.test(unit))throw Error(`services.json 第 ${index+1} 项 unit 非法：${unit}`);
    const health=item?.health?String(item.health):'';
    if(health&&!HEALTH.test(health))throw Error(`services.json 第 ${index+1} 项 health 必须是本机回环地址`);
    const port=item?.port?Number(item.port):null;
    if(port!==null&&!(Number.isInteger(port)&&port>0&&port<65536))throw Error(`services.json 第 ${index+1} 项 port 非法`);
    return {id,label:String(item?.label||unit),unit,port,health,note:String(item?.note||'')};
  });
}
export async function loadServices(file){
  try{return normalizeServices(JSON.parse(await readFile(file,'utf8')));}
  catch(e){if(e.code==='ENOENT')return DEFAULT_SERVICES;throw e;}
}
export async function health(url){
  if(!url)return {ok:false,checkedAt:new Date().toISOString(),latencyMs:null,reason:'未配置健康地址'};
  try{const out=String(await run('/usr/bin/curl',['--fail','--silent','--max-time','2','-o','/dev/null','-w','%{time_total}',url])).trim();const seconds=Number(out);return {ok:true,checkedAt:new Date().toISOString(),latencyMs:Number.isFinite(seconds)?Math.round(seconds*1000):null};}
  catch{return {ok:false,checkedAt:new Date().toISOString(),latencyMs:null};}
}
export async function status(unit){return parseProperties(await run('/usr/bin/systemctl',['show',unit,'--timestamp=unix','--property=ActiveState,SubState,MainPID,Result,ExecMainCode,ExecMainStatus,NRestarts,InvocationID,MemoryCurrent,ActiveEnterTimestamp,ExecMainStartTimestamp,Restart,RestartUSec']));}
export async function logs(unit){return run('/usr/bin/journalctl',['-u',unit,'-n','200','--no-pager','-o','short-iso']);}
// 按整分钟分桶：同一分钟内只更新数值、保留桶的时间戳，跨分钟才新增点。
// 以前直接刷新 last[0] 会把窗口一直往后推，导致永远攒不出第二个点。
export function pushMemoryPoint(points,now,mb,max=1440){
  const bucket=Math.floor(now/60000)*60000;
  const last=points[points.length-1];
  if(last&&last[0]>=bucket){last[0]=bucket;last[1]=mb;}
  else{points.push([bucket,mb]);while(points.length>max)points.shift();}
  return points;
}
