type ContentPart = { type: string; text?: string };

// `content` is `unknown`: activity messages carry objects.
export type AgentMessage = {
  id: string;
  role: string;
  content?: unknown;
  toolCalls?: { id: string; function: { name: string; arguments: string } }[];
  toolCallId?: string;
};

export type ChatItem =
  | { id: string; kind: "user"; text: string }
  | { id: string; kind: "assistant"; text: string; tools: string[] };

export const BOARD_TOOLS = { show: "show_places", open: "open_place" };
const FRONTEND_TOOLS = new Set(Object.values(BOARD_TOOLS));

function text(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as ContentPart[])
    .map((part) => (part?.type === "text" ? (part.text ?? "") : ""))
    .join("");
}

function parse(result: string): unknown {
  try {
    return JSON.parse(result);
  } catch {
    return undefined;
  }
}

function toolLine(name: string, result: string | undefined): string {
  if (result === undefined) return name;
  const data = parse(result) as Record<string, unknown> | undefined;
  if (name === "search_places") {
    if (data && Array.isArray(data.places)) {
      const n = data.places.length;
      return `${name} · ${n} ${n === 1 ? "venue" : "venues"}`;
    }
    return /unavailable/i.test(result) ? `${name} · unavailable` : name;
  }
  if (name === "get_place") {
    if (data && typeof data.name === "string") return `${name} · ${data.name}`;
    if (/not found/i.test(result)) return `${name} · not found`;
  }
  return name;
}

function results(messages: AgentMessage[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of messages) {
    if (m.role === "tool" && m.toolCallId) out.set(m.toolCallId, text(m.content));
  }
  return out;
}

export function toChatItems(messages: AgentMessage[]): ChatItem[] {
  const byCall = results(messages);
  const items: ChatItem[] = [];
  let pending: string[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      const t = text(m.content);
      if (t) items.push({ id: m.id, kind: "user", text: t });
      pending = [];
    } else if (m.role === "assistant") {
      for (const c of m.toolCalls ?? []) {
        if (!FRONTEND_TOOLS.has(c.function.name)) {
          pending.push(toolLine(c.function.name, byCall.get(c.id)));
        }
      }
      const t = text(m.content);
      if (t) {
        items.push({ id: m.id, kind: "assistant", text: t, tools: pending });
        pending = [];
      }
    }
  }
  return items;
}

// Calls before the last user message are ignored: one of a failed run never gets a result.
export function activeToolLine(messages: AgentMessage[]): string | null {
  const byCall = results(messages);
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") break;
    for (const c of messages[i].toolCalls ?? []) {
      if (!byCall.has(c.id) && !FRONTEND_TOOLS.has(c.function.name)) {
        return `${c.function.name} · working`;
      }
    }
  }
  return null;
}
