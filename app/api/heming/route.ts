/**
 * POST /api/heming —— 双盘合盘分析（流式）
 *
 * 请求：{ chartA: ZiweiChart, chartB: ZiweiChart, question?: string }
 * 响应：与 /api/interpret 相同的 SSE 帧格式
 */
import { resolveAIConfig, MISSING_CONFIG_HINT } from '../../../lib/ai/config';
import { buildHemingSystemPrompt } from '../../../lib/ai/prompt';
import { openChatStream, SSE_HEADERS, UpstreamError } from '../../../lib/ai/openai-stream';
import { clientIp, consumeRate, validateChart } from '../../../lib/ai/guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// 流式解读实测 20–55 秒；不显式声明会落到更短的上限，被截断时前端拿不到 [DONE]
export const maxDuration = 60;

const DEFAULT_QUESTION =
  '请分析这两张盘的合盘关系：彼此的性格互补与冲突、相处中最容易出问题的地方，以及具体可行的相处建议。';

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

  const { chartA, chartB, question } = (payload ?? {}) as Record<string, unknown>;

  const a = validateChart(chartA);
  if (typeof a === 'string') return json(400, { error: 'bad_chart_a', message: `甲盘：${a}` });
  const b = validateChart(chartB);
  if (typeof b === 'string') return json(400, { error: 'bad_chart_b', message: `乙盘：${b}` });

  const q = typeof question === 'string' && question.trim() ? question.trim().slice(0, 2000) : DEFAULT_QUESTION;

  const cfg = resolveAIConfig();
  if (!cfg) return json(503, { error: 'ai_not_configured', message: MISSING_CONFIG_HINT });

  const remaining = consumeRate(clientIp(req));
  if (remaining < 0) {
    return json(429, { error: 'rate_limited', message: '提问太频繁了，等一分钟再试。' });
  }

  try {
    const stream = await openChatStream(
      [
        { role: 'system', content: buildHemingSystemPrompt(a, b) },
        { role: 'user', content: q },
      ],
      cfg,
      req.signal,
    );
    return new Response(stream, {
      status: 200,
      headers: { ...SSE_HEADERS, 'X-RateLimit-Remaining': String(remaining) },
    });
  } catch (e) {
    if (e instanceof UpstreamError) return json(502, { error: 'upstream_error', message: e.message });
    return json(500, { error: 'internal', message: '合盘服务内部错误' });
  }
}
