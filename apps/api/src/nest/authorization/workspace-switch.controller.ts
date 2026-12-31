import {
  BadRequestException,
  Body,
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
import { ApiTags } from "@nestjs/swagger";
import type { Pool } from "pg";
import { localUuid } from "../../local-synthetic/synthetic-identity-rules.js";
import { createLocalWorkspaceSwitchService } from "../../local-synthetic/workspace-switch-service.js";
import { createMeta } from "../api-envelope.js";
import { Authorize } from "./authorization-metadata.js";
import type { AuthenticatedRequest } from "./authorization.guard.js";
import { DATABASE_POOL } from "./authorization-tokens.js";

function actor(request: AuthenticatedRequest) {
  const c = request.actingContext!;
  return {
    accountId: c.identity.accountId,
    sessionId: c.sessionId,
    actorRole: c.persona.actorRole,
    workspace: c.workspace,
    activeTenantId: c.activeTenantId
  };
}
function envelope(request: AuthenticatedRequest, data: unknown, action: string) {
  return {
    data,
    meta: createMeta(
      request.requestId ?? "missing-request-id",
      request.correlationId ?? "missing-correlation-id",
      action,
      "resolved"
    ),
    errors: []
  };
}

@Controller("api/session")
@ApiTags("session")
export class WorkspaceSwitchController {
  private readonly service: ReturnType<typeof createLocalWorkspaceSwitchService>;
  constructor(@Inject(DATABASE_POOL) pool: Pool) {
    this.service = createLocalWorkspaceSwitchService(pool);
  }

  @Get("workspace-options")
  @Authorize()
  @Header("Cache-Control", "no-store")
  async options(@Req() request: AuthenticatedRequest) {
    const result = await this.service.options(actor(request));
    if (!result) throw new NotFoundException();
    return envelope(request, result, "api.session.workspace-options");
  }

  @Post("workspace-switch")
  @Authorize()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async switch(@Req() request: AuthenticatedRequest, @Body() body: unknown) {
    if (!body || typeof body !== "object" || Array.isArray(body))
      throw new BadRequestException("Invalid workspace request");
    const fields = body as Record<string, unknown>;
    if (
      Object.keys(fields).length !== 2 ||
      !("targetTenantId" in fields) ||
      (fields.targetTenantId !== null &&
        (typeof fields.targetTenantId !== "string" || !localUuid.test(fields.targetTenantId))) ||
      typeof fields.idempotencyKey !== "string" ||
      !localUuid.test(fields.idempotencyKey)
    )
      throw new BadRequestException("Invalid workspace request");
    const result = await this.service.switchWorkspace(actor(request), {
      targetTenantId: fields.targetTenantId,
      idempotencyKey: fields.idempotencyKey
    } as { targetTenantId: string | null; idempotencyKey: string });
    if (!result) throw new NotFoundException();
    if (result.status === "denied") throw new ForbiddenException("Workspace unavailable");
    return envelope(request, result, "api.session.workspace-switch");
  }
}
