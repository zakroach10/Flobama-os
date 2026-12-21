import { notFound } from "next/navigation";
import { SignMaker } from "@/components/signs/sign-maker";
import { requireStaff } from "@/lib/auth/staff";
import { canUseSignMaker } from "@/lib/sign-maker";

export const metadata = { title: "Sign Maker · FloBama OS" };

export default async function SignMakerPage() {
  if (!canUseSignMaker(await requireStaff())) notFound();
  return (
    <section className="mx-auto w-full max-w-5xl space-y-5 pb-6">
      <header className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Sign Maker</h1>
        <p className="text-sm text-muted-foreground">Make a quick FloBama sign for the door, bar, or tables.</p>
      </header>
      <SignMaker />
    </section>
  );
}
