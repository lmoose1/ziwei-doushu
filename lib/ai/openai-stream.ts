/**
 * 把上游 OpenAI 协议流翻译成前端约定的 SSE 帧。
 *
 * 上游发的是 `data: {"choices":[{"delta":{"content":"字"}}]}`；
 * 本站前端（InsightPanel / ChatPanel / heming 页）读的是 `data: {"delta":{"text":"字"}}`，
 * 结尾 `data: [DONE]`。这一层只做翻译，不改内容。
 */
import type { AIConfig } from './config';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export class UpstreamError extends Error {
  constructor(public status: number, message: string) {
    super(message);
    this.name = 'UpstreamError';
  }
}

const encoder = new TextEncoder();

function frame(text: string): Uint8Array {
  return encoder.encode(`data: ${JSON.stringify({ delta: { text } })}\n\n`);
}

/**
 * 发起上游请求并按本站格式回吐。
 * @throws UpstreamError 上游非 2xx 或网络错误
 */
export async function openChatStream(
  messages: ChatMessage[],
  cfg: AIConfig,
  signal?: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        stream: true,
        temperature: cfg.temperature,
        max_tokens: cfg.maxTokens,
        // 只有显式配置时才带：部分供应商不认识这个字段
        ...(cfg.reasoningEffort ? { reasoning_effort: cfg.reasoningEffort } : {}),
      }),
      signal,
    });
  } catch (e) {
    throw new UpstreamError(502, `连接模型服务失败：${e instanceof Error ? e.message : '未知错误'}`);
  }

  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => '');
    throw new UpstreamError(res.status || 502, `模型服务返回 ${res.status}${detail ? `：${detail.slice(0, 300)}` : ''}`);
  }

  const upstream = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  // 统计已发出的正文字数：推理型模型可能把 token 预算全花在 reasoning 上，
  // 正文一个字都没出——这时要给前端一句可读提示，不能留一个空气泡。
  let emitted = 0;

  return new ReadableStream<Uint8Array>({
    async start(controller) {
      /** 收尾：正文一个字都没出时补一句提示，避免前端出现空气泡 */
      const finish = () => {
        if (emitted === 0) {
          controller.enqueue(frame('（模型这次只返回了推理过程、没有正文，可能是 token 上限不够。请重试，或把 AI_MAX_TOKENS 调大。）'));
        }
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      };
      try {
        while (true) {
          const { done, value } = await upstream.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          // SSE 帧以空行分隔；只处理完整的行，残行留在 buffer
          const lines = buffer.split('\n');
          buffer = lines.pop() ?? '';

          for (const raw of lines) {
            const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
            if (!line.startsWith('data:')) continue;
            const data = line.slice(5).trim();
            if (!data) continue;
            if (data === '[DONE]') {
              finish();
              return;
            }
            try {
              const json = JSON.parse(data);
              const text = json.choices?.[0]?.delta?.content ?? '';
              if (text) { emitted += text.length; controller.enqueue(frame(text)); }
            } catch {
              // 上游偶发心跳/注释帧，跳过
            }
          }
        }
        finish();
      } catch (e) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ error: 'stream_interrupted' })}\n\n`));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
        void e;
      }
    },
    cancel(reason) {
      void upstream.cancel(reason);
    },
  });
}

/** 本站 SSE 响应的统一响应头 */
export const SSE_HEADERS = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
} as const;
