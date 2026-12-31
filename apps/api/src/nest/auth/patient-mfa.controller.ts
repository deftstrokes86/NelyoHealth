import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  Post,
  Req,
  UnauthorizedException
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { createPatientMfaService } from "../../patient-mfa-service.js";
import type { Pool } from "pg";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import { DATABASE_POOL } from "./auth-tokens.js";

@Controller("api/auth/patient-mfa")
@ApiTags("auth")
export class PatientMfaController {
  private readonly mfa;
  constructor(@Inject(DATABASE_POOL) pool: Pool) {
    this.mfa = createPatientMfaService(pool);
  }

  @Get()
  @Authorize()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Read the current personal account authenticator status" })
  async status(@Req() req: AuthenticatedRequest) {
    const data = await this.mfa.status(req.actingContext!);
    if (!data) throw new UnauthorizedException("patient-authenticator-unavailable");
    return { data };
  }

  @Post("manage")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @ApiOperation({ summary: "Enroll, cancel, confirm or disable a personal account authenticator" })
  async manage(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const value = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const password = typeof value.password === "string" ? value.password : "";
    const code = typeof value.code === "string" && /^\d{6}$/.test(value.code) ? value.code : "";
    const allowed =
      value.action === "cancel"
        ? ["action"]
        : value.action === "start" || value.action === "recover-start"
          ? ["action", "password"]
          : ["action", "password", "code"];
    if (Object.keys(value).some((k) => !allowed.includes(k)))
      throw new UnauthorizedException("patient-authenticator-not-accepted");
    const ctx = req.actingContext!;
    const data =
      value.action === "cancel"
        ? await this.mfa.cancel(ctx)
        : value.action === "start"
          ? await this.mfa.start(ctx, password)
          : value.action === "confirm"
            ? await this.mfa.confirm(ctx, password, code)
            : value.action === "disable"
              ? await this.mfa.disable(ctx, password, code)
              : value.action === "recovery-codes"
                ? await this.mfa.recoveryCodes(ctx, password, code)
                : value.action === "recover-start"
                  ? await this.mfa.recoverStart(ctx, password)
                  : null;
    if (!data) throw new UnauthorizedException("patient-authenticator-not-accepted");
    return { data };
  }
}
