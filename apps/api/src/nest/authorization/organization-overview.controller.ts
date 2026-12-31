import { Controller, Get, Header, Inject, NotFoundException, Req } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createLocalOrganizationOverviewService } from "../../local-synthetic/organization-overview-service.js";
import { createMeta } from "../api-envelope.js";
import { Authorize } from "./authorization-metadata.js";
import type { AuthenticatedRequest } from "./authorization.guard.js";
import { DATABASE_POOL } from "./authorization-tokens.js";
@Controller("api/session")
@ApiTags("session")
export class OrganizationOverviewController {
  private readonly service: ReturnType<typeof createLocalOrganizationOverviewService>;
  constructor(@Inject(DATABASE_POOL) pool: Pool) {
    this.service = createLocalOrganizationOverviewService(pool);
  }
  @Get("organization-overview")
  @Authorize()
  @Header("Cache-Control", "no-store")
  async overview(@Req() request: AuthenticatedRequest) {
    const ctx = request.actingContext!;
    if (ctx.workspace !== "organization" || !ctx.activeTenantValid || ctx.authLevel !== "elevated")
      throw new NotFoundException();
    const data = await this.service.overview({
      accountId: ctx.identity.accountId,
      sessionId: ctx.sessionId
    });
    if (!data) throw new NotFoundException();
    return {
      data,
      meta: createMeta(
        request.requestId ?? "missing-request-id",
        request.correlationId ?? "missing-correlation-id",
        "api.session.organization-overview",
        "resolved"
      ),
      errors: []
    };
  }
}
