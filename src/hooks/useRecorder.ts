import { useCallback, useEffect, useRef, useState } from "react";
import type { LatLngTuple } from "leaflet";
import { api, haversine } from "@/lib/api";

interface QueuedPoint {
  t: string;
  lat: number;
  lon: number;
  acc: number | null;
  alt: number | null;
  speed: number | null;
}

export interface LivePosition {
  lat: number;
  lon: number;
  acc: number | null;
  speed: number | null;
  t: number;
}

const QUEUE_KEY = "trail.queue.v1";
const FLUSH_MS = 10_000;
const MAX_QUEUE_ACC = 200; // m
const MAX_ROUTE_ACC = 60; // m — fixes worse than this don't draw/accumulate distance

function loadQueue(): QueuedPoint[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedPoint[]) : [];
  } catch {
    return [];
  }
}

function saveQueue(q: QueuedPoint[]) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-20000)));
  } catch {
    /* storage full — keep in memory */
  }
}

export function useRecorder() {
  const [recording, setRecording] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [route, setRoute] = useState<LatLngTuple[]>([]);
  const [position, setPosition] = useState<LivePosition | null>(null);
  const [distance, setDistance] = useState(0);
  const [maxSpeed, setMaxSpeed] = useState(0);
  const [pending, setPending] = useState(() => loadQueue().length);
  const [saved, setSaved] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [wakeLockActive, setWakeLockActive] = useState(false);

  const watchId = useRef<number | null>(null);
  const queue = useRef<QueuedPoint[]>(loadQueue());
  const anchor = useRef<LivePosition | null>(null);
  const lastQueued = useRef<QueuedPoint | null>(null);
  const flushing = useRef(false);
  const wakeLock = useRef<WakeLockSentinel | null>(null);
  const recordingRef = useRef(false);

  const flush = useCallback(async () => {
    if (flushing.current || queue.current.length === 0) return;
    flushing.current = true;
    try {
      while (queue.current.length) {
        const batch = queue.current.slice(0, 500);
        const res = await api<{ inserted: number }>("/api/locations", {
          method: "POST",
          body: JSON.stringify({ points: batch }),
        });
        queue.current = queue.current.slice(batch.length);
        saveQueue(queue.current);
        setSaved((s) => s + res.inserted);
      }
    } catch {
      /* offline or server hiccup — retry on next tick */
    } finally {
      setPending(queue.current.length);
      flushing.current = false;
    }
  }, []);

  const acquireWakeLock = useCallback(async () => {
    try {
      if ("wakeLock" in navigator && document.visibilityState === "visible") {
        wakeLock.current = await navigator.wakeLock.request("screen");
        setWakeLockActive(true);
        wakeLock.current.addEventListener("release", () => setWakeLockActive(false));
      }
    } catch {
      setWakeLockActive(false);
    }
  }, []);

  const onPosition = useCallback((pos: GeolocationPosition) => {
    const { latitude: lat, longitude: lon, accuracy, altitude, speed } = pos.coords;
    const live: LivePosition = {
      lat,
      lon,
      acc: Number.isFinite(accuracy) ? accuracy : null,
      speed: speed !== null && Number.isFinite(speed) && speed >= 0 ? speed : null,
      t: pos.timestamp,
    };
    setPosition(live);
    setError(null);

    const acc = live.acc ?? 30;
    if (acc > MAX_QUEUE_ACC) return;

    // Queue for upload: on movement >5 m or every 15 s while still.
    const last = lastQueued.current;
    const moved = last ? haversine(last.lat, last.lon, lat, lon) : Infinity;
    const elapsed = last ? pos.timestamp - new Date(last.t).getTime() : Infinity;
    if (elapsed > 900 && (moved > 5 || elapsed > 15_000)) {
      const qp: QueuedPoint = {
        t: new Date(pos.timestamp).toISOString(),
        lat,
        lon,
        acc: live.acc,
        alt: altitude ?? null,
        speed: live.speed,
      };
      queue.current.push(qp);
      lastQueued.current = qp;
      saveQueue(queue.current);
      setPending(queue.current.length);
    }

    if (acc > MAX_ROUTE_ACC) return;
    // Anchor-based distance so GPS jitter while standing still doesn't add up.
    const a = anchor.current;
    if (!a) {
      anchor.current = live;
      setRoute((r) => [...r, [lat, lon]]);
      return;
    }
    const d = haversine(a.lat, a.lon, lat, lon);
    const threshold = Math.max(8, Math.min(40, Math.max(acc, a.acc ?? 0)));
    if (d >= threshold) {
      const dt = (live.t - a.t) / 1000;
      if (dt > 0 && d / dt < 90) {
        setDistance((x) => x + d);
        setRoute((r) => [...r, [lat, lon]]);
        const segSpeed = live.speed ?? (dt >= 3 ? d / dt : 0);
        setMaxSpeed((m) => Math.max(m, segSpeed));
      }
      anchor.current = live;
    }
  }, []);

  const onError = useCallback((err: GeolocationPositionError) => {
    const msg =
      err.code === err.PERMISSION_DENIED
        ? "Location permission denied. Allow location access for this site in your browser settings."
        : err.code === err.POSITION_UNAVAILABLE
          ? "Location unavailable. Check that GPS / location services are on."
          : "Waiting for a GPS fix…";
    setError(msg);
  }, []);

  const start = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setError("This browser doesn't support geolocation.");
      return;
    }
    setRoute([]);
    setDistance(0);
    setMaxSpeed(0);
    setSaved(0);
    anchor.current = null;
    lastQueued.current = null;
    setStartedAt(Date.now());
    setRecording(true);
    recordingRef.current = true;
    watchId.current = navigator.geolocation.watchPosition(onPosition, onError, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: 30_000,
    });
    void acquireWakeLock();
  }, [acquireWakeLock, onError, onPosition]);

  const stop = useCallback(async () => {
    if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
    watchId.current = null;
    setRecording(false);
    recordingRef.current = false;
    try {
      await wakeLock.current?.release();
    } catch {
      /* ignore */
    }
    wakeLock.current = null;
    await flush();
  }, [flush]);

  // Periodic upload + upload any leftovers from a previous session.
  useEffect(() => {
    void flush();
    const id = window.setInterval(() => void flush(), FLUSH_MS);
    const onOnline = () => void flush();
    window.addEventListener("online", onOnline);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("online", onOnline);
    };
  }, [flush]);

  // Screen wake lock is dropped when the tab is hidden; re-acquire when visible again.
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && recordingRef.current) void acquireWakeLock();
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [acquireWakeLock, flush]);

  // Stop GPS on unmount.
  useEffect(
    () => () => {
      if (watchId.current !== null) navigator.geolocation.clearWatch(watchId.current);
    },
    [],
  );

  return {
    recording,
    startedAt,
    route,
    position,
    distance,
    maxSpeed,
    pending,
    saved,
    error,
    wakeLockActive,
    start,
    stop,
  };
}

export type Recorder = ReturnType<typeof useRecorder>;
