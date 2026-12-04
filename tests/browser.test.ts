import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createServer as createPortProbe } from 'node:net';
import { chromium } from '@playwright/test';
import react from '@vitejs/plugin-react';
import type { Artifact, AgentEvent, Dataset, Evidence, ExecutionSpec, Job, Project, Session } from '../contracts/index.ts';
import { createApp, type AppDependencies } from '../server/app.ts';
import { createServer as createViteServer } from 'vite';

const token = 'browser-test-token';
const browserOptions = await findBrowser();

test('browser connects, creates a study, streams a real API event, and displays project data', { skip: !browserOptions && 'No installed Chromium, Edge, or Chrome browser was found.' }, async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'evopilot-browser-'));
  await mkdir(path.join(workspace, 'data'));
  await writeFile(path.join(workspace, 'data', 'cohort.vcf'), '##fileformat=VCFv4.2\n#CHROM\tPOS\tID\tREF\tALT\tQUAL\tFILTER\tINFO\tFORMAT\tS1\n');
  let finishAnswer!: () => void;
  const answerGate = new Promise<void>(resolve => { finishAnswer = resolve; });
  const dependencies = createBrowserDependencies(workspace, answerGate);
  const api = createApp(dependencies);
  let vite: Awaited<ReturnType<typeof createViteServer>> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    await api.listen({ host: '127.0.0.1', port: 0 });
    const address = api.server.address();
    assert.ok(address && typeof address !== 'string');
    const vitePort = await nextPort();
    vite = await createViteServer({
      configFile: false,
      root: process.cwd(),
      plugins: [react()],
      logLevel: 'silent',
      server: {
        host: '127.0.0.1', port: vitePort, strictPort: true,
        proxy: { '/api': { target: `http://127.0.0.1:${address.port}`, changeOrigin: false } }
      }
    });
    await vite.listen();
    browser = await chromium.launch(browserOptions!);
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    await page.goto(`http://127.0.0.1:${vitePort}/`);
    await page.getByLabel('访问令牌').fill(token);
    await page.getByRole('button', { name: '连接工作区' }).click();

    await page.getByText('暂无项目', { exact: true }).waitFor();
    await page.locator('input[aria-label="新项目名称"]').fill('Population cohort');
    await page.getByRole('button', { name: '创建项目' }).click();
    await page.getByRole('button', { name: /Population cohort/ }).waitFor();
    await page.getByRole('button', { name: '新建会话', exact: true }).first().click();
    await page.getByLabel('研究问题', { exact: true }).fill('Inspect cohort and run PCA');
    await page.getByLabel('研究问题', { exact: true }).press('Enter');
    await page.getByText('PCA running.', { exact: true }).waitFor();
    finishAnswer();
    await page.getByText('PCA completed.', { exact: true }).waitFor();
    for (let index = 0; index < 300; index++) dependencies.registry.appendEvent('project-browser', 'session-browser', 'fixture.trace.event', { index });

    await page.getByRole('button', { name: '开发者模式' }).click();
    await page.getByRole('button', { name: /事件轨迹/ }).click();
    await page.getByText('300 条已记录事件', { exact: true }).waitFor();
    const tracePanel = page.getByRole('region', { name: '统一调用轨迹' });
    await tracePanel.getByText(/30 tokens/).waitFor();
    const refreshed = page.waitForResponse(response => response.url().endsWith('/unified-trace') && response.ok(), { timeout: 3000 });
    dependencies.registry.appendEvent('project-browser', 'session-browser', 'fixture.trace.finished', {});
    await refreshed;
    await tracePanel.getByRole('button', { name: '时间轴', exact: true }).click();
    for (const format of ['JSON', 'CSV']) {
      const downloaded = page.waitForEvent('download');
      await tracePanel.getByRole('button', { name: `导出 ${format}` }).click();
      const download = await downloaded;
      assert.equal(download.suggestedFilename(), `trace.${format.toLowerCase()}`);
      await download.saveAs(path.join(workspace, download.suggestedFilename()));
    }
    await page.getByText('原始事件与技能', { exact: true }).click();
    await page.locator('.trace-event-head strong').filter({ hasText: 'fixture.trace.finished' }).first().waitFor();
    await page.getByRole('button', { name: /数据集/ }).click();
    await page.getByPlaceholder('data/cohort.vcf').fill('data/cohort.vcf');
    await page.getByRole('button', { name: '登记并检查' }).click();
    await page.getByText('cohort.vcf', { exact: true }).waitFor();

    const screenshot = path.join(workspace, 'workspace.png');
    await page.screenshot({ path: screenshot, fullPage: true });
    assert.ok((await stat(screenshot)).size > 0);
    await mkdir(path.resolve('work/final-ui'), { recursive: true });
    await page.getByRole('button', { name: /事件轨迹/ }).click();
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 960 });
      const size = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth }));
      assert.ok(size.scrollWidth <= size.width, `trace page overflows at ${width}px: ${JSON.stringify(size)}`);
      await page.screenshot({ path: path.resolve(`work/final-ui/trace-${width}.png`), fullPage: true });
    }
    await page.close();
  } finally {
    finishAnswer();
    await browser?.close();
    await vite?.close();
    await api.close();
    await rm(workspace, { recursive: true, force: true });
  }
});

