import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Pool } from "pg";
import { createOperatorControlService } from "../../local-synthetic/operator-control-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import { RequestValidationException, ResourceUnavailableException } from "./resource-http.js";
import { RESOURCE_DATABASE_POOL } from "./resource-tokens.js";

@Controller("api/local-operator-control")
@ApiTags("operator")
export class OperatorControlController {
  private readonly service;
  constructor(@Inject(RESOURCE_DATABASE_POOL) pool: Pool) {
    this.service = createOperatorControlService(pool);
  }
  @Get("access")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Read the current operator's explicit synthetic capabilities" })
  async access(@Req() req: AuthenticatedRequest) {
    const data = await this.service.access(req.actingContext!);
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
  @Get("dashboard")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Read aggregate synthetic operations metrics" })
  async dashboard(@Req() req: AuthenticatedRequest) {
    const data = await this.service.dashboard(req.actingContext!);
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
  @Get("permissions")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List explicitly scoped synthetic operator grants" })
  async permissions(@Req() req: AuthenticatedRequest) {
    const data = await this.service.permissions(req.actingContext!);
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
  @Post("permissions/:id")
  @Authorize({ minAuthLevel: "elevated", requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @ApiOperation({ summary: "Grant or revoke a non-escalating operator capability" })
  async change(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: unknown) {
    const data = await this.service.changePermission(req.actingContext!, id, body);
    if (data === "invalid") throw new RequestValidationException("invalid-capability");
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }
}
