import { z } from "zod";
import { defaultMenusForRole } from "./menus";
import { jobPositionDraftSchema } from "./job-positions";

export const saveJobPositionTemplateSchema = z.strictObject({
  id: z.uuid().nullable(),
  revision: z.number().int().positive().nullable(),
  draft: jobPositionDraftSchema,
  roleBundle: z.enum(["manager", "viewer"]).nullable().default(null),
}).refine((value) => (value.id === null) === (value.revision === null), {
  message: "Refresh the positions list before saving.",
}).refine((value) => !value.roleBundle || value.draft.permissions.length === 0, {
  message: "Existing role bundles cannot be combined with custom actions.",
}).refine((value) => !value.roleBundle || value.draft.menus.some((id) => id !== "spoton"), {
  message: "Choose at least one FloBama OS menu, not just SpotOn.",
}).refine((value) => !value.roleBundle || value.draft.menus.every((id) => defaultMenusForRole(value.roleBundle!).includes(id)), {
  message: "Some menus are not available for the selected permission role.",
});

export const assignJobPositionSchema = z.strictObject({
  userId: z.uuid(),
  positionId: z.uuid().nullable(),
  expectedPositionId: z.uuid().nullable(),
  revision: z.number().int().positive().nullable(),
}).refine((value) => (value.positionId === null) === (value.revision === null), {
  message: "Refresh the positions list before assigning.",
});
