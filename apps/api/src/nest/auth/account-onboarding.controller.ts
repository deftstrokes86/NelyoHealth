import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  ServiceUnavailableException,
  UnprocessableEntityException
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { AccountOnboarding } from "../../account-onboarding-service.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import { Authorize, Public } from "../authorization/authorization-metadata.js";
import { ACCOUNT_ONBOARDING } from "./auth-tokens.js";

@Controller("api/auth")
@ApiTags("auth")
export class AccountOnboardingController {
  constructor(@Inject(ACCOUNT_ONBOARDING) private readonly onboarding: AccountOnboarding) {}

  @Post("activation-requests")
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({ summary: "Request a patient email activation link" })
  async requestActivation(@Body() body: { email?: string }) {
    this.requireEmailDelivery();
    await this.onboarding.request(body?.email ?? "", "activate");
    return { data: { accepted: true } };
  }

  @Post("activate")
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Activate a patient account with an emailed single-use token" })
  async activate(@Body() body: { token?: string; password?: string }) {
    if (!(await this.onboarding.complete(body?.token ?? "", body?.password ?? "", "activate"))) {
      throw new UnprocessableEntityException("invalid-or-expired-link");
    }
    return { data: { completed: true } };
  }

  @Post("password-reset-requests")
  @Public()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: "Request a password reset link without revealing whether an account exists"
  })
  async requestReset(@Body() body: { email?: string }) {
    this.requireEmailDelivery();
    await this.onboarding.request(body?.email ?? "", "password-reset");
    return { data: { accepted: true } };
  }

  @Post("password-resets")
  @Public()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Reset the password using an emailed single-use token" })
  async reset(@Body() body: { token?: string; password?: string }) {
    if (
      !(await this.onboarding.complete(body?.token ?? "", body?.password ?? "", "password-reset"))
    ) {
      throw new UnprocessableEntityException("invalid-or-expired-link");
    }
    return { data: { completed: true } };
  }

  private requireEmailDelivery(): void {
    if (!this.onboarding.emailDeliveryConfigured) {
      throw new ServiceUnavailableException("account-email-unavailable");
    }
  }

  @Get("onboarding-status")
  @Authorize()
  @ApiOperation({ summary: "Read the current patient's identity-review restriction" })
  async status(@Req() req: AuthenticatedRequest) {
    return {
      data: {
        identityReviewRequired: await this.onboarding.isRestricted(
          req.actingContext!.identity.accountId
        )
      }
    };
  }
}
