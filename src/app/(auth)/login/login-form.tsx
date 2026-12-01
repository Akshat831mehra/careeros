"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import { AlertCircle, ArrowRight, Eye, EyeOff, Loader2, LockKeyhole, Sparkles } from "lucide-react";
import { demoLoginAction, loginAction, type LoginState } from "./actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ensureSingleSubmitGuard, type SingleSubmitGuard } from "@/lib/single-submit";
import { useCooldown } from "@/lib/use-cooldown";

export function LoginForm({
  demoEnabled = false,
  next = "/",
}: {
  demoEnabled?: boolean;
  next?: string;
}) {
  const [state, formAction, pending] = useActionState<LoginState, FormData>(loginAction, {});
  const [demoState, demoFormAction, demoPending] = useActionState<LoginState, FormData>(
    demoLoginAction,
    {},
  );
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const cooldown = useCooldown(state.retryAfter, state.error);
  const demoCooldown = useCooldown(demoState.retryAfter, demoState.error);

  const guardRef = useRef<SingleSubmitGuard | null>(null);
  const demoGuardRef = useRef<SingleSubmitGuard | null>(null);

  useEffect(() => {
    if (!pending) ensureSingleSubmitGuard(guardRef).end();
  }, [pending]);

  useEffect(() => {
    if (!demoPending) ensureSingleSubmitGuard(demoGuardRef).end();
  }, [demoPending]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    if (pending || cooldown > 0 || !ensureSingleSubmitGuard(guardRef).begin()) {
      event.preventDefault();
    }
  }

  function onDemoSubmit(event: FormEvent<HTMLFormElement>) {
    if (demoPending || demoCooldown > 0 || !ensureSingleSubmitGuard(demoGuardRef).begin()) {
      event.preventDefault();
    }
  }

  return (
    <div className="w-full max-w-[360px]">
      <div className="mb-8">
        <div className="mb-4 inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-muted">
          <span className="h-1.5 w-1.5 rounded-full bg-success" />
          {demoEnabled ? "Demo workspace ready" : "Private career workspace"}
        </div>
        <h1 className="text-[26px] font-semibold tracking-[-0.035em] text-foreground">Welcome back</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted">
          Sign in to pick up where you left off.
        </p>
      </div>

      <form action={formAction} onSubmit={onSubmit} className="space-y-4">
        <input type="hidden" name="next" value={next} />
        <div className="space-y-1.5">
          <Label htmlFor="email">Email address</Label>
          <Input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="h-10"
            required
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="password">Password</Label>
          <div className="relative">
            <Input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              placeholder="Enter your password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="h-10 pr-10"
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted transition-colors hover:text-foreground"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>

        {state.error && (
          <div
            role="alert"
            aria-live="polite"
            className="flex items-start gap-2 rounded-lg border border-danger/15 bg-danger-soft px-3 py-2.5 text-[12px] leading-relaxed text-danger animate-fade-in"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              {state.error}
              {cooldown > 0 ? ` (${cooldown}s)` : ""}
            </span>
          </div>
        )}

        <Button type="submit" className="h-10 w-full" disabled={pending || cooldown > 0}>
          {pending ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Signing in…
            </>
          ) : cooldown > 0 ? (
            <>Try again in {cooldown}s</>
          ) : (
            <>
              Sign in
              <ArrowRight className="h-3.5 w-3.5" />
            </>
          )}
        </Button>
      </form>

      <p className="mt-4 text-center text-[11px] text-muted">
        Need a fresh workspace?{" "}
        <Link href="/signup" className="font-medium text-brand transition-colors hover:text-brand-hover">
          Create your account
        </Link>
      </p>

      <div className="my-6 flex items-center gap-3">
        <div className="h-px flex-1 bg-border" />
        <span className="text-[10px] font-medium uppercase tracking-[0.1em] text-muted">or</span>
        <div className="h-px flex-1 bg-border" />
      </div>

      {demoEnabled && (
        <form action={demoFormAction} onSubmit={onDemoSubmit}>
          <input type="hidden" name="next" value={next} />
          <Button
            type="submit"
            variant="secondary"
            className="h-10 w-full justify-between px-3.5"
            disabled={demoPending || demoCooldown > 0}
          >
            <span className="flex items-center gap-2">
              {demoPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-brand" />
              )}
              {demoCooldown > 0 ? `Try again in ${demoCooldown}s` : "Open the demo workspace"}
            </span>
            {!demoPending && demoCooldown === 0 && <ArrowRight className="h-3.5 w-3.5 text-muted" />}
          </Button>
          {demoState.error && (
            <p role="alert" aria-live="polite" className="mt-2 text-[11px] leading-relaxed text-danger">
              {demoState.error}
              {demoCooldown > 0 ? ` (${demoCooldown}s)` : ""}
            </p>
          )}
        </form>
      )}

      <div className="mt-8 flex items-start gap-2 rounded-lg border border-border bg-surface-muted/60 px-3 py-2.5">
        <LockKeyhole className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" />
        <p className="text-[11px] leading-relaxed text-muted">
          This is a private workspace. All records are scoped to your account and never shared.
        </p>
      </div>
    </div>
  );
}
