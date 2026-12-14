import { useEffect, useMemo, useRef } from "react";
import { Circle, CircleMarker, MapContainer, Polyline, TileLayer, Tooltip, useMap } from "react-leaflet";
import L from "leaflet";
import type { LatLngTuple } from "leaflet";
import { cn } from "@/lib/utils";
import { fmtDuration, fmtTime } from "@/lib/api";
import type { Place, Stay } from "@/types";

export interface MapMarkerPoint {
  lat: number;
  lon: number;
  acc?: number | null;
}

interface TrackMapProps {
  route?: LatLngTuple[];
  highlight?: LatLngTuple[] | null;
  stays?: Stay[];
  places?: Place[];
  current?: MapMarkerPoint | null;
  follow?: boolean;
  showEndpoints?: boolean;
  className?: string;
  /** Changing this re-fits the map to the data. */
  fitKey?: string | number;
}

const DEFAULT_CENTER: LatLngTuple = [51.505, -0.09];

function FitBounds({ coords, fitKey, padding }: { coords: LatLngTuple[]; fitKey?: string | number; padding: number }) {
  const map = useMap();
  const lastKey = useRef<string | number | undefined>(undefined);
  useEffect(() => {
    if (!coords.length || lastKey.current === fitKey) return;
    lastKey.current = fitKey;
    if (coords.length === 1) {
      map.setView(coords[0], 15);
    } else {
      map.fitBounds(L.latLngBounds(coords), { padding: [padding, padding], maxZoom: 16 });
    }
  }, [coords, fitKey, map, padding]);
  return null;
}

function Follow({ current }: { current: MapMarkerPoint }) {
  const map = useMap();
  useEffect(() => {
    map.setView([current.lat, current.lon], Math.max(map.getZoom(), 16), { animate: true });
  }, [current.lat, current.lon, map]);
  return null;
}

function FitHighlight({ highlight }: { highlight: LatLngTuple[] }) {
  const map = useMap();
  useEffect(() => {
    if (highlight.length > 1) map.fitBounds(L.latLngBounds(highlight), { padding: [40, 40], maxZoom: 16 });
  }, [highlight, map]);
  return null;
}

export function TrackMap({
  route = [],
  highlight,
  stays = [],
  places = [],
  current,
  follow,
  showEndpoints = true,
  className,
  fitKey,
}: TrackMapProps) {
  const fitCoords = useMemo<LatLngTuple[]>(() => {
    const c: LatLngTuple[] = [...route];
    stays.forEach((s) => c.push([s.lat, s.lon]));
    places.forEach((p) => c.push([p.lat, p.lon]));
    if (!c.length && current) c.push([current.lat, current.lon]);
    return c;
  }, [route, stays, places, current]);

  const center: LatLngTuple = fitCoords[0] ?? (current ? [current.lat, current.lon] : DEFAULT_CENTER);

  return (
    <div className={cn("relative isolate overflow-hidden rounded-2xl border bg-muted", className)}>
      <MapContainer center={center} zoom={13} className="h-full w-full" zoomControl={false} attributionControl>
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          subdomains="abcd"
          maxZoom={20}
        />

        {route.length > 1 && (
          <Polyline
            positions={route}
            pathOptions={{
              className: highlight ? "trail-route-dim" : "trail-route",
              weight: 5,
              opacity: highlight ? 0.45 : 0.9,
              lineCap: "round",
              lineJoin: "round",
            }}
          />
        )}
        {highlight && highlight.length > 1 && (
          <>
            <Polyline positions={highlight} pathOptions={{ className: "trail-highlight", weight: 6, opacity: 1 }} />
            <FitHighlight highlight={highlight} />
          </>
        )}

        {stays.map((s, i) => (
          <CircleMarker
            key={`${s.start}-${i}`}
            center={[s.lat, s.lon]}
            radius={7}
            pathOptions={{ className: "trail-stay", weight: 3, fillOpacity: 1 }}
          >
            <Tooltip direction="top" offset={[0, -6]}>
              <span className="text-xs">
                {fmtTime(s.start)}–{fmtTime(s.end)} · {fmtDuration(s.seconds)}
              </span>
            </Tooltip>
          </CircleMarker>
        ))}

        {places.map((p) => (
          <CircleMarker
            key={p.label}
            center={[p.lat, p.lon]}
            radius={Math.min(22, 7 + Math.sqrt(p.total_hours) * 1.5)}
            pathOptions={{ className: "trail-place", weight: 2, fillOpacity: 0.25 }}
          >
            <Tooltip direction="top" permanent={places.length <= 5}>
              <span className="text-xs font-medium">{p.label}</span>
            </Tooltip>
          </CircleMarker>
        ))}

        {showEndpoints && route.length > 1 && (
          <>
            <CircleMarker center={route[0]} radius={6} pathOptions={{ className: "trail-start", weight: 3, fillOpacity: 1 }} />
            <CircleMarker
              center={route[route.length - 1]}
              radius={6}
              pathOptions={{ className: "trail-end", weight: 3, fillOpacity: 1 }}
            />
          </>
        )}

        {current && (
          <>
            {current.acc ? (
              <Circle
                center={[current.lat, current.lon]}
                radius={current.acc}
                pathOptions={{ className: "trail-accuracy", weight: 1, fillOpacity: 0.12, opacity: 0.4 }}
              />
            ) : null}
            <CircleMarker
              center={[current.lat, current.lon]}
              radius={8}
              pathOptions={{ className: "trail-me", weight: 3, fillOpacity: 1 }}
            />
          </>
        )}

        {follow && current ? <Follow current={current} /> : <FitBounds coords={fitCoords} fitKey={fitKey} padding={36} />}
      </MapContainer>
    </div>
  );
}
