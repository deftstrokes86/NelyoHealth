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
import { createLocalContactVerificationService } from "../../local-synthetic/contact-verification-service.js";
import { staffRecoveryForContext } from "../../clinician-mfa-service.js";
import { createPgAccountOnboarding } from "../../account-onboarding-service.js";
import {
  createLocalAccountSettingsService,
  validAccountPreferences
} from "../../local-synthetic/account-settings-service.js";
import { createMeta } from "../api-envelope.js";
import { Authorize } from "./authorization-metadata.js";
import type { AuthenticatedRequest } from "./authorization.guard.js";
import { DATABASE_POOL } from "./authorization-tokens.js";
function scope(req: AuthenticatedRequest, allowStaff = false) {
  const c = req.actingContext!;
  const own = { accountId: c.identity.accountId, sessionId: c.sessionId };
  if (
    allowStaff &&
    c.workspace === "organization" &&
    c.activeTenantValid &&
    c.activeTenantId &&
    c.authLevel === "elevated"
  ) {
    return { ...own, staff: { tenantId: c.activeTenantId, role: c.persona.actorRole } };
  }
  return own;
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
  private readonly contact;
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {
    this.service = createLocalAccountSettingsService(pool);
    this.contact = createLocalContactVerificationService(pool);
  }
  @Get()
  @Authorize()
  @Header("Cache-Control", "no-store")
  async read(@Req() req: AuthenticatedRequest) {
    const data = await this.service.read(scope(req, true));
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
    const result = await this.service.save(scope(req, true), body);
    if (!result) throw new NotFoundException();
    if (result.status === "denied") throw new ForbiddenException();
    if (result.status === "conflict")
      throw new ConflictException("Preferences changed; refresh first");
    return envelope(req, result, "api.session.local-account-settings.save");
  }
  @Post("password-reset")
  @Authorize()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async requestOwnReset(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    // No caller-supplied account or destination. Local synthetic email only.
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 0)
      throw new BadRequestException("Invalid request");
    if (
      !process.env.NELYO_SYNTHETIC_AUTH_MAIL_FILE ||
      process.env.RENDER ||
      process.env.NELYO_DEPLOYMENT_ENV !== "local"
    )
      throw new NotFoundException();
    const account = await this.service.read(scope(req));
    if (!account) throw new NotFoundException();
    await createPgAccountOnboarding(this.pool).request(account.loginEmail, "password-reset");
    return envelope(
      req,
      { status: "accepted" },
      "api.session.local-account-settings.password-reset"
    );
  }
  @Get("contact")
  @Authorize()
  @Header("Cache-Control", "no-store")
  async contactStatus(@Req() req: AuthenticatedRequest) {
    const data = await this.contact.status(scope(req, true));
    if (!data) throw new NotFoundException();
    return envelope(req, data, "api.session.local-account-settings.contact");
  }
  @Post("contact")
  @Authorize()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async contactAction(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    if (!body || typeof body !== "object" || Array.isArray(body))
      throw new BadRequestException("Invalid contact request");
    const v = body as Record<string, unknown>;
    const result =
      v.action === "start" && Object.keys(v).length === 3
        ? await this.contact.start(scope(req, true), v.email, v.password)
        : v.action === "verify" && Object.keys(v).length === 2
          ? await this.contact.verify(scope(req, true), v.token)
          : undefined;
    if (result === undefined) throw new BadRequestException("Invalid contact request");
    if (!result) throw new NotFoundException();
    if (result.status === "denied")
      throw new ForbiddenException("Contact verification not accepted");
    return envelope(req, result, "api.session.local-account-settings.contact.action");
  }
  private recovery(req: AuthenticatedRequest) {
    const own = scope(req, true);
    if (!("staff" in own)) throw new NotFoundException();
    const svc = staffRecoveryForContext(this.pool, own.staff.tenantId, own.staff.role);
    if (!svc?.recoveryEnabled()) throw new NotFoundException();
    return { svc, own };
  }
  @Get("staff-recovery")
  @Authorize()
  @Header("Cache-Control", "no-store")
  async staffRecoveryStatus(@Req() req: AuthenticatedRequest) {
    const { svc, own } = this.recovery(req);
    const data = await svc.recoveryStatus(own);
    if (!data) throw new NotFoundException();
    return envelope(req, data, "api.session.local-account-settings.staff-recovery");
  }
  @Post("staff-recovery")
  @Authorize()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async staffRecoveryAction(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const { svc, own } = this.recovery(req);
    if (!body || typeof body !== "object" || Array.isArray(body))
      throw new BadRequestException("Invalid recovery request");
    const v = body as Record<string, unknown>;
    if (typeof v.password !== "string" || !v.password || v.password.length > 128)
      throw new BadRequestException("Invalid recovery proof");
    let data;
    if (
      ["issue", "confirm"].includes(String(v.action)) &&
      Object.keys(v).length === 3 &&
      typeof v.code === "string" &&
      /^\d{6}$/.test(v.code)
    ) {
      data =
        v.action === "issue"
          ? await svc.recoveryCodes(own, v.password, v.code)
          : await svc.recoverConfirm(own, v.password, v.code);
    } else if (Object.keys(v).length === 2 && (v.action === "start" || v.action === "cancel")) {
      data =
        v.action === "start"
          ? await svc.recoverStart(own, v.password)
          : await svc.recoverCancel(own, v.password);
    } else throw new BadRequestException("Invalid recovery request");
    if (!data) throw new ForbiddenException("Recovery proof not accepted");
    return envelope(req, data, "api.session.local-account-settings.staff-recovery.action");
  }
}
