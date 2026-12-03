/**
 * AI 供应商配置 —— 兼容一切 OpenAI 协议的 /chat/completions 接口。
 *
 * 优先级：通用变量（AI_BASE_URL / AI_API_KEY / AI_MODEL）> AI_PROVIDER 预设 > 无。
 * 缺 key 时 `resolveAIConfig()` 返回 null，路由据此回 503 并给出可读提示，
 * 绝不静默退回「假装有解读」的假数据。
 */

export interface AIConfig {
  provider: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** 单次请求最大 token，默认 2000 */
  maxTokens: number;
  temperature: number;
  /**
   * 推理型模型的思考强度：none / low / medium / high。
   * 不设则不传该字段（兼容不接受它的供应商）。
   * 设成 none 可让 deepseek-v4.1、qwen3 这类模型跳过思考直接出正文——
   * 实测首字从 15s 降到 5s，且不再出现「思考吃光 token、正文为空」。
   */
  reasoningEffort?: string;
}

/**
 * 已知供应商预设。
 * mimo（小米）自建/兼容网关的 baseUrl 与模型名各家不同，故不设默认值，
 * 必须由 MIMO_BASE_URL / MIMO_MODEL 显式给出。
 */
const PRESETS: Record<string, { baseUrl?: string; model?: string; keyEnv: string[] }> = {
  deepseek: {
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    keyEnv: ['DEEPSEEK_API_KEY'],
  },
  openai: {
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    keyEnv: ['OPENAI_API_KEY'],
  },
  moonshot: {
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
    keyEnv: ['MOONSHOT_API_KEY'],
  },
  zhipu: {
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    keyEnv: ['ZHIPU_API_KEY'],
  },
  mimo: {
    keyEnv: ['MIMO_API_KEY'],
  },
};

function env(name: string): string | undefined {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : undefined;
}

function num(name: string, fallback: number): number {
  const raw = env(name);
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

/**
 * 解析当前环境的 AI 配置。
 * @returns 配置对象；缺 key / baseUrl / model 时返回 null（调用方回 503）
 */
export function resolveAIConfig(): AIConfig | null {
  const providerName = env('AI_PROVIDER')?.toLowerCase();
  const preset = providerName ? PRESETS[providerName] : undefined;

  const presetKey = preset ? preset.keyEnv.map(env).find(Boolean) : undefined;
  const apiKey = env('AI_API_KEY') ?? presetKey;
  // mimo 这类没有默认 baseUrl 的供应商，只能读 MIMO_BASE_URL / MIMO_MODEL
  const presetBase = preset?.baseUrl ?? (providerName ? env(`${providerName.toUpperCase()}_BASE_URL`) : undefined);
  const presetModel = preset?.model ?? (providerName ? env(`${providerName.toUpperCase()}_MODEL`) : undefined);

  const baseUrl = (env('AI_BASE_URL') ?? presetBase)?.replace(/\/+$/, '');
  const model = env('AI_MODEL') ?? presetModel;

  if (!apiKey || !baseUrl || !model) return null;

  return {
    provider: providerName ?? 'custom',
    baseUrl,
    apiKey,
    model,
    // 推理型模型（deepseek-v4.1、qwen3 等）会先消耗大量 token 思考，2000 常常只够思考、
    // 正文被截断成空字符串，所以默认给到 3000；可用 AI_MAX_TOKENS 覆盖。
    maxTokens: num('AI_MAX_TOKENS', 3000),
    temperature: num('AI_TEMPERATURE', 0.7),
    reasoningEffort: env('AI_REASONING_EFFORT'),
  };
}

/** 给缺少配置时用的可读提示（不含任何密钥信息） */
export const MISSING_CONFIG_HINT =
  'AI 解读未启用：服务端缺少 API Key。请设置 AI_PROVIDER 与对应的 Key（例如 AI_PROVIDER=deepseek + DEEPSEEK_API_KEY），配好后重试。';
