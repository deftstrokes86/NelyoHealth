import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createClinicManagementService } from "../../local-synthetic/clinic-management-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import {
  RequestValidationException,
  ResourceUnavailableException,
  StateConflictException
} from "./resource-http.js";
import { RESOURCE_DATABASE_POOL } from "./resource-tokens.js";

@Controller("api/local-clinic-management")
@ApiTags("operator")
export class ClinicManagementController {
  private readonly service;
  constructor(@Inject(RESOURCE_DATABASE_POOL) pool: Pool) {
    this.service = createClinicManagementService(pool);
  }
  @Get()
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List the operator tenant's own synthetic partner clinics" })
  async list(@Req() req: AuthenticatedRequest) {
    const data = await this.service.list(req.actingContext!);
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
  @Get(":id")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Read clinic-scoped operational facility, staff and slot references" })
  async detail(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    const data = await this.service.detail(req.actingContext!, id);
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
  @Post()
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(201)
  @ApiOperation({ summary: "Register a pending synthetic partner clinic and facility" })
  async create(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const data = await this.service.create(req.actingContext!, body);
    if (data === "invalid") throw new RequestValidationException("invalid-clinic-fixture");
    if (data === "conflict") throw new StateConflictException("clinic-fixture-conflict");
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
  @Post(":id")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @ApiOperation({
    summary: "Versioned clinic lifecycle, non-clinical staff, facility or availability operations"
  })
  async change(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: unknown) {
    const data = await this.service.change(req.actingContext!, id, body);
    if (data === "invalid") throw new RequestValidationException("invalid-clinic-action");
    if (data === "conflict") throw new StateConflictException("clinic-state-conflict");
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
}
