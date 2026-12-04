import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Linux preparation scripts never install software or terminate a process', async () => {
  for (const file of ['scripts/linux-check.sh', 'scripts/linux-start.sh']) {
    const source = await readFile(file, 'utf8');
    assert.ok(!source.includes('\r'), `${file} must use LF for Bash`);
    assert.doesNotMatch(source, /^\s*(?:sudo|kill|killall|pkill|apt|apt-get|yum|dnf|pip|conda|npm\s+(?:install|ci))\b/m);
    assert.match(source, /uname -s/);
    assert.match(source, /id -u/);
    assert.match(source, /process\.versions\.node/);
  }
});

test('production launcher uses the loopback server and reserves a private PID record', async () => {
  const launcher = await readFile('scripts/linux-start.sh', 'utf8');
  const server = await readFile('server/main.ts', 'utf8');
  assert.match(server, /app\.listen\(\{ host: '127\.0\.0\.1', port \}\)/);
  assert.match(launcher, /umask 077/);
  assert.match(launcher, /stat -c %a \.env/);
  assert.match(launcher, /noclobber/);
  assert.match(launcher, /nohup node --env-file=\.env --experimental-transform-types server\/main\.ts <\/dev\/null/);
});
