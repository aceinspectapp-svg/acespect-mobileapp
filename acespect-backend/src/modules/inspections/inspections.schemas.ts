import { z } from 'zod';
import { saveStampSchema } from './saveNumber';

/**
 * A photo reference from POST /inspections/photos: either the current
 * relative form (`/api/v1/media/:id` -- deliberately host-less so it
 * survives the backend's own Cloudflare tunnel hostname changing between
 * restarts, see storage.ts) or a full absolute URL (older data, or a
 * non-tunnel deployment). Plain `z.string().url()` rejected every relative
 * path outright -- every submission with a photo failed validation with a
 * 400 that looked identical on retry, permanently stuck in the offline sync
 * queue since the same payload can never pass.
 */
const photoUrlSchema = z.string().refine(
  (v) => v.startsWith('/') || /^https?:\/\//.test(v),
  { message: 'must be a URL or an absolute path' },
);

/** A defect/crack within a section. Photos are public URLs (from /photos upload). */
const damageSchema = z.object({
  type: z.string().trim().min(1).max(120),
  location: z.string().max(500).default(''),
  direction: z.string().max(120).default(''),
  widthMm: z.number().nonnegative().default(0),
  lengthMm: z.number().nonnegative().default(0),
  notes: z.string().max(2000).default(''),
  photos: z.array(photoUrlSchema).max(300).default([]),
  order: z.number().int().default(0),
});

/** One filled-in section of the inspection form. */
export const sectionSchema = z.object({
  key: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(200),
  icon: z.string().max(16).default(''),
  order: z.number().int().default(0),
  status: z.enum(['complete', 'partial', 'pending']).default('pending'),
  reportText: z.string().max(100000).default(''),
  fields: z.record(z.string(), z.unknown()).default({}),
  /** Raw un-flattened answer tree, kept so the section can be reopened for editing. */
  answers: z.record(z.string(), z.unknown()).optional(),
  // One section can hold a great many photos (an inspection can have 500+): the old limit of 200 refused the whole section, for good.
  photos: z.array(photoUrlSchema).max(1500).default([]),
  damages: z.array(damageSchema).max(200).default([]),
  /** Photos of this section the phone has not sent yet (the background save sends the text first). Absent: none. */
  pendingPhotos: z.number().int().min(0).max(5000).optional(),
  /**
   * Photos of this section the inspector deleted on the phone after they were uploaded (#113's delete): each is deleted on the server
   * (web/deletedPhotos.service.ts) before the section is saved. Sent again on later saves; a photo already deleted is left as it is.
   */
  deletedPhotos: z.array(photoUrlSchema).max(1500).optional(),
});

/** The inspector a phone's draft belongs to (the app tags each draft): a save carrying another inspector's id is refused. Optional. */
const ownerIdSchema = z.string().trim().min(1).max(64).optional();

/**
 * Structured inspection submission from the mobile app. Top-level job fields +
 * the filled sections. `payload` is kept optional for the AI review pipeline.
 */
/**
 * One finished (or partly finished) section, saved to the server while the inspector is still working, so the server already holds
 * the inspection when "Submit" is pressed. Carries the job's top-level fields too, so the first call can create the inspection.
 */
export const syncSectionSchema = z.object({
  inspectionType: z.string().trim().min(1).max(120),
  propertyType: z.string().trim().min(1).max(120),
  jobNo: z.string().max(120).optional(),
  address: z.string().max(300).optional(),
  suburb: z.string().max(200).optional(),
  client: z.string().max(300).optional(),
  date: z.string().max(40).optional(),
  ownerId: ownerIdSchema,
  section: sectionSchema,
  ...saveStampSchema,
});
export type SyncSectionInput = z.infer<typeof syncSectionSchema>;

export const submitInspectionSchema = z.object({
  /** Mobile's own draft-local id, generated when the inspection starts (well
   *  before submit) so photos captured along the way can already be
   *  uploaded into this same inspection's Egnyte folder. When present, the
   *  created row uses this id instead of a freshly generated one, so those
   *  folders end up lining up with the row rather than needing a rename. */
  id: z.string().uuid().optional(),

  inspectionType: z.string().trim().min(1, 'inspectionType is required').max(120),
  propertyType: z.string().trim().min(1, 'propertyType is required').max(120),

  jobNo: z.string().max(120).optional(),
  address: z.string().max(300).optional(),
  suburb: z.string().max(200).optional(),
  client: z.string().max(300).optional(),
  date: z.string().max(40).optional(), // ISO date; defaults to now
  notes: z.string().max(5000).optional(),
  overallProgress: z.number().int().min(0).max(100).optional(),

  sections: z.array(sectionSchema).max(150).default([]),

  /** What the phone believes it is sending (sections other than Job Information, and distinct uploaded photos): the server answers with
   *  what it actually stored, and both sides raise an alarm if they differ. Optional so older app builds keep working. */
  expected: z.object({ sections: z.number().int().min(0), photos: z.number().int().min(0) }).optional(),

  /** Set by app builds that can answer PHOTOS_MISSING: the server then refuses the submission, naming the photos it does not hold, instead of
   *  storing an inspection that points at photos which are not there. Optional so older app builds keep working. */
  verifyPhotos: z.boolean().optional(),
  ownerId: ownerIdSchema,
  ...saveStampSchema,

  /** Set when submitting a Post-Dilapidation job the inspector picked up from
   *  their assigned list (GET /inspections/assigned) -- the id of the
   *  placeholder Inspection admin created via
   *  POST /review/inspections/:id/create-post-dilapidation, which already
   *  carries inspectorId/baselineInspectionId/job metadata. When present,
   *  `submit` fills that row in rather than creating a second one. */
  assignmentId: z.string().uuid().optional(),

  // Legacy AI-pipeline slots (optional).
  payload: z.record(z.string(), z.unknown()).optional(),
});

/**
 * Editing a draft: every field optional, and `sections` (when given) replaces
 * the stored set wholesale -- the mobile form always sends the complete picture
 * rather than a partial patch.
 */
export const updateInspectionSchema = z.object({
  jobNo: z.string().max(120).optional(),
  address: z.string().max(300).optional(),
  suburb: z.string().max(200).optional(),
  client: z.string().max(300).optional(),
  date: z.string().max(40).optional(),
  notes: z.string().max(5000).optional(),
  overallProgress: z.number().int().min(0).max(100).optional(),
  sections: z.array(sectionSchema).max(150).optional(),
  ...saveStampSchema,
});

/** The phone asks, after signing in, how each of its unfinished inspections stands on the server. */
export const draftStatesSchema = z.object({
  ids: z.array(z.string().uuid()).max(500),
  deviceId: z.string().trim().min(1).max(80).optional(),
});

/** A queued discard says which copy it is removing. */
export const discardSchema = z.object({ ...saveStampSchema }).passthrough();

export type SubmitInspectionInput = z.infer<typeof submitInspectionSchema>;
export type UpdateInspectionInput = z.infer<typeof updateInspectionSchema>;
export type SubmitSectionInput = z.infer<typeof sectionSchema>;
