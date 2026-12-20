"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { assignJobPositionAction, saveJobPositionTemplateAction } from "@/actions/job-positions";
import { ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { STAFF_MENUS, defaultMenusForRole } from "@/lib/auth/menus";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Position = { id: string; name: string; menus: string[]; permissions: string[]; revision: number; role_bundle: "manager" | "viewer" | null };

export function JobPositionEditor({ positions, ready, assignments, staff }: {
  positions: Position[];
  ready: boolean;
  assignments: { user_id: string; position_id: string }[];
  staff: { id: string; name: string; role: "manager" | "viewer" }[];
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Position | "new" | null>(null);
  const [menus, setMenus] = useState<string[]>([]);
  const [roleBundle, setRoleBundle] = useState<"manager" | "viewer">("viewer");
  const [selectedUser, setSelectedUser] = useState("");
  const [target, setTarget] = useState("");
  const [notice, setNotice] = useState("");
  const [pending, startTransition] = useTransition();
  const editing = mode && mode !== "new" ? mode : null;

  function open(position: Position | "new") {
    setNotice("");
    setMenus(position === "new" ? [] : position.menus);
    setRoleBundle(position === "new" ? "viewer" : position.role_bundle ?? "viewer");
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
          roleBundle,
          draft: {
            name: form.get("name"),
            menus: form.getAll("menus"),
            permissions: [],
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

  const existing = assignments.find((item) => item.user_id === selectedUser)?.position_id ?? null;
  const member = staff.find((item) => item.id === selectedUser);
  const targetPosition = positions.find((item) => item.id === target && item.role_bundle);
  const canSubmit = Boolean(member && (target === "restore" ? existing : targetPosition && targetPosition.id !== existing));
  function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit || !member) return;
    setNotice("");
    startTransition(async () => {
      try {
        const result = await assignJobPositionAction({
          userId: member.id,
          positionId: targetPosition?.id ?? null,
          expectedPositionId: existing,
          revision: targetPosition?.revision ?? null,
        });
        setNotice(result.message);
        if (result.ok) {
          setTarget("");
          router.refresh();
        }
      } catch {
        setNotice("Could not confirm the change. Refresh the assignments before retrying.");
      }
    });
  }

  return (
    <section className="space-y-4 rounded-xl border p-5" aria-labelledby="job-position-heading">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="job-position-heading" className="text-lg font-semibold">Job Positions</h2>
          <p className="text-sm text-muted-foreground">
            Give each eligible staff member one position. Manager and Viewer keep their existing permissions. Menu choices can limit which app screens open. They do not grant database or API permissions.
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
                    <input type="checkbox" name="menus" value={menu.id} checked={menus.includes(menu.id)} disabled={!defaultMenusForRole(roleBundle).includes(menu.id)}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setMenus((current) => checked ? [...current, menu.id] : current.filter((id) => id !== menu.id));
                      }} />
                    {menu.label}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="block max-w-sm text-sm font-medium">
              Permissions
              <select className="mt-1 block w-full rounded-lg border bg-background px-3 py-2" value={roleBundle}
                onChange={(event) => {
                  const role = event.currentTarget.value === "manager" ? "manager" : "viewer";
                  setRoleBundle(role);
                  setMenus((current) => current.filter((menu) => defaultMenusForRole(role).some((allowed) => allowed === menu)));
                }}>
                <option value="viewer">Viewer permissions</option>
                <option value="manager">Manager permissions</option>
              </select>
            </label>
            <details className="text-sm">
              <summary>What this role can do</summary>
              <ul className="ml-5 mt-2 list-disc space-y-1">{ROLE_PERMISSIONS[roleBundle].map((label) => <li key={label}>{label}</li>)}</ul>
            </details>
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
                <p className="text-sm text-muted-foreground">{position.menus.length} menus · {position.role_bundle === "manager" ? "Manager permissions" : position.role_bundle === "viewer" ? "Viewer permissions" : "Unassignable draft"} · {assignments.filter((item) => item.position_id === position.id).length} assigned</p>
              </div>
              <Button type="button" variant="outline" disabled={assignments.some((item) => item.position_id === position.id)} onClick={() => open(position)} aria-label={`Edit ${position.name}`}>Edit</Button>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">No templates yet. Create one to plan what a job needs.</p>}
      {ready && !mode && staff.length ? (
        <form onSubmit={assign} className="space-y-3 border-t pt-4">
          <h3 className="font-medium">Assign a position</h3>
          <label className="block max-w-sm text-sm">
            Staff member
            <select disabled={pending} className="mt-1 block w-full rounded-lg border bg-background px-3 py-2"
              value={selectedUser} onChange={(event) => { setSelectedUser(event.currentTarget.value); setTarget(""); }}>
              <option value="">Choose a staff member</option>
              {staff.map((person) => {
                const assigned = assignments.find((row) => row.user_id === person.id);
                const position = positions.find((row) => row.id === assigned?.position_id);
                return <option key={person.id} value={person.id}>{person.name} · {position?.name ?? person.role}</option>;
              })}
            </select>
          </label>
          <label className="block max-w-sm text-sm">
            Position
            <select disabled={pending || !member} className="mt-1 block w-full rounded-lg border bg-background px-3 py-2"
              value={target} onChange={(event) => setTarget(event.currentTarget.value)}>
              <option value="">Choose a position</option>
              {existing ? <option value="restore">Remove position and restore original access</option> : null}
              {positions.filter((position) => position.role_bundle).map((position) => (
                <option key={position.id} value={position.id}>{position.name} ({position.role_bundle})</option>
              ))}
            </select>
          </label>
          {targetPosition && member ? <p className="text-sm">
            {member.name} will use {targetPosition.role_bundle} permissions and these menus:{" "}
            {STAFF_MENUS.filter((menu) => targetPosition.menus.includes(menu.id)).map((menu) => menu.label).join(", ") || "None"}.
            Their original access is kept for restoration.
          </p> : null}
          {target === "restore" ? <p className="text-sm">This restores the role and menus the staff member had before their first position.</p> : null}
          <Button type="submit" disabled={pending || !canSubmit}>
            {pending ? "Saving…" : target === "restore" ? "Restore original access" : "Assign position"}
          </Button>
        </form>
      ) : null}
    </section>
  );
}
