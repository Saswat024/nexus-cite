import assert from "node:assert/strict";
import test from "node:test";
import { parseCitations } from "../src/lib/citations.ts";
import { readChatStream } from "../src/lib/chat-stream.ts";
import { chatResponse } from "../src/lib/chat-response.ts";

function read(text, split = false) {
  const bytes = new TextEncoder().encode(text);
  const stream = new ReadableStream({
    start(controller) {
      if (split) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      } else controller.enqueue(bytes);
      controller.close();
    },
  });
  return Array.fromAsync(readChatStream(stream));
}

const token = 'event: token\ndata: {"text":"café"}\n\n';
const done = "event: done\ndata: {}\n\n";

test("the relay saves only cited sources before acknowledging the answer", async () => {
  const sources = 'event: sources\ndata: {"citations":[{"index":1},{"index":2}]}\n\n';
  const body = new Response(sources + token.replace("café", "Result [2]") + done).body;
  const saved = [];
  const response = chatResponse(body, async (content, citations) => {
    saved.push({ content, citations });
    return "saved";
  });
  assert.match(await response.text(), /event: done\ndata: {"messageId":"saved"}/);
  assert.deepEqual(saved, [{ content: "Result [2]", citations: [{ index: 2 }] }]);
});

test("cancelling a pending read stops upstream without persisting", { timeout: 2000 }, async () => {
  let cancelled = false;
  let saved = false;
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(token));
    },
    cancel() {
      cancelled = true;
    },
  });
  const reader = chatResponse(body, async () => {
    saved = true;
  }).body.getReader();
  await reader.read();
  const pending = reader.read();
  await reader.cancel();
  assert.equal((await pending).done, true);
  assert.equal(cancelled, true);
  assert.equal(saved, false);
});

test("preserves sources and UTF-8 across byte and CRLF boundaries", async () => {
  const sources = 'event: sources\ndata: {"citations":[{"index":1}]}\n\n';
  const wire = (sources + token + done).replaceAll("\n", "\r\n");
  assert.deepEqual(await read(wire, true), [
    { type: "sources", citations: [{ index: 1 }] },
    { type: "token", text: "café" },
  ]);
});

test("rejects partial answers when completion is missing", async () => {
  await assert.rejects(read(token), /interrupted/);
});

test("rejects empty answers", async () => {
  await assert.rejects(read(done), /empty answer/);
});

test("propagates generation errors even after tokens", async () => {
  await assert.rejects(read(token + 'event: error\ndata: {"message":"retry"}\n\n'), /retry/);
});

test("stores every rendered source once and leaves numbered Markdown links intact", () => {
  const { indices, markdown } = parseCitations(
    "[1] [2, 3] 【1†paper】 ［4］ [5](https://example.org)",
  );
  assert.deepEqual([...indices], [1, 2, 3, 4]);
  assert.equal(
    markdown,
    "[1](#citation-1) [2](#citation-2)[3](#citation-3) [1](#citation-1) [4](#citation-4) [5](https://example.org)",
  );
});
