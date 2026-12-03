/**
 * 路由层的守门：请求体校验 + 简单限流。
 *
 * 限流是进程内的（Vercel 每个实例各算各的），目的是挡住「一个浏览器按住回车」
 * 这种瞬时打爆，不指望它防刷。真要防刷得靠网关/Redis。
 */
import type { ZiweiChart } from '../ziwei/types';
import type { ChatMessage } from './openai-stream';

export interface RateState {
  windowStart: number;
  count: number;
}

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = Number(process.env.AI_RATE_LIMIT_PER_MIN ?? 12);

const buckets = new Map<string, RateState>();

/** @returns 剩余额度；<0 表示超限 */
export function consumeRate(ip: string, now = Date.now()): number {
  const state = buckets.get(ip);
  if (!state || now - state.windowStart > WINDOW_MS) {
    buckets.set(ip, { windowStart: now, count: 1 });
    if (buckets.size > 5000) {
      // 防止极端情况下 Map 无限涨：清一遍过期桶
      for (const [k, v] of buckets) if (now - v.windowStart > WINDOW_MS) buckets.delete(k);
    }
    return MAX_PER_WINDOW - 1;
  }
  state.count += 1;
  return MAX_PER_WINDOW - state.count;
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('x-real-ip') ?? 'unknown';
}

const MAX_MESSAGES = 30;
const MAX_MESSAGE_CHARS = 4000;

/** 消息数组校验 + 裁剪（只留最近 12 轮，防止上下文无限长） */
export function normalizeMessages(raw: unknown): ChatMessage[] | string {
  if (!Array.isArray(raw) || raw.length === 0) return 'messages 必须是非空数组';
  if (raw.length > MAX_MESSAGES) return `messages 最多 ${MAX_MESSAGES} 条`;
  const out: ChatMessage[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') return 'messages 元素格式不对';
    const { role, content } = item as { role?: unknown; content?: unknown };
    if (role !== 'user' && role !== 'assistant' && role !== 'system') return 'role 只能是 user / assistant';
    if (typeof content !== 'string' || !content.trim()) return 'content 必须是非空字符串';
    if (content.length > MAX_MESSAGE_CHARS) return `单条消息不能超过 ${MAX_MESSAGE_CHARS} 字`;
    out.push({ role, content });
  }
  // 只保留最后 12 条对话（system 由服务端拼，不从客户端来）
  const trimmed = out.filter(m => m.role !== 'system').slice(-12);
  return trimmed.length ? trimmed : 'messages 里没有可用的对话内容';
}

/** 命盘结构校验：只查「能不能安全渲染」，不校验命理正确性（那是引擎的事） */
export function validateChart(raw: unknown): ZiweiChart | string {
  if (!raw || typeof raw !== 'object') return 'chart 缺失或不是对象';
  const c = raw as Partial<ZiweiChart>;
  if (!Array.isArray(c.palaces) || c.palaces.length !== 12) return 'chart.palaces 必须是 12 个宫位';
  if (!c.birthInfo || typeof c.birthInfo.year !== 'number') return 'chart.birthInfo 缺失';
  if (!c.lunarInfo || typeof c.lunarInfo.lunarYear !== 'number') return 'chart.lunarInfo 缺失';
  if (typeof c.mingGongBranch !== 'number') return 'chart.mingGongBranch 缺失';
  if (JSON.stringify(raw).length > 60_000) return 'chart 体积异常';
  return c as ZiweiChart;
}
