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
import { createLocalSessionReviewService } from "../../local-synthetic/session-review-service.js";
import { createMeta } from "../api-envelope.js";
import { Authorize } from "./authorization-metadata.js";
import type { AuthenticatedRequest } from "./authorization.guard.js";
import { DATABASE_POOL } from "./authorization-tokens.js";
function scope(request: AuthenticatedRequest) {
  const c = request.actingContext!;
  const own = { accountId: c.identity.accountId, sessionId: c.sessionId };
  if (
    c.workspace === "organization" &&
    c.activeTenantValid &&
    c.activeTenantId &&
    c.authLevel === "elevated"
  ) {
    return { ...own, staff: { tenantId: c.activeTenantId, role: c.persona.actorRole } };
  }
  return own;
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
@Controller("api/session/review")
@ApiTags("session")
export class SessionReviewController {
  private readonly service: ReturnType<typeof createLocalSessionReviewService>;
  constructor(@Inject(DATABASE_POOL) pool: Pool) {
    this.service = createLocalSessionReviewService(pool);
  }
  @Get()
  @Authorize()
  @Header("Cache-Control", "no-store")
  async list(@Req() req: AuthenticatedRequest) {
    const data = await this.service.list(scope(req));
    if (!data) throw new NotFoundException();
    return envelope(req, data, "api.session.review");
  }
  @Post("remove")
  @Authorize()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async remove(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    if (!body || typeof body !== "object" || Array.isArray(body))
      throw new BadRequestException("Invalid security request");
    const value = body as Record<string, unknown>;
    if (
      Object.keys(value).length !== 3 ||
      (value.kind !== "session" && value.kind !== "device") ||
      typeof value.ref !== "string" ||
      !/^[0-9a-f]{64}$/.test(value.ref) ||
      typeof value.idempotencyKey !== "string" ||
      !localUuid.test(value.idempotencyKey)
    )
      throw new BadRequestException("Invalid security request");
    const result = await this.service.remove(scope(req), {
      kind: value.kind,
      ref: value.ref,
      idempotencyKey: value.idempotencyKey
    });
    if (!result) throw new NotFoundException();
    if (result.status === "denied") throw new ForbiddenException("Security action unavailable");
    return envelope(req, result, "api.session.review.remove");
  }
}
