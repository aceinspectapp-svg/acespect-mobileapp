/**
 * Previous stage details (Construction Stage): the shapes shared by the server, the web portal and the phones (the web and both apps keep
 * a copy of this file -- keep them the same).
 *
 * The office uploads the FINAL report of the previous stage (Word or PDF) for the NEXT stage's inspection. The server reads its defects and
 * its site-specific notes, plus the items it still carried from the stage before; the office pastes the client's issues. Once checked, the
 * first inspection of that stage to open its Previous Defects section is offered it (the inspector confirms the address), and it is then
 * linked to that inspection only.
 */

/** The construction stages a previous-stage report can be uploaded for (the NEXT stage). Pre-Pour: client issues only (no earlier report). */
export const PREVIOUS_STAGE_TARGETS = ['pre_pour', 'slab', 'framework', 'slab_frame', 'lock_up', 'fixing', 'lock_fix', 'pci'] as const;
export type PreviousStageTarget = (typeof PREVIOUS_STAGE_TARGETS)[number];

/** The office's names for them. */
export const PREVIOUS_STAGE_TARGET_LABELS: Record<PreviousStageTarget, string> = {
  pre_pour: 'Pre-Pour (client issues only)',
  slab: 'Slab Down',
  framework: 'Frame',
  slab_frame: 'Slab Down & Frame',
  lock_up: 'Lock-up',
  fixing: 'Fixing',
  lock_fix: 'Lock-up & Fixing',
  pci: 'PCI / Handover',
};

/** The two-letter section prefix of each stage (pp_description, sd_previous_defects ...). */
export const STAGE_PREFIX: Record<PreviousStageTarget, string> = {
  pre_pour: 'pp', slab: 'sd', framework: 'fr', slab_frame: 'sf', lock_up: 'lu', fixing: 'fx', lock_fix: 'lf', pci: 'pci',
};

/** A section key's stage ("fr_previous_defects" -> "framework"); undefined for anything else. */
export function stageOfSectionKey(key: string): PreviousStageTarget | undefined {
  const prefix = key.split('_')[0];
  return (Object.keys(STAGE_PREFIX) as PreviousStageTarget[]).find((s) => STAGE_PREFIX[s] === prefix);
}

export const isPreviousDefectsKey = (key: string): boolean => /^(sd|fr|sf|lu|fx|lf|pci)_previous_defects$/.test(key);
export const isClientIssuesKey = (key: string): boolean => /^(pp|sd|fr|sf|lu|fx|lf|pci)_client_issues$/.test(key);

/** One photo found in the uploaded report. `url` is a /api/v1/media/:id link (signed when sent to a client). */
export interface PrevPhoto {
  id: string;
  url: string;
}

/**
 * One item the inspector answers in Previous Defects: a defect or a note of the previous report.
 *  - `from: 'report'`: the report's own defect / note.
 *  - `from: 'carried'`: an item the report still carried from the stage before ("Items identified at previous inspection" / "Notes from
 *    previous inspection") whose update shows it is still open; `priorUpdate` is that update (shown to the inspector, not printed again).
 */
export interface PrevItem {
  id: string;
  kind: 'defect' | 'note';
  from: 'report' | 'carried';
  /** The number as printed in the uploaded report ("4"); the new report numbers the items 1, 2, 3 ... in this list's order. */
  originalNo?: string;
  /** "Front yard and driveway" -- the location / area heading the defect was printed under, when it had one. */
  location?: string;
  /** The wording as printed, including "Please refer to Photographs …". */
  text: string;
  priorUpdate?: string;
  /** "4137 to 4139" as written. */
  photoRefs: string[];
  photos: PrevPhoto[];
}

/** One point of the client's issues, split from what the office pasted. */
export interface ClientIssue {
  id: string;
  text: string;
}

/** What the report itself says it is (from its cover). */
export interface PrevSource {
  /** "V230412" -- the report's own reference / job number. */
  ref?: string;
  /** "Slab Down" -- the stage the uploaded report was for. */
  stage?: string;
  /** "19 October 2026" -- its inspection date as printed (without the weekday). */
  dateText?: string;
  address?: string;
  client?: string;
}

export type PreviousStageStatus = 'processing' | 'failed' | 'draft' | 'checked';

/** What the phone and the web editor get: only ever a CHECKED report. */
export interface PreviousStageForInspector {
  id: string;
  /** Goes up by one every time the office saves a change; the phone shows "Updated by the office" when it is higher than the copy it has. */
  version: number;
  target: PreviousStageTarget;
  source: PrevSource;
  defects: PrevItem[];
  notes: PrevItem[];
  clientIssues: ClientIssue[];
}

/** GET /inspections/:id/previous-stage?stage=… */
export type PreviousStageLookup =
  | { state: 'linked'; report: PreviousStageForInspector }
  /** A checked report for this stage nobody has taken yet: the inspector is asked "is this your job?" with this address. */
  | { state: 'offer'; reportId: string; address: string | null; source: PrevSource }
  | { state: 'none' };

// ─────────────────────────────── What the inspector records (inside the section's own answers) ───────────────────────────────

/** The copy of the items the inspection was answered against, kept in the section's answers so the report never depends on a later edit. */
export interface PrevStageSnapshot {
  reportId: string;
  version: number;
  source: PrevSource;
  defects: { id: string; text: string; from: 'report' | 'carried'; priorUpdate?: string }[];
  notes: { id: string; text: string; from: 'report' | 'carried'; priorUpdate?: string }[];
}

export interface ClientIssuesSnapshot {
  reportId: string;
  version: number;
  items: { id: string; text: string }[];
}

/** Answer keys (flat, in the section's answers): `prev_<itemId>_still` (yes/no), `prev_<itemId>_note`; `client_<id>_status|where|reason|note`. */
export const PREV_SNAPSHOT_KEY = 'previousStage';
export const CLIENT_SNAPSHOT_KEY = 'clientIssuesList';
export const prevStillKey = (id: string) => `prev_${id}_still`;
export const prevNoteKey = (id: string) => `prev_${id}_note`;
export const clientStatusKey = (id: string) => `client_${id}_status`;
export const clientWhereKey = (id: string) => `client_${id}_where`;
export const clientReasonKey = (id: string) => `client_${id}_reason`;
export const clientNoteKey = (id: string) => `client_${id}_note`;

export const CLIENT_STATUSES = [
  { value: 'refer_defect', label: 'Refer to Defect No …' },
  { value: 'not_defect', label: 'Checked and not a defect' },
  { value: 'rectified', label: 'Rectified and no longer an issue' },
  { value: 'not_inspected', label: 'Could not inspect due to …' },
] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number]['value'];
