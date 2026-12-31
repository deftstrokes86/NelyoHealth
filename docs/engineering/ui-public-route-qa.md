# UI route integrity — public hospital alias repair

The original permanent redirect sent /for-hospitals to /hospitals-and-referrals, which had no corresponding page. The actual public hospital page is /hospitals. Both old addresses now permanently resolve there, preserving historical links.

The new negative-first route-contract test reproduced the missing destination. After correction, both route-contract tests and existing marketing-boundary tests passed (71 tests across two files). The final patient web build passed. An actual local browser followed both aliases to the real page and verified 33 rendered local homepage link targets returned HTTP 200. No external URL was fetched by this test; no public site or production settings were changed. This is a scoped navigation integrity checkpoint, not a full-site or P02 UI completion claim.
