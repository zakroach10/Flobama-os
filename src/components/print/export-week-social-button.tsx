import Link from "next/link";
import { Button } from "@/components/ui/button";
import { WEEK_SOCIAL_GRAPHIC_LABEL } from "@/lib/screens/social";

export function ExportWeekSocialButton({
  variant = "outline",
}: {
  variant?: "outline" | "default";
}) {
  return (
    <Button
      variant={variant}
      className="w-full sm:w-auto"
      render={<Link href="/print/week/social" target="_blank" rel="noreferrer" />}
    >
      {WEEK_SOCIAL_GRAPHIC_LABEL}
    </Button>
  );
}
