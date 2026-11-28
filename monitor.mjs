import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec = promisify(execFile);
export const unit='finacial-management.service';
export const run=async (cmd,args)=> (await exec(cmd,args,{timeout:8000,maxBuffer:1024*1024})).stdout;
export function parseProperties(text){return Object.fromEntries(text.trim().split('\n').filter(x=>x.includes('=')).map(x=>{const i=x.indexOf('=');return [x.slice(0,i),x.slice(i+1)];}));}
export async function health(){try{await run('/usr/bin/curl',['--fail','--silent','--max-time','2','http://127.0.0.1:8081/actuator/health']);return {ok:true,checkedAt:new Date().toISOString()};}catch{return {ok:false,checkedAt:new Date().toISOString()};}}
export async function status(){return parseProperties(await run('/usr/bin/systemctl',['show',unit,'--property=ActiveState,SubState,MainPID,Result,ExecMainCode,ExecMainStatus,NRestarts,InvocationID,MemoryCurrent,ActiveEnterTimestamp,Restart,RestartUSec']));}
export async function logs(){return run('/usr/bin/journalctl',['-u',unit,'-n','200','--no-pager','-o','short-iso']);}
