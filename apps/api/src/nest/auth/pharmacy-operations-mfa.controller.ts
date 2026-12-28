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
import type { Pool } from "pg";
import { createLocalPharmacyOperationsMfaService } from "../../clinician-mfa-service.js";
import { Public } from "../authorization/authorization-metadata.js";
import { DATABASE_POOL } from "./auth-tokens.js";

@Controller("api/auth/pharmacy-operations-mfa")
@ApiTags("auth")
export class PharmacyOperationsMfaController {
  private readonly mfa;
  constructor(@Inject(DATABASE_POOL) pool: Pool) {
    this.mfa = createLocalPharmacyOperationsMfaService(pool);
  }
  @Post("start")
  @Public()
  @HttpCode(201)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Start a local synthetic pharmacy operations authenticator challenge" })
  async start(@Body() body: { email?: unknown; password?: unknown }) {
    if (!this.mfa.enabled)
      throw new ServiceUnavailableException("pharmacy-operations-sign-in-unavailable");
    const token = await this.mfa.start(
      typeof body?.email === "string" ? body.email.trim() : "",
      typeof body?.password === "string" ? body.password : ""
    );
    if (!token) throw new UnauthorizedException("pharmacy-operations-sign-in-not-accepted");
    return { data: { challengeToken: token } };
  }
  @Post("complete")
  @Public()
  @HttpCode(201)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Verify a local synthetic pharmacy operations authenticator" })
  async complete(@Body() body: { challengeToken?: unknown; code?: unknown }) {
    if (!this.mfa.enabled)
      throw new ServiceUnavailableException("pharmacy-operations-sign-in-unavailable");
    const id = await this.mfa.complete(
      typeof body?.challengeToken === "string" ? body.challengeToken : "",
      typeof body?.code === "string" ? body.code : ""
    );
    if (!id) throw new UnauthorizedException("pharmacy-operations-sign-in-not-accepted");
    return { data: { sessionId: id } };
  }
  @Post("cancel")
  @Public()
  @HttpCode(204)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Cancel a local synthetic pharmacy operations challenge" })
  async cancel(@Body() body: { challengeToken?: unknown }) {
    await this.mfa.cancel(typeof body?.challengeToken === "string" ? body.challengeToken : "");
  }
}
