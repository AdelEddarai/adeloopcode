import { SignInForm } from "@/components/sign-in-form";
import { enabledSocialProviders } from "@/lib/social";

// Server page: only providers with both env keys set get a button (an
// unconfigured one used to 500 at /api/auth/sign-in/social). See lib/social.ts.
export default function SignInPage() {
  return <SignInForm providers={enabledSocialProviders()} />;
}
