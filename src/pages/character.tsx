import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2, UserRound, X } from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SetupGuard } from "@/components/setup-guard";
import { api, useRecipes, useStatus } from "@/lib/api";
import { timeAgo } from "@/lib/time";
import { useSettings } from "@/store/settings";

export function CharacterPage() {
  const character = useSettings((s) => s.character);
  const setCharacter = useSettings((s) => s.setCharacter);
  const status = useStatus();
  const recipes = useRecipes();
  const [name, setName] = useState(character?.name ?? "");
  const [surname, setSurname] = useState(character?.surname ?? "");

  const lookup = useMutation({
    mutationFn: () => api.character(name, surname),
    onSuccess: (data) => setCharacter({ ...data, fetchedAt: new Date().toISOString() }),
  });

  // How many of the character's known recipes we can match to the recipe data
  const recipeNames = new Set((recipes.data?.recipes ?? []).map((r) => r.name.toLowerCase()));
  const recipeIds = new Set((recipes.data?.recipes ?? []).map((r) => r.spellId));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Character</h1>
        <p className="text-muted-foreground text-sm">Load your professions so the Crafting page can show only the recipes you know.</p>
      </div>
      <SetupGuard needs={["recipes"]}>
        <div className="grid gap-4 lg:grid-cols-[360px_1fr]">
          <Card>
            <CardHeader>
              <CardTitle>Look up</CardTitle>
              <CardDescription>
                Forever characters have a first name and surname. They appear in Blizzard's API from level 10, after you log out.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  lookup.mutate();
                }}
              >
                <div className="space-y-1.5">
                  <Label htmlFor="name">Name</Label>
                  <Input id="name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Alper" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="surname">Surname</Label>
                  <Input id="surname" value={surname} onChange={(e) => setSurname(e.target.value)} placeholder="Ironforge" />
                </div>
                <Button type="submit" disabled={!name.trim() || !surname.trim() || lookup.isPending || !status.data?.configured}>
                  {lookup.isPending && <Loader2 className="animate-spin" />}
                  Load professions
                </Button>
                {!status.data?.configured && <p className="text-muted-foreground text-xs">Needs Blizzard API credentials in .env.</p>}
              </form>
              {lookup.isError && (
                <Alert variant="destructive" className="mt-4">
                  <AlertTitle>Lookup failed</AlertTitle>
                  <AlertDescription>{lookup.error.message}</AlertDescription>
                </Alert>
              )}
            </CardContent>
          </Card>

          {character ? (
            <Card>
              <CardHeader className="flex flex-row items-start justify-between">
                <div className="space-y-1.5">
                  <CardTitle className="flex items-center gap-2">
                    <UserRound className="size-5" /> {character.name} {character.surname}
                  </CardTitle>
                  <CardDescription>Loaded {timeAgo(character.fetchedAt)}</CardDescription>
                </div>
                <Button variant="ghost" size="sm" onClick={() => setCharacter(null)}>
                  <X /> Forget
                </Button>
              </CardHeader>
              <CardContent className="space-y-4">
                {!character.professions.length && <p className="text-muted-foreground text-sm">No professions returned for this character.</p>}
                {character.professions.map((p) => {
                  const matched = p.knownRecipes.filter((r) => recipeIds.has(r.id) || recipeNames.has(r.name.toLowerCase())).length;
                  return (
                    <div key={p.id} className="rounded-lg border p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{p.name}</span>
                        {p.skill != null && (
                          <Badge variant="secondary">
                            {p.skill}
                            {p.maxSkill ? ` / ${p.maxSkill}` : ""}
                          </Badge>
                        )}
                        <span className="text-muted-foreground text-sm">
                          {p.knownRecipes.length} known · {matched} matched to recipe data
                        </span>
                      </div>
                      {p.knownRecipes.length > 0 && (
                        <div className="text-muted-foreground mt-2 line-clamp-3 text-xs">{p.knownRecipes.map((r) => r.name).join(" · ")}</div>
                      )}
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          ) : (
            <Card className="text-muted-foreground flex items-center justify-center p-10 text-sm">No character loaded yet.</Card>
          )}
        </div>
      </SetupGuard>
    </div>
  );
}
