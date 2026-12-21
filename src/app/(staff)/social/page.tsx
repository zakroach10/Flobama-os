import { loadSocialDeskHome } from "@/lib/ghl/social";
import { SocialDeskHome } from "@/components/social/social-desk-home";

export const dynamic = "force-dynamic";

export default async function SocialHomePage() {
  return <SocialDeskHome desk={await loadSocialDeskHome()} />;
}
