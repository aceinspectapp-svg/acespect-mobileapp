import type { CSSProperties } from "react";
import { Link } from "react-router";
import type { Inspection } from "../mockData";
import { priorReportPath } from "../preparing";

const chip: CSSProperties = { fontSize: "12px", color: "#64748b", background: "#f1f5f9", padding: "3px 10px", borderRadius: "8px", whiteSpace: "nowrap" };
const plainText: CSSProperties = { fontSize: "12px", color: "#64748b", whiteSpace: "nowrap" };
const below: CSSProperties = { display: "block", marginTop: "4px", fontSize: "11px", color: "#94a3b8", whiteSpace: "nowrap" };

/**
 * An inspection's type in a list. A post-dilapidation is marked "Post", and names the prior report it is compared with; with `openPrior`
 * (admins) that name opens the prior report. `property`: the property type below it, which tells two with the same job number apart.
 * `plain`: the type without its grey background.
 */
export function InspectionType({ inspection, openPrior = false, property = false, plain = false }: {
  inspection: Pick<Inspection, "type" | "propertyType" | "priorReport" | "preparing">; openPrior?: boolean; property?: boolean; plain?: boolean;
}) {
  const prior = inspection.priorReport;
  return (
    <>
      <span style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
        <span style={plain ? plainText : chip}>{inspection.type}</span>
        {prior && (
          <span data-post="" title="Post-dilapidation: compared with a prior inspection" style={{ fontSize: "11px", fontWeight: 700, color: "white", background: "#1a2a4a", padding: "3px 8px", borderRadius: "8px" }}>
            Post
          </span>
        )}
      </span>
      {property && inspection.propertyType && <span data-property-type="" style={below}>{inspection.propertyType}</span>}
      {prior?.jobNo && (
        <span data-compared-with="" style={below}>
          Compared with{" "}
          {openPrior && prior.id && !inspection.preparing ? (
            <Link to={priorReportPath(prior.id)} title="Open the prior report" onClick={(e) => e.stopPropagation()} style={{ color: "#2563eb", fontWeight: 600, textDecoration: "none" }}>{prior.jobNo}</Link>
          ) : prior.jobNo}
        </span>
      )}
    </>
  );
}
