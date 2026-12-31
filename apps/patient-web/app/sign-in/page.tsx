import SignInClient from "./sign-in-client";
export const dynamic = "force-dynamic";
export default async function SignInPage({
  searchParams
}: {
  searchParams?: Promise<{ reason?: string }>;
}) {
  const query = await searchParams;
  return <SignInClient sessionEnded={query?.reason === "session-ended"} />;
}
