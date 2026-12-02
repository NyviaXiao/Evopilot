import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import {mkdir} from 'node:fs/promises';
import { chromium } from '@playwright/test';

const port = 5177;
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--configLoader', 'runner', '--host', '127.0.0.1', '--port', String(port)], { stdio: 'ignore' });
let browser;

try {
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    try { ready = (await fetch(origin)).ok; } catch(error) { if(error.cause?.code!=='ECONNREFUSED')throw error; }
    if (ready) break;
    await delay(200);
  }
  assert(ready, 'Vite did not start');

  browser = await chromium.launch({ headless: true, channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  let childStatus = 'running';
  let childResult = { findings: ['可复现结果'] };
  let delegateBody;
  let resourceReads = 0;
  let memoryContent = '原始完整记忆内容'.repeat(300);
  let nativeContext=true;
  const launchIds=[];
  const pageErrors=[];
  const traceCursors=[];
  page.on('pageerror',error=>pageErrors.push(error.message));
  let releaseWait;
  let waitStarted;
  const waiting=new Promise(resolve=>{waitStarted=resolve;});
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname.replace(/^\/api/, '');
    if (path === '/status') return route.fulfill({ json: { agent: { ready: true, provider: 'Fixture', model: 'Local' } } });
    if (path === '/projects') return route.fulfill({ json: [{ id: 'p1', name: 'Fixture project' }] });
    if (path === '/projects/p1/sessions') return route.fulfill({ json: [{ id: 's1', projectId: 'p1', title: 'Fixture session', conversationId: 'native-1' }] });
    if (path === '/projects/p1/jobs' || path === '/projects/p1/artifacts' || path === '/projects/p1/datasets' || path === '/projects/p1/evidence' || path === '/projects/p1/skills') return route.fulfill({ json: [] });
    if (path === '/projects/p1/memory') return route.fulfill({ json: { content: '' } });
    if (path === '/sessions/s1') return route.fulfill({ json: { session: { id: 's1' }, messages: [] } });
    if (path === '/sessions/s1/traces') { traceCursors.push(url.searchParams.get('after')); return route.fulfill({json:Number(url.searchParams.get('after')??0)<2?[{id:2,type:'context.selected',createdAt:'2026-12-02T00:00:00Z',data:{selected:[],researchBudgetTokens:1000}}]:[]}); }
    if (path === '/sessions/s1/research') return route.fulfill({ json: { state: {}, authority: 'native_conversation' } });
    if (path === '/projects/p1/events') return route.abort();
    if (path === '/projects/p1/harness') return route.fulfill({ json: {
      approvals: [],
      profiles: [{ name: 'analysis', description: '检查数据并整理可复现分析', contextMode: 'selective', readOnly: false, maxTurns: 8 }],
      subagents: [
        { conversationId: 'child-1', profile: 'analysis', task: '检查 PCA 参数', contextMode: 'fork', mode: 'background', status: childStatus, contextRefs: ['dataset://d1'] },
        { conversationId: 'child-2', profile: 'analysis', task: '独立复核结果', contextMode: 'selective', mode: 'background', status: 'succeeded' },
      ],
      context: nativeContext?{ estimated: true, modelWindowTokens: 32000, messageTokens: 2000, toolTokens: 1000, baseTokens: 300, reserveTokens: 4000, researchBudgetTokens: 26700, selectedTokens: 640, capacityShortfallTokens: 0, selected: [{ id: 'dataset:d1', title: '基因型数据', layer: 'warm', resourceRef: 'dataset://d1', estimatedTokens: 300 }], omitted: [{ id: 'skill:unrelated', title: '无关技能', estimatedTokens: 500, reason: 'budget' }], omittedInPrompt: [] }:{state:{},budget:null,reason:"Native conversation has not started"}
    } });
    if (path === '/sessions/s1/subagents' && method === 'POST') { delegateBody = route.request().postDataJSON(); launchIds.push(delegateBody.requestId); if(launchIds.length===1)return route.fulfill({status:503,json:{error:'Fixture retry response'}}); return route.fulfill({ json: { conversationId: 'child-new', status: 'running' } }); }
    if (path === '/sessions/s1/subagents/child-1/actions' && method === 'POST') {
      const { action } = route.request().postDataJSON();
      if (action === 'wait') { waitStarted(); return new Promise(resolve => { releaseWait = () => { void route.fulfill({ json: { conversationId: 'child-1', status: childStatus } }).then(resolve); }; }); }
      if (action === 'cancel') { childStatus = 'cancelled'; releaseWait?.(); }
      if (action === 'collect') childStatus = 'succeeded';
      return route.fulfill({ json: { conversationId: 'child-1', status: childStatus } });
    }
    if (path === '/sessions/s1/subagents/child-2/actions' && method === 'POST') return route.fulfill({ json: { conversationId: 'child-2', profile: 'analysis', task: '独立复核结果', contextMode: 'selective', mode: 'background', status: 'succeeded', answer: '复核完成', result: childResult } });
    if (path === '/projects/p1/memory/items/analysis-notes' && method === 'GET') return route.fulfill({ json: { id: 'analysis-notes', scope: 'project', content: memoryContent, source: { origin: 'owner' } } });
    if (path === '/projects/p1/memory/search') return route.fulfill({ json: [{ id: 'analysis-notes', path: 'memory/project/analysis-notes.md', text: '匹配片段', startLine: 4, endLine: 4, scope: 'project', score: 0.5, mode: 'keyword', source: { origin: 'owner', observedAt: '2026-12-02T00:00:00.000Z' } }] });
    if (path === '/projects/p1/resources') {
      resourceReads++;
      if (url.searchParams.get('ref')?.startsWith('memory://')) return route.fulfill({ json: { ref: url.searchParams.get('ref'), offset: 0, eof: true, content: memoryContent } });
      const offset = Number(url.searchParams.get('offset') ?? 0);
      return route.fulfill({ json: { ref: url.searchParams.get('ref'), offset, ...(offset === 0 ? { nextOffset: 8 } : {}), eof: offset > 0, content: offset === 0 ? '第一段' : '第二段完整内容' } });
    }
    if (path === '/projects/p1/memory/items/analysis-notes' && method === 'PUT') { memoryContent = route.request().postDataJSON().content; return route.fulfill({ json: { saved: true } }); }
    if (path === '/projects/p1/memory/items/analysis-notes' && method === 'DELETE') { memoryContent = ''; return route.fulfill({ json: { deleted: true } }); }
    return route.fulfill({ json: {} });
  });

  await page.goto(origin);
  await page.getByLabel('访问令牌').fill('fixture-token');
  await page.getByRole('button', { name: /连接工作区/ }).click();
  await page.getByRole('button', { name: /能力与审批/ }).click();
  await page.getByLabel('子任务上下文').waitFor();
  await page.getByLabel('子任务目标').fill('检查 PCA 参数');
  await page.getByLabel('子任务上下文').selectOption('fork');
  await page.getByLabel('执行方式').selectOption('parallel');
  await page.getByText('选择带入的资源').click();
  await page.getByLabel('可带入的资源引用').fill('dataset://d1');
  await page.getByRole('button', { name: '启动子任务' }).click();
  await page.getByText('Fixture retry response').waitFor();
  await page.getByRole('button',{name:'启动子任务'}).click();
  await page.getByText('子任务已启动',{exact:true}).waitFor();
  assert.equal(launchIds.length,2);
  assert.equal(launchIds[0],launchIds[1]);
  assert.equal(typeof launchIds[0],'string');
  assert.equal(delegateBody.contextMode, 'fork');
  assert.equal(delegateBody.mode, 'parallel');
  assert.deepEqual(delegateBody.contextRefs, ['dataset://d1']);

  await page.getByRole('button', { name: '等待结果' }).click();
  await page.getByRole('button', { name: '等待中…' }).waitFor();
  await waiting;
  await page.getByRole('button', { name: '取消子任务' }).click();
  await page.getByText('已取消').waitFor();
  await page.getByRole('button', { name: '收取结果' }).click();
  await page.locator('.child-task').nth(1).locator('details > summary').click();
  await page.getByText('可复现结果').waitFor();

  await page.getByLabel('记忆检索词').fill('PCA');
  await page.getByRole('button', { name: '检索' }).click();
  await page.getByRole('button', { name: '编辑这条记忆' }).click();
  await page.getByLabel('记忆内容').waitFor();
  await page.waitForFunction(()=>document.querySelector('[aria-label="记忆内容"]').value.length>1600);
  assert.equal(await page.getByLabel('记忆内容').inputValue(),memoryContent);
  await page.getByLabel('记忆内容').fill('更新后的完整记忆内容');
  await page.getByRole('button', { name: '保存记忆' }).click();
  await page.getByRole('button', { name: '删除记忆' }).click();

  await page.getByText('按需读取资源').click();
  await page.getByLabel('资源引用', { exact: true }).fill('dataset://d1');
  await page.getByRole('button', { name: '读取资源' }).click();
  await page.getByRole('button', { name: '继续读取' }).click();
  assert.equal(resourceReads, 2);
  assert((await page.locator('.resource-content').textContent()).includes('第二段完整内容'));
  await page.getByText('上下文估算与最近请求').click();
  await page.getByText(/窗口估算/).waitFor();

  await mkdir('work/core-ui-screenshots',{recursive:true});
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(100);
    const size = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth }));
    assert(size.scrollWidth <= size.width, `page overflows horizontally at ${width}px: ${JSON.stringify(size)}`);
    await page.screenshot({path:`work/core-ui-screenshots/harness-${width}.png`,fullPage:true});
  }
  nativeContext=false;
  await page.getByRole('button',{name:'刷新',exact:true}).click();
  await page.getByText('发送一条研究消息后可查看上下文估算').waitFor();
  assert.equal(pageErrors.length,0,JSON.stringify(pageErrors));
  assert.ok(traceCursors.includes('2'),'trace polling uses the last actual event cursor');
  console.log('PASS core Harness UI interactions, HTTP payloads, wait/cancel, collect, memory curation, resource paging, and 1280/390/320px layouts');
} finally {
  await browser?.close();
  server.kill();
}
