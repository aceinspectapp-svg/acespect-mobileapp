/**
 * An inspection the office makes for an inspector ("New inspection" on the admin's Inspections page): the rules that need no database, so
 * they are tested directly. The website's tests read this file too, to check that both sides know the same types and stages and write a
 * job number the same way (acespect-web constants/inspectionData.ts, constants/sectionLayout.ts, officeJobs.ts).
 */

/** The property types by id, with the title an inspection is stored under. */
export const OFFICE_PROPERTIES = {
  residential_house: 'Residential House',
  apartment: 'Apartment',
  commercial_properties: 'Commercial Properties',
  public_assets: 'Public Assets',
} as const;
export type OfficePropertyId = keyof typeof OFFICE_PROPERTIES;

/** The inspection types by id: the title one is stored under, and the property types it is done for. */
export const OFFICE_TYPES: Record<OfficeTypeId, { title: string; properties: OfficePropertyId[] }> = {
  dilapidation: { title: 'Dilapidation', properties: ['residential_house', 'apartment', 'commercial_properties', 'public_assets'] },
  pre_purchase: { title: 'Pre-Purchase', properties: ['residential_house', 'apartment', 'commercial_properties'] },
  construction_stage: { title: 'Construction Stage', properties: ['residential_house', 'apartment'] },
  investigations: { title: 'Investigations', properties: ['residential_house', 'apartment', 'commercial_properties'] },
};
export const OFFICE_TYPE_IDS = ['dilapidation', 'pre_purchase', 'construction_stage', 'investigations'] as const;
export type OfficeTypeId = (typeof OFFICE_TYPE_IDS)[number];

/** The construction stages by id, named as the inspector sees them on the phone. */
export const OFFICE_STAGES = {
  pre_pour: 'Pre-Pour',
  slab: 'Slab Down',
  framework: 'Framework',
  slab_frame: 'Slab + Frame',
  lock_up: 'Lock-Up',
  fixing: 'Fixing',
  lock_fix: 'Lock-Up + Fixing',
  pci: 'PCI',
} as const;
export type OfficeStageId = keyof typeof OFFICE_STAGES;

/** Why these three cannot be an inspection, or null when they can. */
export function kindProblem(typeId: OfficeTypeId, propertyId: OfficePropertyId, stageId?: OfficeStageId | null): string | null {
  if (!OFFICE_TYPES[typeId].properties.includes(propertyId)) return `${OFFICE_TYPES[typeId].title} is not done for ${OFFICE_PROPERTIES[propertyId]}.`;
  if (typeId === 'construction_stage' && !stageId) return 'Choose the construction stage.';
  if (typeId !== 'construction_stage' && stageId) return 'Only a Construction Stage inspection has a stage.';
  return null;
}

/** The start of a job number when the published Job Information form does not say (it does for every type). */
export const defaultJobPrefix = (typeId: OfficeTypeId): string => (typeId === 'construction_stage' ? 'V' : 'VIC-');

/**
 * A job number as the phone's form writes it: the form's own start ("VIC-", or "V" for a construction stage), which the inspector cannot
 * change there, then the rest. A "VIC" or "V" typed as well is not written twice. Empty when nothing was typed after it.
 */
export function officeJobNumber(typed: string, prefix: string): string {
  const text = typed.trim();
  if (!prefix) return text;
  let rest = text.replace(/^(?:VIC|V)[\s\-_.]*(?=\d)/i, '');
  if (rest === text && text.toLowerCase().startsWith(prefix.toLowerCase())) rest = text.slice(prefix.length).trim();
  return rest ? `${prefix}${rest}` : '';
}

/** "Test Inspector" -> "TI": a construction stage asks for the inspector's initials (the phone's JobInformationScreen does the same). */
export function initialsOf(name: string): string {
  const words = name.replace(/@.*$/, '').split(/[\s._-]+/).filter(Boolean);
  return words.slice(0, 3).map((w) => w[0]!.toUpperCase()).join('');
}

/** A real calendar day written YYYY-MM-DD. */
export function isDay(text: string): boolean {
  const at = new Date(`${text}T00:00:00Z`);
  return /^20\d{2}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === text;
}

export interface OfficeDetails {
  jobNo: string;
  client: string;
  address: string;
  /** YYYY-MM-DD, or null: the phone then fills in the day the inspector starts. */
  date: string | null;
}

/**
 * The Job Information answers the job starts with, under the form's own question keys. A question the office did not answer is left out,
 * not blank: the phone fills in the date and the like only where there is no answer yet.
 */
export function jobInfoAnswers(d: OfficeDetails, inspector: { name: string | null; email: string }, stageId?: string | null): Record<string, string> {
  const name = inspector.name || inspector.email;
  return {
    jobNumber: d.jobNo,
    clientName: d.client,
    inspectionAddress: d.address,
    assignedInspector: stageId ? initialsOf(name) : name,
    ...(d.date ? { inspectionDate: d.date } : {}),
    ...(stageId ? { constructionStage: stageId } : {}),
  };
}

/** What of an inspection row says how far an office-made one has come. */
export interface OfficeJobRow {
  preparedById: string | null;
  openedAt: Date | null;
  status: string;
  inspectorId: string;
  lastSavedById: string | null;
}

/** Made by the office and not opened by its inspector yet: the office can still change or cancel it. */
export const isUnopened = (i: Pick<OfficeJobRow, 'preparedById' | 'openedAt' | 'status'>): boolean => !!i.preparedById && !i.openedAt && i.status === 'DRAFT';

/** Made by the office, and its inspector has saved nothing in it yet (opened or not): it holds only what the office filled in. */
export const isUntouched = (i: Pick<OfficeJobRow, 'preparedById' | 'status' | 'inspectorId' | 'lastSavedById'>): boolean =>
  !!i.preparedById && i.status === 'DRAFT' && i.lastSavedById !== i.inspectorId;
