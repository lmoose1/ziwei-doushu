/**
 * /api/interpret、/api/heming 的端到端回归（不联网）。
 *
 * 起一个假的 OpenAI 兼容服务，验证：
 *   1. 命盘被压进 system 提示（十二宫都在）；
 *   2. 上游 SSE 被翻译成前端约定的 {"delta":{"text"}} 帧，并以 [DONE] 收尾；
 *   3. 缺 Key 回 503、坏请求回 400，而不是回一张假解读；
 *   4. 合盘接口把两张盘都放进提示。
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { generateChart } from '../../lib/ziwei/algorithm';

let lastBody: { model?: string; messages?: { role: string; content: string }[]; reasoning_effort?: string } = {};
/** 置 true 后假服务只发 reasoning 不发 content，用来验证「空正文兜底」 */
let reasoningOnly = false;

const server = createServer((req, res) => {
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', () => {
    try { lastBody = JSON.parse(raw); } catch { lastBody = {}; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    if (reasoningOnly) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning: '想了很久…' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    for (const piece of ['【结论】', '命宫在午，', '天魁坐命。']) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
    }
    res.write('data: [DONE]\n\n');
    res.end();
  });
});

async function main() {
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as AddressInfo;

  process.env.AI_BASE_URL = `http://127.0.0.1:${port}/v1`;
  process.env.AI_API_KEY = 'test-key';
  process.env.AI_MODEL = 'mock-model';
  delete process.env.AI_PROVIDER;

  const { POST: interpret } = await import('../../app/api/interpret/route');
  const { POST: heming } = await import('../../app/api/heming/route');

  const chart = generateChart({ year: 1991, month: 5, day: 21, hour: 11, gender: 'male' });

  // ── 1) 正常解读：流格式 + 提示内容 ────────────────────────────
  let res = await interpret(new Request('http://localhost/api/interpret', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chart, messages: [{ role: 'user', content: '看命格' }] }),
  }));
  assert.equal(res.status, 200, `期望 200，实际 ${res.status}`);
  assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);

  const text = await res.text();
  assert.match(text, /"delta":\{"text":"【结论】"\}|"text":"【结论】"/, '首帧应是结论标题');
  assert.match(text, /天魁坐命。/, '正文应完整到达');
  assert.ok(text.trimEnd().endsWith('data: [DONE]'), '流必须以 [DONE] 收尾');

  assert.equal(lastBody.model, 'mock-model', '应使用配置里的模型名');
  assert.equal(lastBody.messages?.[0].role, 'system');
  const sys = lastBody.messages?.[0].content ?? '';
  assert.match(sys, /倪海厦/, '提示应声明倪师体系口径');
  for (const kw of ['【十二宫】', '命宫在午', '金四局', '天魁']) {
    assert.ok(sys.includes(kw), `system 提示缺 ${kw}`);
  }
  assert.equal(lastBody.messages?.length, 2, 'system + 1 条用户消息');

  // 推理型模型的思考开关必须真的传出去
  process.env.AI_REASONING_EFFORT = 'none';
  await interpret(new Request('http://localhost/api/interpret', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chart, messages: [{ role: 'user', content: '看命格' }] }),
  }));
  assert.equal(lastBody.reasoning_effort, 'none', 'AI_REASONING_EFFORT 应透传到请求体');
  delete process.env.AI_REASONING_EFFORT;
  await interpret(new Request('http://localhost/api/interpret', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chart, messages: [{ role: 'user', content: '看命格' }] }),
  }));
  assert.equal(lastBody.reasoning_effort, undefined, '未配置时不应带该字段');

  // ── 2) 坏命盘 ───────────────────────────────────────────────
  res = await interpret(new Request('http://localhost/api/interpret', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chart: { palaces: [] }, messages: [{ role: 'user', content: 'x' }] }),
  }));
  assert.equal(res.status, 400);

  // ── 3) 缺 Key → 503，且不回假内容 ────────────────────────────
  const savedKey = process.env.AI_API_KEY;
  delete process.env.AI_API_KEY;
  res = await interpret(new Request('http://localhost/api/interpret', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chart, messages: [{ role: 'user', content: '看命格' }] }),
  }));
  assert.equal(res.status, 503);
  const err = await res.json() as { error: string };
  assert.equal(err.error, 'ai_not_configured');
  process.env.AI_API_KEY = savedKey;

  // ── 3.5) 只吐思考不吐正文 → 必须有兜底提示，不能空白 ──────────
  reasoningOnly = true;
  res = await interpret(new Request('http://localhost/api/interpret', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chart, messages: [{ role: 'user', content: '看命格' }] }),
  }));
  assert.equal(res.status, 200);
  const emptyText = await res.text();
  assert.match(emptyText, /只返回了推理过程/, '空正文时必须给兜底提示');
  assert.ok(emptyText.trimEnd().endsWith('data: [DONE]'));
  reasoningOnly = false;

  // ── 4) 合盘：两盘都进提示 ───────────────────────────────────
  const chartB = generateChart({ year: 1993, month: 8, day: 3, hour: 2, gender: 'female' });
  res = await heming(new Request('http://localhost/api/heming', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chartA: chart, chartB }),
  }));
  assert.equal(res.status, 200);
  const hemingSys = lastBody.messages?.[0].content ?? '';
  assert.ok(hemingSys.includes('甲盘（提问者）') && hemingSys.includes('乙盘（对方）'), '合盘提示应含两盘');
  assert.equal(lastBody.messages?.length, 2, '合盘是 system + 1 条问题');

  console.log('✓ AI 解读/合盘接口：流格式、提示内容、缺 Key 与坏请求处理均符合约定');
}

main()
  .catch(e => { console.error(e); process.exitCode = 1; })
  .finally(() => server.close());
