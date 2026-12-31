import SignInClient from "./sign-in-client";
export const dynamic = "force-dynamic";
export default async function SignInPage({
  searchParams
}: {
  searchParams?: Promise<{ reason?: string }>;
}) {
  const query = await searchParams;
  return (
    <SignInClient
      sessionEnded={query?.reason === "session-ended"}
      recoveryEnabled={
        process.env.NELYO_DEPLOYMENT_ENV === "local" &&
        !process.env.RENDER &&
        process.env.NELYO_LOCAL_PATIENT_MFA === "1" &&
        process.env.NELYO_LOCAL_PATIENT_RECOVERY === "1"
      }
    />
  );
}
