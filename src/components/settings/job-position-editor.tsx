"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { saveJobPositionTemplateAction } from "@/actions/job-positions";
import { STAFF_MENUS } from "@/lib/auth/menus";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Position = { id: string; name: string; menus: string[]; permissions: string[]; revision: number };
const actions = [
  { id: "programming.edit", label: "Edit events and artists", menu: "programming" },
  { id: "cameras.move", label: "Move cameras", menu: "cameras" },
  { id: "production.operate", label: "Operate Production", menu: "production" },
  { id: "wall.take", label: "Put scenes on the LED wall", menu: "screens" },
] as const;

export function JobPositionEditor({ positions, ready }: { positions: Position[]; ready: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<Position | "new" | null>(null);
  const [menus, setMenus] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [pending, startTransition] = useTransition();
  const editing = mode && mode !== "new" ? mode : null;

  function open(position: Position | "new") {
    setNotice("");
    setMenus(position === "new" ? [] : position.menus);
    setMode(position);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setNotice("");
    startTransition(async () => {
      try {
        const saved = await saveJobPositionTemplateAction({
          id: editing?.id ?? null,
          revision: editing?.revision ?? null,
          draft: {
            name: form.get("name"),
            menus: form.getAll("menus"),
            permissions: form.getAll("permissions"),
          },
        });
        setNotice(saved.message);
        if (saved.ok) {
          setMode(null);
          router.refresh();
        }
      } catch {
        setNotice("Could not confirm the save. Refresh the positions list before retrying.");
      }
    });
  }

  return (
    <section className="space-y-4 rounded-xl border p-5" aria-labelledby="job-position-heading">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="job-position-heading" className="text-lg font-semibold">Job Positions</h2>
          <p className="text-sm text-muted-foreground">
            Save reusable templates for menus and actions. Staff assignments are not available yet, so these templates do not change anyone’s access.
          </p>
        </div>
        {ready && !mode ? <Button type="button" onClick={() => open("new")}>New position</Button> : null}
      </header>
      {notice ? <p role="status" className="text-sm">{notice}</p> : null}
      {!ready ? <p className="text-sm text-muted-foreground">Job Position templates are not available yet.</p>
      : mode ? (
        <form key={editing?.id ?? "new"} onSubmit={submit} className="space-y-4">
          <fieldset disabled={pending} className="space-y-4">
            <label className="block max-w-sm text-sm font-medium">
              Position name
              <Input name="name" defaultValue={editing?.name ?? ""} required maxLength={80} className="mt-1" />
            </label>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Menus</legend>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {STAFF_MENUS.map((menu) => (
                  <label key={menu.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="menus" value={menu.id} checked={menus.includes(menu.id)}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setMenus((current) => checked ? [...current, menu.id] : current.filter((id) => id !== menu.id));
                      }} />
                    {menu.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Actions</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {actions.map((action) => (
                  <label key={action.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="permissions" value={action.id} disabled={!menus.includes(action.menu)}
                      defaultChecked={editing?.permissions.includes(action.id) ?? false} />
                    {action.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="flex flex-wrap gap-2">
              <Button type="submit">{pending ? "Saving…" : "Save template"}</Button>
              <Button type="button" variant="outline" onClick={() => setMode(null)}>Cancel</Button>
            </div>
          </fieldset>
        </form>
      ) : positions.length ? (
        <ul className="divide-y">
          {positions.map((position) => (
            <li key={position.id} className="flex items-center justify-between gap-3 py-3">
              <div>
                <h3 className="font-medium">{position.name}</h3>
                <p className="text-sm text-muted-foreground">{position.menus.length} menus · {position.permissions.length} actions</p>
              </div>
              <Button type="button" variant="outline" onClick={() => open(position)} aria-label={`Edit ${position.name}`}>Edit</Button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">No templates yet. Create one to plan what a job needs.</p>}
    </section>
  );
}
