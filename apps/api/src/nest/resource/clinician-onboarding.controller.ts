import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createClinicianOnboardingService } from "../../local-synthetic/clinician-onboarding-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import {
  RequestValidationException,
  ResourceUnavailableException,
  StateConflictException
} from "./resource-http.js";
import { RESOURCE_DATABASE_POOL } from "./resource-tokens.js";

@Controller("api/local-clinician-onboarding")
@ApiTags("operator")
export class ClinicianOnboardingController {
  private readonly service;
  constructor(@Inject(RESOURCE_DATABASE_POOL) pool: Pool) {
    this.service = createClinicianOnboardingService(pool);
  }
  @Get("applicant")
  @Authorize({ minAuthLevel: "elevated" })
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Read own synthetic clinician application" })
  async applicant(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.applicant(req.actingContext!));
  }
  @Post("applicant")
  @Authorize({ minAuthLevel: "elevated" })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @ApiOperation({ summary: "Submit or correct own synthetic clinician application" })
  async submit(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.wrap(await this.service.submit(req.actingContext!, body));
  }
  @Get("reviewer")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List synthetic applications within the configured target tenant" })
  async queue(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.queue(req.actingContext!));
  }
  @Post("reviewer/:id")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @ApiOperation({
    summary: "Review, approve, suspend or reinstate synthetic clinician application"
  })
  async change(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.wrap(await this.service.change(req.actingContext!, id, body));
  }
  private wrap<T>(result: T | null | "invalid" | "conflict") {
    if (result === null) throw new ResourceUnavailableException();
    if (result === "invalid")
      throw new RequestValidationException("invalid-clinician-onboarding-input");
    if (result === "conflict")
      throw new StateConflictException("clinician-onboarding-state-conflict");
    return { data: result };
  }
}
