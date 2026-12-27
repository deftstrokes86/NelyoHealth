import { Body, Controller, Get, Header, HttpCode, Inject, Post, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Pool } from "pg";
import {
  readLocalNotificationMonitor,
  readLocalNotificationPreference,
  runLocalSyntheticNotificationSweep,
  setLocalNotificationPreference
} from "@nelyohealth/database";
import {
  operatorContextAllowed,
  operatorHasCapabilityInTransaction
} from "../../local-synthetic/operator-capabilities.js";
import { isPatient } from "../../local-synthetic/synthetic-identity-rules.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import { RequestValidationException, ResourceUnavailableException } from "./resource-http.js";
import { RESOURCE_DATABASE_POOL } from "./resource-tokens.js";

@Controller("api/local-notifications")
@ApiTags("local-notifications")
export class LocalNotificationsController {
  constructor(@Inject(RESOURCE_DATABASE_POOL) private readonly pool: Pool) {}

  @Get("preferences")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Read verified patient's own local notification opt-in" })
  async preference(@Req() req: AuthenticatedRequest) {
    const ctx = req.actingContext!;
    const data =
      isPatient(ctx) && ctx.activeTenantId === null
        ? await readLocalNotificationPreference(
            this.pool,
            ctx.identity.accountId,
            ctx.identity.personId,
            ctx.sessionId
          )
        : null;
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }

  @Post("preferences")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @ApiOperation({ summary: "Change only the current synthetic patient's notification opt-in" })
  async setPreference(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const ctx = req.actingContext!;
    if (!isPatient(ctx) || ctx.activeTenantId !== null) throw new ResourceUnavailableException();
    const value = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    if (Object.keys(value).length !== 1 || typeof value.enabled !== "boolean")
      throw new RequestValidationException("invalid-notification-preference");
    const data = await setLocalNotificationPreference(
      this.pool,
      ctx.identity.accountId,
      ctx.identity.personId,
      ctx.sessionId,
      value.enabled
    );
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }

  @Get("monitor")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Read aggregate local notification delivery health, never patient details"
  })
  async monitor(@Req() req: AuthenticatedRequest) {
    const ctx = req.actingContext!;
    if (!operatorContextAllowed(this.pool, ctx)) throw new ResourceUnavailableException();
    const data = await readLocalNotificationMonitor(this.pool, (client) =>
      operatorHasCapabilityInTransaction(client, ctx, "notifications.read")
    );
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }

  @Post("sweep")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @ApiOperation({
    summary: "Run bounded local scheduling/retry rehearsal with no outbound delivery"
  })
  async sweep(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const ctx = req.actingContext!;
    if (!operatorContextAllowed(this.pool, ctx)) throw new ResourceUnavailableException();
    if (body !== undefined && (!body || typeof body !== "object" || Object.keys(body).length !== 0))
      throw new RequestValidationException("invalid-notification-sweep");
    const data = await runLocalSyntheticNotificationSweep(this.pool, {
      actorAccountRef: ctx.identity.accountId,
      authorize: (client) => operatorHasCapabilityInTransaction(client, ctx, "notifications.manage")
    });
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
}
