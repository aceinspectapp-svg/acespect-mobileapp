import { useEffect, useState, type Ref } from "react";
import { INSPECTION_TYPES, PROPERTY_TYPES } from "../constants/inspectionData";
import { CONSTRUCTION_STAGES } from "../constants/sectionLayout";
import { statusConfigOf, type Inspection } from "../mockData";
import { defaultJobPrefix, isUsualJobNo, jobPrefixFor, oneLineAddress, writtenJobNo, type OfficeDetails, type OfficeKind } from "../officeJobs";
import { postDilapApi } from "../postDilapApi";
import { Field, input, Note } from "./Dialog";

export interface InspectorChoice { id: string; name: string | null; email: string }
export const inspectorName = (i: InspectorChoice): string => i.name || i.email;
/** Two with the same name are told apart by their email address. */
const choiceName = (i: InspectorChoice, all: InspectorChoice[]): string =>
  i.name && i.email && all.some((o) => o.id !== i.id && o.name?.trim().toLowerCase() === i.name!.trim().toLowerCase()) ? `${i.name} (${i.email})` : inspectorName(i);

/** Who a job can be sent to: null while they are being fetched. */
export function useInspectorChoices(): { inspectors: InspectorChoice[] | null; error: string | null } {
  const [inspectors, setInspectors] = useState<InspectorChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    postDilapApi.inspectors().then((all) => live && setInspectors(all), (e: Error) => live && setError(e.message || "The inspectors could not be loaded."));
    return () => { live = false; };
  }, []);
  return { inspectors, error };
}

/** The start of this type's job numbers, as its published form has it. */
export function useJobPrefix(typeId: string, propertyId: string): string {
  const [known, setKnown] = useState<{ of: string; prefix: string } | null>(null);
  const of = `${typeId}:${propertyId}`;
  useEffect(() => {
    if (!typeId || !propertyId) return;
    let live = true;
    void jobPrefixFor(typeId, propertyId).then((prefix) => live && setKnown({ of, prefix }));
    return () => { live = false; };
  }, [of, typeId, propertyId]);
  return known?.of === of ? known.prefix : defaultJobPrefix(typeId);
}

