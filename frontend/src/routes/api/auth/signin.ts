import { createFileRoute } from "@tanstack/react-router";
import { handleCredentials } from "@/integrations/auth/credentials.server";

export const Route = createFileRoute("/api/auth/signin")({
  server: {
    handlers: {
      POST: ({ request }) => handleCredentials(request, "signin"),
    },
  },
});
