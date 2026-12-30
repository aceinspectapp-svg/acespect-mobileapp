// Copy of acespect-backend/src/modules/postDilapidation/types.ts -- keep the two (and acespect-web/src/web/postDilapTypes.ts) the same.
/**
 * Post-Dilapidation: the shapes shared by the server, the web portal and the phone (the web and phone keep a copy of this file).
 *
 * A. The ORIGINAL report, split up (BaselineReport.sections): what the office checks and the inspector sees.
 * B. What the INSPECTOR records against it (PostDilapAnswers): stored as the answers of one inspection section per original section, under
 *    the key `pd_<BaselineSection.id>`. The report is written from A + B; the phone stores choices only, never finished sentences.
 */

/** One photo of the original report. `url` is a /api/v1/media/:id link (signed when sent to a client). */
export interface BaselinePhoto {
  id: string;
  url: string;
  /** The page of the original PDF it was printed on (0 for an in-app original). */
  page: number;
}

/**
 * What an original paragraph is: a general description, a defect / item, a note that the area could not be inspected, or a line that is
 * only printed, with nothing to answer (where a public assets survey starts and which way it goes).
 */
export type BaselineParagraphKind = 'overview' | 'item' | 'not_inspected' | 'info';

/** One paragraph of the original, word for word, with the photos printed under it. */
export interface BaselineParagraph {
  id: string;
  text: string;
  kind: BaselineParagraphKind;
  /** The page of the original PDF it starts on, for looking it up there. Not set for an in-app original, or one read before this was kept. */
  page?: number;
  /**
   * Only when the original is itself a post-dilapidation report (this job is the 3rd inspection): what that inspection added to the
   * paragraph (printed in bold there, in italics in the next report). `text` is then the initial observation only -- empty for an item
   * that inspection observed first.
   */
  priorUpdate?: string;
  /** Photo numbers the paragraph quotes ("0521 to 0523"), as written. */
  photoRefs: string[];
  photos: BaselinePhoto[];
}

/** The app section an original section corresponds to (used for the report and for new areas). Office-editable; may stay unset. */
export interface AppSectionLink {
  /** The app's section key, e.g. "driveway", "fences", "elevations", "roof_exterior", "internal_rooms". */
  key: string;
  /** For elevations / rooms: which one ("front", "Gym Area 1"). */
  instance?: string;
}

export interface BaselineSection {
  id: string;
  /** "EXTERNAL", "INTERNAL", ... as printed (ALL CAPS group heading). */
  group: string;
  /** "Ground Floor" / "First Floor" when the original splits by level. */
  level?: string;
  /** A heading the section sits under, e.g. "Main structure" for "Front Elevation (south)". */
  parent?: string;
  title: string;
  app?: AppSectionLink;
  /** The section's own "Please refer to Photographs 0353 to 0391 ..." line, when it has one. */
  photoRef?: string;
  /** "Sections were obscured by ..." taken from the original text, for the inspector to update. */
  obscuredBy?: string;
  /** The original could not inspect this area at all (every paragraph is a not-inspected note). */
  notInspected: boolean;
  /** Photos printed before the first paragraph. */
  photos: BaselinePhoto[];
  paragraphs: BaselineParagraph[];
  /** Pages of the original PDF this section was printed on. */
  pages: number[];
}

/** BaselineReport.meta */
export interface BaselineMeta {
  yourReference?: string;
  weather?: string;
  purpose?: string;
  descriptionOverview?: string;
  scope?: string;
  /** The original's photo count as quoted in its scope ("a full download of 528 photographs"). */
  totalPhotosQuoted?: number;
  /**
   * Set when the original is itself a post-dilapidation report, so this job is the 3rd inspection: the first (initial) report it was
   * compared with, as its scope names it. Paragraphs then carry `priorUpdate`. `dateText`: the day of that inspection;
   * `reportDateText`: the date of its report, where the scope gives that one.
   */
  firstReport?: { jobNo?: string; dateText?: string; reportDateText?: string };
  /** The 2nd inspection's update to the Description and Overview (3rd inspection only). */
  descriptionPriorUpdate?: string;
  /** The date of the prior report itself ("6 August 2024"), which the new report's scope names; its inspection date is `originalDateText`. */
  reportDateText?: string;
  /** Public Assets: the picture of the site with the inspector's mark-up, printed under the scope. */
  siteImages?: BaselinePhoto[];
}

// ---------------------------------------------------------------- B. What the inspector records ----------------------------------------

/**
 * The inspector's answer for one original paragraph.
 *  - no_change / changed / repaired / removed / not_accessible: for a paragraph the original described.
 *  - inspected_now: for a paragraph the original could NOT inspect (kind 'not_inspected') that the inspector can see now; `note` says
 *    what they see. If it still cannot be inspected the answer is not_accessible.
 */
export type ParagraphStatus = 'no_change' | 'changed' | 'repaired' | 'removed' | 'not_accessible' | 'inspected_now';

export interface ParagraphAnswer {
  status?: ParagraphStatus;
  /** Required for changed / removed / inspected_now; optional otherwise. */
  note?: string;
  /** New photos (URLs once uploaded). Asked for with changed, repaired and inspected_now (the phone asks, it does not insist). */
  photos?: string[];
  /** Print the original photo(s) beside the new one(s) in the report. */
  showOriginal?: boolean;
  /** The reviewer's own wording of what the report says about it now (set on the review page; replaces the generated sentence). */
  wording?: string;
}

/** Was a "new" item already visible in the original photos? (the question that stops a client disputing it) */
export type PreExisting = 'no' | 'yes' | 'unsure';

/** A new observation: the defect block plus the pre-existing check. */
export interface NewObservation {
  id: string;
  location?: string;
  element?: string;
  defectType?: string;
  widthMm?: number;
  lengthMm?: number;
  notes?: string;
  preExisting?: PreExisting;
  photos?: string[];
  showOriginal?: boolean;
  /** The reviewer's own wording (replaces the generated sentence). */
  wording?: string;
}

/** The answers of one post-dilapidation section (`pd_<BaselineSection.id>`). */
export interface PostDilapAnswers {
  /** The original section this answers. */
  baselineSectionId: string;
  /** General photos of the section now ("Please refer to Photographs X to Y"). */
  sectionPhotos?: string[];
  /** Pre-filled from the original, edited by the inspector. */
  obscuredBy?: string;
  /** The reviewer's own wording of the section's opening lines (obscured by …), replacing the generated one. */
  introWording?: string;
  /** Keyed by BaselineParagraph.id. */
  paragraphs?: Record<string, ParagraphAnswer>;
  newObservations?: NewObservation[];
}

export const POST_DILAP_SECTION_PREFIX = 'pd_';

/**
 * The original's Description and Overview is answered like a section too, with baselineSectionId 'description' (section key
 * `pd_description`) and one paragraph whose id is 'description': no change, or changed with the new wording in `note`.
 */
export const POST_DILAP_DESCRIPTION_ID = 'description';
