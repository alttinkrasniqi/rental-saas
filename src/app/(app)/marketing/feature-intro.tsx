import { Check } from "lucide-react";
import { FeatureToggle } from "./feature-toggle";

export function FeatureIntro({ feature, icon: Icon, title, desc, benefits, cta }: {
  feature: string; icon: any; title: string; desc: string; benefits: string[]; cta: string;
}) {
  return (
    <div className="rounded-3xl border border-border/60 bg-gradient-to-br from-card to-muted/40 p-8 text-center sm:p-12">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/10 ring-1 ring-primary/20">
        <Icon className="h-8 w-8 text-primary" />
      </div>
      <h3 className="mt-5 text-xl font-bold tracking-tight">{title}</h3>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">{desc}</p>
      <ul className="mx-auto mt-6 grid max-w-xs gap-2.5 text-left text-sm">
        {benefits.map((b, i) => (
          <li key={i} className="flex items-start gap-2.5">
            <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100"><Check className="h-3 w-3 text-emerald-600" /></span>
            <span>{b}</span>
          </li>
        ))}
      </ul>
      <div className="mt-8 inline-flex items-center gap-3 rounded-full border border-border/60 bg-card px-4 py-2 shadow-sm">
        <FeatureToggle feature={feature} on={false} />
        <span className="text-sm font-semibold text-muted-foreground">{cta}</span>
      </div>
    </div>
  );
}
