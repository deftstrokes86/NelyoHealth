import { createPharmacyManagementService } from "../../local-synthetic/pharmacy-management-service.js";
import { createLocalPharmacyPrescriptionService } from "../../local-synthetic/pharmacy-prescription-service.js";
import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createLocalPharmacyInventoryService } from "../../local-synthetic/pharmacy-inventory-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import {
  RequestValidationException,
  ResourceUnavailableException,
  StateConflictException
} from "./resource-http.js";
import { RESOURCE_DATABASE_POOL } from "./resource-tokens.js";
const object = (body: unknown): Record<string, unknown> =>
  body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
@Controller("api/local-pharmacy")
@ApiExcludeController()
export class LocalPharmacyController {
  private readonly service;
  private readonly prescriptions;
  private readonly management;
  constructor(@Inject(RESOURCE_DATABASE_POOL) pool: Pool) {
    this.service = createLocalPharmacyInventoryService(pool);
    this.prescriptions = createLocalPharmacyPrescriptionService(pool);
    this.management = createPharmacyManagementService(pool);
  }
  @Post("clinician/:appointmentId/issue")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async issue(
    @Req() req: AuthenticatedRequest,
    @Param("appointmentId") id: string,
    @Body() body: unknown
  ) {
    return this.wrap(await this.prescriptions.issue(req.actingContext!, id, body));
  }
  @Get("patient")
  @Authorize()
  @Header("Cache-Control", "no-store")
  async status(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.patientStatus(req.actingContext!));
  }
  @Post("patient/discover")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async discover(@Req() req: AuthenticatedRequest, @Body() raw: unknown) {
    const b = object(raw);
    if (
      Object.keys(b).length !== 4 ||
      typeof b.prescriptionId !== "string" ||
      typeof b.latitude !== "number" ||
      typeof b.longitude !== "number" ||
      typeof b.locationAuthorized !== "boolean"
    )
      throw new RequestValidationException("invalid-pharmacy-discovery");
    return this.wrap(
      await this.service.discover(
        req.actingContext!,
        b.prescriptionId,
        b.latitude,
        b.longitude,
        b.locationAuthorized
      )
    );
  }
  @Post("patient/reserve")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async reserve(@Req() req: AuthenticatedRequest, @Body() raw: unknown) {
    const b = object(raw);
    if (
      Object.keys(b).length !== 2 ||
      typeof b.token !== "string" ||
      (b.method !== "pickup" && b.method !== "delivery")
    )
      throw new RequestValidationException("invalid-pharmacy-reservation");
    return this.wrap(await this.service.reserve(req.actingContext!, b.token, b.method));
  }
  @Post("patient/release")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async release(@Req() req: AuthenticatedRequest, @Body() raw: unknown) {
    const b = object(raw);
    if (Object.keys(b).length !== 1 || typeof b.holdId !== "string")
      throw new RequestValidationException("invalid-pharmacy-release");
    return this.wrap(await this.service.release(req.actingContext!, b.holdId));
  }
  @Get("management")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async managementDashboard(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.management.dashboard(req.actingContext!));
  }
  @Post("management/staff")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async manageStaff(@Req() req: AuthenticatedRequest, @Body() raw: unknown) {
    const b = object(raw);
    if (
      typeof b.accountId !== "string" ||
      typeof b.action !== "string" ||
      !["assign", "remove-branch", "offboard"].includes(b.action) ||
      (b.branchId !== undefined && typeof b.branchId !== "string") ||
      Object.keys(b).some((k) => !["accountId", "action", "branchId"].includes(k))
    )
      throw new RequestValidationException("invalid-staff-command");
    return this.wrap(
      await this.management.staff(
        req.actingContext!,
        b.accountId,
        b.action as "assign" | "remove-branch" | "offboard",
        b.branchId as string | undefined
      )
    );
  }
  @Post("management/branch")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async requestBranch(@Req() req: AuthenticatedRequest, @Body() raw: unknown) {
    const b = object(raw);
    if (
      Object.keys(b).length !== 3 ||
      typeof b.name !== "string" ||
      typeof b.latitude !== "number" ||
      typeof b.longitude !== "number"
    )
      throw new RequestValidationException("invalid-branch-request");
    return this.wrap(
      await this.management.requestBranch(req.actingContext!, b.name, b.latitude, b.longitude)
    );
  }
  @Get("branches")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async branches(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.service.pharmacistBranches(req.actingContext!));
  }
  @Get("orders/:branchId")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async queue(@Req() req: AuthenticatedRequest, @Param("branchId") branch: string) {
    return this.wrap(await this.service.orderQueue(req.actingContext!, branch));
  }
  @Post("orders/:branchId/:orderId")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async order(
    @Req() req: AuthenticatedRequest,
    @Param("branchId") branch: string,
    @Param("orderId") order: string,
    @Body() raw: unknown
  ) {
    const b = object(raw);
    if (
      typeof b.action !== "string" ||
      ![
        "accept",
        "clarify",
        "reject",
        "authorize-fulfilment",
        "dispense",
        "handoff",
        "delivery-failed"
      ].includes(b.action) ||
      typeof b.version !== "number" ||
      !Number.isSafeInteger(b.version) ||
      (b.code !== undefined && typeof b.code !== "string") ||
      Object.keys(b).some((k) => !["action", "version", "code"].includes(k))
    )
      throw new RequestValidationException("invalid-fulfilment-action");
    return this.wrap(
      await this.service.pharmacyOrder(
        req.actingContext!,
        branch,
        order,
        b.action,
        b.version,
        b.code as string | undefined
      )
    );
  }
  @Post("patient/order")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async patientOrder(@Req() req: AuthenticatedRequest, @Body() raw: unknown) {
    const b = object(raw);
    if (
      typeof b.holdId !== "string" ||
      typeof b.action !== "string" ||
      !["share", "fixture-pay", "receive", "recover-proof"].includes(b.action) ||
      typeof b.version !== "number" ||
      !Number.isSafeInteger(b.version) ||
      (b.candidate !== undefined && typeof b.candidate !== "string") ||
      Object.keys(b).some((k) => !["holdId", "action", "version", "candidate"].includes(k))
    )
      throw new RequestValidationException("invalid-patient-order-action");
    return this.wrap(
      await this.service.patientOrder(
        req.actingContext!,
        b.holdId,
        b.action,
        b.version,
        b.candidate as string | undefined
      )
    );
  }
  @Get("inventory-advanced/:branchId")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async advancedInventory(@Req() req: AuthenticatedRequest, @Param("branchId") branch: string) {
    return this.wrap(await this.service.advancedInventory(req.actingContext!, branch));
  }
  @Post("inventory-advanced/:branchId")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async advancedCommand(
    @Req() req: AuthenticatedRequest,
    @Param("branchId") branch: string,
    @Body() raw: unknown
  ) {
    return this.wrap(await this.service.advancedCommand(req.actingContext!, branch, raw));
  }
  @Get("inventory/:branchId")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async inventory(@Req() req: AuthenticatedRequest, @Param("branchId") branchId: string) {
    return this.wrap(await this.service.pharmacyInventory(req.actingContext!, branchId));
  }
  @Post("inventory/:branchId")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async update(
    @Req() req: AuthenticatedRequest,
    @Param("branchId") branchId: string,
    @Body() raw: unknown
  ) {
    const b = object(raw);
    if (
      Object.keys(b).some(
        (k) =>
          ![
            "sku",
            "strength",
            "dosageForm",
            "onHand",
            "unitPriceMinor",
            "version",
            "openingBatch",
            "openingExpiry"
          ].includes(k)
      ) ||
      typeof b.sku !== "string" ||
      typeof b.strength !== "string" ||
      typeof b.dosageForm !== "string" ||
      typeof b.onHand !== "number" ||
      typeof b.unitPriceMinor !== "number" ||
      typeof b.version !== "number"
    )
      throw new RequestValidationException("invalid-stock-update");
    return this.wrap(
      await this.service.saveInventory(req.actingContext!, {
        branchId,
        sku: b.sku,
        strength: b.strength,
        dosageForm: b.dosageForm,
        onHand: b.onHand,
        unitPriceMinor: b.unitPriceMinor,
        version: b.version,
        openingBatch: typeof b.openingBatch === "string" ? b.openingBatch : undefined,
        openingExpiry: typeof b.openingExpiry === "string" ? b.openingExpiry : undefined
      })
    );
  }
  private wrap<T>(value: T | null | "invalid" | "conflict") {
    if (value === null) throw new ResourceUnavailableException();
    if (value === "invalid") throw new RequestValidationException("invalid-pharmacy-command");
    if (value === "conflict") throw new StateConflictException("stock-or-quote-changed");
    return { data: value };
  }
}
