// Whose logo stands for a model: its maker's, told from the model's id wherever it runs (`opencode/deepseek-v4.1` and
// `openrouter/deepseek/deepseek-chat` are DeepSeek's), else that of the agent that ran it. Names are icons.ts's keys.
const MAKERS: readonly (readonly [RegExp, string])[] = [
  [/claude|sonnet|opus|haiku|fable/, "claude"],
  [/deepseek/, "deepseek"],
  [/gemini|gemma/, "gemini"],
  [/qwen|qwq/, "qwen"],
  [/grok/, "xai"],
  [/kimi|moonshot/, "moonshot"],
  [/minimax/, "minimax"],
  [/mistral|mixtral|devstral|codestral|magistral/, "mistral"],
  [/doubao|seed-/, "volcengine"],
  [/gpt|codex|(^|\/)o\d/, "openai"],
];

export function modelMark(agent: string, model?: string): string {
  const id = model?.toLowerCase() ?? "";
  return MAKERS.find(([names]) => names.test(id))?.[1] ?? agent;
}
