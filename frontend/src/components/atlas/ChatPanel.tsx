import { readChatStream } from "@/lib/chat-stream";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getSession } from "@/integrations/auth/client";
import { getSessionMessages } from "@/lib/chat.functions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import {
  ArrowUp,
  Loader2,
  Quote,
  Square,
  Sparkles,
  Trash2,
  Pencil,
  Check,
  X,
  PanelLeft,
  PanelLeftClose,
} from "lucide-react";
import { MessageBody } from "./MessageBody";
import { IconSwap, Intro } from "./Motion";
import type { ChatMessage, CitationMeta } from "@/lib/atlas-types";

const searchStatus = "Searching your documents…";

type Props = {
  drafts: React.RefObject<Map<string, string>>;
  sessionId: string | null;
  sessionTitle?: string | null;
  documentIds: string[];
  sidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  onCitationClick: (citation: CitationMeta) => void;
  onDeleteSession?: (sessionId: string) => void;
  onGenerateTitle?: (sessionId: string) => void;
  onRenameSession?: (newTitle: string) => void;
};

export function ChatPanel({
  drafts,
  sessionId,
  sessionTitle,
  documentIds,
  sidebarOpen,
  onToggleSidebar,
  onCitationClick,
  onDeleteSession,
  onGenerateTitle,
  onRenameSession,
}: Props) {
  const queryClient = useQueryClient();
  const [input, setInput] = useState(() => (sessionId && drafts.current.get(sessionId)) || "");
  const [pending, setPending] = useState<ChatMessage | null>(null);
  const [userEcho, setUserEcho] = useState<string | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [tempTitle, setTempTitle] = useState("");
  const [isGeneratingTitle, setIsGeneratingTitle] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fetchMessages = useServerFn(getSessionMessages);

  const handleSaveTitle = () => {
    if (tempTitle.trim() && onRenameSession) {
      onRenameSession(tempTitle.trim());
    }
    setIsEditingTitle(false);
  };

  const handleGenerateTitle = async () => {
    if (!sessionId || !onGenerateTitle) return;
    setIsGeneratingTitle(true);
    try {
      await onGenerateTitle(sessionId);
    } finally {
      setIsGeneratingTitle(false);
    }
  };

  const { data: messages, isLoading } = useQuery({
    queryKey: ["messages", sessionId],
    enabled: !!sessionId,
    queryFn: async (): Promise<ChatMessage[]> => {
      if (!sessionId) return [];
      const rows = await fetchMessages({ data: { sessionId } });
      return (rows ?? []) as ChatMessage[];
    },
  });

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    bottomRef.current?.scrollIntoView({
      behavior: reduced ? "instant" : "smooth",
      block: "nearest",
    });
  }, [messages, pending, userEcho]);

  useEffect(() => {
    textareaRef.current?.focus();
  }, [sessionId, streaming]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const send = async () => {
    const question = input.trim();
    if (!question || !sessionId || streaming) return;

    drafts.current.delete(sessionId);
    setInput("");
    setUserEcho(question);
    setStreaming(true);
    setPending({
      id: "pending",
      role: "assistant",
      content: "",
      created_at: new Date().toISOString(),
      citations: [],
      streaming: true,
    });

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const token = getSession()?.access_token;
      if (!token) throw new Error("Your session expired — sign in again");

      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ sessionId, question, documentIds }),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const detail = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(detail?.error ?? "The assistant could not respond");
      }

      for await (const event of readChatStream(response.body)) {
        setPending((prev) => {
          if (!prev) return prev;
          return event.type === "sources"
            ? { ...prev, citations: event.citations }
            : { ...prev, content: prev.content + event.text };
        });
      }

      await queryClient.invalidateQueries({ queryKey: ["messages", sessionId] });
      await queryClient.invalidateQueries({ queryKey: ["sessions"] });
    } catch (error) {
      if ((error as Error)?.name !== "AbortError") {
        toast.error(error instanceof Error ? error.message : "Something went wrong");
      }
      await queryClient.invalidateQueries({ queryKey: ["messages", sessionId] });
    } finally {
      setStreaming(false);
      setPending(null);
      setUserEcho(null);
      abortRef.current = null;
    }
  };

  const rendered: ChatMessage[] = [
    ...(messages ?? []),
    ...(userEcho
      ? [
          {
            id: "echo",
            role: "user" as const,
            content: userEcho,
            created_at: new Date().toISOString(),
            citations: [],
          },
        ]
      : []),
    ...(pending ? [pending] : []),
  ];

  return (
    <div className="flex h-full max-h-full w-full min-w-0 max-w-full flex-col overflow-hidden">
      {sessionId ? (
        <div className="sticky top-0 z-20 shrink-0 flex w-full min-w-0 max-w-full items-center justify-between border-b border-border bg-sidebar/95 px-3 sm:px-6 py-2.5 sm:py-2.5 backdrop-blur-md gap-2 shadow-xs">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 overflow-hidden">
            {onToggleSidebar && (
              <Button
                variant="ghost"
                size="icon"
                onClick={onToggleSidebar}
                className="size-8 text-muted-foreground hover:text-foreground shrink-0"
                title={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
                aria-expanded={sidebarOpen}
                aria-controls="workspace-sidebar"
              >
                <IconSwap active={!!sidebarOpen} idle={PanelLeft} alternate={PanelLeftClose} />
              </Button>
            )}

            {isEditingTitle ? (
              <div className="flex items-center gap-1.5 flex-1 min-w-0">
                <input
                  type="text"
                  value={tempTitle}
                  onChange={(e) => setTempTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") handleSaveTitle();
                    if (e.key === "Escape") setIsEditingTitle(false);
                  }}
                  autoFocus
                  className="w-full max-w-xs rounded border border-primary/40 bg-secondary/80 px-2 py-0.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
                <button
                  type="button"
                  onClick={handleSaveTitle}
                  className="rounded p-1 text-primary hover:bg-primary/10 transition-colors"
                  title="Save title"
                >
                  <Check className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setIsEditingTitle(false)}
                  className="rounded p-1 text-muted-foreground hover:bg-muted transition-colors"
                  title="Cancel"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <span className="truncate font-display text-xs sm:text-sm font-semibold text-foreground">
                  {sessionTitle || "Conversation"}
                </span>
                {onRenameSession && (
                  <button
                    type="button"
                    onClick={() => {
                      setTempTitle(sessionTitle || "");
                      setIsEditingTitle(true);
                    }}
                    className="rounded p-1 text-muted-foreground hover:text-foreground transition-colors shrink-0"
                    title="Rename conversation"
                  >
                    <Pencil className="size-3" />
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {onGenerateTitle && (
              <button
                type="button"
                onClick={handleGenerateTitle}
                disabled={isGeneratingTitle}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2 sm:px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-primary disabled:opacity-50"
                title="Generate smart conversation name with AI"
              >
                {isGeneratingTitle ? (
                  <Loader2 className="size-3 animate-spin text-primary" />
                ) : (
                  <Sparkles className="size-3 text-primary" />
                )}
                <span className="hidden sm:inline">Generate name</span>
              </button>
            )}

            {onDeleteSession && (
              <button
                type="button"
                onClick={() => onDeleteSession(sessionId)}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2 sm:px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                title="Delete this conversation"
              >
                <Trash2 className="size-3.5" />
                <span className="hidden sm:inline">Delete</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        onToggleSidebar && (
          <div className="sticky top-0 z-20 shrink-0 flex items-center border-b border-border bg-sidebar/95 px-3 sm:px-6 py-2.5 sm:py-2.5 backdrop-blur-md shadow-xs">
            <Button
              variant="outline"
              size="sm"
              onClick={onToggleSidebar}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <PanelLeft className="size-3.5 text-primary" />
              <span>{sidebarOpen ? "Hide sidebar" : "Corpus & Conversations"}</span>
            </Button>
          </div>
        )
      )}

      <ScrollArea className="flex-1 min-h-0 w-full min-w-0 max-w-full">
        <div className="mx-auto w-full max-w-4xl space-y-4 sm:space-y-6 px-3 sm:px-6 py-4 sm:py-8 min-w-0 max-w-full">
          {isLoading && sessionId && (
            <div className="space-y-4">
              <Skeleton className="h-10 w-2/3" />
              <Skeleton className="h-24 w-full" />
            </div>
          )}

          {!isLoading && rendered.length === 0 && (
            <div className="mx-auto max-w-md px-4 pt-12 text-center sm:pt-24">
              <div className="mx-auto mb-5 flex size-12 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-primary/25">
                <Quote className="size-5" />
              </div>
              <Intro
                title="Ask your documents"
                description="Ask a question or compare findings across papers. Select a numbered citation to read the original passage."
              />
            </div>
          )}

          {rendered.map((message) =>
            message.role === "user" ? (
              <div key={message.id} className="flex justify-end min-w-0">
                <div className="max-w-[85%] sm:max-w-[75%] rounded-lg bg-primary px-3.5 sm:px-4 py-2 sm:py-2.5 text-xs sm:text-sm text-primary-foreground leading-relaxed break-words">
                  {message.content}
                </div>
              </div>
            ) : (
              <div
                key={message.id}
                className="space-y-2.5 sm:space-y-3 min-w-0 max-w-full overflow-hidden"
              >
                {message.streaming && !message.content ? (
                  <div role="status" className="flex items-center gap-2 text-sm">
                    <Sparkles aria-hidden="true" className="size-4 text-primary" />
                    <span className="sr-only">{searchStatus}</span>
                    <span aria-hidden="true" className="t-shimmer" data-text={searchStatus}>
                      {searchStatus}
                    </span>
                  </div>
                ) : (
                  <MessageBody
                    content={message.content}
                    citations={message.citations}
                    onCitationClick={onCitationClick}
                  />
                )}

                {message.citations.length > 0 && (
                  <div className="flex flex-wrap gap-1 sm:gap-1.5 pt-1 min-w-0">
                    {message.citations.map((citation) => (
                      <button
                        key={`${message.id}-${citation.index}`}
                        type="button"
                        onClick={() => onCitationClick(citation)}
                        className="flex max-w-[13rem] sm:max-w-[16rem] items-center gap-1 rounded-md border border-border bg-elevated/60 px-1.5 sm:px-2 py-0.5 sm:py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground shrink-0"
                      >
                        <span className="citation-chip">{citation.index}</span>
                        <span className="truncate">
                          {citation.document_title}
                          {citation.page_number ? ` · p${citation.page_number}` : ""}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ),
          )}
          <div ref={bottomRef} />
        </div>
      </ScrollArea>

      <div className="shrink-0 border-t border-border bg-surface/80 p-2 sm:p-4 w-full min-w-0 max-w-full backdrop-blur-sm">
        <div className="mx-auto flex w-full max-w-4xl items-end gap-1.5 sm:gap-2 min-w-0 max-w-full">
          <Textarea
            ref={textareaRef}
            value={input}
            disabled={!sessionId}
            onChange={(e) => {
              if (sessionId) drafts.current.set(sessionId, e.target.value);
              setInput(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void send();
              }
            }}
            rows={2}
            placeholder="Ask a question grounded in your documents…"
            className="min-h-[2.75rem] sm:min-h-[3.5rem] resize-none bg-background text-xs sm:text-sm px-2.5 sm:px-3 py-1.5 sm:py-2"
          />
          <Button
            variant={streaming ? "outline" : "default"}
            size="icon"
            onClick={() => (streaming ? abortRef.current?.abort() : void send())}
            aria-label={streaming ? "Stop" : "Send question"}
            disabled={!streaming && (!input.trim() || !sessionId)}
            className="size-9 shrink-0 rounded-full sm:size-10"
          >
            <IconSwap active={streaming} idle={ArrowUp} alternate={Square} />
          </Button>
        </div>
      </div>
    </div>
  );
}
