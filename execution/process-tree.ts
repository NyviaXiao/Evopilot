import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

export function killProcessTree(pid: number, force = false) {
  if (process.platform === 'win32') {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    process.kill(-pid, force ? 'SIGKILL' : 'SIGTERM');
  }
}

export function processIdentity(pid:number) {
 if(process.platform==='linux') {
  let stat:string;
  try { stat=readFileSync(`/proc/${pid}/stat`,'utf8'); }
  catch(error) {
   if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;
   throw error;
  }
  const closingParen=stat.lastIndexOf(')');
  const fields=stat.slice(closingParen+2).split(' ');
  return `linux:${fields[19]}`;
 }
 if(process.platform==='win32') {
  const ticks=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',`try { $process=[System.Diagnostics.Process]::GetProcessById(${pid}); [Console]::Out.Write($process.StartTime.ToUniversalTime().Ticks) } catch [ArgumentException] { exit 0 }`],{encoding:'utf8',timeout:3_000,windowsHide:true}).trim();
  if(!ticks)return undefined;
  if(!/^\d+$/.test(ticks))throw new Error(`Could not read the process creation time for PID ${pid}`);
  return `windows:${ticks}`;
 }
 return undefined;
}
