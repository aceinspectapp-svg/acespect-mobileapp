import { z } from 'zod';
import { PREVIOUS_STAGE_TARGETS } from './types';

const text = (max: number) => z.string().max(max);
const photo = z.object({ id: z.string().max(200), url: z.string().max(1000) });
const item = z.object({
  id: z.string().max(100).default(''),
  kind: z.enum(['defect', 'note']).optional(),
  from: z.enum(['report', 'carried']).default('report'),
  originalNo: text(20).optional(),
  location: text(300).optional(),
  text: text(20_000),
  priorUpdate: text(20_000).optional(),
  photoRefs: z.array(text(500)).max(50).default([]),
  photos: z.array(photo).max(300).default([]),
});
const source = z.object({ ref: text(200).optional(), stage: text(200).optional(), dateText: text(200).optional(), address: text(500).optional(), client: text(500).optional() });
const clientIssue = z.object({ id: z.string().max(100).default(''), text: text(5000) });

/** `inspectionId`: the job the office has just made for that stage ("New inspection"): the report is tied to it at once. */
export const createSchema = z.object({ target: z.enum(PREVIOUS_STAGE_TARGETS), clientText: text(100_000).optional(), inspectionId: z.string().uuid().optional() });
export const updateSchema = z.object({
  target: z.enum(PREVIOUS_STAGE_TARGETS).optional(),
  source: source.optional(),
  defects: z.array(item).max(500).optional(),
  notes: z.array(item).max(500).optional(),
  clientText: text(100_000).optional(),
  clientIssues: z.array(clientIssue).max(300).optional(),
  checked: z.boolean().optional(),
});
export const splitSchema = z.object({ text: text(100_000) });
export const respondSchema = z.object({ reportId: z.string().min(1).max(100), accept: z.boolean() });
