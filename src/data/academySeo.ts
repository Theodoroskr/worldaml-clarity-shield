/**
 * Search snippet for the Academy landing page (/academy and academy.worldaml.com).
 *
 * The snippet is a pixel-budget problem, not a copywriting problem: Google cuts
 * a title around 60 characters and a description around 158, and the SEO
 * component appends the site name (" | WorldAML" on worldaml.com,
 * " | WorldAML Academy" on the Academy subdomain). Anything past the cut is
 * simply not shown, so the terms that win the click — "free", "AML
 * certification", "CPD", "verifiable certificate" — have to sit inside the
 * window, not just somewhere in the string.
 *
 * The budget checks live in src/test/academy-seo.test.ts.
 */
export const ACADEMY_SEO = {
  title: "Free AML Certification Online — CPD Certificate",
  description:
    // "2 free" must equal FREE_ACADEMY_COURSES.size and "€29" the lowest paid
    // course price (enforced by src/test/academy-seo.test.ts).
    "Free AML certification online for compliance officers, MLROs and analysts: 2 free CPD-accredited courses with a verifiable certificate, more from €29.",
} as const;
