import type { ReactNode } from "react";
import { BookOpen, KeyRound, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/empty-state";
import { useStatus } from "@/lib/api";
import { useSettings } from "@/store/settings";

/** Renders children only once credentials, recipe data and an auction house are set up. */
export function SetupGuard({ children, needs = ["recipes", "house"] }: { children: ReactNode; needs?: ("recipes" | "house")[] }) {
  const status = useStatus();
  const houseId = useSettings((s) => s.houseId);
  const setPage = useSettings((s) => s.setPage);
  const toSettings = (
    <Button onClick={() => setPage("settings")} size="sm">
      Open settings
    </Button>
  );

  if (status.isLoading) return <Skeleton className="h-64 w-full" />;
  if (status.isError) {
    return (
      <EmptyState title="Can't reach the local server">
        Start it with <code>npm run dev</code> (or <code>npm start</code> after a build) and reload this page. {String(status.error.message)}
      </EmptyState>
    );
  }
  const s = status.data!;
  if (needs.includes("recipes") && !s.recipes) {
    return (
      <EmptyState icon={<BookOpen className="size-5" />} title="Import the recipe data first" action={toSettings}>
        Recipes and item names come from the WoW: Forever client tables on wago.tools. Run the import once from Settings (or{" "}
        <code>npm run recipes</code>), and again after a game patch.
      </EmptyState>
    );
  }
  if (needs.includes("house") && !s.configured) {
    return (
      <EmptyState icon={<KeyRound className="size-5" />} title="Add your Blizzard API credentials" action={toSettings}>
        Create a client at develop.battle.net, put the id and secret in <code>.env</code> (see <code>.env.example</code>) and restart the server.
      </EmptyState>
    );
  }
  if (needs.includes("house") && (houseId == null || !s.tracked.some((t) => t.id === houseId))) {
    return (
      <EmptyState icon={<Store className="size-5" />} title="Pick your auction house" action={toSettings}>
        Choose the auction house for your faction and ruleset (for example Alliance · Normal (PvE), or Blackwater for the neutral one) and take a first
        snapshot.
      </EmptyState>
    );
  }
  return <>{children}</>;
}
