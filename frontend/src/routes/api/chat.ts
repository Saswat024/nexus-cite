import { z } from "zod";
import { chatResponse } from "@/lib/chat-response";
import { createFileRoute } from "@tanstack/react-router";
import { verifyToken } from "@/integrations/mongodb/auth.server";

const requestSchema = z.object({
  sessionId: z.string().min(1),
  question: z.string().trim().min(1),
  documentIds: z.array(z.string()).optional(),
});

function json(data: unknown, status: number) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export const Route = createFileRoute("/api/chat")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
        if (!token) return json({ error: "Unauthorized" }, 401);

        const claims = verifyToken(token);
        if (!claims || !claims.sub) return json({ error: "Unauthorized" }, 401);
        const userId = claims.sub as string;

        const parsed = requestSchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return json({ error: "Invalid request" }, 400);
        const body = parsed.data;
        const { getSessionById, getRecentHistory, insertMessage, updateSessionTitle } =
          await import("@/integrations/mongodb/chat");
        const { getUserDocuments } = await import("@/integrations/mongodb/operations");

        const session = await getSessionById(body.sessionId, userId);
        if (!session) return json({ error: "Session not found" }, 404);

        const { streamChatInPython, generateTitleInPython } = await import("@/lib/rag/client");

        try {
          const { question } = body;

          // Auto-generate a descriptive conversation title if it is currently "New conversation"
          if (session.title === "New conversation" || !session.title) {
            void generateTitleInPython(question)
              .then(async (newTitle) => {
                if (newTitle) {
                  await updateSessionTitle(body.sessionId, userId, newTitle);
                }
              })
              .catch((err) => console.warn("Background title generation failed:", err));
          }

          const history = await getRecentHistory(body.sessionId);

          // Save user message to MongoDB
          await insertMessage({
            sessionId: body.sessionId,
            role: "user",
            content: question,
          });

          // Fetch titles for user documents from MongoDB
          const userDocs = await getUserDocuments(userId);
          const titles: Record<string, string> = {};
          for (const d of userDocs) {
            titles[d.id] = d.title;
          }

          const pythonResponse = await streamChatInPython({
            sessionId: body.sessionId,
            question,
            userId,
            documentIds: body.documentIds,
            documentTitles: titles,
            history,
            signal: request.signal,
          });

          if (!pythonResponse.body) throw new Error("No response body from Python RAG service");
          return chatResponse(pythonResponse.body, async (content, citations) => {
            const message = await insertMessage({
              sessionId: body.sessionId,
              role: "assistant",
              content,
              citations,
            });
            return message.id;
          });
        } catch (error) {
          console.error(error);
          return json({ error: error instanceof Error ? error.message : "Retrieval failed" }, 500);
        }
      },
    },
  },
});
