import { LocalClinicalRecordsController } from "./local-clinical-records.controller.js";
import { LocalFamilyFundingController } from "./local-family-funding.controller.js";
import { LocalReferralController } from "./local-referral.controller.js";
import { LocalDiagnosticsController } from "./local-diagnostics.controller.js";
import { LocalPharmacyController } from "./local-pharmacy.controller.js";
import { PatientIntakeController } from "./patient-intake.controller.js";
import { LocalNotificationsController } from "./local-notifications.controller.js";
import { LocalFinanceController } from "./local-finance.controller.js";
import { AppointmentOperationsController } from "./appointment-operations.controller.js";
import { PatientSupportController } from "./patient-support.controller.js";
import { ClinicManagementController } from "./clinic-management.controller.js";
import { ClinicianOnboardingController } from "./clinician-onboarding.controller.js";
import { OperatorControlController } from "./operator-control.controller.js";
import { OperatorExceptionsController } from "./operator-exceptions.controller.js";
import { createLocalVideoService } from "../../local-synthetic/local-video-service.js";
import { LOCAL_VIDEO, LocalVideoController } from "./local-video.controller.js";
import { createSyntheticIdentityReviewService } from "../../local-synthetic/synthetic-identity-review-service.js";
import {
  SYNTHETIC_ID_REVIEW,
  SyntheticIdentityReviewController
} from "./synthetic-identity-review.controller.js";
import { Inject, Module, type OnModuleDestroy } from "@nestjs/common";
import type { Pool } from "pg";
import { createDatabasePool } from "@nelyohealth/database";
import { createPgTimelineServiceDeps } from "../../timeline-service.js";
import { createPgCareCircleServiceDeps } from "../../care-circle-service.js";
import { createPgNotificationServiceDeps } from "../../notification-service.js";
import { createPgAppointmentServiceDeps } from "../../appointment-service.js";
import { AppointmentsController } from "./appointments.controller.js";
import { CareCircleController } from "./care-circle.controller.js";
import { NotificationsController } from "./notifications.controller.js";
import { createPortalVisitService } from "../../portal-visit-service.js";
import { PortalVisitController } from "./portal-visit.controller.js";
import { SurfaceController } from "./surface.controller.js";
import { TimelineController } from "./timeline.controller.js";
import {
  APPOINTMENT_SERVICE_DEPS,
  CARE_CIRCLE_SERVICE_DEPS,
  NOTIFICATION_SERVICE_DEPS,
  PORTAL_VISIT_SERVICE,
  RESOURCE_DATABASE_POOL,
  TIMELINE_SERVICE_DEPS
} from "./resource-tokens.js";

/**
 * Resource HTTP module (roadmap M7): exposes the first slice of roadmap domain
 * services (timeline, care circle, notifications, appointment booking) over HTTP.
 * One lazy pool feeds every service dep (pg connects on first query). Every route
 * is protected by the global PEP guard; the controllers are thin translators over
 * the services' audited decisions (ADR-0014).
 */
@Module({
  controllers: [
    TimelineController,
    CareCircleController,
    NotificationsController,
    AppointmentsController,
    SurfaceController,
    PortalVisitController,
    SyntheticIdentityReviewController,
    LocalVideoController,
    OperatorExceptionsController,
    OperatorControlController,
    ClinicianOnboardingController,
    ClinicManagementController,
    PatientSupportController,
    AppointmentOperationsController,
    LocalFinanceController,
    LocalNotificationsController,
    PatientIntakeController,
    LocalPharmacyController,
    LocalDiagnosticsController,
    LocalReferralController,
    LocalFamilyFundingController,
    LocalClinicalRecordsController
  ],
  providers: [
    { provide: LOCAL_VIDEO, useFactory: createLocalVideoService, inject: [RESOURCE_DATABASE_POOL] },
    {
      provide: SYNTHETIC_ID_REVIEW,
      useFactory: createSyntheticIdentityReviewService,
      inject: [RESOURCE_DATABASE_POOL]
    },
    { provide: RESOURCE_DATABASE_POOL, useFactory: (): Pool => createDatabasePool() },
    {
      provide: PORTAL_VISIT_SERVICE,
      useFactory: createPortalVisitService,
      inject: [RESOURCE_DATABASE_POOL]
    },
    {
      provide: TIMELINE_SERVICE_DEPS,
      useFactory: (pool: Pool) => createPgTimelineServiceDeps(pool),
      inject: [RESOURCE_DATABASE_POOL]
    },
    {
      provide: CARE_CIRCLE_SERVICE_DEPS,
      useFactory: (pool: Pool) => createPgCareCircleServiceDeps(pool),
      inject: [RESOURCE_DATABASE_POOL]
    },
    {
      provide: NOTIFICATION_SERVICE_DEPS,
      useFactory: (pool: Pool) => createPgNotificationServiceDeps(pool),
      inject: [RESOURCE_DATABASE_POOL]
    },
    {
      provide: APPOINTMENT_SERVICE_DEPS,
      useFactory: (pool: Pool) => createPgAppointmentServiceDeps(pool),
      inject: [RESOURCE_DATABASE_POOL]
    }
  ]
})
export class ResourceModule implements OnModuleDestroy {
  constructor(@Inject(RESOURCE_DATABASE_POOL) private readonly pool: Pool) {}

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
