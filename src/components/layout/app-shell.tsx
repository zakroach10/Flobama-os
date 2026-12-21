"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import {
  BanknoteIcon,
  CalendarDaysIcon,
  ClapperboardIcon,
  ClipboardListIcon,
  ExternalLinkIcon,
  LayoutDashboardIcon,
  LightbulbIcon,
  EllipsisIcon,
  MonitorPlayIcon,
  RadioIcon,
  PrinterIcon,
  SettingsIcon,
  Share2Icon,
  SmartphoneIcon,
  StoreIcon,
  TicketIcon,
  UsersIcon,
  UtensilsCrossedIcon,
  VideoIcon,
} from "lucide-react";
import { signOutAction, signOutWallOpsAction } from "@/actions/records";
import { StaffBetaNotice } from "@/components/layout/staff-beta-notice";
import { StaffNotificationBell } from "@/components/layout/staff-notification-bell";
import { FlobamaLogo } from "@/components/brand/flobama-logo";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { isAudienceOnlyShell, isWallOpsShell, type StaffMenuId } from "@/lib/auth/menus";
import { cn } from "@/lib/utils";
import { SUGGESTIONS_PATH } from "@/lib/suggestions";
import { isIosHomeScreen, iosHomeScreenIsPreInset } from "@/lib/navigation/ios-standalone";
import { staffMobileShortcuts } from "@/lib/navigation/staff-mobile-nav";
import { staffNavigationForPath, staffSidebarLabel, staffSidebarSections } from "@/lib/navigation/staff-sidebar";
import { Suspense, useEffect, useRef, useState } from "react";

const MENU_ICONS = {
  dashboard: LayoutDashboardIcon,
  programming: CalendarDaysIcon,
  artistCosts: BanknoteIcon,
  booking: ClipboardListIcon,
  social: Share2Icon,
  audience: RadioIcon,
  screens: MonitorPlayIcon,
  cameras: VideoIcon,
  production: ClapperboardIcon,
  ticketing: TicketIcon,
  spoton: UtensilsCrossedIcon,
  artists: UsersIcon,
  settings: SettingsIcon,
  server: StoreIcon,
  customer: SmartphoneIcon,
  verticalScreens: MonitorPlayIcon,
  trivia: RadioIcon,
  signMaker: PrinterIcon,
} as const;

