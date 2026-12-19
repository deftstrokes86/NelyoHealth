import {
  Body,
  Controller,
  Header,
  HttpCode,
  Inject,
  Post,
  ServiceUnavailableException,
  UnauthorizedException
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { ClinicianMfaService } from "../../clinician-mfa-service.js";
import { Public } from "../authorization/authorization-metadata.js";
import { CLINICIAN_MFA } from "./auth-tokens.js";

@Controller("api/auth/clinician-mfa")
@ApiTags("auth")
export class ClinicianMfaController {
  constructor(@Inject(CLINICIAN_MFA) private readonly mfa: ClinicianMfaService) {}

  @Post("start")
  @Public()
  @Header("Cache-Control", "no-store")
  @HttpCode(201)
  @ApiOperation({ summary: "Verify the clinician password and issue an authenticator challenge" })
  async start(@Body() body: { email?: unknown; password?: unknown }) {
    if (!this.mfa.enabled) throw new ServiceUnavailableException("clinician-sign-in-unavailable");
    const token = await this.mfa.start(
      typeof body?.email === "string" ? body.email.trim() : "",
      typeof body?.password === "string" ? body.password : ""
    );
    if (!token) throw new UnauthorizedException("clinician-sign-in-not-accepted");
    return { data: { challengeToken: token } };
  }

  @Post("complete")
  @Public()
  @Header("Cache-Control", "no-store")
  @HttpCode(201)
  @ApiOperation({ summary: "Create a clinician session after verifying the authenticator" })
  async complete(@Body() body: { challengeToken?: unknown; code?: unknown }) {
    if (!this.mfa.enabled) throw new ServiceUnavailableException("clinician-sign-in-unavailable");
    const sessionId = await this.mfa.complete(
      typeof body?.challengeToken === "string" ? body.challengeToken : "",
      typeof body?.code === "string" ? body.code : ""
    );
    if (!sessionId) throw new UnauthorizedException("authenticator-not-accepted");
    return { data: { sessionId } };
  }
  @Post("cancel")
  @Public()
  @Header("Cache-Control", "no-store")
  @HttpCode(204)
  @ApiOperation({ summary: "Cancel the opaque clinician MFA challenge" })
  async cancel(@Body() body: { challengeToken?: unknown }): Promise<void> {
    await this.mfa.cancel(typeof body?.challengeToken === "string" ? body.challengeToken : "");
  }
}
