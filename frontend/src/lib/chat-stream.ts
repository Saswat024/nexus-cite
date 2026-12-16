import type { CitationMeta } from "./atlas-types";

type ChatEvent = { type: "token"; text: string } | { type: "sources"; citations: CitationMeta[] };

// Both chat endpoints send JSON events. Only an explicit done confirms success.
export async function* readChatStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<ChatEvent> {
  const reader = body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal?.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  let hasAnswer = false;
  let completed = false;
  try {
    signal?.throwIfAborted();
    while (true) {
      const { done, value } = await reader.read();
      if (done) throw new Error("The answer was interrupted. Please try again.");
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const lines = frame.split(/\r?\n/);
        const event = lines
          .find((line) => line.startsWith("event:"))
          ?.slice(6)
          .trim();
        if (!event) continue;
        const data = lines
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5))
          .join("\n");
        const payload = JSON.parse(data);
        switch (event) {
          case "done":
            if (!hasAnswer) throw new Error("The assistant returned an empty answer.");
            completed = true;
            return;
          case "error":
            throw new Error(payload.message || "Generation failed");
          case "token":
            if (typeof payload.text !== "string") throw new Error("Invalid answer token");
            hasAnswer ||= Boolean(payload.text.trim());
            yield { type: "token", text: payload.text };
            break;
          case "sources":
            if (!Array.isArray(payload.citations)) throw new Error("Invalid sources");
            yield { type: "sources", citations: payload.citations };
        }
      }
    }
  } finally {
    signal?.removeEventListener("abort", cancel);
    // Allow fetch to finish normally after the terminal frame.
    if (!completed) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
