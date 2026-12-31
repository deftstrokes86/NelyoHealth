export type PortalContext = { workspace: string; actorRole: string };
type Env = Readonly<Record<string, string | undefined>>;
export type PortalNavItem = {
  href: string;
  label: string;
  group: "care" | "account";
  icon:
    | "overview"
    | "calendar"
    | "intake"
    | "records"
    | "pharmacy"
    | "diagnostics"
    | "referrals"
    | "family"
    | "caregiver"
    | "account"
    | "support"
    | "notifications"
    | "onboarding"
    | "workspaces"
    | "sessions"
    | "organization";
};
const overview: PortalNavItem = {
  href: "/dashboard",
  label: "Overview",
  group: "care",
  icon: "overview"
};
const appointments: PortalNavItem = {
  href: "/appointments",
  label: "Appointments",
  group: "care",
  icon: "calendar"
};
const account: PortalNavItem = {
  href: "/account",
  label: "Account",
  group: "account",
  icon: "account"
};
const workspaces: PortalNavItem = {
  href: "/account/workspaces",
  label: "Workspaces",
  group: "account",
  icon: "workspaces"
};
const settings: PortalNavItem = { href: "/account/settings", label: "Account settings", group: "account", icon: "account" };
const sessions: PortalNavItem = {
  href: "/account/security/sessions",
  label: "Sessions & devices",
  group: "account",
  icon: "sessions"
};
const orgHome: PortalNavItem = {
  href: "/account/organization",
  label: "Organization home",
  group: "care",
  icon: "organization"
};
const consents:PortalNavItem={href:"/account/consents",label:"Consent & sharing",group:"account",icon:"onboarding"};
export function consentCentreEnabled(env:Env) {
 return env.NELYO_DEPLOYMENT_ENV==="local" && !env.RENDER &&
 ["NELYO_LOCAL_SYNTHETIC_ID_REVIEW","NELYO_LOCAL_PATIENT_INTAKE","NELYO_LOCAL_CLINICAL_RECORDS","NELYO_LOCAL_CARE_COORDINATION"].some(flag=>env[flag]==="1");
}
const localRoutes: { flag: string; item: PortalNavItem }[] = [
  {
    flag: "NELYO_LOCAL_SYNTHETIC_ID_REVIEW",
    item: { href: "/account/identity-review", label: "Identity review", group: "account", icon: "onboarding" }
  },
  {
    flag: "NELYO_LOCAL_PATIENT_INTAKE",
    item: { href: "/care-intake", label: "Care intake", group: "care", icon: "intake" }
  },
  {
    flag: "NELYO_LOCAL_DIAGNOSTICS",
    item: { href: "/diagnostics", label: "Diagnostics", group: "care", icon: "diagnostics" }
  },
  {
    flag: "NELYO_LOCAL_PHARMACY",
    item: { href: "/pharmacy", label: "Pharmacy", group: "care", icon: "pharmacy" }
  },
  {
    flag: "NELYO_LOCAL_CLINICAL_RECORDS",
    item: { href: "/clinical-records", label: "Care history", group: "care", icon: "records" }
  },
  {
    flag: "NELYO_LOCAL_REFERRALS",
    item: { href: "/referrals", label: "Referrals", group: "care", icon: "referrals" }
  },
  {
    flag: "NELYO_LOCAL_FAMILY_FUNDING",
    item: { href: "/family-funding", label: "Family funding", group: "care", icon: "family" }
  },
  {
    flag: "NELYO_LOCAL_CARE_COORDINATION",
    item: {
      href: "/care-coordination",
      label: "Care coordination",
      group: "care",
      icon: "caregiver"
    }
  },
  {
    flag: "NELYO_LOCAL_SYNTHETIC_CLINICIAN_ONBOARDING",
    item: {
      href: "/clinician-onboarding",
      label: "Clinician application",
      group: "account",
      icon: "onboarding"
    }
  },
  {
    flag: "NELYO_LOCAL_NOTIFICATIONS_ENABLED",
    item: {
      href: "/notification-preferences",
      label: "Notifications",
      group: "account",
      icon: "notifications"
    }
  },
  {
    flag: "NELYO_LOCAL_PATIENT_SUPPORT",
    item: { href: "/account/support", label: "Support", group: "account", icon: "support" }
  }
];
const privatePaths = new Set([
  overview.href,
  appointments.href,
  account.href,
  workspaces.href,
  sessions.href,
  settings.href,
  consents.href,
  orgHome.href,
  ...localRoutes.map(({ item }) => item.href)
]);
export function isAuthenticatedPortalPath(path: string): boolean {
  return privatePaths.has(path.replace(/\/+$/, "") || "/");
}
/** Keep legitimate missing private descendants out of marketing chrome; no authorization here. */
export function isPrivatePathDescendant(path:string):boolean {
 return Array.from(privatePaths).some(parent=>path.startsWith(parent+"/"));
}
/** Presentation availability only; never substitutes for API or BFF access checks. */
export function portalNavigation(env: Env, context: PortalContext): PortalNavItem[] {
  const workspaceItems =
    env.NELYO_DEPLOYMENT_ENV === "local" && !env.RENDER && env.NELYO_LOCAL_WORKSPACE_SWITCH === "1"
      ? [workspaces]
      : [];
  if (context.workspace === "organization")
    return [
      ...(env.NELYO_DEPLOYMENT_ENV === "local" &&
      !env.RENDER &&
      env.NELYO_LOCAL_ORGANIZATION_OVERVIEW === "1"
        ? [orgHome]
        : []),
      account,
      ...workspaceItems
    ];
  if (context.workspace !== "personal" || context.actorRole !== "patient")
    return [account, ...workspaceItems];
  const allowed =
    env.NELYO_DEPLOYMENT_ENV === "local" && !env.RENDER
      ? localRoutes.filter(({ flag }) => env[flag] === "1").map(({ item }) => item)
      : [];
  return [
    overview,
    appointments,
    ...allowed.filter((item) => item.group === "care"),
    account,
    ...(env.NELYO_DEPLOYMENT_ENV==="local"&&!env.RENDER&&env.NELYO_LOCAL_ACCOUNT_SETTINGS==="1"?[settings]:[]),
    ...workspaceItems,
    ...(env.NELYO_DEPLOYMENT_ENV === "local" &&
    !env.RENDER &&
    env.NELYO_LOCAL_SESSION_REVIEW === "1"
      ? [sessions]
      : []),
    ...(consentCentreEnabled(env)?[consents]:[]),
    ...allowed.filter((item) => item.group === "account")
  ];
}

const authEntryPaths = new Set([
  "/sign-in",
  "/create-account",
  "/forgot-password",
  "/reset-password",
  "/verify-email"
]);
export function isAuthEntryPath(path: string): boolean {
  return authEntryPaths.has(path.replace(/\/+$/, "") || "/");
}
