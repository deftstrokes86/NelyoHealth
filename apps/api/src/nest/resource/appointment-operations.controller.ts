import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createAppointmentOperationsService } from "../../local-synthetic/appointment-operations-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import {
  RequestValidationException,
  ResourceUnavailableException,
  StateConflictException
} from "./resource-http.js";
import { RESOURCE_DATABASE_POOL } from "./resource-tokens.js";

@Controller("api/local-appointment-operations")
@ApiTags("appointment-operations")
export class AppointmentOperationsController {
  private readonly service;
  constructor(@Inject(RESOURCE_DATABASE_POOL) pool: Pool) {
    this.service = createAppointmentOperationsService(pool);
  }
  @Get("patient")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List synthetic patient-owned bookings and available actions" })
  async patient(@Req() req: AuthenticatedRequest) {
    return this.result(await this.service.patientAppointments(req.actingContext!));
  }
  @Get("patient/:id/replacement-slots")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List future open slots for the patient's already assigned clinician" })
  async replacementSlots(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.result(await this.service.replacementSlots(req.actingContext!, id));
  }
  @Post("patient/:id/reschedule")
  @Authorize()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Atomically reschedule a patient-owned upcoming appointment" })
  async reschedule(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: unknown
  ) {
    return this.result(await this.service.reschedule(req.actingContext!, id, body));
  }
  @Post("patient/:id/cancel")
  @Authorize()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Atomically cancel a patient-owned upcoming appointment" })
  async cancel(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.result(await this.service.cancel(req.actingContext!, id, body));
  }
  @Get("clinician")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List assigned synthetic bookings and elapsed no-show windows" })
  async clinician(@Req() req: AuthenticatedRequest) {
    return this.result(await this.service.clinicianAppointments(req.actingContext!));
  }
  @Post("clinician/:id/no-show")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Mark the assigned elapsed, unstarted consultation as no-show, with live consent"
  })
  async noShow(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.result(await this.service.noShow(req.actingContext!, id, body));
  }
  @Get("operator")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Read appointment operational metadata for the authorized operator tenant only"
  })
  async oversight(@Req() req: AuthenticatedRequest) {
    return this.result(await this.service.operatorOverview(req.actingContext!));
  }
  @Post("operator/:id/exception")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Raise a deduplicated appointment exception without changing clinical state"
  })
  async exception(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: unknown
  ) {
    return this.result(await this.service.raiseException(req.actingContext!, id, body));
  }
  private result<T>(data: T | null | "invalid" | "conflict") {
    if (data === null) throw new ResourceUnavailableException();
    if (data === "invalid") throw new RequestValidationException("invalid-appointment-operation");
    if (data === "conflict") throw new StateConflictException("appointment-operation-conflict");
    return { data };
  }
}
