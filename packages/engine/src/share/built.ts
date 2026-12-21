// Which agents and models made a game, for the community to show beside it: read from the project's chats, where
// every turn records the agent and model it ran on. Each pair once, in the order first used.
import { listChats } from "../chat/store.ts";

export interface BuiltWith {
  agent: string;
  /** The agent's own model id; absent for the agent's default. */
  model?: string;
}

/** "opencode/big-pickle", "claude/opus-5-5": the agent, then its model without the agent's name said twice. */
export function builtLabel({ agent, model }: BuiltWith): string {
  if (!model) return agent;
  const lower = model.toLowerCase();
  const prefix = ["-", "/", ":"].map((mark) => `${agent.toLowerCase()}${mark}`).find((each) => lower.startsWith(each));
  return `${agent}/${prefix ? model.slice(prefix.length) : model}`;
}

/** At most this many: a game made with many is shown with its first. */
export const MAX_BUILT_WITH = 8;

export function builtWith(root: string): BuiltWith[] {
  const used: { at: string; agent: string; model?: string }[] = [];
  for (const chat of listChats(root)) {
    let counted = false;
    for (const item of chat.items) {
      if (item.kind !== "usage") continue;
      const agent = item.agent ?? chat.meta.agent;
      if (!agent) continue;
      used.push({ at: item.at, agent, ...(item.model ? { model: item.model } : {}) });
      counted = true;
    }
    // Older chats have no per-turn record: the chat's own agent and model, if it ever answered.
    if (!counted && chat.meta.agent && chat.items.some((item) => item.kind === "agent")) used.push({ at: chat.meta.createdAt || chat.updatedAt, agent: chat.meta.agent, ...(chat.meta.model ? { model: chat.meta.model } : {}) });
  }
  const seen = new Set<string>();
  const pairs: BuiltWith[] = [];
  for (const each of used.sort((a, b) => a.at.localeCompare(b.at))) {
    const key = `${each.agent}\n${each.model ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push({ agent: each.agent, ...(each.model ? { model: each.model } : {}) });
  }
  return pairs.slice(0, MAX_BUILT_WITH);
}
