/** Catalogue consolidation never rewrites historical purchases or receipts. */
export const RETIRED_ACADEMY_COURSES: Record<string, string> = {
  "beneficial-ownership": "beneficial-ownership-ubo-transparency",
};
export const canonicalAcademyCourseSlug = (slug: string): string => RETIRED_ACADEMY_COURSES[slug] ?? slug;
export const purchaseSlugsForCourse = (slug: string): string[] => [slug, ...Object.keys(RETIRED_ACADEMY_COURSES).filter(source => RETIRED_ACADEMY_COURSES[source] === slug)];
