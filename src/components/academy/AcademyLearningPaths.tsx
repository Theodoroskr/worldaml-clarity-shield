import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useCart } from "@/contexts/CartContext";
import { useAcademyPurchases } from "@/hooks/useAcademyPurchases";
import { ACADEMY_LEARNING_PATHS, learningPathQuote } from "@/lib/academyLearningPaths";
import { AcademyCurrency, formatPrice } from "@/lib/academyFx";
import { academyHref } from "@/lib/academyHost";

export default function AcademyLearningPaths({ courses, currency }: { courses: { slug: string; title: string }[]; currency: AcademyCurrency }) {
  const cart = useCart();
  const { purchasedSlugs, hasAnnualPass, isLoading: accessLoading } = useAcademyPurchases();
  const published = new Set(courses.map(c => c.slug));
  const bySlug = new Map(courses.map(c => [c.slug, c]));
  return (
    <section aria-labelledby="learning-paths-title" className="mb-10 rounded-xl border border-border bg-card p-5 sm:p-6">
      <h2 id="learning-paths-title" className="text-subtitle font-semibold text-foreground">Training paths for your role</h2>
      <p className="mt-2 mb-5 text-body-sm text-muted-foreground">Choose a focused pack. Existing prices apply: 5% off two courses, 10% off three or more. Your final discount depends on the whole basket.</p>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {ACADEMY_LEARNING_PATHS.map(path => {
          const quote = learningPathQuote(path.slugs, published, purchasedSlugs, currency);
          const inBasket = quote.slugs.length > 0 && quote.slugs.every(slug => cart.has(slug));
          if (!path.slugs.every(slug => published.has(slug))) return null;
          return (
            <article key={path.id} aria-label={path.title} className="flex min-w-0 flex-col rounded-lg border border-border p-4">
              <h3 className="font-semibold text-foreground">{path.title}</h3>
              <p className="mt-2 text-body-sm text-muted-foreground">{path.description}</p>
              <ul className="my-4 flex-1 space-y-2 text-body-sm">
                {path.slugs.map(slug => <li key={slug}><Link className="text-primary underline underline-offset-4" to={academyHref(slug)}>{bySlug.get(slug)?.title}</Link></li>)}
              </ul>
              {!hasAnnualPass && quote.slugs.length > 0 && <p className="mb-3 text-body-sm text-foreground">{formatPrice(quote.total, currency)} for {quote.slugs.length} remaining course{quote.slugs.length === 1 ? "" : "s"}{quote.discountPct > 0 ? ` · ${quote.discountPct}% off` : ""}</p>}
              <Button className="h-auto min-h-10 whitespace-normal" variant="outline" disabled={accessLoading || hasAnnualPass || quote.slugs.length === 0} onClick={() => { quote.slugs.forEach(slug => cart.add(slug)); cart.open(); }}>
                {hasAnnualPass ? "Included in your Annual Pass" : quote.slugs.length === 0 ? "You own this pack" : inBasket ? `View ${path.title} in basket` : `Add ${path.title} to basket`}
              </Button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
