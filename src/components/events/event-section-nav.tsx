import Link from "next/link";
import { cn } from "@/lib/utils";

const TABS = [
  { id: "overview", path: "", label: "Overview" },
  { id: "social-copy", path: "/social-copy", label: "Social copy" },
  { id: "ticketing", path: "/ticketing", label: "Ticketing" },
  { id: "tables", path: "/tables", label: "Table map" },
  { id: "sales", path: "/sales", label: "Sales" },
] as const;

export type EventSection = (typeof TABS)[number]["id"];

export function EventSectionNav({ eventId, current }: { eventId: string; current: EventSection }) {
  return (
    <nav
      className="-mx-4 flex flex-nowrap gap-1 overflow-x-auto overscroll-x-contain border-b px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden"
      aria-label="Event sections"
    >
      {TABS.map((tab) => {
        const active = current === tab.id;
        return (
          <Link
            key={tab.id}
            href={`/programming/${eventId}${tab.path}`}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex h-10 shrink-0 items-center px-3 text-sm font-medium",
              active ? "border-b-2 border-primary text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
