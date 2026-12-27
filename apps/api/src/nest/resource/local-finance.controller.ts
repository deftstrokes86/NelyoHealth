import { Body, Controller, Get, Header, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createLocalFinanceService } from "../../local-synthetic/local-finance-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import {
  RequestValidationException,
  ResourceUnavailableException,
  StateConflictException
} from "./resource-http.js";
import { RESOURCE_DATABASE_POOL } from "./resource-tokens.js";

@Controller("api/local-finance")
@ApiTags("operator-finance")
export class LocalFinanceController {
  private readonly service;
  constructor(@Inject(RESOURCE_DATABASE_POOL) pool: Pool) {
    this.service = createLocalFinanceService(pool);
  }
  @Get()
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List synthetic finance ledger for configured local care tenant" })
  async list(@Req() req: AuthenticatedRequest) {
    const data = await this.service.list(req.actingContext!);
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
  @Post("commands")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @ApiOperation({
    summary:
      "Record synthetic payment, refund, reconciliation or payout tracking; never transfer funds"
  })
  async command(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const data = await this.service.execute(req.actingContext!, body);
    if (data === "invalid") throw new RequestValidationException("invalid-finance-command");
    if (data === "conflict") throw new StateConflictException("finance-command-conflict");
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
}
