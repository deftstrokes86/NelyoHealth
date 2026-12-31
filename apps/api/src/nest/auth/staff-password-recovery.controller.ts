import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  BadRequestException,
  UnauthorizedException
} from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { Pool } from "pg";
import {
  createClinicianMfaService,
  createLocalOperatorMfaService,
  createLocalPharmacistMfaService,
  createLocalPharmacyOperationsMfaService,
  createLocalPharmacyAdminMfaService,
  createLocalLaboratoryMfaService
} from "../../clinician-mfa-service.js";
import { Public } from "../authorization/authorization-metadata.js";
import { DATABASE_POOL } from "./auth-tokens.js";

@Controller("api/auth/staff-password-recovery")
@ApiExcludeController()
export class StaffPasswordRecoveryController {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}
  private select(workspace: string) {
    const service =
      workspace === "clinician"
        ? createClinicianMfaService(this.pool)
        : workspace === "operator"
          ? createLocalOperatorMfaService(this.pool)
          : workspace === "pharmacist"
            ? createLocalPharmacistMfaService(this.pool)
            : workspace === "pharmacyOperations"
              ? createLocalPharmacyOperationsMfaService(this.pool)
              : workspace === "pharmacyManagement"
                ? createLocalPharmacyAdminMfaService(this.pool)
                : workspace === "labStaff"
                  ? createLocalLaboratoryMfaService(this.pool, "lab-technician")
                  : workspace === "labManagement"
                    ? createLocalLaboratoryMfaService(this.pool, "organization-admin")
                    : null;
    if (!service?.passwordRecoveryEnabled()) throw new NotFoundException();
    return service;
  }
  @Get(":workspace")
  @Public()
  @Header("Cache-Control", "no-store")
  availability(@Param("workspace") workspace: string) {
    this.select(workspace);
    return { data: { enabled: true } };
  }
  @Post(":workspace/request")
  @Public()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async request(@Param("workspace") workspace: string, @Body() body: unknown) {
    const service = this.select(workspace);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new BadRequestException();
    const v = body as Record<string, unknown>;
    if (
      Object.keys(v).length !== 2 ||
      typeof v.email !== "string" ||
      typeof v.secondary !== "string" ||
      v.email.length > 254 ||
      v.secondary.length > 254
    )
      throw new BadRequestException();
    return { data: await service.requestPasswordRecovery(v.email, v.secondary) };
  }
  @Post(":workspace/complete")
  @Public()
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  async complete(@Param("workspace") workspace: string, @Body() body: unknown) {
    const service = this.select(workspace);
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new BadRequestException();
    const v = body as Record<string, unknown>;
    if (
      Object.keys(v).length !== 4 ||
      typeof v.email !== "string" ||
      typeof v.token !== "string" ||
      typeof v.proof !== "string" ||
      typeof v.password !== "string"
    )
      throw new BadRequestException();
    if (!(await service.completePasswordRecovery(v.email, v.token, v.proof, v.password)))
      throw new UnauthorizedException("Recovery proof not accepted");
    return { data: { changed: true } };
  }
}
