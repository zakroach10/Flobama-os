import Link from "next/link";
import { AuthFrame } from "@/components/auth/auth-frame";
import { LoginForm } from "@/components/auth/auth-forms";
import { DesktopReady } from "@/components/auth/desktop-ready";
import { getStaffContext } from "@/lib/auth/staff";
import { desktopActor } from "@/lib/auth/desktop-session";
import { DESKTOP_MODULES } from "@/lib/auth/desktop-permissions";
import { desktopSignOutAction } from "@/actions/auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "FloBama OS Desktop" };
export default async function DesktopPage() {
  const context = await getStaffContext();
  if (context.status === "unauthenticated") return (
    <AuthFrame title="FloBama OS" subtitle="Sign in once with your staff account. This device will remember your session until you sign out or access is revoked." showBackToLogin={false}>
      <LoginForm nextPath="/desktop" />
    </AuthFrame>
  );
  const actor = context.status === "ok" ? await desktopActor(context) : null;
  if (!actor) return (
    <main className="mx-auto max-w-md space-y-5 p-8">
      <h1 className="text-2xl font-semibold">Desktop access unavailable</h1>
      <p className="text-muted-foreground">Ask a FloBama administrator to check your venue account and permissions, or sign in with another account.</p>
      <form action={desktopSignOutAction}><button className="rounded-lg border px-4 py-2">Sign out</button></form>
    </main>
  );
  return <main className="mx-auto max-w-5xl space-y-8 p-8">
    <DesktopReady />
    <header className="flex flex-wrap items-center justify-between gap-4 border-b pb-5">
      <div><h1 className="text-3xl font-semibold tracking-tight">FloBama OS</h1><p className="mt-1 text-muted-foreground">Signed in as {actor.name} · {actor.role}</p></div>
      <form action={desktopSignOutAction}><button className="rounded-lg border px-4 py-2">Sign out</button></form>
    </header>
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {actor.modules.map((key) => <Link key={key} href={DESKTOP_MODULES[key].path} className="rounded-xl border bg-card p-5 font-medium hover:border-primary">{DESKTOP_MODULES[key].label}</Link>)}
    </div>
    {!actor.modules.length && <p className="text-muted-foreground">No desktop tools have been enabled for your account. Contact an administrator.</p>}
  </main>;
}
