import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createLocalClinicalRecordsService } from "../../local-synthetic/clinical-records-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import {
  RequestValidationException,
  ResourceUnavailableException,
  StateConflictException
} from "./resource-http.js";
import { RESOURCE_DATABASE_POOL } from "./resource-tokens.js";

@Controller("api/local-clinical-records")
@ApiExcludeController()
export class LocalClinicalRecordsController {
  private readonly service;
  constructor(@Inject(RESOURCE_DATABASE_POOL) pool: Pool) {
    this.service = createLocalClinicalRecordsService(pool);
  }
  @Get("patient")
  @Authorize()
  @Header("Cache-Control", "no-store")
  async patient(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.list(req.actingContext!, "patient"));
  }
  @Post("patient/:id")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async patientCommand(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: unknown
  ) {
    return this.wrap(await this.service.command(req.actingContext!, "patient", id, body));
  }
  @Get("clinician")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async clinician(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.list(req.actingContext!, "clinician"));
  }
  @Post("clinician/:id")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async clinicianCommand(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: unknown
  ) {
    return this.wrap(await this.service.command(req.actingContext!, "clinician", id, body));
  }
  private wrap<T>(result: T | null | "invalid" | "conflict") {
    if (result === null) throw new ResourceUnavailableException();
    if (result === "invalid")
      throw new RequestValidationException("invalid-fixture-clinical-record-command");
    if (result === "conflict")
      throw new StateConflictException("clinical-record-state-or-scope-changed");
    return { data: result };
  }
}
