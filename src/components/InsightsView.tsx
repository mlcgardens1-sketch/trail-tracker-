import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { format, parseISO, subDays } from "date-fns";
import { Lightbulb, Loader2, Repeat, Sparkles, Star } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api, userTimeZone } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { Insight } from "@/types";

function Section({ icon, title, items }: { icon: ReactNode; title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold">
        {icon}
        {title}
      </div>
      <ul className="space-y-2">
        {items.map((it, i) => (
          <li key={i} className="flex gap-2.5 text-sm leading-relaxed">
            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
            <span>{it}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function rangeLabel(ins: Insight) {
  const s = parseISO(ins.range_start);
  const e = subDays(parseISO(ins.range_end), 1);
  return s.toDateString() === e.toDateString()
    ? format(s, "d MMM yyyy")
    : `${format(s, "d MMM")} – ${format(e, "d MMM yyyy")}`;
}

function InsightCard({ insight, featured }: { insight: Insight; featured?: boolean }) {
  const c = insight.content;
  return (
    <article
      className={cn(
        "rounded-2xl bg-card p-6 shadow-sm ring-1 ring-border/60",
        featured && "ring-primary/30",
      )}
    >
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{rangeLabel(insight)}</div>
      <h3 className={cn("mt-1 font-semibold tracking-tight", featured ? "text-xl" : "text-lg")}>{c.headline}</h3>
      <p className="mt-3 leading-relaxed text-muted-foreground">{c.summary}</p>
      <div className="mt-6 grid gap-6 md:grid-cols-3">
        <Section icon={<Star className="h-4 w-4 text-warning" />} title="Highlights" items={c.highlights} />
        <Section icon={<Repeat className="h-4 w-4 text-primary" />} title="Patterns" items={c.patterns} />
        <Section icon={<Lightbulb className="h-4 w-4 text-success" />} title="Suggestions" items={c.suggestions} />
      </div>
    </article>
  );
}

export function InsightsView() {
  const [days, setDays] = useState("7");
  const [insights, setInsights] = useState<Insight[]>([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    api<Insight[]>("/api/insights")
      .then(setInsights)
      .catch(() => toast.error("Couldn't load insights"))
      .finally(() => setLoading(false));
  }, []);

  async function generate() {
    setGenerating(true);
    try {
      const ins = await api<Insight>("/api/insights", {
        method: "POST",
        body: JSON.stringify({ days: Number(days), tz: userTimeZone() }),
      });
      setInsights((prev) => [ins, ...prev]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't generate insights");
    } finally {
      setGenerating(false);
    }
  }

  const [latest, ...older] = insights;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">Insights</h2>
          <p className="text-sm text-muted-foreground">
            AI summaries of your movement. Only totals and patterns are shared with the AI, never coordinates.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ToggleGroup
            type="single"
            value={days}
            onValueChange={(v) => v && setDays(v)}
            className="rounded-full bg-secondary p-1"
          >
            {[
              ["1", "Today"],
              ["7", "Week"],
              ["30", "Month"],
            ].map(([v, l]) => (
              <ToggleGroupItem
                key={v}
                value={v}
                className="h-8 rounded-full px-3 text-sm data-[state=on]:bg-background data-[state=on]:shadow-sm"
              >
                {l}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Button className="rounded-full" onClick={generate} disabled={generating}>
            {generating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
            {generating ? "Analyzing…" : "Generate"}
          </Button>
        </div>
      </div>

      {generating && (
        <div className="rounded-2xl bg-card p-6 shadow-sm ring-1 ring-border/60">
          <Skeleton className="h-4 w-32" />
          <Skeleton className="mt-3 h-6 w-3/4" />
          <Skeleton className="mt-4 h-16 w-full" />
        </div>
      )}

      {loading ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : !latest && !generating ? (
        <div className="rounded-2xl bg-secondary px-6 py-14 text-center">
          <Sparkles className="mx-auto mb-3 h-8 w-8 text-primary" />
          <p className="font-medium">No insights yet</p>
          <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
            Pick a period and tap Generate for a personal review of where you went, how you got around and
            the routines in your week.
          </p>
        </div>
      ) : (
        <>
          {latest && <InsightCard insight={latest} featured />}
          {older.length > 0 && (
            <div className="space-y-3 pt-2">
              <h3 className="text-sm font-medium uppercase tracking-wide text-muted-foreground">Earlier</h3>
              {older.map((ins) => (
                <InsightCard key={ins.id} insight={ins} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
