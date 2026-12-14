export type ApiStatus = "checking" | "connected" | "error";

export interface HealthResponse {
  ok: boolean;
}

export interface User {
  id: string;
  email: string;
  name: string;
}

export interface Summary {
  distance_m: number;
  moving_s: number;
  max_speed_ms: number;
  avg_speed_ms: number;
  points: number;
  start: string | null;
  end: string | null;
}

export interface Trip extends Summary {
  start: string;
  end: string;
  from: [number, number];
  to: [number, number];
}

export interface Stay {
  lat: number;
  lon: number;
  start: string;
  end: string;
  seconds: number;
}

/** [lat, lon, isoTime, speed m/s | null] */
export type TrackPoint = [number, number, string, number | null];

export interface TrackResponse {
  summary: Summary;
  points: TrackPoint[];
  stays: Stay[];
  trips: Trip[];
}

export interface DailyStat {
  date: string;
  distance_m: number;
  moving_s: number;
  max_speed_ms: number;
  points: number;
}

export interface Place {
  label: string;
  lat: number;
  lon: number;
  total_hours: number;
  visits: number;
  median_arrival_hour: number | null;
  weekdays: string[];
  overnight_stays: number;
}

export interface StatsResponse {
  range: { start: string; end: string; days: number };
  totals: {
    distance_m: number;
    moving_s: number;
    max_speed_ms: number;
    points: number;
    trips: number;
    active_days: number;
    longest_trip_m: number;
  };
  daily: DailyStat[];
  hourly_moving_min: number[];
  weekday_distance_m: number[];
  places: Place[];
}

export interface InsightContent {
  headline: string;
  summary: string;
  highlights: string[];
  patterns: string[];
  suggestions: string[];
}

export interface Insight {
  id: number;
  range_start: string;
  range_end: string;
  content: InsightContent;
  created_at: string;
}

export interface LatestResponse {
  point: {
    t: string;
    lat: number;
    lon: number;
    acc: number | null;
    source: string;
    battery: number | null;
  } | null;
  sources: { source: string; last: string; count: number }[];
}
