import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createPatientIntakeService } from "../../local-synthetic/patient-intake-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import {
  RequestValidationException,
  ResourceUnavailableException,
  StateConflictException
} from "./resource-http.js";
import { RESOURCE_DATABASE_POOL } from "./resource-tokens.js";

@Controller("api/local-patient-intake")
@ApiExcludeController()
export class PatientIntakeController {
  private readonly service;
  constructor(@Inject(RESOURCE_DATABASE_POOL) pool: Pool) {
    this.service = createPatientIntakeService(pool);
  }
  @Get("patient")
  @Authorize()
  @Header("Cache-Control", "no-store")
  async status(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.status(req.actingContext!));
  }
  @Post("patient/profile")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async profile(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.wrap(await this.service.saveProfile(req.actingContext!, body));
  }
  @Post("patient/submit")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async submit(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.wrap(await this.service.submit(req.actingContext!, body));
  }
  @Post("patient/withdraw")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async withdraw(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    return this.wrap(await this.service.withdraw(req.actingContext!, body));
  }
  @Get("reviewer")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async queue(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.queue(req.actingContext!));
  }
  @Post("reviewer/:id")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async review(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.wrap(await this.service.decide(req.actingContext!, id, body));
  }
  private wrap<T>(value: T | null | "invalid" | "conflict") {
    if (value === null) throw new ResourceUnavailableException();
    if (value === "invalid") throw new RequestValidationException("invalid-synthetic-intake");
    if (value === "conflict") throw new StateConflictException("intake-state-changed");
    return { data: value };
  }
}
