import { Suspense } from "react";
import { publicSignup } from "@/lib/signup-config";
import { LoginForm } from "./login-form";

// The flag is read per request: one image serves deployments with and without public sign-up.
export const dynamic = "force-dynamic";

// useSearchParams needs a Suspense boundary.
export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm signup={publicSignup()} />
    </Suspense>
  );
}
