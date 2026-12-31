import {
  Body,
  Controller,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  ServiceUnavailableException,
  UnauthorizedException
} from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createLocalLaboratoryMfaService } from "../../clinician-mfa-service.js";
import { Public } from "../authorization/authorization-metadata.js";
import { DATABASE_POOL } from "./auth-tokens.js";

@Controller("api/auth/laboratory-mfa")
@ApiExcludeController()
export class LaboratoryMfaController {
  private readonly technician;
  private readonly admin;
  constructor(@Inject(DATABASE_POOL) pool: Pool) {
    this.technician = createLocalLaboratoryMfaService(pool, "lab-technician");
    this.admin = createLocalLaboratoryMfaService(pool, "organization-admin");
  }
  private role(role: string) {
    if (role !== "staff" && role !== "management")
      throw new UnauthorizedException("laboratory-sign-in-not-accepted");
    const service = role === "staff" ? this.technician : this.admin;
    if (!service.enabled) throw new ServiceUnavailableException("laboratory-sign-in-unavailable");
    return service;
  }
  @Post(":role/start")
  @Public()
  @HttpCode(201)
  @Header("Cache-Control", "no-store")
  async start(@Param("role") role: string, @Body() body: { email?: unknown; password?: unknown }) {
    const token = await this.role(role).start(
      typeof body?.email === "string" ? body.email.trim() : "",
      typeof body?.password === "string" ? body.password : ""
    );
    if (!token) throw new UnauthorizedException("laboratory-sign-in-not-accepted");
    return { data: { challengeToken: token } };
  }
  @Post(":role/complete")
  @Public()
  @HttpCode(201)
  @Header("Cache-Control", "no-store")
  async complete(
    @Param("role") role: string,
    @Body() body: { challengeToken?: unknown; code?: unknown }
  ) {
    const id = await this.role(role).complete(
      typeof body?.challengeToken === "string" ? body.challengeToken : "",
      typeof body?.code === "string" ? body.code : ""
    );
    if (!id) throw new UnauthorizedException("laboratory-sign-in-not-accepted");
    return { data: { sessionId: id } };
  }
  @Post(":role/cancel")
  @Public()
  @HttpCode(204)
  @Header("Cache-Control", "no-store")
  async cancel(@Param("role") role: string, @Body() body: { challengeToken?: unknown }) {
    await this.role(role).cancel(
      typeof body?.challengeToken === "string" ? body.challengeToken : ""
    );
  }
}
