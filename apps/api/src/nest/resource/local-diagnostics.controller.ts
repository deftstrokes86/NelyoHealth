import { createDiagnosticManagementService } from "../../local-synthetic/diagnostic-management-service.js";
import { Body, Controller, Get, Header, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createLocalDiagnosticsService } from "../../local-synthetic/diagnostics-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import {
  RequestValidationException,
  ResourceUnavailableException,
  StateConflictException
} from "./resource-http.js";
import { RESOURCE_DATABASE_POOL } from "./resource-tokens.js";

@Controller("api/local-diagnostics")
@ApiExcludeController()
export class LocalDiagnosticsController {
  private readonly service;
  private readonly management;
  constructor(@Inject(RESOURCE_DATABASE_POOL) pool: Pool) {
    this.service = createLocalDiagnosticsService(pool);
    this.management = createDiagnosticManagementService(pool);
  }
  @Get("patient")
  @Authorize()
  @Header("Cache-Control", "no-store")
  async patient(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.patientStatus(req.actingContext!));
  }
  @Post("patient/request")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async request(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.wrap(await this.service.request(req.actingContext!, body));
  }
  @Post("patient/discover")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async discover(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.wrap(await this.service.discover(req.actingContext!, body));
  }
  @Post("patient/command")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async patientCommand(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.wrap(await this.service.patientCommand(req.actingContext!, body));
  }
  @Get("clinician")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async clinician(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.clinicianStatus(req.actingContext!));
  }
  @Post("clinician/issue")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async issue(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.wrap(await this.service.issue(req.actingContext!, body));
  }
  @Get("staff")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async staff(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.staffStatus(req.actingContext!));
  }
  @Post("staff/command")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async staffCommand(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.wrap(await this.service.staffCommand(req.actingContext!, body));
  }
  @Get("management")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async managementDashboard(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.management.dashboard(req.actingContext!));
  }
  @Post("management/command")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async managementCommand(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.wrap(await this.management.command(req.actingContext!, body));
  }
  private wrap<T>(value: T | null | "invalid" | "conflict") {
    if (value === null) throw new ResourceUnavailableException();
    if (value === "invalid") throw new RequestValidationException("invalid-diagnostic-command");
    if (value === "conflict") throw new StateConflictException("diagnostic-state-changed");
    return { data: value };
  }
}
