import axios from "axios";

const DEFAULT_API_URL = "";
const DEFAULT_MODEL = "";
const DEFAULT_API_KEY = "";

export interface TicketModerationResult {
  score: number;
  reviewStatus: "pending" | "spam";
  note: string;
}

function clamp(value: number, min = 0, max = 1) {
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(min, value));
}

function parseModelJson(raw: string): { valid?: boolean; score?: number; reason?: string } | null {
  const text = String(raw || "").trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    // fall through and try to extract an embedded JSON object
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch {
      // ignore
    }
  }
  const valid = /"valid"\s*:\s*(true|false)/.exec(text)?.[1];
  const score = /"score"\s*:\s*([0-9.]+)/.exec(text)?.[1];
  const reason = /"reason"\s*:\s*"([^"]*)"/.exec(text)?.[1];
  if (valid || score) return { valid: valid ? valid === "true" : undefined, score: score ? Number(score) : undefined, reason };
  return null;
}

function heuristic(text: string): TicketModerationResult {
  const compact = text.replace(/\s+/g, "");
  if (compact.length < 4) return { score: 0.05, reviewStatus: "spam", note: "内容过短，疑似无效工单" };
  if (new Set(compact).size < 3) return { score: 0.1, reviewStatus: "spam", note: "内容重复度过高，疑似无效工单" };
  if (/(.)\1{8,}/.test(compact) || /^[0-9a-zA-Z]\1*$/.test(compact)) return { score: 0.15, reviewStatus: "spam", note: "内容为重复字符，疑似无效工单" };
  return { score: 0.6, reviewStatus: "pending", note: "AI 审核暂不可用，已进入人工审核队列" };
}

export async function moderateTicket(subject: string, content: string): Promise<TicketModerationResult> {
  const text = `${subject}\n${content}`.trim();
  const apiKey = process.env.TICKET_AI_API_KEY || DEFAULT_API_KEY;
  const apiUrl = process.env.TICKET_AI_API_URL || DEFAULT_API_URL;
  const model = process.env.TICKET_AI_MODEL || DEFAULT_MODEL;

  if (!apiKey || !apiUrl || !model) return heuristic(text);

  try {
    const response = await axios.post(
      apiUrl,
      {
        model,
        temperature: 0,
        max_tokens: 400,
        messages: [
          {
            role: "system",
            content: '你是工单审核助手。判断工单是否有效、是否包含有意义的求助内容。无意义字符、乱填、重复内容应判为无效。只输出 JSON：{"valid":true,"score":0.8,"reason":"简短中文说明"}'
          },
          { role: "user", content: text }
        ]
      },
      {
        timeout: 8000,
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }
      }
    );

    const raw = String(response?.data?.choices?.[0]?.message?.content || "");
    const parsed = parseModelJson(raw);
    if (!parsed) return heuristic(text);

    const score = clamp(Number(parsed.score ?? (parsed.valid ? 0.8 : 0.2)));
    const valid = parsed.valid === undefined ? score >= 0.5 : Boolean(parsed.valid) && score >= 0.5;
    return {
      score,
      reviewStatus: valid ? "pending" : "spam",
      note: String(parsed.reason || (valid ? "内容有效，等待人工审核" : "疑似无效工单，已被自动拦截")).slice(0, 240)
    };
  } catch {
    return heuristic(text);
  }
}
