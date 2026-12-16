import type { CitationMeta } from "./atlas-types";
import { readChatStream } from "./chat-stream.ts";
import { parseCitations } from "./citations.ts";

type SaveAnswer = (content: string, citations: CitationMeta[]) => Promise<string>;

// Acknowledge completion only after the answer and its references are durable.
export function chatResponse(body: ReadableStream<Uint8Array>, save: SaveAnswer) {
  const encoder = new TextEncoder();
  const abort = new AbortController();
  const events = readChatStream(body, abort.signal);
  let content = "";
  let citations: CitationMeta[] = [];

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      function send(event: string, data: unknown) {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      }
      try {
        const next = await events.next();
        if (abort.signal.aborted) return;
        if (!next.done) {
          const event = next.value;
          if (event.type === "sources") {
            citations = event.citations;
            send("sources", { citations });
          } else {
            content += event.text;
            send("token", { text: event.text });
          }
          return;
        }
        const { indices } = parseCitations(content);
        const used = citations.filter((c) => !indices.size || indices.has(c.index));
        const messageId = await save(content, used);
        if (!abort.signal.aborted) send("done", { messageId });
      } catch (error) {
        if (abort.signal.aborted) return;
        console.error("Chat response failed", error);
        send("error", { message: "Could not complete the answer. Please try again." });
      }
      if (!abort.signal.aborted) controller.close();
    },
    async cancel() {
      abort.abort();
      if (!body.locked) await body.cancel().catch(() => {});
      await events.return(undefined);
    },
  });
  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store" },
  });
}
