import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { format, formatDistanceToNowStrict, parseISO } from "date-fns";
import {
  Bike,
  Car,
  CheckSquare,
  Eye,
  Eraser,
  Footprints,
  Loader2,
  MapPin,
  Route,
  Search,
  Share2,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { api, fmtDuration, travelMode } from "@/lib/api";
import { cn } from "@/lib/utils";

const MODE_ICON = { walk: Footprints, run: Zap, bike: Bike, vehicle: Car } as const;

export interface SidebarTrip {
  start: string;
  end: string;
  distance_m: number;
  moving_s: number;
  avg_speed_ms: number;
  max_speed_ms: number;
  points: number;
  from: [number, number];
  to: [number, number];
}

interface TripsSidebarProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called with the clicked trip; the parent navigates to its day. */
  onShowTrip: (trip: SidebarTrip) => void;
  refreshKey: number;
}

export function TripsSidebar({ open, onOpenChange, onShowTrip, refreshKey }: TripsSidebarProps) {
  const [trips, setTrips] = useState<SidebarTrip[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    api<{ trips: SidebarTrip[] }>("/api/trips?days=60")
      .then((res) => !cancelled && setTrips(res.trips))
      .catch(() => !cancelled && setTrips([]))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [open, refreshKey]);

  const filtered = useMemo(() => {
    if (!trips) return [];
    const q = query.trim().toLowerCase();
    if (!q) return trips;
    return trips.filter((t) => tripSearchText(t).includes(q));
  }, [trips, query]);

  const selectedTrips = useMemo(
    () => filtered.filter((t) => selected.has(t.start)),
    [filtered, selected],
  );

  const totals = useMemo(() => {
    const list = selectedTrips.length ? selectedTrips : filtered;
    return {
      count: list.length,
      km: list.reduce((s, t) => s + t.distance_m, 0) / 1000,
    };
  }, [filtered, selectedTrips]);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function deleteTrips(list: SidebarTrip[]) {
    if (!list.length) return;
    setLoading(true);
    try {
      await Promise.all(
        list.map((t) =>
          // +1ms so the trip's final point (inclusive in the segment) is removed too
          api(`/api/locations?start=${encodeURIComponent(t.start)}&end=${encodeURIComponent(new Date(new Date(t.end).getTime() + 1).toISOString())}`, {
            method: "DELETE",
          }),
        ),
      );
      setSelected(new Set());
      setTrips((prev) => prev?.filter((t) => !list.includes(t)) ?? null);
      toast.success(list.length === 1 ? "Trip deleted" : `${list.length} trips deleted`);
    } catch {
      toast.error("Could not delete trip(s)");
    } finally {
      setLoading(false);
    }
  }

  async function shareTrip(t: SidebarTrip) {
    const d = parseISO(t.start);
    const text = `Trail trip — ${format(d, "d MMM yyyy HH:mm")}: ${fmtKm(t.distance_m)}, ${fmtDuration(t.moving_s)}, avg ${fmtKmh(t.avg_speed_ms)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: "Trail trip", text });
      } else {
        await navigator.clipboard.writeText(text);
        toast.success("Trip summary copied");
      }
    } catch {
      /* user dismissed the share sheet */
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="left" className="flex w-full flex-col gap-0 p-0 sm:max-w-[400px]">
        <SheetTitle className="sr-only">Trips</SheetTitle>
        {/* Totals header, GeoTracker style */}
        <div className="bg-primary px-4 pb-3 pt-4 text-primary-foreground">
          <div className="text-sm font-medium">
            total: {totals.count}
            {selectedTrips.length > 0 && `, selected: ${selectedTrips.length}`}
          </div>
          <div className="text-xs opacity-80">{totals.km.toFixed(1)} km combined</div>
          <div className="mt-2 flex items-center gap-2">
            <Search className="h-4 w-4 shrink-0 opacity-70" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search for trips here"
              className="h-9 w-full rounded-lg bg-primary-foreground/15 px-3 text-sm placeholder:text-primary-foreground/50 focus:outline-none focus:ring-1 focus:ring-primary-foreground/40"
            />
            {query && (
              <button type="button" onClick={() => setQuery("")} className="shrink-0 opacity-70 hover:opacity-100">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto bg-primary">
          {loading && trips === null ? (
            <div className="flex h-40 items-center justify-center text-primary-foreground">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : filtered.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-primary-foreground/70">
              No trips found. Record one or connect a tracking app.
            </p>
          ) : (
            <ul>
              {filtered.map((t) => (
                <TripCard
                  key={t.start}
                  trip={t}
                  selected={selected.has(t.start)}
                  onToggle={() => toggle(t.start)}
                  onShow={() => {
                    onShowTrip(t);
                    onOpenChange(false);
                  }}
                  onShare={() => void shareTrip(t)}
                  onDelete={() => void deleteTrips([t])}
                />
              ))}
            </ul>
          )}
        </div>

        {/* Footer actions */}
        <div className="border-t border-primary-foreground/20 bg-primary px-2 py-2 text-primary-foreground">
          <div className="grid grid-cols-3">
            <SidebarAction
              icon={<Eye className="h-5 w-5" />}
              label="Show on map"
              disabled={!selectedTrips.length}
              onClick={() => {
                // Show the most recent selected trip; multi-trip map view is a day-based view
                const latest = [...selectedTrips].sort((a, b) => b.start.localeCompare(a.start))[0];
                if (latest) {
                  onShowTrip(latest);
                  onOpenChange(false);
                }
              }}
            />
            <SidebarAction icon={<Eraser className="h-5 w-5" />} label="Clear selection" disabled={!selectedTrips.length} onClick={() => setSelected(new Set())} />
            <SidebarAction icon={<Trash2 className="h-5 w-5 text-destructive" />} label="Remove selected" disabled={!selectedTrips.length} onClick={() => void deleteTrips(selectedTrips)} />
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function tripSearchText(t: SidebarTrip): string {
  const d = parseISO(t.start);
  return `${format(d, "EEEE d MMMM yyyy HH:mm")} ${travelMode(t.avg_speed_ms)} ${(t.distance_m / 1000).toFixed(2)} km`.toLowerCase();
}

function TripCard({
  trip,
  selected,
  onToggle,
  onShow,
  onShare,
  onDelete,
}: {
  trip: SidebarTrip;
  selected: boolean;
  onToggle: () => void;
  onShow: () => void;
  onShare: () => void;
  onDelete: () => void;
}) {
  const start = parseISO(trip.start);
  const mode = travelMode(trip.avg_speed_ms);
  const Icon = MODE_ICON[mode];
  return (
    <li className="border-b border-primary-foreground/15 px-4 py-3 text-primary-foreground">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={selected ? "Deselect trip" : "Select trip"}
              onClick={onToggle}
              className={cn(
                "flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border border-primary-foreground/70 transition-colors",
                selected && "bg-primary-foreground",
              )}
            >
              {selected && <CheckSquare className="h-3 w-3 text-primary" />}
            </button>
            <h3 className="truncate text-base font-semibold">{format(start, "d MMM yyyy, HH:mm:ss")}</h3>
          </div>
          <div className="mt-1 text-sm tabular-nums opacity-90">
            {fmtKm(trip.distance_m)}  {fmtDuration(trip.moving_s)}
          </div>
          <div className="text-sm opacity-80">
            <Icon className="mr-1.5 inline h-3.5 w-3.5 align-[-2px]" />
            {mode} · avg {fmtKmh(trip.avg_speed_ms)} · {formatDistanceToNowStrict(start, { addSuffix: true })}
          </div>
        </div>
        <MapPin className="mt-1 h-4 w-4 shrink-0 opacity-60" />
      </div>
      {/* Action row */}
      <div className="mt-2 grid grid-cols-3 text-primary-foreground/90">
        <TripAction icon={<Route className="h-5 w-5" />} label="Map" onClick={onShow} />
        <TripAction icon={<Share2 className="h-5 w-5" />} label="Share" onClick={onShare} />
        <TripAction icon={<Trash2 className="h-5 w-5" />} label="Delete" onClick={onDelete} />
      </div>
    </li>
  );
}

function TripAction({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-center gap-0.5 rounded-lg py-1.5 transition-colors hover:bg-primary-foreground/10"
    >
      {icon}
      <span className="text-[11px]">{label}</span>
    </button>
  );
}

function SidebarAction({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onClick}
      disabled={disabled}
      className="flex h-auto flex-col items-center gap-1 rounded-lg px-2 py-2 text-[11px] font-semibold uppercase tracking-wide text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground disabled:opacity-40"
    >
      {icon}
      <span className="text-center leading-tight">{label}</span>
    </Button>
  );
}

function fmtKm(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.round(m)} m`;
}

function fmtKmh(ms: number): string {
  return `${(ms * 3.6).toFixed(1)} km/h`;
}