async function findBrowser() {
  try {
    await stat(chromium.executablePath());
    return { headless: true };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  const candidates = [
    path.join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.LOCALAPPDATA ?? '', 'Google', 'Chrome', 'Application', 'chrome.exe')
  ];
  for (const executablePath of candidates) {
    try {
      await stat(executablePath);
      return { headless: true, executablePath };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return null;
}

async function nextPort() {
  const probe = createPortProbe();
  await new Promise<void>((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => resolve());
  });
  const address = probe.address();
  assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  return address.port;
}

function createBrowserDependencies(workspace: string, answerGate: Promise<void>): AppDependencies {
  const projects: Project[] = [];
  const sessions: Session[] = [];
  const datasets: Dataset[] = [];
  const artifacts: Artifact[] = [];
  const evidence: Evidence[] = [];
  const events: AgentEvent[] = [];
  const job: Job = {
    id: 'job-browser', projectId: 'project-browser', status: 'succeeded',
    spec: { projectId: 'project-browser', command: 'python', args: ['pca.py'], cpus: 1, idempotencyKey: 'browser' },
    createdAt: new Date(0).toISOString(), finishedAt: new Date(0).toISOString(), exitCode: 0, logPath: 'run.log', receiptPath: 'receipt.json'
  };
  const registry = {
    listProjects: () => projects,
    createProject(name: string) {
      const project = { id: 'project-browser', name, workspace, createdAt: new Date().toISOString() };
      projects.push(project);
      return project;
    },
    getProject(id: string) { const project = projects.find(item => item.id === id); if (!project) throw new Error('Project not found.'); return project; },
    listSessions: (projectId: string) => sessions.filter(item => item.projectId === projectId),
    createSession(projectId: string, title: string, conversationId?: string) {
      const session = { id: 'session-browser', projectId, title, conversationId, createdAt: new Date().toISOString() };
      sessions.push(session);
      return session;
    },
    getSession(id: string) { const session = sessions.find(item => item.id === id); if (!session) throw new Error('Session not found.'); return session; },
    setSessionConversationId(sessionId: string, conversationId: string) { registry.getSession(sessionId).conversationId = conversationId; },
    listDatasets: (projectId: string) => datasets.filter(item => item.projectId === projectId),
    listArtifacts: (projectId: string) => artifacts.filter(item => item.projectId === projectId),
    getArtifact(id: string) { const artifact = artifacts.find(item => item.id === id); if (!artifact) throw new Error('Artifact not found.'); return artifact; },
    listEvidence: (projectId: string) => evidence.filter(item => item.projectId === projectId),
    appendEvent(projectId: string, sessionId: string | undefined, type: string, data: unknown) {
      const event = { id: events.length + 1, projectId, sessionId, type, data, createdAt: new Date().toISOString() };
      events.push(event);
      return event;
    },
    listEvents: (projectId: string, afterId = 0) => events.filter(event => event.projectId === projectId && event.id > afterId),
    getResearchState: () => ({}),
    setResearchState: () => undefined
  };
  const services = {
    workspace: () => workspace,
    inspectDataset: async (projectId: string, filePath: string) => {
      const existing = datasets.find(item => item.projectId === projectId && item.path === filePath);
      if (existing) return existing;
      const dataset: Dataset = { id: 'dataset-browser', projectId, path: filePath, name: path.basename(filePath), version: 'size:48', metadata: { samples: ['S1'] } };
      datasets.push(dataset);
      return dataset;
    },
    inspectEnvironment: async () => ({ node: process.version }),
    submitJob: async (spec: ExecutionSpec) => ({ ...job, spec }),
    getJob: () => job,
    getJobLogs: async () => 'PCA completed.',
    cancelJob: async () => ({ ...job, status: 'cancelled' as const }),
    listArtifacts: (projectId: string) => artifacts.filter(item => item.projectId === projectId),
    inspectArtifact: async (id: string) => registry.getArtifact(id),
    validateResult: async (_projectId: string, filePath: string) => ({ path: filePath, valid: true }),
    searchPapers: async (_projectId: string, query: string) => [{ title: query }],
    readPaper: async (_projectId: string, id: string) => ({ id }),
    emit(projectId: string, sessionId: string | undefined, type: string, data: unknown) { registry.appendEvent(projectId, sessionId, type, data); },
    listJobs: () => [job]
  };
  const agent = {
    status: async () => ({ ready: true, provider: 'Browser fixture', model: 'API integration' }),
    openSession: async () => 'conversation-browser',
    async runAgent({ projectId, sessionId, prompt, onEvent }: { projectId: string; sessionId: string; prompt: string; onEvent?(event: { type: string; data: unknown }): void }) {
      services.emit(projectId, sessionId, 'agent.update', { stage: 'analysis', prompt });
      onEvent?.({ type: 'agent.update', data: { stage: 'analysis' } });
      onEvent?.({ type: 'agent.partial', data: { content: 'PCA running.' } });
      await answerGate;
      const data = { role: 'assistant', content: 'PCA completed.' };
      services.emit(projectId, sessionId, 'chat.message', data);
      onEvent?.({ type: 'chat.message', data });
      return { requestId: 'request-browser', answer: 'PCA completed.' };
    },
    contextControl: async () => undefined,
    listSkills: async () => [],
    readSkill: async (_projectId: string, name: string) => ({ path: name, content: '' }),
    readMemory: async () => '',
    saveMemory: async () => undefined
  };
  return { apiToken: token, registry, services, agent, trace: {
    jobs: () => [], approvals: () => [],
    trace: async () => ({ version: 1, conversationId: 'conversation-browser', runs: [], links: [], spans: [
      { id: 'entry:fixture', kind: 'model', name: 'Fixture model', status: 'succeeded', conversationId: 'conversation-browser', startedAt: 1, durationMs: 25, usage: { input: 20, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 30, cost: null, costSource: 'unknown' } },
    ], summary: { modelCalls: 1, toolCalls: 0, unattributedModelUsage: null, usage: { input: 20, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 30, cost: null, costSource: 'unknown' } } }),
  } };
}