function NavLinks({
  onNavigate,
  className,
  menus,
  allowVertical = false,
  current,
  showArtistCosts = false,
  showSignMaker = false,
}: {
  onNavigate?: () => void;
  className?: string;
  menus: readonly StaffMenuId[];
  showArtistCosts?: boolean;
  showSignMaker?: boolean;
  allowVertical?: boolean;
  current: ReturnType<typeof staffNavigationForPath>;
}) {
  return (
    <nav className={cn("flex flex-col gap-4", className)} aria-label="FloBama workspace">
      {staffSidebarSections(menus, showArtistCosts, allowVertical, showSignMaker).map(({ title, items }) => (
        <div key={title} role="group" aria-label={title}>
          {title !== "Overview" && (
            <p className="mb-1 px-2.5 text-[11px] font-semibold tracking-wide text-sidebar-foreground/75">{title}</p>
          )}
          <ul className="space-y-0.5">
            {items.map((item) => {
              const active = !item.external && current === item.id;
              const Icon = MENU_ICONS[item.id];
              const row = cn(
                "flo-staff-rail-link flex min-h-11 items-center gap-2.5 rounded-md border-l-2 border-transparent px-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] lg:min-h-9",
                active
                  ? "border-l-primary bg-sidebar-accent text-sidebar-accent-foreground"
                  : "text-sidebar-foreground/80 hover:bg-sidebar-accent/70 hover:text-sidebar-accent-foreground",
              );
              return (
                <li key={item.id}>
                  {item.external ? (
                    <a href={item.href} target="_blank" rel="noopener noreferrer" onClick={onNavigate} className={row}>
                      <Icon className="size-4 shrink-0" aria-hidden />
                      <span className="flex-1">{item.label}</span>
                      <span className="sr-only"> (opens in a new tab)</span>
                      <ExternalLinkIcon className="size-3.5 shrink-0 opacity-70" aria-hidden />
                    </a>
                  ) : (
                    <Link href={item.href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={row}>
                      <Icon className="size-4 shrink-0" aria-hidden />
                      <span>{item.label}</span>
                    </Link>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Brand({ homeHref }: { homeHref: string }) {
  return (
    <div className="px-3 py-3">
      <Link href={homeHref} className="block rounded-md focus-visible:outline-2">
        <FlobamaLogo className="w-[148px]" />
        <p className="mt-1 text-[11px] font-semibold tracking-[0.18em] text-sidebar-foreground/75 uppercase">Staff OS</p>
      </Link>
    </div>
  );
}

function mobileSection(pathname: string, showArtistCosts: boolean) {
  if (pathname === SUGGESTIONS_PATH) return "Suggestions";
  if (pathname.startsWith("/screens/media")) return "Media Library";
  const menu = staffNavigationForPath(pathname, showArtistCosts);
  return menu ? staffSidebarLabel(menu) : "FloBama OS";
}

function SuggestionsLink({ active, onNavigate }: { active: boolean; onNavigate?: () => void }) {
  return (
    <div className="shrink-0 border-t border-sidebar-border px-2 py-1">
      <Link href={SUGGESTIONS_PATH} onClick={onNavigate} aria-current={active ? "page" : undefined}
        className={cn("flo-staff-rail-link flex min-h-11 items-center gap-2.5 rounded-md border-l-2 border-transparent px-2.5 text-sm font-medium focus-visible:outline-2 lg:min-h-9",
          active ? "border-l-primary bg-sidebar-accent text-sidebar-accent-foreground" : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground")}>
        <LightbulbIcon className="size-4 shrink-0" aria-hidden /> Suggestions
      </Link>
    </div>
  );
}

function AccountFooter({
  venueName,
  roleLabel,
  userLabel,
}: {
  venueName: string;
  roleLabel: string;
  userLabel: string;
}) {
  return (
    <div className="border-t border-sidebar-border px-3 py-3 text-xs text-sidebar-foreground/75">
      <p className="truncate font-medium text-sidebar-foreground">{userLabel}</p>
      <p className="mt-0.5 truncate">{roleLabel} · {venueName}</p>
      <form action={signOutAction} className="mt-2">
        <button
          type="submit"
          className="flex min-h-9 w-full items-center justify-center rounded-lg border border-sidebar-border px-3 text-sm font-medium text-sidebar-foreground hover:bg-sidebar-accent/70"
        >
          Log out
        </button>
      </form>
    </div>
  );
}

function DedicatedConsoleShell({
  children,
  venueName,
  roleLabel,
  userLabel,
  consoleLabel,
  dark = false,
  dense = false,
  bare = false,
  wallOpsSignOut = false,
}: {
  children: React.ReactNode;
  venueName: string;
  roleLabel: string;
  userLabel: string;
  consoleLabel: string;
  dark?: boolean;
  dense?: boolean;
  /** When true, skip the chrome header — the page owns branding and logout. */
  bare?: boolean;
  wallOpsSignOut?: boolean;
}) {
  const logoutAction = wallOpsSignOut ? signOutWallOpsAction : signOutAction;

  if (bare) {
    return (
      <div
        className={cn(
          "flex h-dvh max-h-dvh flex-col overflow-hidden bg-background text-foreground",
          dark && "dark",
          "bg-[radial-gradient(ellipse_at_top,_rgba(196,86,48,0.12),_transparent_55%),linear-gradient(180deg,_#141210_0%,_#1c1916_40%,_#12100e_100%)]",
        )}
      >
        <div
          className={cn(
            "mx-auto flex min-h-0 w-full flex-1 flex-col overflow-hidden text-foreground",
            dense
              ? "max-w-[90rem] px-2 py-2 sm:px-3 sm:py-2 lg:px-4"
              : "max-w-6xl px-4 py-4 sm:px-6 sm:py-5 lg:px-8",
          )}
        >
          {children}
        </div>
      </div>
    );
  }

  return (
    <div className={cn("flex min-h-full flex-col bg-background text-foreground", dark && "dark")}>
      <header
        className={cn(
          "sticky top-0 z-40 border-b bg-card/95 pt-[env(safe-area-inset-top)] backdrop-blur-sm",
          dark && "border-border/70 bg-card/90",
        )}
      >
        <div
          className={cn(
            "mx-auto flex min-h-14 items-center gap-3 px-4 sm:px-6",
            dense ? "max-w-[90rem] lg:px-5" : "max-w-6xl lg:px-8",
          )}
        >
          <div className="min-w-0 flex-1">
            <FlobamaLogo className={cn("h-7 w-auto max-w-[132px]", dark && "brightness-110")} />
            <p className="truncate text-[11px] font-semibold tracking-[0.16em] text-muted-foreground uppercase">
              {consoleLabel}
            </p>
          </div>
          <div className="hidden min-w-0 text-right text-xs text-muted-foreground sm:block">
            <p className="truncate font-medium text-foreground">{userLabel}</p>
            <p className="truncate">
              {roleLabel} · {venueName}
            </p>
          </div>
          <form action={logoutAction}>
            <Button type="submit" variant="outline" size="sm" className="text-foreground">
              Log out
            </Button>
          </form>
        </div>
      </header>
      <div
        className={cn(
          "mx-auto w-full flex-1 overflow-x-hidden text-foreground pb-[max(1rem,env(safe-area-inset-bottom))]",
          dense
            ? "max-w-[90rem] px-3 py-3 sm:px-4 sm:py-3 lg:px-5"
            : "max-w-6xl px-4 py-4 sm:px-6 sm:py-5 lg:px-8",
        )}
      >
        {children}
      </div>
    </div>
  );
}

export function AppShell({
  children,
  venueName,
  roleLabel,
  userLabel,
  menus,
  homeHref,
  notificationScope,
  allowVerticalTool = false,
  showArtistCosts = false,
  showSignMaker = false,
  showSuggestions = false,
}: {
  children: React.ReactNode;
  venueName: string;
  roleLabel: string;
  userLabel: string;
  menus: readonly StaffMenuId[];
  homeHref: string;
  notificationScope?: string;
  allowVerticalTool?: boolean;
  showArtistCosts?: boolean;
  showSignMaker?: boolean;
  showSuggestions?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [iosHomeScreen, setIosHomeScreen] = useState(false);
  const [iosPreInset, setIosPreInset] = useState(false);
  useEffect(() => {
    const mode = window.matchMedia("(display-mode: standalone), (display-mode: fullscreen)");
    const orientation = window.matchMedia("(orientation: landscape)");
    const sync = () => {
      const nav = navigator as Navigator & { standalone?: boolean };
      const installed = isIosHomeScreen({
        standalone: nav.standalone, userAgent: nav.userAgent, maxTouchPoints: nav.maxTouchPoints ?? 0,
        appDisplay: mode.matches,
      });
      setIosHomeScreen(installed);
      if (!installed) { setIosPreInset(false); return; }
      const active = document.activeElement;
      if (active instanceof HTMLElement && (active.matches("input,textarea,select") || active.isContentEditable)) return;
      setIosPreInset(iosHomeScreenIsPreInset({
        screenWidth: window.screen.width, screenHeight: window.screen.height,
        viewportHeight: window.innerHeight, landscape: orientation.matches,
      }));
    };
    sync();
    mode.addEventListener?.("change", sync);
    orientation.addEventListener?.("change", sync);
    window.addEventListener("pageshow", sync);
    window.addEventListener("resize", sync);
    return () => {
      mode.removeEventListener?.("change", sync);
      orientation.removeEventListener?.("change", sync);
      window.removeEventListener("pageshow", sync);
      window.removeEventListener("resize", sync);
    };
  }, []);
  const pathname = usePathname();
  const search = useSearchParams();
  const tab = search?.get("tab");
  const showScreenTab = pathname === "/screens" && menus.includes("screens") &&
    (tab === "trivia" || (tab === "vertical" && allowVerticalTool));
  const navPath = showScreenTab ? `${pathname}?${new URLSearchParams({ tab })}` : pathname;
  const activeMenu = staffNavigationForPath(navPath, showArtistCosts);
  const dock = staffMobileShortcuts(menus, activeMenu, showArtistCosts, allowVerticalTool, showSignMaker);
  const workspace = useRef<HTMLDivElement>(null);
  const previousPath = useRef(pathname);
  useEffect(() => {
    if (previousPath.current === pathname) return;
    previousPath.current = pathname;
    if (!window.matchMedia("(max-width: 63.999rem) and (prefers-reduced-motion: no-preference)").matches) return;
    // Opacity only: moving the workspace would also move its fixed toolbars
    // and would feel like the live camera itself had shifted.
    const animation = workspace.current?.animate?.([{opacity:0.88},{opacity:1}],
      {duration:180,easing:"cubic-bezier(.2,.75,.25,1)"});
    return () => animation?.cancel();
  },[pathname]);

  if (isAudienceOnlyShell(menus)) {
    return (
      <DedicatedConsoleShell
        venueName={venueName}
        roleLabel={roleLabel}
        userLabel={userLabel}
        consoleLabel="Audience console"
      >
        <Suspense fallback={null}>
          <StaffBetaNotice menus={menus} allowVertical={false} />
        </Suspense>
        {children}
      </DedicatedConsoleShell>
    );
  }

  if (isWallOpsShell(menus)) {
    return (
      <DedicatedConsoleShell
        venueName={venueName}
        roleLabel={roleLabel}
        userLabel={userLabel}
        consoleLabel="Wall & Screens"
        dark
        dense
        bare
        wallOpsSignOut
      >
        {children}
      </DedicatedConsoleShell>
    );
  }

  return (
    <div className="flo-staff-shell flex h-dvh max-h-dvh overflow-hidden bg-background" data-ios-home-screen={iosHomeScreen || undefined} data-ios-pre-inset={iosPreInset || undefined}>
      <aside className="flo-staff-desktop-rail hidden w-56 shrink-0 flex-col bg-sidebar text-sidebar-foreground lg:flex">
        <Brand homeHref={homeHref} />
        <div className="min-h-0 flex-1 overflow-y-auto px-2">
          <NavLinks menus={menus} allowVertical={allowVerticalTool} current={activeMenu} showArtistCosts={showArtistCosts} showSignMaker={showSignMaker} />
        </div>
        {showSuggestions && <SuggestionsLink active={pathname === SUGGESTIONS_PATH} />}
        <AccountFooter venueName={venueName} roleLabel={roleLabel} userLabel={userLabel} />
      </aside>

      <div className="flo-staff-deck flex min-h-0 min-w-0 flex-1 flex-col">
        <a href="#staff-workspace-content" className="sr-only z-50 focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:rounded-md focus:bg-background focus:px-3 focus:py-2">Skip to content</a>
        <div className="flo-staff-pwa-top hidden shrink-0" aria-hidden="true" />
        <header className="flo-staff-phone-header shrink-0 border-b border-border/70 bg-card lg:hidden">
          <div className="mx-auto flex min-h-11 max-w-4xl items-center justify-between gap-3">
            <Link href={homeHref} className="flex min-h-11 shrink-0 items-center" aria-label="FloBama OS home">
              <FlobamaLogo className="h-6 w-auto max-w-[106px]" />
            </Link>
            <div className="ml-auto flex min-w-0 items-center gap-1">
              {activeMenu !== "cameras" && <p className="min-w-0 truncate text-sm font-semibold text-muted-foreground">{mobileSection(navPath, showArtistCosts)}</p>}
              {notificationScope && !iosHomeScreen && <StaffNotificationBell key={notificationScope} scope={notificationScope} pauseBackground={activeMenu==="cameras"} />}
            </div>
          </div>
        </header>
        <header className="flo-staff-desktop-bar hidden shrink-0 items-center justify-between gap-4 px-5 lg:flex">
          <span className="truncate text-sm font-semibold text-foreground">{mobileSection(navPath, showArtistCosts)}</span>
          <span className="truncate text-xs text-muted-foreground">{venueName}</span>
        </header>
        <div ref={workspace} id="staff-workspace-content" tabIndex={-1}
          className="flo-staff-workspace flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto px-3 py-3 sm:px-5 lg:px-5">
          <Suspense fallback={null}>
            <StaffBetaNotice menus={menus} allowVertical={allowVerticalTool} />
          </Suspense>
          {children}
        </div>

        <nav className="flo-staff-phone-dock shrink-0 border-t border-border/80 bg-card lg:hidden" aria-label="Quick navigation">
          <div className="mx-auto grid max-w-4xl auto-cols-fr grid-flow-col items-center gap-0.5">
            {dock.entries.map((item) => {
              const Icon = MENU_ICONS[item.id];
              const selected = activeMenu === item.id;
              return (
                <Link href={item.href} key={item.id} aria-current={selected ? "page" : undefined}
                  className={cn("flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 flo-staff-dock-item rounded-lg px-0.5 py-1 text-[10px] font-semibold leading-tight focus-visible:outline-2 focus-visible:outline-offset-[-2px] sm:text-xs",
                    selected ? "bg-primary/10 text-primary" : "text-muted-foreground active:bg-muted")}>
                  <Icon className="size-5 shrink-0" aria-hidden="true" />
                  <span className="max-w-full truncate">{item.shortLabel}</span>
                </Link>
              );
            })}
            {notificationScope && iosHomeScreen && <StaffNotificationBell key={notificationScope} scope={notificationScope}
              pauseBackground={activeMenu==="cameras"} placement="dock" />}
            <Sheet open={open} onOpenChange={setOpen}>
              <SheetTrigger aria-label="More workspace tools" render={<button type="button"
                className={cn("flex min-h-12 min-w-0 flex-col items-center justify-center gap-0.5 flo-staff-dock-item rounded-lg px-0.5 py-1 text-[10px] font-semibold leading-tight focus-visible:outline-2 focus-visible:outline-offset-[-2px] sm:text-xs",
                  (dock.moreSelected || (showSuggestions && pathname === SUGGESTIONS_PATH)) ? "bg-primary/10 text-primary" : "text-muted-foreground active:bg-muted")} />}>
                <EllipsisIcon className="size-5 shrink-0" aria-hidden="true" />
                <span>More</span>
              </SheetTrigger>
              <SheetContent side="bottom" className="flo-staff-menu-sheet mx-auto max-h-[min(86dvh,46rem)] max-w-3xl gap-0 overflow-hidden rounded-t-2xl p-0 text-sidebar-foreground [&_[data-slot=sheet-close]]:size-11">
                <SheetHeader className="shrink-0 border-b border-sidebar-border px-4 py-4">
                  <SheetTitle className="text-sidebar-foreground">Workspace</SheetTitle>
                  <p className="truncate pr-12 text-xs text-sidebar-foreground/75">{roleLabel} · {venueName}</p>
                </SheetHeader>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
                  <NavLinks menus={menus} allowVertical={allowVerticalTool} current={activeMenu} showArtistCosts={showArtistCosts} showSignMaker={showSignMaker} onNavigate={() => setOpen(false)} className="grid grid-cols-1 gap-4 min-[28rem]:grid-cols-2" />
                </div>
                {showSuggestions && <SuggestionsLink active={pathname === SUGGESTIONS_PATH} onNavigate={() => setOpen(false)} />}
                <AccountFooter venueName={venueName} roleLabel={roleLabel} userLabel={userLabel} />
              </SheetContent>
            </Sheet>
          </div>
        </nav>
      </div>
    </div>
  );
}
