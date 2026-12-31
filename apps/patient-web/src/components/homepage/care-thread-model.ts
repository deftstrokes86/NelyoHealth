export const carePathways = [
  {
    id: "personal",
    label: "For my own care",
    heading: "Your health, your next step.",
    description:
      "Explore a connected journey from a consultation to follow-up, with decisions made by qualified care professionals.",
    primaryLabel: "Create an account",
    primaryHref: "/create-account",
    secondaryLabel: "Explore patient care",
    secondaryHref: "/patients",
    steps: [
      {
        label: "Tell your story",
        description: "Start with the information you choose to share.",
        href: "/patients"
      },
      {
        label: "Discuss care",
        description: "Learn how a clinician-led consultation can guide the next step.",
        href: "/book-consultation"
      },
      {
        label: "Stay connected",
        description: "Understand how approved records and follow-up fit together.",
        href: "/medical-records"
      }
    ]
  },
  {
    id: "support",
    label: "For someone I support",
    heading: "Be there, from wherever you are.",
    description:
      "Explore coordinated support for a loved one in Nigeria, including consent-aware updates and clear funding boundaries.",
    primaryLabel: "Explore family support",
    primaryHref: "/family-health",
    secondaryLabel: "Explore diaspora care",
    secondaryHref: "/diaspora",
    steps: [
      {
        label: "Support a loved one",
        description: "Learn about the family and sponsor experience.",
        href: "/family-health"
      },
      {
        label: "Respect their choices",
        description: "Understand what a patient can choose to share.",
        href: "/consent-policy"
      },
      {
        label: "Keep the next step clear",
        description: "Explore the care journey when you live far apart.",
        href: "/diaspora"
      }
    ]
  }
] as const;
export const publicCareStages = [
  {
    id: "consult",
    number: "01",
    title: "Consultation",
    description:
      "Understand the clinician-led care journey, from intake to a plan for the next step.",
    href: "/book-consultation"
  },
  {
    id: "diagnostics",
    number: "02",
    title: "Diagnostics",
    description:
      "See how an authorized test order and a reviewed result fit into coordinated care.",
    href: "/laboratories"
  },
  {
    id: "medication",
    number: "03",
    title: "Medication",
    description: "Learn how prescriptions, availability and dispensing are intended to connect.",
    href: "/pharmacies"
  },
  {
    id: "history",
    number: "04",
    title: "Follow-up and records",
    description:
      "Explore a record that respects patient consent and preserves the sequence of care.",
    href: "/medical-records"
  }
] as const;
export const publicProfessionalPaths = [
  {
    id: "clinician",
    title: "Doctors and clinicians",
    description: "Explore clinician and practice workflows.",
    href: "/doctors"
  },
  {
    id: "hospital",
    title: "Clinics and hospitals",
    description: "Understand facility and referral coordination.",
    href: "/hospitals"
  },
  {
    id: "insurance",
    title: "HMOs",
    description: "Learn about planned eligibility and benefit workflows.",
    href: "/hmos"
  },
  {
    id: "employer",
    title: "Employers",
    description: "Explore employer health-programme coordination.",
    href: "/employers"
  },
  {
    id: "homecare",
    title: "Home care",
    description: "Understand the intended coordination of authorized home-care services.",
    href: "/home-care"
  }
] as const;
