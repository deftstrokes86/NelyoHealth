import { randomUUID } from "node:crypto";
import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Post,
  Req
} from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { PortalVisitService } from "../../portal-visit-service.js";
import { Authorize } from "../authorization/authorization-metadata.js";
import type { AuthenticatedRequest } from "../authorization/authorization.guard.js";
import {
  RequestValidationException,
  ResourceUnavailableException,
  StateConflictException
} from "./resource-http.js";
import { PORTAL_VISIT_SERVICE } from "./resource-tokens.js";

@Controller("api/care-journey")
@ApiTags("care-journey")
export class PortalVisitController {
  constructor(@Inject(PORTAL_VISIT_SERVICE) private readonly visit: PortalVisitService) {}

  @Get("patient/slots")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List open care-journey slots for the current patient" })
  async slots(@Req() req: AuthenticatedRequest) {
    const data = await this.visit.slots(req.actingContext!);
    if (data === null) throw new ResourceUnavailableException();
    if (data === "intake-required") throw new ForbiddenException("intake-review-required");
    if (data === "restricted") throw new ForbiddenException("identity-review-required");
    return { data };
  }

  @Get("patient/consent")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @ApiOperation({
    summary: "Read current synthetic consultation consent for the signed-in patient"
  })
  async patientConsent(@Req() req: AuthenticatedRequest) {
    const data = await this.visit.patientConsent(req.actingContext!);
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }

  @Post("patient/consent")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @ApiOperation({ summary: "Explicitly grant or withdraw synthetic consultation consent" })
  async changePatientConsent(@Req() req: AuthenticatedRequest, @Body() body: unknown) {
    const input = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    if (
      Object.keys(input).length !== 1 ||
      (input.action !== "grant" && input.action !== "withdraw")
    )
      throw new RequestValidationException("invalid-consent-action");
    const data = await this.visit.patientConsent(req.actingContext!, input.action, {
      requestId: req.requestId ?? randomUUID(),
      correlationId: req.correlationId ?? randomUUID(),
      idempotencyKey: randomUUID(),
      operationTag: "consent.synthetic-patient-" + input.action
    });
    if (!data) throw new ResourceUnavailableException();
    return { data };
  }

  @Get("patient/appointments")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List the patient's appointments and released follow-up" })
  async patientAppointments(@Req() req: AuthenticatedRequest) {
    const data = await this.visit.patientAppointments(req.actingContext!);
    if (data === null) throw new ResourceUnavailableException();
    return { data };
  }

  @Post("patient/appointments")
  @Authorize()
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "Book an open appointment in the local care journey" })
  async book(@Req() req: AuthenticatedRequest, @Body() body: { slotId?: unknown }) {
    const result = await this.visit.book(
      req.actingContext!,
      typeof body?.slotId === "string" ? body.slotId : "",
      this.context(req, "book")
    );
    if (result?.status === "booked")
      return { data: { appointmentId: result.appointmentId, status: "booked" } };
    if (result?.status === "intake-review-required")
      throw new ForbiddenException("intake-review-required");
    if (result?.status === "identity-review-required")
      throw new ForbiddenException("identity-review-required");
    if (result?.status === "slot-unavailable") throw new StateConflictException("slot-unavailable");
    throw new ResourceUnavailableException();
  }

  @Get("clinician/appointments")
  @Authorize({ requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @ApiOperation({ summary: "List the active clinician's assigned appointments" })
  async clinicianAppointments(@Req() req: AuthenticatedRequest) {
    const data = await this.visit.clinicianAppointments(req.actingContext!);
    if (data === null) throw new ResourceUnavailableException();
    return { data };
  }

  @Post("clinician/appointments/:appointmentId/start")
  @Authorize({ requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @ApiOperation({ summary: "Start the assigned encounter" })
  async start(@Req() req: AuthenticatedRequest, @Param("appointmentId") id: string) {
    this.assertCompleted(
      await this.visit.transition(req.actingContext!, id, "start", this.context(req, "start"))
    );
    return { data: { visitStatus: "in-progress" } };
  }

  @Post("clinician/appointments/:appointmentId/complete")
  @Authorize({ requireActiveTenant: true })
  @Header("Cache-Control", "no-store")
  @HttpCode(200)
  @ApiOperation({
    summary: "Sign and complete an assigned visit and release its patient follow-up"
  })
  async complete(
    @Req() req: AuthenticatedRequest,
    @Param("appointmentId") id: string,
    @Body() body: unknown
  ) {
    const input = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const value = (key: string) => {
      const unparsed = input[key];
      return typeof unparsed === "string" && unparsed.length <= 4000 ? unparsed.trim() : "";
    };
    const note = {
      privateNote: value("privateNote"),
      patientSummary: value("patientSummary"),
      nextSteps: value("nextSteps")
    };
    if (
      input.approvedForPatient !== true ||
      !note.privateNote ||
      !note.patientSummary ||
      !note.nextSteps
    )
      throw new RequestValidationException("invalid-visit-content");
    this.assertCompleted(
      await this.visit.transition(
        req.actingContext!,
        id,
        "complete",
        this.context(req, "complete"),
        note
      )
    );
    return { data: { visitStatus: "completed" } };
  }

  private assertCompleted(outcome: "ok" | "missing" | "conflict") {
    if (outcome === "missing") throw new ResourceUnavailableException();
    if (outcome === "conflict") throw new StateConflictException("invalid-visit-transition");
  }

  private context(req: AuthenticatedRequest, operation: string) {
    return {
      requestId: req.requestId ?? randomUUID(),
      correlationId: req.correlationId ?? randomUUID(),
      idempotencyKey: randomUUID(),
      operationTag:
        operation === "book"
          ? "appointment.portal-visit.book"
          : `consultation.portal-visit.${operation}`
    };
  }
}
