import { z } from "zod";
import { jobPositionDraftSchema } from "./job-positions";

export const saveJobPositionTemplateSchema = z.strictObject({
  id: z.uuid().nullable(),
  revision: z.number().int().positive().nullable(),
  draft: jobPositionDraftSchema,
}).refine((value) => (value.id === null) === (value.revision === null), {
  message: "Refresh the positions list before saving.",
});
