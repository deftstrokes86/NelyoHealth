import { CTASection, HeroBlock, LegalNoticeStrip } from "@nelyohealth/ui-foundation";
import { marketingMetadata } from "../../src/lib/seo";

export const metadata = marketingMetadata("reset-password", "/reset-password");

export default function ResetPasswordPage() {
  return (
    <>
      <HeroBlock
        variant="universal"
        eyebrowId="marketing-microcopy.brand.name"
        headlineId="auth-reset-password.hero.headline"
        bodyId="auth-reset-password.hero.body"
        primaryCtaLabelId="marketing-cta.sign-in"
        primaryCtaHref="/sign-in"
        secondaryCtaLabelId="marketing-cta.contact-support"
        secondaryCtaHref="/contact"
        illustrationId="neutral-placeholder"
      />
      <LegalNoticeStrip noticeId="auth-reset-password.note.sessions" approvalStatus="approved" />
      <CTASection
        headlineId="auth-reset-password.note.support"
        bodyId="auth-reset-password.note.support"
        primaryCtaLabelId="marketing-cta.contact-support"
        primaryCtaHref="/contact"
        secondaryCtaLabelId="marketing-cta.back"
        secondaryCtaHref="/sign-in"
      />
    </>
  );
}
