/**
 * Whether a job number has been used already, and whether giving it to another job needs an approval: the rules that need no database, so
 * they are tested directly.
 */

/**
 * The same number however it is written: "VIC-261204", "V 261204" and "261204" are one. So are "VIC-B-12" and "VB-12": the forms of a
 * construction stage put a V before what is typed, the others VIC-. Empty when there is nothing to compare. (numberUse.ts works out the same
 * in the database.)
 */
export const numberKey = (jobNo: string | null | undefined): string => (jobNo ?? '').toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^(?:vic|v)/, '');

/** Where a job number is used: an inspection, a post-dilapidation still being prepared, or a prior report that was only uploaded. */
export interface NumberPlace {
  kind: 'inspection' | 'preparing' | 'prior';
  id: string;
  jobNo: string;
  type: string;
  propertyType: string;
  /** Of a construction stage. */
  stageId: string | null;
  client: string;
  address: string;
  /** What its badge in the lists is made of; null for a prior report. */
  status: string | null;
  returned: boolean;
  preparing: string | null;
}

/** "Unit 2/1 Test St, Geelong" and "2/1 Test Street" -> "2 1 test": the numbers before the street, and the first word of its name. */
function propertyKey(address: string): string {
  const words = (address.toLowerCase().match(/[a-z0-9]+/g) ?? []).map((w) => w.replace(/^u(?=\d)/, '')).filter((w) => !/^(?:unit|u|flat|apartment|apt|shop|suite|level|lot|no)$/.test(w));
  const name = words.findIndex((w) => !/^\d/.test(w));
  return (name < 0 ? words : words.slice(0, name + 1)).join(' ');
}
/** Whether two addresses, typed by different people, are of one property. Yes while one of them is not known. */
export function sameProperty(a: string | null | undefined, b: string | null | undefined): boolean {
  const [one, other] = [propertyKey(a ?? ''), propertyKey(b ?? '')];
  return !one || !other || one === other;
}

/** The job the number is for, as far as it matters here. */
export interface NumberFor {
  /** Of a construction stage; empty for every other type. */
  stageId?: string | null;
  address?: string | null;
}

/** The stages of one building job share its number: another stage of the same property is not a second use of it. */
export const isOtherStage = (place: Pick<NumberPlace, 'stageId' | 'address'>, job: NumberFor): boolean =>
  !!job.stageId && !!place.stageId && place.stageId !== job.stageId && sameProperty(place.address, job.address);

export const needsApproval = (places: readonly NumberPlace[], job: NumberFor): boolean => places.some((p) => !isOtherStage(p, job));

/** Somebody else decides: an admin, and never the person who asked. */
export const mayDecide = (actor: { id: string; role: string }, request: { askedById: string; status: string }): boolean =>
  request.status === 'pending' && actor.role === 'ADMIN' && actor.id !== request.askedById;
