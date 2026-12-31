import { Link } from "react-router";
import { resolveMediaUrl } from "../api";
import type { Inspection } from "../mockData";
import { plainDate, priorReportPath } from "../preparing";

const link = { color: "#1d4ed8", fontWeight: 600, textDecoration: "none" } as const;

/**
 * On the review page of a post-dilapidation: the prior report it is compared with. An admin opens its page (how it was broken into parts); a
 * reviewer opens the uploaded PDF, when there is one.
 */
export function ComparedWith({ prior, pdfUrl, admin }: { prior: NonNullable<Inspection["priorReport"]>; pdfUrl?: string | null; admin: boolean }) {
  const name = [prior.jobNo, plainDate(prior.dateText)].filter(Boolean).join(", ") || "its prior report";
  return (
    <span data-people-line="Compared with">
      <b>Compared with:</b>{" "}
      {admin && prior.id ? <Link to={priorReportPath(prior.id)} title="Open the prior report" style={link}>{name}</Link>
        : pdfUrl ? <a href={resolveMediaUrl(pdfUrl)} target="_blank" rel="noreferrer" title="Open the prior report (PDF)" style={link}>{name}</a>
        : name}
    </span>
  );
}
