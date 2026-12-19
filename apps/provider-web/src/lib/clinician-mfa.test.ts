import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as signOut } from "../../app/api/auth/sign-out/route";
import { POST as signIn } from "../../app/api/auth/sign-in/route";
import { POST as clinicianMfa } from "../../app/api/auth/clinician-mfa/[action]/route";
import { clinicianMfaChallengeCookie, providerSessionCookie } from "./portal";

const web = "https://clinician.example.test";
const api = "https://api.example.test";
const challengeToken = "a".repeat(43);
const sessionId = randomUUID();
const fetchBackend = vi.fn<typeof fetch>();

function endpoint(path: string, body: object, cookie?: string, origin = web) {
  return new NextRequest(web + path, {
    method: "POST",
    headers: {
      host: "clinician.example.test",
      origin,
      "content-type": "application/json",
      ...(cookie ? { cookie } : {})
    },
    body: JSON.stringify(body)
  });
}

function complete(code: string, cookie?: string) {
  return clinicianMfa(
    endpoint("/api/auth/clinician-mfa/complete", { code, challengeToken: "not-from-browser" }, cookie),
    { params: Promise.resolve({ action: "complete" }) }
  );
}

function json(status: number, data: unknown) {
  return Response.json(data, { status });
}

function provedContext(authLevel: "elevated" | "primary") {
  return json(200, {
    data: {
      workspace: "organization",
      activeTenantValid: true,
      persona: { actorRoles: ["clinician"] },
      authLevel
    }
  });
}

