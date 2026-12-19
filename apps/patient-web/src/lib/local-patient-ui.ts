/** Server-side availability gate. This app workspace is synthetic and never hosted. */
export function localPatientUiEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.NELYO_DEPLOYMENT_ENV === "local" &&
    env.NELYO_LOCAL_PATIENT_UI === "1" &&
    !env.RENDER;
}
