import { ButtonLink } from "@/app/components/ui";
import { viewHref } from "./focus-view";
import { SIGN_OUT_HREF, type AccountSessionUser } from "@/lib/client-session";

export function SignedInSiteAccount({ user, focus }: { user: AccountSessionUser; focus?: boolean }) {
  return (
    <>
      <span className="site-account-name" title={user.email}>{user.email}</span>
      <ButtonLink className="site-account-link" href={viewHref(SIGN_OUT_HREF, focus)} native quietDanger size="sm" variant="ghost">Sign out</ButtonLink>
    </>
  );
}
