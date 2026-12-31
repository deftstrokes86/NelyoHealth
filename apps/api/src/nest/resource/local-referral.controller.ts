import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createLocalReferralService } from "../../local-synthetic/referral-service.js";
import { isPatient } from "../../local-synthetic/synthetic-identity-rules.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import {
  RequestValidationException,
  ResourceUnavailableException,
  StateConflictException
} from "./resource-http.js";
import { RESOURCE_DATABASE_POOL } from "./resource-tokens.js";

@Controller("api/local-referrals")
@ApiExcludeController()
export class LocalReferralController {
  private readonly service;
  constructor(@Inject(RESOURCE_DATABASE_POOL) pool: Pool) {
    this.service = createLocalReferralService(pool);
  }
  @Get("directory")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async directory(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.directory(req.actingContext!));
  }
  @Post("issue/:id")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async issue(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.wrap(await this.service.issue(req.actingContext!, id, body));
  }
  @Get()
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async list(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.list(req.actingContext!));
  }
  @Post("transition/:id")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async transition(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: unknown
  ) {
    return this.wrap(await this.service.transition(req.actingContext!, id, body));
  }
  @Get("patient")
  @Authorize()
  @Header("Cache-Control", "no-store")
  async patient(@Req() req: AuthenticatedRequest) {
    const ctx = req.actingContext!;
    if (!isPatient(ctx)) throw new ResourceUnavailableException();
    return this.wrap(await this.service.list(ctx));
  }
  @Post("patient/transition/:id")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async patientTransition(
    @Req() req: AuthenticatedRequest,
    @Param("id") id: string,
    @Body() body: unknown
  ) {
    const ctx = req.actingContext!;
    if (!isPatient(ctx)) throw new ResourceUnavailableException();
    return this.wrap(await this.service.transition(ctx, id, body));
  }
  @Get("acute")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async acute(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.acuteQueue(req.actingContext!));
  }
  @Post("acute/open/:id")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async open(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.wrap(await this.service.openIntakeEscalation(req.actingContext!, id, body));
  }
  @Post("acute/transition/:id")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async advance(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: unknown) {
    return this.wrap(await this.service.advanceAcute(req.actingContext!, id, body));
  }
  private wrap<T>(result: T | null | "invalid" | "conflict") {
    if (result === null) throw new ResourceUnavailableException();
    if (result === "invalid")
      throw new RequestValidationException("invalid-fixture-referral-command");
    if (result === "conflict") throw new StateConflictException("referral-state-or-scope-changed");
    return { data: result };
  }
}
