/** Historical awards retain their original title and CPD, even after a course is retired. */
export function certificateCourseDetails(cert: {
  course_title_at_issue?: string | null;
  course_slug_at_issue?: string | null;
  cpd_hours_at_issue?: number | null;
  academy_courses?: { title: string; slug: string; cpd_hours: number | null } | null;
}) {
  const current = cert.academy_courses;
  if (!cert.course_title_at_issue && !current) return null;
  return {
    title: cert.course_title_at_issue ?? current!.title,
    slug: cert.course_slug_at_issue ?? current?.slug ?? "",
    cpd_hours: cert.cpd_hours_at_issue ?? current?.cpd_hours ?? null,
  };
}
