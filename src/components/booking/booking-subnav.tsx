"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/booking/submissions", label: "Band submissions" },
  { href: "/booking/private-events", label: "Private events" },
];

export function BookingSubnav() {
  const pathname = usePathname();
  return (
    <nav
      className="grid grid-cols-2 gap-1 border-b pb-px sm:flex"
      aria-label="Booking"
    >
      {LINKS.map((link) => {
        const active = pathname === link.href || pathname.startsWith(`${link.href}/`);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={active ? (pathname === link.href ? "page" : "location") : undefined}
            className={cn(
              "inline-flex min-h-11 min-w-0 items-center justify-center px-2 py-2 text-center text-sm font-medium [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-offset-[-2px] sm:px-3",
              active ? "border-b-2 border-primary" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
