import { useEffect, useState } from "react";
import { CloudOff, CloudUpload, Gauge, Play, Route, Signal, Square, Sun, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TrackMap } from "@/components/TrackMap";
import { StatTile } from "@/components/StatTile";
import { fmtClock, fmtDistance, fmtSpeed } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { Recorder } from "@/hooks/useRecorder";

interface RecordViewProps {
  recorder: Recorder;
  onGoConnect: () => void;
}

export function RecordView({ recorder, onGoConnect }: RecordViewProps) {
  const { recording, startedAt, route, position, distance, maxSpeed, pending, saved, error, wakeLockActive } = recorder;
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [recording]);

  const elapsed = recording && startedAt ? (now - startedAt) / 1000 : 0;
  const currentSpeed = position?.speed ?? 0;
  const acc = position?.acc;
  const signal = acc == null ? "—" : acc <= 15 ? "Excellent" : acc <= 35 ? "Good" : acc <= 80 ? "Fair" : "Poor";

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">Record</h2>
        <p className="text-sm text-muted-foreground">
          Live tracking from this browser. Keep this page open, with the screen on, while you move.
        </p>
      </div>

      <div className="relative">
        <TrackMap
          route={route}
          current={position}
          follow={recording && !!position}
          showEndpoints={route.length > 1}
          fitKey={recording ? "rec" : `idle-${route.length}`}
          className="h-[52vh] min-h-[340px]"
        />

        {/* Floating control */}
        <div className="absolute inset-x-0 bottom-5 z-10 flex justify-center">
          {recording ? (
            <Button
              size="lg"
              variant="destructive"
              className="h-16 rounded-full px-8 text-base shadow-xl"
              onClick={() => void recorder.stop()}
            >
              <Square className="mr-2 h-5 w-5 fill-current" />
              Stop · {fmtClock(elapsed)}
            </Button>
          ) : (
            <Button size="lg" className="h-16 rounded-full px-10 text-base shadow-xl" onClick={recorder.start}>
              <Play className="mr-2 h-5 w-5 fill-current" />
              Start tracking
            </Button>
          )}
        </div>

        {recording && (
          <div className="absolute left-3 top-3 z-10 flex items-center gap-2 rounded-full bg-background/90 px-3 py-1.5 text-xs font-medium shadow">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-destructive opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-destructive" />
            </span>
            Recording
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-xl bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>
      )}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatTile label="Distance" icon={<Route className="h-3.5 w-3.5" />} value={fmtDistance(distance)} />
        <StatTile label="Time" icon={<Timer className="h-3.5 w-3.5" />} value={fmtClock(elapsed)} />
        <StatTile
          label="Speed"
          icon={<Gauge className="h-3.5 w-3.5" />}
          value={fmtSpeed(currentSpeed)}
          sub={`max ${fmtSpeed(maxSpeed)}`}
        />
        <StatTile
          label="GPS"
          icon={<Signal className="h-3.5 w-3.5" />}
          value={signal}
          sub={acc != null ? `±${Math.round(acc)} m` : "no fix yet"}
        />
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
        <span className="flex items-center gap-1.5">
          {pending > 0 ? <CloudOff className="h-4 w-4" /> : <CloudUpload className="h-4 w-4" />}
          {pending > 0 ? `${pending} points waiting to upload` : saved > 0 ? `${saved} points saved` : "All synced"}
        </span>
        {recording && (
          <span className={cn("flex items-center gap-1.5", wakeLockActive && "text-success")}>
            <Sun className="h-4 w-4" />
            {wakeLockActive ? "Screen kept awake" : "Screen may sleep: keep it on"}
          </span>
        )}
      </div>

      <div className="rounded-2xl bg-secondary p-4 text-sm">
        <p className="font-medium">Want tracking that keeps going in your pocket?</p>
        <p className="mt-1 text-muted-foreground">
          Browsers pause GPS when the screen locks. A free background app like OwnTracks or GPSLogger keeps
          logging all day and sends points here automatically.
        </p>
        <Button variant="link" className="mt-1 h-auto p-0" onClick={onGoConnect}>
          Set up background tracking →
        </Button>
      </div>
    </div>
  );
}