/** What kind of inspection it is: its type, and the property types there are for it. */
export function KindFields({ value, disabled, onChange }: { value: OfficeKind; disabled: boolean; onChange: (change: Partial<OfficeKind>) => void }) {
  const properties = INSPECTION_TYPES.find((t) => t.id === value.typeId)?.applicableProperties ?? [];
  return (
    <div style={{ display: "flex", gap: "12px" }}>
      <div style={{ flex: 1 }}>
        <Field label="Inspection type">
          <select
            data-new-type=""
            value={value.typeId}
            disabled={disabled}
            onChange={(e) => {
              const next = INSPECTION_TYPES.find((t) => t.id === e.target.value)!;
              onChange({ typeId: next.id, ...(next.applicableProperties.includes(value.propertyId) ? {} : { propertyId: "" }) });
            }}
            style={input}
          >
            {INSPECTION_TYPES.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>
        </Field>
      </div>
      <div style={{ flex: 1 }}>
        <Field label="Property type">
          <select data-new-property="" value={value.propertyId} disabled={disabled} onChange={(e) => onChange({ propertyId: e.target.value })} style={input}>
            <option value="">Choose…</option>
            {PROPERTY_TYPES.filter((p) => properties.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </Field>
      </div>
    </div>
  );
}

/** Which construction stage it is for. */
export function StageField({ value, disabled, onChange }: { value: string; disabled: boolean; onChange: (stageId: string) => void }) {
  return (
    <Field label="Construction stage">
      <select data-new-stage="" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} style={input}>
        <option value="">Choose…</option>
        {CONSTRUCTION_STAGES.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
      </select>
    </Field>
  );
}

const hint: React.CSSProperties = { fontSize: "12px", fontWeight: 400, color: "#64748b" };
const link: React.CSSProperties = { border: "none", background: "transparent", padding: 0, color: "#2563eb", fontSize: "13px", fontWeight: 600, cursor: "pointer" };

/** The job number. With `prefix`: how it will be written when that is not as typed, and a word when it does not look like a job number. */
export function JobNumberField({ value, prefix, disabled, onChange }: { value: string; prefix?: string; disabled: boolean; onChange: (v: string) => void }) {
  const written = prefix === undefined ? "" : writtenJobNo(value, prefix);
  const words = !written ? [] : [written === value.trim() ? "" : `It is written ${written}.`, isUsualJobNo(written) ? "" : "Check it: a job number usually has 6 digits."].filter(Boolean);
  return (
    <Field label="Job number">
      <input data-new-job="" value={value} disabled={disabled} maxLength={90} placeholder="e.g. V261204" onChange={(e) => onChange(e.target.value)} style={input} />
      {words.length > 0 && <span data-new-job-written="" style={hint}>{words.join(" ")}</span>}
    </Field>
  );
}

/** A value once typing has paused, so what is looked up by it does not come and go with every letter. */
export function useSettled(value: string, ms = 400): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

/** How many inspections with the same number are named. */
const SHOWN = 3;
/** The number is in the app already: which inspections have it, and their client and address to copy. */
export function SameNumberNote({ found, disabled, onCopy }: { found: Inspection[]; disabled: boolean; onCopy: (from: Inspection) => void }) {
  if (!found.length) return null;
  return (
    <Note data-same-number="">
      This job number is already in the app. You can use it again, for another stage or inspection of the same job.
      {found.slice(0, SHOWN).map((i) => (
        <span key={i.id} style={{ display: "block", marginTop: "6px" }}>
          <b>{i.jobNo}</b>{[i.type, oneLineAddress(i), i.client, statusConfigOf(i).label].filter(Boolean).map((t) => ` · ${t}`).join("")}{" "}
          {i.client && i.address && <button type="button" data-copy-job="" disabled={disabled} onClick={() => onCopy(i)} style={link}>Copy client and address</button>}
        </span>
      ))}
      {found.length > SHOWN && <span style={{ display: "block", marginTop: "6px" }}>{found.length - SHOWN} more with this number.</span>}
    </Note>
  );
}

/** Client, address, date and inspector. `current`: the inspector who has it, who stays in the list even if they can no longer be given a job. */
export function JobDetailsFields({ value, inspectors, current, disabled, dateRef, onChange }: {
  value: OfficeDetails; inspectors: InspectorChoice[] | null; current?: InspectorChoice; disabled: boolean; dateRef?: Ref<HTMLInputElement>; onChange: (change: Partial<OfficeDetails>) => void;
}) {
  const choices = current && inspectors && !inspectors.some((i) => i.id === current.id) ? [current, ...inspectors] : inspectors ?? (current ? [current] : []);
  return (
    <>
      <Field label="Client">
        <input data-new-client="" value={value.client} disabled={disabled} maxLength={300} onChange={(e) => onChange({ client: e.target.value })} style={input} />
      </Field>
      <Field label="Property address">
        <input data-new-address="" value={value.address} disabled={disabled} maxLength={300} placeholder="Street and suburb" onChange={(e) => onChange({ address: e.target.value })} style={input} />
      </Field>
      <div style={{ display: "flex", gap: "12px" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Field label="Inspector">
            <select data-new-inspector="" value={value.inspectorId} disabled={disabled || !inspectors} onChange={(e) => onChange({ inspectorId: e.target.value })} style={input}>
              {!current && <option value="">{inspectors ? "Choose…" : "Loading…"}</option>}
              {choices.map((i) => <option key={i.id} value={i.id}>{choiceName(i, choices)}</option>)}
            </select>
          </Field>
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Field label="Inspection date">
            <input ref={dateRef} data-new-date="" type="date" value={value.date} disabled={disabled} onChange={(e) => onChange({ date: e.target.value })} style={input} />
            <span style={hint}>Leave it empty for the day the inspector starts.</span>
          </Field>
        </div>
      </div>
    </>
  );
}
