import Link from "next/link";
import { Button } from "@/components/ui/button";
import { DEFAULT_WEEK_SOCIAL_FORMAT, WEEK_SOCIAL_GRAPHIC_LABEL, weekSocialExportPath } from "@/lib/screens/social";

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

export function DownloadWeekSocialButton() {
  return (
    <Button variant="outline" render={<a href={weekSocialExportPath({ formatId: DEFAULT_WEEK_SOCIAL_FORMAT })} download />}>
      Download Social Graphic
    </Button>
  );
}