beforeEach(() => {
  vi.stubEnv("NELYO_CLINICIAN_MFA_ENABLED", "1");
  vi.stubEnv("NELYO_PROVIDER_WEB_ORIGIN", web);
  vi.stubEnv("NELYO_API_BASE_URL", api);
  vi.stubEnv("NELYO_DEPLOYMENT_ENV", "local");
  vi.stubEnv("NELYO_LOCAL_CARE_JOURNEY_TENANT", randomUUID());
  fetchBackend.mockReset();
  vi.stubGlobal("fetch", fetchBackend);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("clinician authenticator BFF", () => {
  it("starts MFA instead of synthetic sign-in and holds the challenge only in a secure short cookie", async () => {
    fetchBackend.mockResolvedValueOnce(json(201, { data: { challengeToken } }));
    const response = await signIn(endpoint("/api/auth/sign-in", {
      email: "fixture@example.test",
      password: "fixture-password",
      clinicianDeviceProof: randomUUID()
    }));
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ step: "authenticator" });
    expect(response.cookies.get(providerSessionCookie)).toBeUndefined();
    expect(response.cookies.get(clinicianMfaChallengeCookie)).toMatchObject({
      value: challengeToken,
      httpOnly: true,
      secure: true,
      sameSite: "strict",
      maxAge: 300,
      path: "/"
    });
    expect(fetchBackend).toHaveBeenCalledTimes(1);
    expect(String(fetchBackend.mock.calls[0]?.[0])).toBe(api + "/api/auth/clinician-mfa/start");
    expect(fetchBackend.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ email: "fixture@example.test", password: "fixture-password" })
    );
  });

  it("never passes through upstream diagnostic details on a rejected password step", async () => {
    fetchBackend.mockResolvedValueOnce(json(401, { unexpectedDiagnostic: "internal-only" }));
    const response = await signIn(endpoint("/api/auth/sign-in", {
      email: "fixture@example.test",
      password: "incorrect"
    }));
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "credentials-not-accepted" });
    expect(response.cookies.get(providerSessionCookie)).toBeUndefined();
    expect(response.cookies.get(clinicianMfaChallengeCookie)?.maxAge).toBe(0);
  });

  it("requires a live cookie and a six-digit code before calling the API", async () => {
    const noCookie = await complete("012345");
    expect(noCookie.status).toBe(410);
    const badCode = await complete("12345", `${clinicianMfaChallengeCookie}=${challengeToken}`);
    expect(badCode.status).toBe(400);
    expect(fetchBackend).not.toHaveBeenCalled();
  });

  it("creates a portal cookie only after verified code and elevated clinician context", async () => {
    fetchBackend.mockResolvedValueOnce(json(201, { data: { sessionId } }));
    fetchBackend.mockResolvedValueOnce(provedContext("elevated"));
    const response = await complete("012345", `${clinicianMfaChallengeCookie}=${challengeToken}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ redirectPath: "/schedule" });
    expect(response.cookies.get(clinicianMfaChallengeCookie)?.maxAge).toBe(0);
    expect(response.cookies.get(providerSessionCookie)).toMatchObject({
      value: sessionId,
      httpOnly: true,
      secure: true,
      maxAge: 8 * 60 * 60
    });
    expect(fetchBackend.mock.calls[0]?.[1]?.body).toBe(
      JSON.stringify({ challengeToken, code: "012345" })
    );
    expect(fetchBackend.mock.calls[1]?.[1]?.headers).toEqual({ "x-nelyo-session": sessionId });
  });

  it("offers a retry for a rejected code without creating a session", async () => {
    fetchBackend.mockResolvedValueOnce(json(401, { data: null }));
    const response = await complete("012345", `${clinicianMfaChallengeCookie}=${challengeToken}`);
    expect(response.status).toBe(401);
    expect(response.cookies.get(providerSessionCookie)).toBeUndefined();
    expect(response.cookies.get(clinicianMfaChallengeCookie)).toBeUndefined();
  });

  it("revokes an unexpected primary-only completion and fails closed", async () => {
    fetchBackend.mockResolvedValueOnce(json(201, { data: { sessionId } }));
    fetchBackend.mockResolvedValueOnce(provedContext("primary"));
    fetchBackend.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const response = await complete("012345", `${clinicianMfaChallengeCookie}=${challengeToken}`);
    expect(response.status).toBe(403);
    expect(response.cookies.get(providerSessionCookie)).toBeUndefined();
    expect(response.cookies.get(clinicianMfaChallengeCookie)?.maxAge).toBe(0);
    expect(String(fetchBackend.mock.calls[2]?.[0])).toBe(api + "/api/auth/sessions/current");
    expect(fetchBackend.mock.calls[2]?.[1]?.method).toBe("DELETE");
  });

  it("clears an abandoned challenge without authenticating and enforces same-origin", async () => {
    const route = "/api/auth/clinician-mfa/cancel";
    const params = Promise.resolve({ action: "cancel" });
    const foreign = await clinicianMfa(endpoint(route, {}, undefined, api), { params });
    expect(foreign.status).toBe(403);
    const response = await clinicianMfa(endpoint(route, {}), { params });
    expect(response.status).toBe(200);
    expect(response.cookies.get(clinicianMfaChallengeCookie)?.maxAge).toBe(0);
    expect(response.cookies.get(providerSessionCookie)).toBeUndefined();
    expect(fetchBackend).not.toHaveBeenCalled();
  });

  it("forwards only the cookie-bound challenge on cancel and clears it during an outage", async () => {
    const route = "/api/auth/clinician-mfa/cancel";
    fetchBackend.mockRejectedValueOnce(new Error("network-unavailable"));
    const response = await clinicianMfa(
      endpoint(route, { challengeToken: "not-from-browser" }, `${clinicianMfaChallengeCookie}=${challengeToken}`),
      { params: Promise.resolve({ action: "cancel" }) }
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(String(fetchBackend.mock.calls[0]?.[0])).toBe(api + "/api/auth/clinician-mfa/cancel");
    expect(fetchBackend.mock.calls[0]?.[1]?.body).toBe(JSON.stringify({ challengeToken }));
    expect(response.cookies.get(clinicianMfaChallengeCookie)?.maxAge).toBe(0);
    expect(response.cookies.get(providerSessionCookie)).toBeUndefined();
  });

  it("ends the current session and clears both cookies with a same-origin redirect", async () => {
    fetchBackend.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const response = await signOut(
      endpoint("/api/auth/sign-out", {}, `${providerSessionCookie}=${sessionId}; ${clinicianMfaChallengeCookie}=${challengeToken}`)
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/sign-in");
    expect(fetchBackend.mock.calls[0]?.[1]).toMatchObject({
      method: "DELETE",
      headers: { "x-nelyo-session": sessionId }
    });
    expect(response.cookies.get(providerSessionCookie)).toMatchObject({ maxAge: 0, secure: true });
    expect(response.cookies.get(clinicianMfaChallengeCookie)?.maxAge).toBe(0);
  });

  it("preserves local synthetic sign-in only when MFA is disabled", async () => {
    vi.stubEnv("NELYO_CLINICIAN_MFA_ENABLED", "0");
    fetchBackend.mockResolvedValueOnce(json(201, { data: { requiresChallenge: false, sessionId } }));
    fetchBackend.mockResolvedValueOnce(provedContext("primary"));
    const response = await signIn(endpoint("/api/auth/sign-in", {
      email: "fixture@example.test",
      password: "fixture-password",
      clinicianDeviceProof: randomUUID()
    }));
    expect(response.status).toBe(200);
    expect(response.cookies.get(providerSessionCookie)?.value).toBe(sessionId);
    expect(String(fetchBackend.mock.calls[0]?.[0])).toBe(api + "/api/auth/sessions");
    expect((await complete("012345", `${clinicianMfaChallengeCookie}=${challengeToken}`)).status).toBe(404);
  });
});
