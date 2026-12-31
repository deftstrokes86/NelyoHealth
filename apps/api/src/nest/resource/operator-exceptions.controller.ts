import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createOperatorExceptionService } from "../../local-synthetic/operator-exception-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import {
  RequestValidationException,
  ResourceUnavailableException,
  StateConflictException
} from "./resource-http.js";
import { RESOURCE_DATABASE_POOL } from "./resource-tokens.js";

@Controller("api/local-operator-exceptions")
@ApiTags("operator")
export class OperatorExceptionsController {
  private readonly service;
  constructor(@Inject(RESOURCE_DATABASE_POOL) pool: Pool) {
    this.service = createOperatorExceptionService(pool);
  }
  @Get()
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List only synthetic tenant-scoped operational exceptions" })
  async queue(@Req() req: AuthenticatedRequest) {
    const data = await this.service.queue(req.actingContext!);
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
  @Post(":id")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @ApiOperation({
    summary: "Claim, escalate, accept handoff, reclaim or resolve a synthetic exception with audit"
  })
  async change(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: unknown) {
    const data = await this.service.change(req.actingContext!, id, body);
    if (data === "invalid") throw new RequestValidationException("invalid-exception-action");
    if (data === "conflict") throw new StateConflictException("exception-state-conflict");
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
}
