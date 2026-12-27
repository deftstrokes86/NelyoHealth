/** Development-only adapter to the actual local patient API. No real data,
 * storage, provider SDK, or production URL. Mutations never retry silently. */
export type NativeSlot = { slotId: string; startsAt: string; endsAt: string; timeZone: string };
export type NativeAppointment = {
  appointmentId: string;
  startsAt: string;
  endsAt: string;
  timeZone: string;
  status: string;
  visitStatus?: string;
  patientSummary?: string;
  nextSteps?: string;
};
export class NativeCareError extends Error {
  constructor(
    readonly status: number,
    readonly code: string
  ) {
    super(code);
    this.name = "NativeCareError";
  }
}
export function nativeRehearsalOrigin(value: string | undefined): string | null {
  try {
    const url = new URL(value ?? "");
    if (
      url.protocol !== "http:" ||
      !["127.0.0.1", "10.0.2.2"].includes(url.hostname) ||
      !url.port ||
      url.pathname !== "/" ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}
type Fetcher = typeof fetch;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function createNativeCareClient(origin: string, transport: Fetcher = fetch) {
  const base = nativeRehearsalOrigin(origin);
  if (!base) throw new NativeCareError(0, "local-api-required");
  let session: string | null = null;
  async function request<T>(
    path: string,
    method = "GET",
    body?: unknown,
    authenticated = true
  ): Promise<T> {
    if (authenticated && !session) throw new NativeCareError(401, "sign-in-required");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let response: Response;
    try {
      response = await transport(base + path, {
        method,
        headers: {
          ...(body ? { "content-type": "application/json" } : {}),
          ...(authenticated && session ? { "x-nelyo-session": session } : {})
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
        redirect: "error"
      });
    } catch {
      throw new NativeCareError(0, "local-network-unavailable");
    } finally {
      clearTimeout(timer);
    }
    if (response.status === 204) return undefined as T;
    const payload = (await response.json().catch(() => null)) as {
      data?: unknown;
      errors?: { message?: string }[];
    } | null;
    if (!response.ok) {
      if (authenticated && response.status === 401) session = null;
      const code = payload?.errors?.[0]?.message;
      throw new NativeCareError(
        response.status,
        typeof code === "string" && /^[a-z0-9-]{1,80}$/.test(code) ? code : "request-not-accepted"
      );
    }
    if (!payload || !("data" in payload))
      throw new NativeCareError(response.status, "invalid-response");
    return payload.data as T;
  }
  function assertEmail(email: string) {
    if (!/^[^@\s]+@[^@\s]+\.invalid$/i.test(email) || email.length > 254)
      throw new NativeCareError(0, "synthetic-email-required");
  }
  return {
    async signIn(email: string, password: string, code?: string) {
      assertEmail(email);
      if (!password || password.length > 128 || (code && !/^\d{6}$/.test(code)))
        throw new NativeCareError(0, "invalid-credentials");
      if (session) throw new NativeCareError(409, "sign-out-first");
      const auth = await request<{ sessionId: string }>(
        "/api/auth/sessions",
        "POST",
        { email, password, patientTotpCode: code },
        false
      );
      if (!UUID.test(auth.sessionId)) throw new NativeCareError(0, "invalid-session");
      session = auth.sessionId;
      try {
        const context = await request<{ workspace: string; persona: { actorRole: string } }>(
          "/api/session/context"
        );
        if (context.workspace !== "personal" || context.persona.actorRole !== "patient")
          throw new NativeCareError(403, "patient-account-required");
      } catch (e) {
        try {
          if (session) await request("/api/auth/sessions/current", "DELETE");
        } finally {
          session = null;
        }
        throw e;
      }
    },
    async signOut() {
      try {
        if (session) await request("/api/auth/sessions/current", "DELETE");
      } finally {
        session = null;
      }
    },
    isSignedIn: () => Boolean(session),
    identity: () =>
      request<{ state: string; version: number }>("/api/local-identity-review/patient"),
    submitIdentity(evidence: string, version: number) {
      if (!/^SYN-ID-[A-Z0-9]{8}$/.test(evidence) || !Number.isSafeInteger(version) || version < 0)
        throw new NativeCareError(0, "synthetic-reference-required");
      return request<{ state: string; version: number }>(
        "/api/local-identity-review/patient",
        "POST",
        { evidence, version }
      );
    },
    slots: () => request<NativeSlot[]>("/api/care-journey/patient/slots"),
    consent: () => request<{ granted: boolean }>("/api/care-journey/patient/consent"),
    setConsent: (action: "grant" | "withdraw") =>
      request<{ granted: boolean }>("/api/care-journey/patient/consent", "POST", { action }),
    appointments: () => request<NativeAppointment[]>("/api/care-journey/patient/appointments"),
    book(slotId: string) {
      if (!UUID.test(slotId)) throw new NativeCareError(0, "invalid-slot");
      return request<{ appointmentId: string; status: string }>(
        "/api/care-journey/patient/appointments",
        "POST",
        { slotId }
      );
    }
  };
}
