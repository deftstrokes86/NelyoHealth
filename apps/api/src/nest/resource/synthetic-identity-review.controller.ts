import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Req } from "@nestjs/common";
import { ApiExcludeController } from "@nestjs/swagger";
import type { SyntheticIdentityReviewService } from "../../local-synthetic/synthetic-identity-review-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import { RequestValidationException, ResourceUnavailableException, StateConflictException } from "./resource-http.js";

export const SYNTHETIC_ID_REVIEW = Symbol("SYNTHETIC_ID_REVIEW");
const requests = (x: unknown) => x && typeof x === "object" ? x as Record<string, unknown> : {};

@Controller("api/local-identity-review")
@ApiExcludeController()
export class SyntheticIdentityReviewController {
  constructor(@Inject(SYNTHETIC_ID_REVIEW) private readonly review: SyntheticIdentityReviewService) {}

  @Get("patient")
  @Authorize()
  @Header("Cache-Control", "no-store")
  async status(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.review.status(req.actingContext!));
  }

  @Post("patient")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async submit(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const x = requests(body);
    return this.wrap(await this.review.submit(req.actingContext!, x.evidence, Number.isSafeInteger(x.version) ? x.version as number : -1));
  }

  @Get("reviewer")
  @Authorize({ requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  async queue(@Req() req: AuthenticatedRequest) {
    return this.wrap(await this.review.queue(req.actingContext!));
  }

  @Post("reviewer/:id")
  @Authorize({ requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  async decide(@Req() req: AuthenticatedRequest, @Param("id") id: string, @Body() body: unknown) {
    const x = requests(body);
    if (x.action !== "approved" && x.action !== "needs-information")
      throw new RequestValidationException("invalid-review-decision");
    return this.wrap(await this.review.decide(req.actingContext!, id, Number.isSafeInteger(x.version) ? x.version as number : -1, x.action));
  }

  private wrap<T>(result: T | null | "invalid" | "conflict") {
    if (result === null) throw new ResourceUnavailableException();
    if (result === "invalid") throw new RequestValidationException("synthetic-evidence-required");
    if (result === "conflict") throw new StateConflictException("review-state-changed");
    return { data: result };
  }
}
