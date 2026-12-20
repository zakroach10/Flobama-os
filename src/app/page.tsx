import type { Metadata } from "next";
import Link from "next/link";
import { LoginForm } from "@/components/auth/auth-forms";
import { AuthFrame } from "@/components/auth/auth-frame";
import { isSupabaseConfigured, missingPublicEnvNames } from "@/lib/env";
import { SetupRequired } from "@/components/states";
import { safeInternalPath } from "@/lib/auth/redirects";

export const metadata: Metadata = {
  title: "Sign in",
  description: "Staff sign in for FloBama OS.",
};

export default async function RootLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  if (!isSupabaseConfigured()) {
    return <SetupRequired missing={missingPublicEnvNames()} />;
  }
  const params = await searchParams;
  const nextPath = safeInternalPath(params.next, "");

  return (
    <AuthFrame title={nextPath === "/production" ? "Production sign-in" : "Sign in"} subtitle="Staff access only. There is no public registration." showBackToLogin={false}>
      <LoginForm nextPath={nextPath} />
      {!nextPath || nextPath === "/production" ? (
        <p className="mt-4 text-center text-sm">
          <Link className="text-primary hover:underline" href={nextPath ? "/" : "/?next=%2Fproduction"}>
            {nextPath ? "Back to general sign-in" : "Production sign-in for booth staff"}
          </Link>
        </p>
      ) : null}
    </AuthFrame>
  );
}
