import type { Role } from "./mockData";

/** Who makes inspections here, prepares them and sends them to inspectors: admins, and Client Services, who do only that (the server's lib/roles.ts). */
export const OFFICE_ROLES: readonly Role[] = ["admin", "client-services"];
export const isOffice = (role: string | null | undefined): boolean => (OFFICE_ROLES as readonly string[]).includes(role ?? "");

/** The first page of a role. Client Services has no dashboard: its work is the list of inspections, one page for both (App.tsx). */
export const homeOf = (role: string): string => (role === "client-services" ? "/admin/inspections" : `/${role}/dashboard`);

/** The server's "CLIENT_SERVICES" as it is read: "client services". */
export const roleText = (role: string | null | undefined): string => (role ?? "").toLowerCase().replace(/_/g, " ");
