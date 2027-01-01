/**
 * The account roles by what they do in Houspect, so that every route asks the same question. (What someone may do in QC is decided there, by
 * the roles they hold in each client.)
 */

/** Who makes inspections on the website ("New inspection"), prepares them and sends them to inspectors: admins, and Client Services, who do only that. */
export const OFFICE_ROLES = ['ADMIN', 'CLIENT_SERVICES'] as const;
export const isOffice = (role: string): boolean => (OFFICE_ROLES as readonly string[]).includes(role);

/** Who runs Houspect: the office and the reviewers. They fill in no forms of their own, and always have Houspect itself (apps.ts). */
export const STAFF_ROLES = ['ADMIN', 'REVIEWER', 'CLIENT_SERVICES'] as const;
export const isStaff = (role: string): boolean => (STAFF_ROLES as readonly string[]).includes(role);

/** "CLIENT_SERVICES" -> "Client Services", for messages and the audit log. */
export const roleLabel = (role: string): string => role.toLowerCase().split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
