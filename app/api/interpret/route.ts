/**
 * POST /api/interpret —— 命盘 AI 解读（流式）
 *
 * 请求：{ chart: ZiweiChart, messages: [{role:'user'|'assistant', content}] }
 * 响应：text/event-stream，帧格式 `data: {"delta":{"text":"字"}}`，结束 `data: [DONE]`
 *      （前端 InsightPanel / ChatPanel 按这个格式解析）
 *
 * 缺 Key 时回 503 + JSON 说明，不回「看起来像解读」的假内容。
 */
import { resolveAIConfig, MISSING_CONFIG_HINT } from '../../../lib/ai/config';
import { buildInterpretSystemPrompt } from '../../../lib/ai/prompt';
import { openChatStream, SSE_HEADERS, UpstreamError } from '../../../lib/ai/openai-stream';
import { clientIp, consumeRate, normalizeMessages, validateChart } from '../../../lib/ai/guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// 流式解读实测 20–55 秒；不显式声明会落到更短的上限，被截断时前端拿不到 [DONE]
export const maxDuration = 60;

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

export async function POST(req: Request): Promise<Response> {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return json(400, { error: 'bad_json', message: '请求体不是合法 JSON' });
  }

  const { chart: rawChart, messages: rawMessages } = (payload ?? {}) as Record<string, unknown>;

  const chart = validateChart(rawChart);
  if (typeof chart === 'string') return json(400, { error: 'bad_chart', message: chart });

  const messages = normalizeMessages(rawMessages);
  if (typeof messages === 'string') return json(400, { error: 'bad_messages', message: messages });

  const cfg = resolveAIConfig();
  if (!cfg) return json(503, { error: 'ai_not_configured', message: MISSING_CONFIG_HINT });

  const remaining = consumeRate(clientIp(req));
  if (remaining < 0) {
    return json(429, { error: 'rate_limited', message: '提问太频繁了，等一分钟再试。' });
  }

  try {
    const stream = await openChatStream(
      [{ role: 'system', content: buildInterpretSystemPrompt(chart) }, ...messages],
      cfg,
      req.signal,
    );
    return new Response(stream, {
      status: 200,
      headers: { ...SSE_HEADERS, 'X-RateLimit-Remaining': String(remaining) },
    });
  } catch (e) {
    if (e instanceof UpstreamError) {
      // 上游 401/403 多半是 key 无效或额度用完：统一回 502 + 可读原因，
      // 不把上游状态码透给前端（前端只区分 404=接口缺失，其他都走「失败重试」文案）
      return json(502, { error: 'upstream_error', message: e.message });
    }
    return json(500, { error: 'internal', message: '解读服务内部错误' });
  }
}
