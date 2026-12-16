import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { authenticate, getSession } from "@/integrations/auth/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { IconSwap, Intro } from "@/components/atlas/Motion";

export const Route = createFileRoute("/auth")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Sign in — Atlas research assistant" },
      {
        name: "description",
        content: "Sign in to Atlas to chat over your research corpus with grounded, cited answers.",
      },
      { property: "og:title", content: "Sign in — Atlas research assistant" },
      {
        property: "og:description",
        content: "Access your document library and grounded research chat.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (getSession()) navigate({ to: "/workspace" });
  }, [navigate]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setErrorMsg(null);
    try {
      await authenticate(mode, { email, password });
      toast.success(
        mode === "signup" ? "Account created successfully!" : "Signed in successfully!",
      );
      navigate({ to: "/workspace" });
    } catch (error) {
      const raw = error instanceof Error ? error.message : "Authentication failed";
      const msg = /invalid login credentials/i.test(raw)
        ? "Wrong email or password — or this account doesn't exist yet. Create one first."
        : /weak|characters/i.test(raw)
          ? "Please choose a password with at least 6 characters."
          : raw;
      setErrorMsg(msg);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex items-center gap-3">
          <img
            src="/favicon.png"
            alt="Atlas"
            className="size-10 rounded-lg object-contain ring-1 ring-border shadow-xs"
          />
          <div>
            <h1 className="font-display text-lg font-semibold">Atlas</h1>
            <p className="text-xs text-muted-foreground">Research with cited answers</p>
          </div>
        </div>

        <div className="panel p-6">
          <Intro
            key={mode}
            title={mode === "signin" ? "Sign in" : "Create your account"}
            description={
              mode === "signin"
                ? "Return to your documents and conversations."
                : "Use your email and a password with at least 6 characters."
            }
          />

          <form onSubmit={submit} className="mt-6 space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                required
                value={email}
                autoComplete="email"
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@lab.edu"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <div className="relative">
                <Input
                  id="password"
                  className="pr-11"
                  type={showPassword ? "text" : "password"}
                  required
                  minLength={6}
                  value={password}
                  autoComplete={mode === "signin" ? "current-password" : "new-password"}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-md text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => setShowPassword((visible) => !visible)}
                >
                  <IconSwap active={showPassword} idle={Eye} alternate={EyeOff} />
                </button>
              </div>
            </div>
            {errorMsg && (
              <p role="alert" className="text-sm text-destructive">
                {errorMsg}
              </p>
            )}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy && <Loader2 className="size-4 motion-safe:animate-spin" />}
              {mode === "signin" ? "Sign in" : "Create account"}
            </Button>
          </form>

          <button
            type="button"
            className="mt-6 w-full text-center text-xs text-muted-foreground hover:text-foreground"
            disabled={busy}
            onClick={() => {
              setErrorMsg(null);
              setPassword("");
              setShowPassword(false);
              setMode(mode === "signin" ? "signup" : "signin");
            }}
          >
            {mode === "signin" ? "No account yet? Create one" : "Already have an account? Sign in"}
          </button>
        </div>
      </div>
    </div>
  );
}
