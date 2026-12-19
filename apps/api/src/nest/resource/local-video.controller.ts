import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { LocalVideoService } from "../../local-synthetic/local-video-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import { RequestValidationException, ResourceUnavailableException, StateConflictException } from "./resource-http.js";

export const LOCAL_VIDEO = Symbol("LOCAL_VIDEO");

@Controller("api/local-video")
@ApiExcludeController()
export class LocalVideoController {
  constructor(@Inject(LOCAL_VIDEO) private readonly video: LocalVideoService) {}

  @Get(":id")
  @Authorize()
  @Header("Cache-Control", "no-store")
  async read(@Req() req: AuthenticatedRequest, @Param("id") id: string) {
    return this.wrap(await this.video(req.actingContext!, id));
  }

  @Post(":id")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async update(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: unknown) {
    const input = body && typeof body === "object" ? body as Record<string, unknown> : {};
    return this.wrap(await this.video(req.actingContext!, id, input));
  }

  private wrap(result: Awaited<ReturnType<LocalVideoService>>) {
    if (result === null || result === "denied") throw new ResourceUnavailableException();
    if (result === "invalid") throw new RequestValidationException("invalid-video-signal");
    if (result === "conflict") throw new StateConflictException("video-state-changed");
    return { data: result };
  }
}
