// A stand-in for llama.cpp's llama-server, as OpenStage's own vision model runs it (packages/engine/src/vision/own.ts):
// `/health`, and `/v1/chat/completions` behind its --api-key. It "sees" the install check's two pictures by reading
// them (the colour at the centre; a circle leaves (75, 75) white, a square doesn't), and answers an inspection with one
// finding. FAKE_LLAMA_GPU_BROKEN=1 makes it stop at start on the GPU (-ngl 99), as Metal does on some Macs, so the
// install falls back to the CPU. Each request goes to FAKE_LLAMA_LOG, with its key and arguments; its pid to the log too.
import { appendFileSync } from "node:fs";
import { createServer } from "node:http";
import { decodePicture } from "../../packages/engine/src/image/cutout.ts";

const args = process.argv.slice(2);
const arg = (name: string) => args[args.indexOf(name) + 1];
const log = (record: unknown) => process.env.FAKE_LLAMA_LOG && appendFileSync(process.env.FAKE_LLAMA_LOG, `${JSON.stringify(record)}\n`);
log({ started: process.pid, ngl: arg("-ngl"), model: arg("-m"), mmproj: arg("--mmproj") });
if (process.env.FAKE_LLAMA_GPU_BROKEN && arg("-ngl") !== "0") {
  process.stderr.write("ggml-metal-context.m:380: GGML_ASSERT(buf_dst) failed\n");
  process.exit(134);
}

const seen = (url: string) => {
  const picture = decodePicture(Buffer.from(url.replace(/^data:image\/png;base64,/, ""), "base64"), "the picture");
  const at = (x: number, y: number) => [...picture.data.subarray((y * picture.width + x) * 4, (y * picture.width + x) * 4 + 3)];
  const [r, , b] = at(128, 128) as [number, number, number];
  const colour = r > 200 && b < 100 ? "red" : b > 200 && r < 100 ? "blue" : "grey";
  return `${colour} ${at(75, 75).every((value) => value === 255) ? "circle" : "square"}`;
};

createServer((request, response) => {
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    const json = (status: number, value: unknown) => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
    if (request.url === "/health") return json(200, { status: "ok" });
    if (request.url !== "/v1/chat/completions") return json(404, { error: "not found" });
    if (request.headers.authorization !== `Bearer ${arg("--api-key")}`) return json(401, { error: { message: "Invalid API Key" } });
    const body = JSON.parse(raw) as { messages: { role: string; content: string | { type: string; text?: string; image_url?: { url: string } }[] }[] };
    const user = body.messages.find((message) => message.role === "user")!;
    const parts = typeof user.content === "string" ? [{ type: "text", text: user.content }] : user.content;
    const images = parts.filter((part) => part.type === "image_url");
    log({ authorized: true, system: body.messages.some((message) => message.role === "system"), images: images.length });
    const timings = { prompt_ms: 120, predicted_per_second: 42 };
    if (!body.messages.some((message) => message.role === "system")) return json(200, { choices: [{ message: { content: seen(images[0]!.image_url!.url) } }], timings });
    const finding = { id: "play-cut", area: "interface", element: "the Play button", problem: "its lower half is below the window", where: "bottom centre", severity: "high", evidence: "observed", seen: "the button's label is cut", fix: "move it up into the window", confidence: 0.8 };
    json(200, { choices: [{ message: { content: JSON.stringify({ verdict: "broken", summary: "The title screen's button is cut off.", findings: [finding] }) } }], timings });
  });
}).listen(Number(arg("--port")), arg("--host"));
