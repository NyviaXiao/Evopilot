import { execFileSync } from 'node:child_process';

export function killProcessTree(pid: number, force = false) {
  if (process.platform === 'win32') {
    execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    process.kill(-pid, force ? 'SIGKILL' : 'SIGTERM');
  }
}
