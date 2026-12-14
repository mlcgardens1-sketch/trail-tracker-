import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Check, Copy, RefreshCw, Smartphone, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { api, fmtAgo } from "@/lib/api";
import type { LatestResponse } from "@/types";

const SOURCE_LABEL: Record<string, string> = {
  owntracks: "OwnTracks",
  gpslogger: "GPSLogger",
  browser: "This browser",
  demo: "Demo data",
};

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="flex items-stretch gap-2">
        <code className="min-w-0 flex-1 break-all rounded-xl bg-secondary px-3 py-2.5 font-mono text-xs leading-relaxed">
          {value}
        </code>
        <Button
          variant="secondary"
          size="icon"
          className="h-auto w-11 shrink-0 rounded-xl"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1500);
            } catch {
              toast.error("Couldn't copy. Select the text and copy it manually.");
            }
          }}
        >
          {copied ? <Check className="h-4 w-4 text-success" /> : <Copy className="h-4 w-4" />}
        </Button>
      </div>
    </div>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
        {n}
      </span>
      <div className="min-w-0 flex-1 pt-0.5 text-sm leading-relaxed">{children}</div>
    </li>
  );
}

export function ConnectView() {
  const [token, setToken] = useState<string | null>(null);
  const [latest, setLatest] = useState<LatestResponse | null>(null);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [rotating, setRotating] = useState(false);

  const loadStatus = useCallback(() => {
    api<LatestResponse>("/api/latest").then(setLatest).catch(() => undefined);
  }, []);

  useEffect(() => {
    api<{ token: string }>("/api/ingest-token")
      .then((r) => setToken(r.token))
      .catch(() => toast.error("Couldn't load your device link"));
    loadStatus();
    const id = window.setInterval(loadStatus, 15_000);
    return () => window.clearInterval(id);
  }, [loadStatus]);

  async function rotate() {
    setRotating(true);
    try {
      const r = await api<{ token: string }>("/api/ingest-token/rotate", { method: "POST" });
      setToken(r.token);
      toast.success("New link created. Update it in your phone app.");
    } catch {
      toast.error("Couldn't create a new link");
    } finally {
      setRotating(false);
      setConfirmRotate(false);
    }
  }

  const origin = window.location.origin;
  const owntracksUrl = token ? `${origin}/api/ingest/owntracks/${token}` : "";
  const gpsloggerUrl = token
    ? `${origin}/api/ingest/gpslogger/${token}?lat=%LAT&lon=%LON&acc=%ACC&alt=%ALT&spd=%SPD&batt=%BATT&timestamp=%TIMESTAMP`
    : "";

  const bgSources = (latest?.sources ?? []).filter((s) => s.source !== "demo");

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight">Connect your phone</h2>
        <p className="text-sm text-muted-foreground">
          A free background app keeps logging your location all day, even with the screen locked, and sends it
          to Trail.
        </p>
      </div>

      {/* Status */}
      <div className="rounded-2xl bg-card p-5 shadow-sm ring-1 ring-border/60">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-semibold">Devices</h3>
          <Button variant="ghost" size="sm" className="rounded-full" onClick={loadStatus}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
        {latest === null ? (
          <Skeleton className="h-12 rounded-xl" />
        ) : bgSources.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nothing connected yet. Once your phone app sends its first location, it shows up here.
          </p>
        ) : (
          <ul className="divide-y">
            {bgSources.map((s) => {
              const fresh = Date.now() - new Date(s.last).getTime() < 2 * 3600 * 1000;
              return (
                <li key={s.source} className="flex items-center gap-3 py-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary">
                    <Smartphone className="h-4 w-4" />
                  </div>
                  <div className="flex-1">
                    <div className="font-medium">{SOURCE_LABEL[s.source] ?? s.source}</div>
                    <div className="text-xs text-muted-foreground">
                      {s.count.toLocaleString()} points · last {fmtAgo(s.last)}
                    </div>
                  </div>
                  <span
                    className={
                      fresh
                        ? "rounded-full bg-success/15 px-2.5 py-1 text-xs font-medium text-success"
                        : "rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-muted-foreground"
                    }
                  >
                    {fresh ? "Active" : "Idle"}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Setup */}
      <div className="rounded-2xl bg-card p-5 shadow-sm ring-1 ring-border/60">
        <Tabs defaultValue="owntracks">
          <TabsList className="mb-5 grid w-full grid-cols-2 rounded-full">
            <TabsTrigger value="owntracks" className="rounded-full">
              OwnTracks · iPhone & Android
            </TabsTrigger>
            <TabsTrigger value="gpslogger" className="rounded-full">
              GPSLogger · Android
            </TabsTrigger>
          </TabsList>

          <TabsContent value="owntracks" className="space-y-5">
            {token ? <CopyField label="Your OwnTracks URL" value={owntracksUrl} /> : <Skeleton className="h-12 rounded-xl" />}
            <ol className="space-y-3">
              <Step n={1}>
                Install <b>OwnTracks</b> from the App Store or Google Play.
              </Step>
              <Step n={2}>
                Open its settings. On iPhone tap <b>ⓘ → Settings</b>; on Android open <b>Preferences → Connection</b>.
                Set <b>Mode</b> to <b>HTTP</b>.
              </Step>
              <Step n={3}>
                Paste the URL above into the <b>URL</b> / <b>Host</b> field. Leave username and password empty.
              </Step>
              <Step n={4}>
                Allow location access <b>"Always"</b> (iPhone) or <b>"Allow all the time"</b> (Android).
              </Step>
              <Step n={5}>
                Choose a monitoring mode: <b>Move</b> for detailed routes (uses more battery) or <b>Significant</b> to
                save battery.
              </Step>
            </ol>
          </TabsContent>

          <TabsContent value="gpslogger" className="space-y-5">
            {token ? <CopyField label="Your GPSLogger URL" value={gpsloggerUrl} /> : <Skeleton className="h-12 rounded-xl" />}
            <ol className="space-y-3">
              <Step n={1}>
                Install <b>GPSLogger</b> (by mendhak) from Google Play, F-Droid or GitHub.
              </Step>
              <Step n={2}>
                Open <b>Logging details → Log to custom URL</b> and turn it on.
              </Step>
              <Step n={3}>
                Paste the URL above into <b>URL</b>. Any HTTP method works, and you can leave the body empty.
              </Step>
              <Step n={4}>
                In <b>Performance</b>, set a logging interval (30–60 s is a good balance).
              </Step>
              <Step n={5}>
                Allow location <b>"all the time"</b>, and turn off battery optimization for GPSLogger so Android
                doesn't stop it.
              </Step>
            </ol>
          </TabsContent>
        </Tabs>
      </div>

      {/* Security */}
      <div className="flex gap-3 rounded-2xl bg-warning/10 p-4 text-sm">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
        <div className="flex-1">
          <p>
            Your link works like a password: anyone who has it can add points to your history. Keep it private. If
            you publish the app or its address changes, paste the new URL into your phone app.
          </p>
          <Button variant="link" className="mt-1 h-auto p-0 text-sm" onClick={() => setConfirmRotate(true)}>
            Create a new link
          </Button>
        </div>
      </div>

      <Dialog open={confirmRotate} onOpenChange={setConfirmRotate}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create a new link?</DialogTitle>
            <DialogDescription>
              The current link stops working right away. Any phone using it will need the new URL.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="secondary" onClick={() => setConfirmRotate(false)}>
              Cancel
            </Button>
            <Button onClick={rotate} disabled={rotating}>
              {rotating ? "Creating…" : "Create new link"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
