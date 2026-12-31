import { Body, Controller, Get, Header, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createLocalFamilyFundingService } from "../../local-synthetic/family-funding-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import {
  RequestValidationException,
  ResourceUnavailableException,
  StateConflictException
} from "./resource-http.js";
import { RESOURCE_DATABASE_POOL } from "./resource-tokens.js";

@Controller("api/local-family-funding")
@ApiExcludeController()
export class LocalFamilyFundingController {
  private readonly service;
  constructor(@Inject(RESOURCE_DATABASE_POOL) pool: Pool) {
    this.service = createLocalFamilyFundingService(pool);
  }
  @Get()
  @Authorize()
  @Header("Cache-Control", "no-store")
  async list(@Req() req: AuthenticatedRequest) {
    const data = await this.service.list(req.actingContext!);
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
  @Post("commands")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async execute(@Req() req: AuthenticatedRequest, @Body() command: unknown) {
    const data = await this.service.execute(req.actingContext!, command);
    if (data === "invalid") throw new RequestValidationException("invalid-family-funding-command");
    if (data === "conflict") throw new StateConflictException("family-funding-state-conflict");
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
}
