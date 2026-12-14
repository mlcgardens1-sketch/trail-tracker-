import { useCallback, useEffect, useMemo, useState } from "react";
import type { LatLngTuple } from "leaflet";
import { addDays, format, isToday, startOfDay } from "date-fns";
import {
  Bike,
  CalendarDays,
  Car,
  ChevronLeft,
  ChevronRight,
  Clock,
  Footprints,
  Gauge,
  ListFilter,
  Loader2,
  MapPin,
  Route,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { TrackMap } from "@/components/TrackMap";
import { StatTile } from "@/components/StatTile";
import { TripsSidebar } from "@/components/TripsSidebar";
import type { SidebarTrip } from "@/components/TripsSidebar";
import { api, fmtDistance, fmtDuration, fmtSpeed, fmtTime, travelMode } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { Stay, TrackResponse, Trip } from "@/types";

type TimelineItem = { kind: "stay"; data: Stay } | { kind: "trip"; data: Trip; index: number };

const MODE_ICON = { walk: Footprints, run: Zap, bike: Bike, vehicle: Car } as const;
const MODE_LABEL = { walk: "Walk", run: "Run", bike: "Ride", vehicle: "Drive" } as const;

interface TimelineViewProps {
  onGoConnect: () => void;
  onGoRecord: () => void;
}

export function TimelineView({ onGoConnect, onGoRecord }: TimelineViewProps) {
  const [day, setDay] = useState<Date>(() => startOfDay(new Date()));
  const [data, setData] = useState<TrackResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedTrip, setSelectedTrip] = useState<number | null>(null);
  const [calOpen, setCalOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarRefresh, setSidebarRefresh] = useState(0);

  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      try {
        const start = startOfDay(day);
        const end = addDays(start, 1);
        const res = await api<TrackResponse>(
          `/api/track?start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`,
        );
        setData(res);
        setError(null);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load");
      } finally {
        setLoading(false);
      }
    },
    [day],
  );

  useEffect(() => {
    setSelectedTrip(null);
    void load();
  }, [load]);

  // Keep today's view fresh as background points arrive.
  useEffect(() => {
    if (!isToday(day)) return;
    const id = window.setInterval(() => void load(true), 60_000);
    return () => window.clearInterval(id);
  }, [day, load]);

  const route = useMemo<LatLngTuple[]>(() => (data?.points ?? []).map((p) => [p[0], p[1]]), [data]);

  const items = useMemo<TimelineItem[]>(() => {
    if (!data) return [];
    const list: TimelineItem[] = [
      ...data.stays.map((s) => ({ kind: "stay" as const, data: s })),
      ...data.trips.map((t, i) => ({ kind: "trip" as const, data: t, index: i })),
    ];
    return list.sort((a, b) => a.data.start.localeCompare(b.data.start));
  }, [data]);

  const highlight = useMemo<LatLngTuple[] | null>(() => {
    if (selectedTrip === null || !data) return null;
    const trip = data.trips[selectedTrip];
    if (!trip) return null;
    return data.points.filter((p) => p[2] >= trip.start && p[2] <= trip.end).map((p) => [p[0], p[1]]);
  }, [selectedTrip, data]);

  const s = data?.summary;
  const empty = !loading && data && data.points.length === 0;

  /** Jump the timeline to the day a sidebar trip belongs to. */
  function showSidebarTrip(t: SidebarTrip) {
    const d = startOfDay(new Date(t.start));
    if (d.getTime() === startOfDay(day).getTime()) {
      // Same day: just highlight the matching trip segment
      const idx = data?.trips.findIndex((x) => x.start === t.start && x.end === t.end) ?? -1;
      setSelectedTrip(idx >= 0 ? idx : null);
    } else {
      setDay(d);
      // Selected trip resets via the load effect; pre-select after data arrives is not needed —
      // the map + timeline for that day is the destination.
    }
  }

  return (
    <div className="space-y-5">
      {/* Date navigator */}
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight">
            {isToday(day) ? "Today" : format(day, "EEEE")}
          </h2>
          <p className="text-sm text-muted-foreground">{format(day, "d MMMM yyyy")}</p>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full"
            onClick={() => {
              setSidebarRefresh((n) => n + 1);
              setSidebarOpen(true);
            }}
            aria-label="All trips"
          >
            <ListFilter className="h-5 w-5" />
          </Button>
          <Button variant="ghost" size="icon" className="rounded-full" onClick={() => setDay((d) => addDays(d, -1))}>
            <ChevronLeft className="h-5 w-5" />
          </Button>
          <Popover open={calOpen} onOpenChange={setCalOpen}>
            <PopoverTrigger asChild>
              <Button variant="secondary" size="icon" className="rounded-full">
                <CalendarDays className="h-4 w-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" align="end">
              <Calendar
                mode="single"
                selected={day}
                onSelect={(d) => {
                  if (d) setDay(startOfDay(d));
                  setCalOpen(false);
                }}
                disabled={{ after: new Date() }}
              />
            </PopoverContent>
          </Popover>
          <Button
            variant="ghost"
            size="icon"
            className="rounded-full"
            disabled={isToday(day)}
            onClick={() => setDay((d) => addDays(d, 1))}
          >
            <ChevronRight className="h-5 w-5" />
          </Button>
          {!isToday(day) && (
            <Button variant="ghost" size="sm" className="rounded-full text-primary" onClick={() => setDay(startOfDay(new Date()))}>
              Today
            </Button>
          )}
        </div>
      </div>

      {/* Summary */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {loading && !data ? (
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-[92px] rounded-2xl" />)
        ) : (
          <>
            <StatTile label="Distance" icon={<Route className="h-3.5 w-3.5" />} value={fmtDistance(s?.distance_m ?? 0)} />
            <StatTile label="Moving" icon={<Clock className="h-3.5 w-3.5" />} value={fmtDuration(s?.moving_s ?? 0)} />
            <StatTile label="Trips" icon={<MapPin className="h-3.5 w-3.5" />} value={data?.trips.length ?? 0} sub={`${data?.stays.length ?? 0} stops`} />
            <StatTile label="Top speed" icon={<Gauge className="h-3.5 w-3.5" />} value={fmtSpeed(s?.max_speed_ms ?? 0)} />
          </>
        )}
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        {/* Map */}
        <div className="relative">
          <TrackMap
            route={route}
            stays={data?.stays}
            highlight={highlight}
            fitKey={`${day.toISOString()}-${data?.points.length ?? 0}`}
            className="h-[48vh] min-h-[320px] lg:h-[600px]"
          />
          {loading && (
            <div className="absolute right-3 top-3 z-10 rounded-full bg-background/90 p-2 shadow">
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            </div>
          )}
          {empty && (
            <div className="absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-background/70 backdrop-blur-sm">
              <div className="max-w-xs px-6 text-center">
                <MapPin className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
                <p className="font-medium">No locations on this day</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Record a trip in the browser, or connect a background app to log all day.
                </p>
                <div className="mt-4 flex justify-center gap-2">
                  <Button size="sm" className="rounded-full" onClick={onGoRecord}>
                    Record
                  </Button>
                  <Button size="sm" variant="secondary" className="rounded-full" onClick={onGoConnect}>
                    Connect phone
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Timeline */}
        <div className="rounded-2xl bg-card p-2 shadow-sm ring-1 ring-border/60 lg:max-h-[600px] lg:overflow-y-auto">
          <div className="px-3 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Timeline</div>
          {loading && !data ? (
            <div className="space-y-2 p-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-14 rounded-xl" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">
              {data && data.points.length > 0 ? "Not enough movement yet to build a timeline." : "Nothing here yet."}
            </p>
          ) : (
            <ol className="relative">
              {items.map((item, i) =>
                item.kind === "stay" ? (
                  <li key={`s-${i}`} className="flex items-start gap-3 rounded-xl px-3 py-3">
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary">
                      <MapPin className="h-4 w-4 text-foreground" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">Stayed {fmtDuration(item.data.seconds)}</div>
                      <div className="text-sm text-muted-foreground">
                        {fmtTime(item.data.start)} – {fmtTime(item.data.end)}
                      </div>
                    </div>
                  </li>
                ) : (
                  <TripRow
                    key={`t-${i}`}
                    trip={item.data}
                    selected={selectedTrip === item.index}
                    onClick={() => setSelectedTrip(selectedTrip === item.index ? null : item.index)}
                  />
                ),
              )}
            </ol>
          )}
        </div>
      </div>
      <TripsSidebar
        open={sidebarOpen}
        onOpenChange={setSidebarOpen}
        onShowTrip={showSidebarTrip}
        refreshKey={sidebarRefresh}
      />
    </div>
  );
}

function TripRow({ trip, selected, onClick }: { trip: Trip; selected: boolean; onClick: () => void }) {
  const mode = travelMode(trip.avg_speed_ms);
  const Icon = MODE_ICON[mode];
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className={cn(
          "flex w-full items-start gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-secondary",
          selected && "bg-primary/10 hover:bg-primary/10",
        )}
      >
        <div
          className={cn(
            "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
            selected ? "bg-warning text-primary-foreground" : "bg-primary text-primary-foreground",
          )}
        >
          <Icon className="h-4 w-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-medium">
              {MODE_LABEL[mode]} · {fmtDistance(trip.distance_m)}
            </span>
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{fmtDuration(trip.moving_s)}</span>
          </div>
          <div className="text-sm text-muted-foreground">
            {fmtTime(trip.start)} – {fmtTime(trip.end)} · avg {fmtSpeed(trip.avg_speed_ms)}
          </div>
        </div>
      </button>
    </li>
  );
}
