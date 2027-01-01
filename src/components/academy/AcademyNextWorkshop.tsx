import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { FREE_COURSE_UPGRADES } from "@/lib/academyLearningPaths";
import { academyHref } from "@/lib/academyHost";

export default function AcademyNextWorkshop({ courseSlug }: { courseSlug: string }) {
  const next = FREE_COURSE_UPGRADES[courseSlug];
  if (!next) return null;
  return <aside aria-label="Next practical workshop" className="mt-5 rounded-lg border border-border bg-secondary/20 p-5">
    <p className="text-caption uppercase tracking-wide text-muted-foreground">Your next practical workshop</p>
    <h3 className="mt-2 font-semibold text-foreground">{next.title}</h3>
    <p className="my-3 text-body-sm text-muted-foreground">{next.description} 75 minutes of self-study, including three practical exercises. €29; certificate included.</p>
    <div className="flex flex-wrap gap-3">
      <Button asChild variant="outline"><Link to={academyHref(next.slug)}>Explore {next.title}</Link></Button>
      <Button asChild variant="ghost"><Link to={academyHref("/#courses-grid")}>Explore role-based training paths</Link></Button>
    </div>
  </aside>;
}
