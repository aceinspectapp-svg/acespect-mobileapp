/**
 * Does a Pool / Spa section record a pool or spa? (Manager, Dec 24 2026: the Pool and Spa Safety Disclaimer prints only when it does.)
 *
 * The forms ask it in one of three ways:
 *   - one question for the whole section: "Is there a pool or spa?" (`present`, Dilapidation House, PPI House);
 *   - one per pool / spa item: "Present on Site?" (`available`, Public Assets, Investigations; `present` on a part);
 *   - "Applicability" (`pool_applicability`: applicable / na, PPI Commercial's earlier form).
 * A pool or spa is recorded when that answer is Yes (Applicable) -- on the section, or on at least one item. No, Not applicable,
 * Not inspected or no answer at all is not a pool. A section whose form asks none of these is a pool when anything was answered.
 * An inspection submitted before answers were kept (`answers` null) cannot be read, so it prints as it always did.
 */
type Tree = Record<string, unknown>;
const isTree = (v: unknown): v is Tree => !!v && typeof v === "object" && !Array.isArray(v);

/** Yes / no for an answer tree that asks whether it is there; undefined when it does not ask. */
function presence(tree: Tree): boolean | undefined {
  for (const key of ["present", "available"]) {
    const v = tree[key];
    if (typeof v === "string") return v === "yes";
    if (typeof v === "boolean") return v;
  }
  const applicability = tree.pool_applicability;
  if (typeof applicability === "string") return applicability === "applicable";
  return undefined;
}

function answered(v: unknown): boolean {
  if (typeof v === "string") return v.trim() !== "";
  if (typeof v === "number") return true;
  if (typeof v === "boolean") return v;
  if (Array.isArray(v)) return v.some(answered);
  if (isTree(v)) return Object.values(v).some(answered);
  return false;
}

export function recordsPoolOrSpa(answers: Record<string, unknown> | null | undefined): boolean {
  if (answers == null) return true;
  const own = presence(answers);
  if (own !== undefined) return own;
  // The items: a list ([{...}, {...}]) or a fixed set of tabs ({ pool: {...}, spa: {...} }).
  let askedAndNo = false;
  for (const value of Object.values(answers)) {
    const items = Array.isArray(value) ? value : isTree(value) ? Object.values(value) : [];
    for (const item of items) {
      if (!isTree(item)) continue;
      const p = presence(item);
      if (p === true) return true;
      if (p === false) askedAndNo = true;
      else if (answered(item)) return true;
    }
  }
  return askedAndNo ? false : answered(answers);
}

/**
 * Whether the disclaimer prints after this Pool / Spa section: never for a report type without one (`false`), after every pool section
 * for one that prints it whatever was answered (`"always"`, PPI House -- frozen until the manager says otherwise), and otherwise only
 * when the section records a pool or spa.
 */
export function printsPoolSpaDisclaimer(setting: boolean | "always" | undefined, answers: Record<string, unknown> | null | undefined): boolean {
  if (setting === false) return false;
  if (setting === "always") return true;
  return recordsPoolOrSpa(answers);
}
