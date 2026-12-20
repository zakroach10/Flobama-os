"use client";

import { useActionState, useState } from "react";
import { requestPasswordResetAction, signInAction, type AuthActionResult } from "@/actions/auth";
import { Button } from "@/components/ui/button";
import { ObsClientDownload } from "@/components/screens/obs-client-download";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import Link from "next/link";
import { Eye, EyeOff, Wrench } from "lucide-react";

const initial: AuthActionResult | null = null;

export function LoginForm({ nextPath, compact = false }: { nextPath: string; compact?: boolean }) {
  const [pending, setPending] = useState(false);
  const [visible, setVisible] = useState(false);
  const [state, action] = useActionState(async (_prev: AuthActionResult | null, formData: FormData) => {
    setPending(true);
    try {
      return await signInAction(formData);
    } finally {
      setPending(false);
    }
  }, initial);

  return (
    <>
      <form action={action} className="space-y-4">
        <input type="hidden" name="next" value={nextPath} />
        <div className="space-y-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" name="email" type="email" autoComplete="email" required />
        </div>
        <div className="space-y-2">
          <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-2">
            <Label htmlFor="password">Password</Label>
            <Link className="flo-auth-forgot" href="/forgot-password">Forgot password?</Link>
          </div>
          <div className="relative">
            <Input id="password" name="password" type={visible ? "text" : "password"} autoComplete="current-password" className="pr-12" required />
            <button type="button" className="flo-auth-reveal" aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible(!visible)}>
              {visible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          </div>
        </div>
        {state && !state.ok ? <p role="alert" className="text-sm text-destructive">{state.message}</p> : null}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? "Signing in…" : "Sign in"}
        </Button>
      </form>
      {compact ? null : (
        <details className="flo-auth-booth">
          <summary><Wrench size={15} aria-hidden="true" /> Booth setup & downloads</summary>
          <p className="mt-2 mb-3 text-sm text-muted-foreground">
            Setting up the booth Mac? Eject any older FloBama LED OBS disk before opening this one.
          </p>
          <ObsClientDownload className="w-full" />
        </details>
      )}
    </>
  );
}

export function ForgotPasswordForm() {
  const [pending, setPending] = useState(false);
  const [state, action] = useActionState(async (_prev: AuthActionResult | null, formData: FormData) => {
    setPending(true);
    try {
      return await requestPasswordResetAction(formData);
    } finally {
      setPending(false);
    }
  }, initial);

  return (
    <form action={action} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input id="email" name="email" type="email" autoComplete="email" required />
      </div>
      {state ? (
        <p className={state.ok ? "text-sm text-foreground" : "text-sm text-destructive"}>{state.message}</p>
      ) : null}
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Sending…" : "Send reset link"}
      </Button>
    </form>
  );
}
