import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { format, parseISO } from "date-fns";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { CalendarCheck, Clock, Gauge, MapPin, Moon, Route, TrendingUp } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TrackMap } from "@/components/TrackMap";
import { StatTile } from "@/components/StatTile";
import { api, fmtDistance, fmtDuration, fmtSpeed, userTimeZone } from "@/lib/api";
import type { StatsResponse } from "@/types";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const axisProps = {
  tickLine: false,
  axisLine: false,
  fontSize: 12,
  stroke: "hsl(var(--muted-foreground))",
} as const;

const tooltipStyle = {
  contentStyle: {
    background: "hsl(var(--popover))",
    border: "1px solid hsl(var(--border))",
    borderRadius: 12,
    fontSize: 12,
  },
  cursor: { fill: "hsl(var(--muted))" },
} as const;

function ChartCard({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="rounded-2xl bg-card p-5 shadow-sm ring-1 ring-border/60">
      <div className="mb-4">
        <h3 className="font-semibold">{title}</h3>
        {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

export function StatsView() {
  const [days, setDays] = useState("30");
  const [data, setData] = useState<StatsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api<StatsResponse>(`/api/stats?days=${days}&tz=${encodeURIComponent(userTimeZone())}`)
      .then((d) => !cancelled && (setData(d), setError(null)))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Failed to load"))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [days]);

  const daily = useMemo(
    () =>
      (data?.daily ?? []).map((d) => ({
        label: format(parseISO(d.date), Number(days) > 14 ? "d MMM" : "EEE d"),
        km: +(d.distance_m / 1000).toFixed(2),
        minutes: Math.round(d.moving_s / 60),
      })),
    [data, days],
  );
  const hourly = useMemo(
    () => (data?.hourly_moving_min ?? []).map((m, h) => ({ label: `${h}`, minutes: Math.round(m) })),
    [data],
  );
  const weekday = useMemo(
    () => (data?.weekday_distance_m ?? []).map((m, i) => ({ label: WEEKDAYS[i], km: +(m / 1000).toFixed(1) })),
    [data],
  );

  const t = data?.totals;
  const avgPerDay = t && data ? t.distance_m / data.range.days : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">Stats</h2>
          <p className="text-sm text-muted-foreground">Trends from your location history.</p>
        </div>
        <ToggleGroup
          type="single"
          value={days}
          onValueChange={(v) => v && setDays(v)}
          className="rounded-full bg-secondary p-1"
        >
          {[
            ["7", "Week"],
            ["30", "Month"],
            ["90", "3 months"],
          ].map(([v, l]) => (
            <ToggleGroupItem
              key={v}
              value={v}
              className="h-8 rounded-full px-4 text-sm data-[state=on]:bg-background data-[state=on]:shadow-sm"
            >
              {l}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {loading && !data ? (
          Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-[92px] rounded-2xl" />)
        ) : (
          <>
            <StatTile label="Distance" icon={<Route className="h-3.5 w-3.5" />} value={fmtDistance(t?.distance_m ?? 0)} sub={`${fmtDistance(avgPerDay)} / day`} />
            <StatTile label="Moving" icon={<Clock className="h-3.5 w-3.5" />} value={fmtDuration(t?.moving_s ?? 0)} />
            <StatTile label="Trips" icon={<MapPin className="h-3.5 w-3.5" />} value={t?.trips ?? 0} />
            <StatTile label="Active days" icon={<CalendarCheck className="h-3.5 w-3.5" />} value={`${t?.active_days ?? 0}/${data?.range.days ?? days}`} />
            <StatTile label="Longest trip" icon={<TrendingUp className="h-3.5 w-3.5" />} value={fmtDistance(t?.longest_trip_m ?? 0)} />
            <StatTile label="Top speed" icon={<Gauge className="h-3.5 w-3.5" />} value={fmtSpeed(t?.max_speed_ms ?? 0)} />
          </>
        )}
      </div>

      <ChartCard title="Distance per day" subtitle="Kilometres travelled each day">
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={daily} margin={{ left: -16, right: 4 }}>
              <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
              <XAxis dataKey="label" {...axisProps} interval="preserveStartEnd" minTickGap={16} />
              <YAxis {...axisProps} width={44} />
              <Tooltip {...tooltipStyle} formatter={(v) => [`${v} km`, "Distance"]} />
              <Bar dataKey="km" fill="hsl(var(--primary))" radius={[6, 6, 0, 0]} maxBarSize={36} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </ChartCard>

      <div className="grid gap-5 lg:grid-cols-2">
        <ChartCard title="When you move" subtitle="Moving minutes by hour of day">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={hourly} margin={{ left: -16, right: 4 }}>
                <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                <XAxis dataKey="label" {...axisProps} interval={2} />
                <YAxis {...axisProps} width={44} />
                <Tooltip {...tooltipStyle} formatter={(v) => [`${v} min`, "Moving"]} labelFormatter={(l) => `${l}:00`} />
                <Bar dataKey="minutes" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>
        <ChartCard title="By weekday" subtitle="Total kilometres per weekday">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weekday} margin={{ left: -16, right: 4 }}>
                <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
                <XAxis dataKey="label" {...axisProps} />
                <YAxis {...axisProps} width={44} />
                <Tooltip {...tooltipStyle} formatter={(v) => [`${v} km`, "Distance"]} />
                <Bar dataKey="km" fill="hsl(var(--primary))" radius={[6, 6, 0, 0]} maxBarSize={44} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartCard>
      </div>

      <ChartCard title="Frequent places" subtitle="Where you spend your time (stays of 10+ minutes)">
        {data && data.places.length > 0 ? (
          <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
            <TrackMap places={data.places} showEndpoints={false} fitKey={`places-${days}-${data.places.length}`} className="h-80" />
            <ul className="space-y-1">
              {data.places.map((p) => (
                <li key={p.label} className="flex items-center gap-3 rounded-xl px-2 py-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    {p.overnight_stays > 0 ? <Moon className="h-4 w-4" /> : <MapPin className="h-4 w-4" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium">{p.label}</span>
                      <span className="text-sm tabular-nums text-muted-foreground">{p.total_hours} h</span>
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      {p.visits} visit{p.visits === 1 ? "" : "s"}
                      {p.overnight_stays > 0 && ` · ${p.overnight_stays} nights`}
                      {p.median_arrival_hour != null && ` · usually arrive ~${p.median_arrival_hour}:00`}
                      {` · ${p.weekdays.join(", ")}`}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {loading ? "Loading…" : "No regular places detected yet."}
          </p>
        )}
      </ChartCard>
    </div>
  );
}
