import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { SignInForm } from "@/components/sign-in-form";
import { enabledSocialProviders } from "@/lib/social";

// Server page: only providers with both env keys set get a button (an
// unconfigured one used to 500 at /api/auth/sign-in/social). See lib/social.ts.
// Already signed in? Straight to the dashboard — no dead-end form.
export default async function SignInPage() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (session) redirect("/dashboard");
  return <SignInForm providers={enabledSocialProviders()} />;
}
