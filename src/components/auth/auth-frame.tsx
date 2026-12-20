import Link from "next/link";
import { ArrowLeft, LockKeyhole } from "lucide-react";
import { FlobamaLogo } from "@/components/brand/flobama-logo";

export function AuthFrame({
  title, subtitle, children, showBackToLogin = true, showcase = false,
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
  showBackToLogin?: boolean;
  showcase?: boolean;
}) {
  return (
    <main className="flo-auth" aria-labelledby="flo-auth-title">
      <div className="flo-auth-shell" data-showcase={showcase || undefined}>
        {showcase && (
          <div className="flo-auth-stage">
            <FlobamaLogo className="w-48" priority />
            <svg viewBox="0 0 560 440" preserveAspectRatio="xMidYMid slice" className="flo-auth-art" fill="none" aria-hidden="true">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((line) => (
                <path key={line} d="M-75 380C46 378 77 209 178 208s119 139 218 139 137-129 249-147"
                  transform={`translate(0 ${(line - 3) * 13})`} opacity={0.2 + line * 0.067} />
              ))}
            </svg>
            <div className="flo-auth-stage-copy">
              <p className="flo-auth-kicker">FloBama Music Hall</p>
              <p className="flo-auth-stage-title">Backstage<br />starts here.</p>
              <p>Show schedules, the LED wall, and the tools that keep the night running.</p>
            </div>
            <p className="flo-auth-location">Florence, Alabama</p>
          </div>
        )}
        <section className="flo-auth-panel">
          <FlobamaLogo className={showcase ? "flo-auth-logo w-36" : "mb-5 w-36"} priority={!showcase} />
          <p className="flo-auth-kicker"><LockKeyhole size={13} aria-hidden="true" /> Staff workspace</p>
          <h1 id="flo-auth-title">{title}</h1>
          <p className="flo-auth-subtitle">{subtitle}</p>
          {children}
          {showBackToLogin && <Link href="/" className="flo-auth-back"><ArrowLeft size={15} aria-hidden="true" /> Back to sign in</Link>}
        </section>
      </div>
    </main>
  );
}
