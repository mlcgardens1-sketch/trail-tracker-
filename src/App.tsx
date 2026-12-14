import { useCallback, useEffect, useState } from "react";
import { BarChart3, CircleDot, Link2, Loader2, LogOut, MapPin, Map as MapIcon, Sparkles } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { AuthScreen } from "@/components/AuthScreen";
import { TimelineView } from "@/components/TimelineView";
import { RecordView } from "@/components/RecordView";
import { StatsView } from "@/components/StatsView";
import { InsightsView } from "@/components/InsightsView";
import { ConnectView } from "@/components/ConnectView";
import { useRecorder } from "@/hooks/useRecorder";
import { api } from "@/lib/api";
import { authClient } from "@/lib/auth";
import { cn } from "@/lib/utils";
import type { User } from "./types";

type Tab = "timeline" | "record" | "stats" | "insights" | "connect";

const TABS: { id: Tab; label: string; icon: typeof MapIcon }[] = [
  { id: "timeline", label: "Timeline", icon: MapIcon },
  { id: "record", label: "Record", icon: CircleDot },
  { id: "stats", label: "Stats", icon: BarChart3 },
  { id: "insights", label: "Insights", icon: Sparkles },
  { id: "connect", label: "Connect", icon: Link2 },
];

function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);

  const checkSession = useCallback(async () => {
    try {
      setUser(await api<User>("/api/me"));
    } catch {
      setUser(null);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  if (checking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-secondary">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <AuthScreen onAuthenticated={() => void checkSession()} />
        <Toaster position="top-center" />
      </>
    );
  }

  return (
    <Shell
      user={user}
      onSignOut={async () => {
        await authClient.signOut();
        setUser(null);
      }}
    />
  );
}

function Shell({ user, onSignOut }: { user: User; onSignOut: () => Promise<void> }) {
  const [tab, setTab] = useState<Tab>("timeline");
  const recorder = useRecorder();

  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [tab]);

  const initials = (user.name || user.email).slice(0, 1).toUpperCase();

  return (
    <div className="min-h-screen bg-secondary/60">
      {/* Top bar */}
      <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-[0.6rem] bg-primary text-primary-foreground">
              <MapPin className="h-4 w-4" />
            </div>
            <span className="text-lg font-semibold tracking-tight">Trail</span>
          </div>

          <nav className="hidden flex-1 justify-center md:flex">
            <div className="flex rounded-full bg-secondary p-1">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={cn(
                    "flex items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium text-muted-foreground transition-all",
                    tab === t.id && "bg-background text-foreground shadow-sm",
                  )}
                >
                  {t.id === "record" && recorder.recording ? (
                    <span className="h-2 w-2 animate-pulse rounded-full bg-destructive" />
                  ) : (
                    <t.icon className="h-4 w-4" />
                  )}
                  {t.label}
                </button>
              ))}
            </div>
          </nav>

          <div className="ml-auto flex items-center gap-2 md:ml-0">
            {recorder.recording && tab !== "record" && (
              <button
                onClick={() => setTab("record")}
                className="flex items-center gap-1.5 rounded-full bg-destructive/10 px-3 py-1 text-xs font-medium text-destructive md:hidden"
              >
                <span className="h-2 w-2 animate-pulse rounded-full bg-destructive" />
                Recording
              </button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
                  {initials}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="font-normal">
                  <div className="font-medium">{user.name}</div>
                  <div className="truncate text-xs text-muted-foreground">{user.email}</div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => void onSignOut()}>
                  <LogOut className="mr-2 h-4 w-4" />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-28 pt-6 md:pb-12">
        {tab === "timeline" && (
          <TimelineView onGoConnect={() => setTab("connect")} onGoRecord={() => setTab("record")} />
        )}
        {tab === "record" && <RecordView recorder={recorder} onGoConnect={() => setTab("connect")} />}
        {tab === "stats" && <StatsView />}
        {tab === "insights" && <InsightsView />}
        {tab === "connect" && <ConnectView />}
      </main>

      {/* Bottom tab bar (mobile) */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden">
        <div className="grid grid-cols-5">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "relative flex flex-col items-center gap-0.5 py-2 text-[11px] font-medium text-muted-foreground",
                tab === t.id && "text-primary",
              )}
            >
              <t.icon className="h-6 w-6" />
              {t.label}
              {t.id === "record" && recorder.recording && (
                <span className="absolute right-[30%] top-1.5 h-2 w-2 rounded-full bg-destructive" />
              )}
            </button>
          ))}
        </div>
      </nav>

      <Toaster position="top-center" />
    </div>
  );
}

export default App;
