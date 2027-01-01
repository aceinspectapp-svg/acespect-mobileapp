import { z } from 'zod';
import { officeInspectionChangeSchema, officeInspectionSchema } from '../web/web.schemas';

const jobNo = z.string().trim().min(1, 'Enter the job number.').max(100);
const id = z.string().uuid();
const reason = z.string().trim().max(500).default('');

/** Where a number is used, for the job it is being typed for. */
export const checkSchema = z.object({
  jobNo: z.string().trim().max(100),
  stageId: z.string().max(40).optional(),
  address: z.string().trim().max(300).optional(),
  inspectionId: id.optional(),
  reportId: id.optional(),
});
export type CheckInput = z.infer<typeof checkSchema>;

/** "Ask for approval": the job as it would have been sent, or the post-dilapidation that would get the number. */
export const askSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('new'), reason, job: officeInspectionSchema }),
  z.object({ kind: z.literal('change'), reason, inspectionId: id, job: officeInspectionChangeSchema }),
  z.object({ kind: z.literal('post'), reason, reportId: id, jobNo }),
]);
export type AskInput = z.infer<typeof askSchema>;

export const decideSchema = z.object({ approve: z.boolean(), note: z.string().trim().max(500).default('') });
