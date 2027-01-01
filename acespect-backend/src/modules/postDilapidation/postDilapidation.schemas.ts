import { z } from 'zod';
import { OFFICE_PROPERTIES } from '../web/officeInspection.rules';

const photo = z.object({ id: z.string().max(200), url: z.string().max(1000), page: z.number().int().min(0).max(10_000) });
const text = (max: number) => z.string().max(max);

const paragraph = z.object({
  id: z.string().min(1).max(100),
  text: text(20_000),
  priorUpdate: text(20_000).optional(),
  kind: z.enum(['overview', 'item', 'not_inspected', 'info']),
  page: z.number().int().min(1).max(10_000).optional(),
  photoRefs: z.array(z.string().max(500)).max(50).default([]),
  photos: z.array(photo).max(2000),
});

const section = z.object({
  id: z.string().min(1).max(100),
  group: text(200),
  band: text(200).optional(),
  level: text(200).optional(),
  levelBelow: z.boolean().optional(),
  parent: text(200).optional(),
  title: text(300),
  app: z.object({ key: z.string().max(100), instance: z.string().max(200).optional() }).optional(),
  photoRef: text(2000).optional(),
  notInspected: z.boolean().default(false),
  photos: z.array(photo).max(2000),
  paragraphs: z.array(paragraph).max(300),
  pages: z.array(z.number().int().min(0)).max(1000).default([]),
});

/** What the office adds for one job: further concerns of the client, additions and variations to the scope. */
const jobExtras = z.object({ clientConcerns: text(20_000).optional(), scopeChanges: text(20_000).optional() });

const meta = z.object({
  yourReference: text(500).optional(),
  weather: text(500).optional(),
  purpose: text(5000).optional(),
  descriptionOverview: text(20_000).optional(),
  scope: text(20_000).optional(),
  totalPhotosQuoted: z.number().int().min(0).optional(),
  firstReport: z.object({ jobNo: text(100).optional(), dateText: text(200).optional(), reportDateText: text(200).optional() }).optional(),
  descriptionPriorUpdate: text(20_000).optional(),
  reportDateText: text(200).optional(),
  siteImages: z.array(photo).max(20).optional(),
  extras: jobExtras.optional(),
  jobExtras: z.record(z.string().max(100), jobExtras).optional(),
});

const nullableText = (max: number) => z.string().trim().max(max).nullable().optional();

const propertyType = z.enum(Object.values(OFFICE_PROPERTIES), 'Choose the property type.');

export const baselineUpdateSchema = z.object({
  jobNo: z.string().trim().min(1, 'Enter the job number').max(100).optional(),
  propertyType: propertyType.optional(),
  originalJobNo: nullableText(100),
  originalDateText: nullableText(200),
  originalInspector: nullableText(300),
  client: nullableText(300),
  address: nullableText(500),
  owner: nullableText(300),
  meta: meta.optional(),
  sections: z.array(section).max(300).optional(),
  checked: z.boolean().optional(),
});

/** The new inspection a prior report is brought in for ("New inspection"): with the file, or in the body. */
export const newJobSchema = z.object({ jobNo: z.string().trim().max(100).optional(), propertyType: z.string().trim().max(100).optional() });

/** `report`: what the inspection's report says, as the website reads it from its report page. Asked for by the service, with a message. */
export const fromInspectionSchema = newJobSchema.extend({ inspectionId: z.string().uuid(), report: baselineUpdateSchema.omit({ checked: true, jobNo: true, propertyType: true }).optional() });
export const fromReportSchema = newJobSchema.extend({ reportId: z.string().uuid() });

export const createJobSchema = z.object({
  inspectorId: z.string().uuid(),
  jobNo: z.string().trim().min(1, 'Enter the job number').max(100),
  propertyType: z.string().trim().max(100).optional(),
  extras: jobExtras.optional(),
});

/** One that was sent with the wrong type, and not started yet. */
export const changeJobSchema = z.object({ propertyType });
