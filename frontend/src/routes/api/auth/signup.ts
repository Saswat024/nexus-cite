import { createFileRoute } from "@tanstack/react-router";
import { handleCredentials } from "@/integrations/auth/credentials.server";

export const Route = createFileRoute("/api/auth/signup")({
  server: {
    handlers: {
      POST: ({ request }) => handleCredentials(request, "signup"),
    },
  },
});
