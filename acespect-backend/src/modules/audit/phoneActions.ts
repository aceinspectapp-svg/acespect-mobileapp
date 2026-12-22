/**
 * Which audit actions a phone may record (POST /audit/client-events). Kept free of imports and types, so the phone apps' tests can load this
 * file as it is and check every action they record against it (acespect-mobile and acespect-ios tests/auditActions.test.mjs): an action the
 * server refuses would make it refuse the phone's whole upload.
 *
 * - The phone's own kinds of event, by family.
 * - Exact actions of families the server also uses, so a phone can never record a server action such as inspection.finalize:
 *     inspection.continued       an inspection carried on from another device
 *     inspection.exit            where the inspector left an inspection (services/inspectionExit.ts)
 *     inspection.exit_unexpected the app crashed or was forced closed in an inspection
 *     signout.unsent             signed out with work not sent yet
 *     returned.opened            a returned inspection opened on the phone
 *     returned.download_failed   a returned inspection could not be downloaded
 */
export const PHONE_ACTION_FAMILIES = ['app', 'photo', 'submit', 'sync', 'network', 'draft', 'queue', 'auth', 'section'];
export const PHONE_EXACT_ACTIONS = [
  'inspection.continued',
  'inspection.exit',
  'inspection.exit_unexpected',
  'signout.unsent',
  'returned.opened',
  'returned.download_failed',
];
export const PHONE_ACTION = new RegExp(`^(?:(?:${PHONE_ACTION_FAMILIES.join('|')})\\.[a-z0-9_.]{1,60}|${PHONE_EXACT_ACTIONS.map((a) => a.replace(/[.]/g, '\\.')).join('|')})$`);
