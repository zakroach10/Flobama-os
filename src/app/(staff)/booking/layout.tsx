import { requireBookingPage } from "@/lib/auth/booking-access";
import { BookingSubnav } from "@/components/booking/booking-subnav";

export const dynamic = "force-dynamic";

export default async function BookingLayout({ children }: { children: React.ReactNode }) {
  await requireBookingPage();

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Booking</h1>
        <p className="text-muted-foreground">
          Review bands that want to play and requests for private events.
        </p>
      </header>
      <BookingSubnav />
      {children}
    </div>
  );
}
