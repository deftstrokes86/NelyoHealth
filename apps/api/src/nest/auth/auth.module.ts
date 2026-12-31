import { StaffPasswordRecoveryController } from "./staff-password-recovery.controller.js";
import { LaboratoryMfaController } from "./laboratory-mfa.controller.js";
import { PharmacyOperationsMfaController } from "./pharmacy-operations-mfa.controller.js";
import { PharmacyAdminMfaController } from "./pharmacy-admin-mfa.controller.js";
import { PharmacistMfaController } from "./pharmacist-mfa.controller.js";
import { Inject, Module, type OnModuleDestroy } from "@nestjs/common";
import type { Pool } from "pg";
import { createDatabasePool } from "@nelyohealth/database";
import { createPgActingContextPorts } from "../../acting-context-resolver.js";
import { createPgIdentitySessionPorts } from "../../identity-session-service.js";
import { createPgPasswordCredentialPorts } from "../../identity-password-login-service.js";
import { createPgRegistrationPorts } from "../../identity-registration-service.js";
import { createPgClinicianLoginAccess } from "../../clinician-login-access.js";
import { createPgAccountOnboarding } from "../../account-onboarding-service.js";
import { createClinicianMfaService } from "../../clinician-mfa-service.js";
import { OperatorMfaController } from "./operator-mfa.controller.js";
import { PatientMfaController } from "./patient-mfa.controller.js";
import { ClinicianMfaController } from "./clinician-mfa.controller.js";
import { AccountOnboardingController } from "./account-onboarding.controller.js";
import { AuthRegistrationsController } from "./auth-registrations.controller.js";
import { AuthSessionsController } from "./auth-sessions.controller.js";
import {
  ACCOUNT_ONBOARDING,
  ACTING_CONTEXT_PORTS,
  CLINICIAN_LOGIN_ACCESS,
  CLINICIAN_MFA,
  DATABASE_POOL,
  IDENTITY_SESSION_PORTS,
  PASSWORD_CREDENTIAL_PORTS,
  REGISTRATION_PORTS
} from "./auth-tokens.js";

/**
 * Auth HTTP module (patient-web sign-in/sign-up).
 *
 * Both routes are @Public() — creating/registering a session is necessarily
 * pre-authentication. A dedicated lazy pool keeps this module independent of
 * AuthorizationModule's pool (pg Pools don't connect until first query, so
 * this costs nothing when unused).
 */
@Module({
  controllers: [
    AuthSessionsController,
    AuthRegistrationsController,
    AccountOnboardingController,
    ClinicianMfaController,
    PatientMfaController,
    OperatorMfaController,
    PharmacistMfaController,
    PharmacyAdminMfaController,
    PharmacyOperationsMfaController,
    LaboratoryMfaController,
    StaffPasswordRecoveryController
  ],
  providers: [
    { provide: DATABASE_POOL, useFactory: (): Pool => createDatabasePool() },
    { provide: CLINICIAN_MFA, useFactory: createClinicianMfaService, inject: [DATABASE_POOL] },
    { provide: ACCOUNT_ONBOARDING, useFactory: createPgAccountOnboarding, inject: [DATABASE_POOL] },
    {
      provide: CLINICIAN_LOGIN_ACCESS,
      useFactory: createPgClinicianLoginAccess,
      inject: [DATABASE_POOL]
    },
    {
      provide: IDENTITY_SESSION_PORTS,
      useFactory: (pool: Pool) => createPgIdentitySessionPorts(pool),
      inject: [DATABASE_POOL]
    },
    {
      provide: PASSWORD_CREDENTIAL_PORTS,
      useFactory: (pool: Pool) => createPgPasswordCredentialPorts(pool),
      inject: [DATABASE_POOL]
    },
    {
      provide: ACTING_CONTEXT_PORTS,
      useFactory: (pool: Pool) => createPgActingContextPorts(pool),
      inject: [DATABASE_POOL]
    },
    {
      provide: REGISTRATION_PORTS,
      useFactory: (pool: Pool) => createPgRegistrationPorts(pool),
      inject: [DATABASE_POOL]
    }
  ]
})
export class AuthModule implements OnModuleDestroy {
  constructor(@Inject(DATABASE_POOL) private readonly pool: Pool) {}

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
