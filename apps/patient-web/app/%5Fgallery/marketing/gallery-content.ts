import type { MarketingContent } from "@nelyohealth/ui-foundation";

type GalleryContentEntry = Omit<MarketingContent, "body"> & {
  body?: MarketingContent["body"];
};

const galleryEntries: GalleryContentEntry[] = [
  {
    id: "marketing.gallery.brand.name",
    title: "NelyoHealth",
    body: "Coordinated care for Nigeria and the diaspora."
  },
  {
    id: "marketing.gallery.emergency.headline",
    title: "In an emergency, call your local emergency service.",
    body: "This platform is not a substitute for emergency medical care."
  },
  {
    id: "marketing.gallery.emergency.action",
    title: "See emergency guidance"
  },
  {
    id: "marketing.gallery.nav.home",
    title: "Home"
  },
  {
    id: "marketing.gallery.nav.patients",
    title: "For patients"
  },
  {
    id: "marketing.gallery.nav.patients.body",
    title: "Book consults and track records."
  },
  {
    id: "marketing.gallery.nav.providers",
    title: "For providers"
  },
  {
    id: "marketing.gallery.nav.providers.body",
    title: "One patient view, fewer hand-offs."
  },
  {
    id: "marketing.gallery.nav.organizations",
    title: "For organizations"
  },
  {
    id: "marketing.gallery.nav.organizations.body",
    title: "Coordinate covered care at population scale."
  },
  {
    id: "marketing.gallery.nav.resources",
    title: "Resources"
  },
  {
    id: "marketing.gallery.nav.resources.body",
    title: "Guides, FAQs, and help articles."
  },
  {
    id: "marketing.gallery.nav.trigger.platform",
    title: "Platform"
  },
  {
    id: "marketing.gallery.nav.trigger.serve",
    title: "Who We Serve"
  },
  {
    id: "marketing.gallery.nav.trigger.resources",
    title: "Resources"
  },
  {
    id: "marketing.gallery.nav.trigger.company",
    title: "Company"
  },
  {
    id: "marketing.gallery.search.trigger",
    title: "Search"
  },
  {
    id: "marketing.gallery.search.placeholder",
    title: "Search pages, guides, and FAQs..."
  },
  {
    id: "marketing.gallery.search.empty",
    title: "Nothing matched that search."
  },
  {
    id: "marketing.gallery.search.hint",
    title: "Search the site"
  },
  {
    id: "marketing.gallery.search.group.pages",
    title: "Pages"
  },
  {
    id: "marketing.gallery.search.group.faq",
    title: "Frequently asked questions"
  },
  {
    id: "marketing.gallery.mobile.groups.platform",
    title: "Platform"
  },
  {
    id: "marketing.gallery.mobile.groups.serve",
    title: "Who We Serve"
  },
  {
    id: "marketing.gallery.mobile.groups.resources",
    title: "Resources"
  },
  {
    id: "marketing.gallery.mobile.groups.company",
    title: "Company"
  },
  {
    id: "marketing.gallery.cta.primary",
    title: "Get started"
  },
  {
    id: "marketing.gallery.cta.secondary",
    title: "Sign in"
  },
  {
    id: "marketing.gallery.footer.brand",
    title: "NelyoHealth",
    body: "Care coordination that respects clinicians, patients, and payers."
  },
  {
    id: "marketing.gallery.footer.legal",
    title: "Legal",
    body: "© NelyoHealth. Draft site — production launch not yet approved."
  },
  {
    id: "marketing.gallery.footer.group.platform",
    title: "Platform"
  },
  {
    id: "marketing.gallery.footer.group.company",
    title: "Company"
  },
  {
    id: "marketing.gallery.footer.link.how",
    title: "How it works"
  },
  {
    id: "marketing.gallery.footer.link.pricing",
    title: "Pricing"
  },
  {
    id: "marketing.gallery.footer.link.about",
    title: "About"
  },
  {
    id: "marketing.gallery.footer.link.contact",
    title: "Contact"
  },
  {
    id: "marketing.gallery.hero.eyebrow.universal",
    title: "One connected care platform"
  },
  {
    id: "marketing.gallery.hero.headline.universal",
    title: "Care that follows the patient — not the paperwork."
  },
  {
    id: "marketing.gallery.hero.body.universal",
    title: "Universal narrative",
    body: "Route intake, triage, consult, fulfilment, and follow-up on a single secure surface built for how care actually moves across clinics, labs, and pharmacies."
  },
  {
    id: "marketing.gallery.hero.eyebrow.patient",
    title: "For patients and families"
  },
  {
    id: "marketing.gallery.hero.headline.patient",
    title: "Book a consult. See results. Keep everyone informed."
  },
  {
    id: "marketing.gallery.hero.body.patient",
    title: "Patient narrative",
    body: "A single account for booking, records, prescriptions, and family updates — with consent boundaries that hold."
  },
  {
    id: "marketing.gallery.hero.eyebrow.family",
    title: "Care that crosses borders"
  },
  {
    id: "marketing.gallery.hero.headline.family",
    title: "Support family in Nigeria without losing track."
  },
  {
    id: "marketing.gallery.hero.body.family",
    title: "Diaspora narrative",
    body: "Coordinate consults, follow-ups, and prescriptions on their behalf — under approvals the platform enforces."
  },
  {
    id: "marketing.gallery.hero.eyebrow.provider",
    title: "For doctors and clinics"
  },
  {
    id: "marketing.gallery.hero.headline.provider",
    title: "One patient view. One workflow. Fewer handoffs."
  },
  {
    id: "marketing.gallery.hero.body.provider",
    title: "Provider narrative",
    body: "Bring intake, prescribing, referrals, and follow-up into a single connected workflow."
  },
  {
    id: "marketing.gallery.hero.eyebrow.organization",
    title: "For employers, HMOs, and hospitals"
  },
  {
    id: "marketing.gallery.hero.headline.organization",
    title: "Coordinate care across your covered population."
  },
  {
    id: "marketing.gallery.hero.body.organization",
    title: "Organization narrative",
    body: "Give your members a coordinated path from intake to fulfilment — with the boundaries and audit surface enterprise care needs."
  },
  {
    id: "marketing.gallery.story.eyebrow",
    title: "Story eyebrow"
  },
  {
    id: "marketing.gallery.story.headline",
    title: "Care coordination that respects the clinician's judgment."
  },
  {
    id: "marketing.gallery.story.body",
    title: "Story body",
    body: "Clinical decisions stay with qualified clinicians. The platform handles routing, records, and reminders so care teams can focus on the patient in front of them."
  },
  {
    id: "marketing.gallery.trust.privacy",
    title: "Privacy by design",
    body: "Consent boundaries are enforced end-to-end, not bolted on."
  },
  {
    id: "marketing.gallery.trust.verified",
    title: "Verified clinicians",
    body: "Licensed professionals, credential-checked and monitored."
  },
  {
    id: "marketing.gallery.trust.coordination",
    title: "End-to-end coordination",
    body: "From intake to follow-up — connected and audit-ready."
  },
  {
    id: "marketing.gallery.proof.heading",
    title: "What coordination changes"
  },
  {
    id: "marketing.gallery.proof.followups",
    title: "Follow-ups that actually happen",
    body: "Care teams see who needs a check-in and when."
  },
  {
    id: "marketing.gallery.proof.handoffs",
    title: "Fewer handoffs between systems",
    body: "One connected chart across intake, consult, lab, and pharmacy."
  },
  {
    id: "marketing.gallery.proof.visibility",
    title: "Family visibility",
    body: "Approved family members see what they're supposed to see — nothing more."
  },
  {
    id: "marketing.gallery.workflow.heading",
    title: "How the care journey moves"
  },
  {
    id: "marketing.gallery.workflow.intake",
    title: "Intake",
    body: "Structured intake collects context without asking twice."
  },
  {
    id: "marketing.gallery.workflow.triage",
    title: "Triage",
    body: "Clinical review routes the patient to the right care path."
  },
  {
    id: "marketing.gallery.workflow.consult",
    title: "Consult",
    body: "Consult happens in-app or in-person, on a single record."
  },
  {
    id: "marketing.gallery.workflow.fulfilment",
    title: "Fulfilment",
    body: "Prescriptions and lab orders route to approved partners."
  },
  {
    id: "marketing.gallery.workflow.followup",
    title: "Follow-up",
    body: "Automatic reminders and outcome capture close the loop."
  },
  {
    id: "marketing.gallery.segments.heading",
    title: "Find the right path"
  },
  {
    id: "marketing.gallery.segments.patients",
    title: "For patients",
    body: "Book consults, keep records, coordinate care."
  },
  {
    id: "marketing.gallery.segments.family",
    title: "For families and diaspora",
    body: "Support loved ones with approved visibility and payment."
  },
  {
    id: "marketing.gallery.segments.providers",
    title: "For doctors and clinics",
    body: "Practice in one workflow across intake, consult, and follow-up."
  },
  {
    id: "marketing.gallery.segments.organizations",
    title: "For employers and HMOs",
    body: "Coordinate care across a covered population."
  },
  {
    id: "marketing.gallery.faq.heading",
    title: "Common questions"
  },
  {
    id: "marketing.gallery.faq.who",
    title: "Who is NelyoHealth for?",
    body: "Patients, families, providers, and organizations that want coordinated care with clear boundaries."
  },
  {
    id: "marketing.gallery.faq.data",
    title: "Where is my data stored?",
    body: "Records are stored on approved regional infrastructure. Access follows explicit consent boundaries."
  },
  {
    id: "marketing.gallery.faq.payment",
    title: "Does paying for care grant record access?",
    body: "No. Payment covers services rendered. Record access is granted through separate consent and role permissions."
  },
  {
    id: "marketing.gallery.cta.headline",
    title: "Ready to see coordinated care in practice?"
  },
  {
    id: "marketing.gallery.cta.body",
    title: "Ready to start",
    body: "Book a walkthrough tailored to your role — patient, family sponsor, provider, or organization."
  },
  {
    id: "marketing.gallery.cta.reassurance",
    title: "Reassurance",
    body: "No card required to book a walkthrough. Emergency care is never gated by payment."
  },
  {
    id: "marketing.gallery.pricing.heading",
    title: "Plans built around who's coordinating care"
  },
  {
    id: "marketing.gallery.pricing.disclaimer",
    title: "Pricing disclaimer",
    body: "Draft pricing shown for design review. Final pricing is subject to finance approval before pilot."
  },
  {
    id: "marketing.gallery.pricing.plan.individual",
    title: "Individual",
    body: "For a single patient or family sponsor."
  },
  {
    id: "marketing.gallery.pricing.plan.individual.price",
    title: "₦ TBD / month"
  },
  {
    id: "marketing.gallery.pricing.plan.family",
    title: "Family",
    body: "For families coordinating care together."
  },
  {
    id: "marketing.gallery.pricing.plan.family.price",
    title: "₦ TBD / month"
  },
  {
    id: "marketing.gallery.pricing.plan.organization",
    title: "Organization",
    body: "For employers, HMOs, and hospitals."
  },
  {
    id: "marketing.gallery.pricing.plan.organization.price",
    title: "Contact us"
  },
  {
    id: "marketing.gallery.pricing.feature.booking",
    title: "Consult booking"
  },
  {
    id: "marketing.gallery.pricing.feature.records",
    title: "Records access"
  },
  {
    id: "marketing.gallery.pricing.feature.followup",
    title: "Automated follow-up"
  },
  {
    id: "marketing.gallery.pricing.feature.family",
    title: "Family sponsor tools"
  },
  {
    id: "marketing.gallery.pricing.feature.audit",
    title: "Population audit surface"
  },
  {
    id: "marketing.gallery.pricing.cta.individual",
    title: "Choose Individual"
  },
  {
    id: "marketing.gallery.pricing.cta.family",
    title: "Choose Family"
  },
  {
    id: "marketing.gallery.pricing.cta.organization",
    title: "Talk to us"
  },
  {
    id: "marketing.gallery.quote.body",
    title: "",
    body: "The platform routed follow-ups automatically. We stopped losing patients between visits."
  },
  {
    id: "marketing.gallery.quote.attribution",
    title: "Dr. A. Onyema (synthetic)",
    body: "General practitioner, Lagos"
  },
  {
    id: "marketing.gallery.legal.body",
    title: "Terms of service (draft)",
    body: "This is a synthetic legal notice used to preview the LegalNoticeStrip component. Real terms are under legal review."
  }
];

// Labels and navigation entries can omit their body in the gallery fixture.
export const galleryContent: MarketingContent[] = galleryEntries.map(
  ({ body = "", ...entry }) => ({ ...entry, body })
);
