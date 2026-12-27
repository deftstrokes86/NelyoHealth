import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createPatientSupportService } from "../../local-synthetic/patient-support-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import {
  RequestValidationException,
  ResourceUnavailableException,
  StateConflictException
} from "./resource-http.js";
import { RESOURCE_DATABASE_POOL } from "./resource-tokens.js";

/** Synthetic-only, minimal support metadata. No clinical record or MFA-reset endpoint. */
@Controller("api/local-patient-support")
@ApiExcludeController()
export class PatientSupportController {
  private readonly service;
  constructor(@Inject(RESOURCE_DATABASE_POOL) pool: Pool) {
    this.service = createPatientSupportService(pool);
  }

  @Get("patient")
  @Authorize()
  @Header("Cache-Control", "no-store")
  async ownCases(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.patientCases(req.actingContext!));
  }

  @Post("patient")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async request(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.wrap(await this.service.request(req.actingContext!, body));
  }

  @Post("patient/:id")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async patientChange(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: unknown
  ) {
    return this.wrap(await this.service.change(req.actingContext!, id, body, "patient"));
  }

  @Get("operator")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async operatorCases(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.operatorCases(req.actingContext!));
  }

  @Post("operator/:id")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async operatorChange(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: unknown
  ) {
    return this.wrap(await this.service.change(req.actingContext!, id, body, "operator"));
  }

  private wrap<T>(result: T | null | "invalid" | "conflict") {
    if (result === null) throw new ResourceUnavailableException();
    if (result === "invalid") throw new RequestValidationException("invalid-support-action");
    if (result === "conflict")
      throw new StateConflictException("support-state-or-participation-required");
    return { data: result };
  }
}
