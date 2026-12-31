# P02 public care-thread homepage — verified first vertical slice

## Delivered
- New editorial homepage independent of the previous template: warm canvas, deliberate typography, deep-ink interactive pathway panel, patient/supporter routes, care progression, consent and family support, distinct professional paths and real FAQ disclosures. Primary action is actual account creation, not claimed live consultation booking. Current development/non-emergency status is explicit.
- Keyboard-selectable audience tabs, real step controls that change explanation and destination, functional service links, footer trust links, and native disclosure elements. Hero text lives in the draft synthetic content registry; existing metadata and content boundaries preserved.
- Shared public header compacted to prevent clipping at desktop widths; emergency and footer support actions enlarged. Theme toggle actually changes the new surface, with contrast-preserving light and dark palettes. Help panel remains functional but its closed trigger is docked below the footer on this homepage, rather than covering care content; an explicit help-centre link is available by the hero.
- No fake clinical availability, outcomes, credentials, testimonials or provider data. No external activity or production deployment.

## Verification
- Two route-model tests, 28 content-registry tests, five navigation tests and server-rendered security guard test passed in combined focused suite (36 total). Root TypeScript and exact web application build passed.
- Actual browser passed audience/step keyboard and touch interaction, consent navigation, FAQ disclosure and help open/close; all 33 rendered local link paths returned 200. At 390, 768, 1024, 1280 and 1440px no horizontal overflow; visible main control targets ≥44px; scoped axe checks zero violations across tested widths plus dark theme.
- Unslop source scan clean. Actual render audit at 390/768/1280: no horizontal scroll, measurable text AA, no under-24px targets or under-11px drawn text. Visual inspection of mobile and desktop hero performed. Initial inherited header overflow and selected-tab dark contrast failure were reproduced and corrected. Shared chrome still has inherited token/spacing/text-scaling variations, so this is not a whole-site design certification.
- Existing pilot-page test expectations were aligned with approved new hero copy and separated private auth chrome; dedicated actual browser rehearsal executed. No assertion that entire historical test matrix was run.

## Remaining
P02 remains open for complete real service/location discovery, partner inquiry and other public conversion journeys, all adjoining landing pages, theme/preferences across the whole public site and broader navigation excellence. P01 remains open for organization and other role-specific journeys. The homepage slice is not a live healthcare launch.
