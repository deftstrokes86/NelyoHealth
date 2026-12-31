import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Inject,
  NotFoundException,
  Post,
  Req
} from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { Pool } from "pg";
import {
  createLocalAccountSettingsService,
  validAccountPreferences
} from "../../local-synthetic/account-settings-service.js";
import { createMeta } from "../api-envelope.js";
import { Authorize } from "./authorization-metadata.js";
import type { AuthenticatedRequest } from "./authorization.guard.js";
import { DATABASE_POOL } from "./authorization-tokens.js";
function scope(req: AuthenticatedRequest) {
  const c = req.actingContext!;
  return { accountId: c.identity.accountId, sessionId: c.sessionId };
}
function envelope(req: AuthenticatedRequest, data: unknown, tag: string) {
  return {
    data,
    meta: createMeta(
      req.requestId ?? "missing-request-id",
      req.correlationId ?? "missing-correlation-id",
      tag,
      "resolved"
    ),
    errors: []
  };
}
@Controller("api/session/local-account-settings")
@ApiExcludeController()
export class AccountSettingsController {
  private readonly service;
  constructor(@Inject(DATABASE_POOL) pool: Pool) {
    this.service = createLocalAccountSettingsService(pool);
  }
  @Get()
  @Authorize()
  @Header("Cache-Control", "no-store")
  async read(@Req() req: AuthenticatedRequest) {
    const data = await this.service.read(scope(req));
    if (!data) throw new NotFoundException();
    return envelope(req, data, "api.session.local-account-settings");
  }
  @Post()
  @Authorize()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async save(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    if (!validAccountPreferences(body))
      throw new BadRequestException("Invalid account preferences");
    const result = await this.service.save(scope(req), body);
    if (!result) throw new NotFoundException();
    if (result.status === "denied") throw new ForbiddenException();
    if (result.status === "conflict")
      throw new ConflictException("Preferences changed; refresh first");
    return envelope(req, result, "api.session.local-account-settings.save");
  }
}
