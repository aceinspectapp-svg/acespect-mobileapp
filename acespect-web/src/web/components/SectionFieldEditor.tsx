import { createContext, useContext, useRef, useState, type CSSProperties } from "react";
import {
  AnswerTree,
  AnswerValue,
  TemplateField,
  asAnswerTree,
  asString,
  asStringArray,
  isFieldMissing,
  isGateSatisfied,
  withGroupLeads,
  withoutHiddenAnswers,
  isRepeatRequirementMet,
  resolveInstances,
} from "../templateFields";
import { api, resolveMediaUrl } from "../api";
import { DEFECT_DETAIL_FIELDS, defectKey, defectScope, isDefectAnswer } from "../construction/defectDetail";
import { showRetired } from "../retiredFields";
import { asLevel, autoYesReason, isAutoYes, withAutoAnswers } from "../defectQuestion";
import { OTHER_LOCATION, areaChoices, choiceOf, firstLocation, locationValue, type AreaPlace } from "../areaChoices";
import type { PhotoSource } from "../photoGallery";
import { PhotoLightbox } from "./PhotoLightbox";
import { InspectionPhotoPicker } from "./InspectionPhotoPicker";
import { shownPhotoList, withDeletedPhotosKept } from "../report";

/**
 * Which inspection/section a "photos" field's uploads belong to, so an
 * externally-taken photo (e.g. shot on a proper camera, not the device the
 * inspection was started on) still lands in that section's own storage
 * grouping alongside everything captured in-app. Read by `PhotosField`
 * however deep it sits (inside a repeating-group/damage-list instance) --
 * a context avoids threading it through every renderer that doesn't care.
 */
/**
 * Where the form is: the section being edited and the inspection's sections, given by the page; the area (a side, a room) is added by
 * each instance of a repeating group. A defect's Location is chosen from these (areaChoices.ts). Without it, Location stays a text box.
 */
export const AreaContext = createContext<AreaPlace | null>(null);

export const PhotoUploadContext = createContext<{
  inspectionId: string;
  sectionKey: string;
  /** Every photo already taken in the inspection, by section: "Photos from this inspection" offers them (photoGallery.ts). */
  gallery?: PhotoSource[];
  /** Why photos cannot be added or taken out here (the section is approved); unset when they can. */
  photosLocked?: string;
  /** The inspection's deleted photos (item 11): not shown or counted here, kept in the answer when it is saved, so Restore still finds them. */
  deletedPhotoIds?: string[];
} | null>(null);

/**
 * Editable, template-driven field editor -- the web equivalent of the
 * mobile app's FieldListRenderer. Renders (and, unless `readOnly`, lets
 * the inspector edit) every field of a section's template against its
 * answer tree: the same fields, in the same order and nesting, so a
 * section started on mobile can be finished here and vice versa.
 *
 * `showMissing`, when on, red-outlines every currently-unfilled required
 * field -- the same "tried to leave an incomplete section" treatment mobile
 * gives via its own FieldListRenderer, triggered here by an attempted Submit
 * instead of leaving a section screen.
 */
export function SectionFieldEditor({
  fields: formFields,
  scope: given,
  onChange,
  readOnly,
  showMissing,
  disablePhotoEditing,
}: {
  fields: TemplateField[];
  scope: AnswerTree;
  onChange: (key: string, value: AnswerValue) => void;
  readOnly: boolean;
  showMissing?: boolean;
  /**
   * Forces every "photos" field to render read-only regardless of `readOnly`
   * above, while every other field type stays editable. Used by the
   * reviewer's Field Data editor, which reuses this same component for
   * everything BUT photos -- photo attachment/selection already has its own
   * dedicated UI there (see ReviewerFormView's SelectablePhotoGrid/
   * AddPhotoButton), writing straight to the section's/damage's own DB
   * `photos` column; letting this editor's own upload control write photos
   * into the answer tree too would silently lose whichever of the two
   * writes didn't happen to be the one saved last.
   */
  disablePhotoEditing?: boolean;
}) {
  // A question removed from the form (retiredFields.ts) shows only where this inspection answered it.
  // An item from before "Any damage / defects?" keeps the questions and rules it had (defectQuestion.ts).
  const fields = asLevel(formFields, given);
  const scope = withAutoAnswers(formFields, given);
  const shown = withoutHiddenAnswers(fields, scope);
  const visible = withGroupLeads(fields, shown).filter((f) => isGateSatisfied(f, shown) && showRetired(f, scope)).sort((a, b) => a.order - b.order);
  let lastLetter: string | undefined;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      {visible.map((field) => {
        const showLetter = field.sectionLetter && field.sectionLetter !== lastLetter;
        lastLetter = field.sectionLetter;
        const missing = !!showMissing && isFieldMissing(field, visible, scope);
        const locked = isAutoYes(field, shown);
        return (
          <div key={field.key}>
            {showLetter && (
              <div
                style={{
                  background: "#eff6ff",
                  borderLeft: "3px solid #2563eb",
                  borderRadius: "6px",
                  padding: "6px 12px",
                  marginBottom: "12px",
                  fontSize: "10px",
                  fontWeight: 700,
                  letterSpacing: "0.05em",
                  textTransform: "uppercase",
                  color: "#1d4ed8",
                }}
              >
                {field.sectionLetter}
              </div>
            )}
            <div style={missing ? { border: "1.5px solid #dc2626", borderRadius: "8px", padding: "10px" } : undefined}>
              <FieldRenderer
                field={locked ? { ...field, readOnly: true } : field}
                value={locked ? "yes" : scope[field.key]}
                scope={scope}
                onChange={(v) => onChange(field.key, v)}
                readOnly={readOnly}
                showMissing={showMissing}
                disablePhotoEditing={disablePhotoEditing}
              />
              {locked && <p style={{ fontSize: "12px", color: "#64748b", margin: "6px 0 0" }}>Set to Yes because {autoYesReason(field, visible, shown)}.</p>}
              {/* A row answered "Defect" carries its own details and photos (the same form the iOS app opens under the row), printed as that row's defect. */}
              {isDefectAnswer(field, scope[field.key]) && (
                <DefectDetail
                  scope={defectScope(field, scope)}
                  onChange={(k, v) => onChange(defectKey(field.key), { ...defectScope(field, scope), [k]: v })}
                  readOnly={readOnly}
                  disablePhotoEditing={disablePhotoEditing}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** The defect details under a row answered "Defect": location, category, severity, photographs, comments, construction code. */
function DefectDetail({ scope, onChange, readOnly, disablePhotoEditing }: { scope: AnswerTree; onChange: (key: string, value: AnswerValue) => void; readOnly: boolean; disablePhotoEditing?: boolean }) {
  return (
    <div data-defect-detail="" style={{ marginTop: "10px", border: "1px solid #fecaca", borderLeft: "3px solid #dc2626", background: "#fff7f7", borderRadius: "8px", padding: "12px 14px" }}>
      <div style={{ fontSize: "10px", fontWeight: 700, letterSpacing: "0.05em", textTransform: "uppercase", color: "#b91c1c", marginBottom: "10px" }}>Defect details</div>
      <SectionFieldEditor fields={DEFECT_DETAIL_FIELDS} scope={scope} onChange={onChange} readOnly={readOnly} disablePhotoEditing={disablePhotoEditing} />
    </div>
  );
}

interface RendererProps {
  field: TemplateField;
  value: AnswerValue;
  scope: AnswerTree;
  onChange: (v: AnswerValue) => void;
  readOnly: boolean;
  showMissing?: boolean;
  disablePhotoEditing?: boolean;
}

const labelStyle: CSSProperties = {
  fontSize: "11px",
  fontWeight: 600,
  color: "#94a3b8",
  display: "block",
  marginBottom: "6px",
};
const inputStyle: CSSProperties = {
  width: "100%",
  padding: "9px 11px",
  borderRadius: "8px",
  border: "1.5px solid #e5e7eb",
  background: "white",
  fontSize: "13px",
  color: "#1a2a4a",
  fontFamily: "Inter, -apple-system, sans-serif",
  outline: "none",
  boxSizing: "border-box",
};

function Label({ field }: { field: TemplateField }) {
  return (
    <label style={labelStyle}>
      {field.label}
      {field.required && <span style={{ color: "#dc2626" }}> *</span>}
      {field.unit ? ` (${field.unit})` : ""}
    </label>
  );
}

function ReadValue({ text }: { text: string }) {
  return <p style={{ fontSize: "13px", color: text === "—" ? "#c1c9d4" : "#1a2a4a", margin: 0 }}>{text}</p>;
}

function FieldRenderer(props: RendererProps) {
  switch (props.field.type) {
    case "text":
      return props.field.areaPicker ? <AreaPickerField {...props} /> : <TextField {...props} />;
    case "textarea":
      return <TextareaField {...props} />;
    case "numeric":
      return <NumericField {...props} />;
    case "date":
      return <DateFieldR {...props} />;
    case "yesno":
      return <ToggleField {...props} defaultOptions={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]} />;
    case "pill-select":
    case "select-tiles":
    case "color-select":
      return <ToggleField {...props} />;
    case "chip-multiselect":
    case "tile-multiselect":
      return <ChipField {...props} />;
    case "photos":
      return <PhotosField {...props} readOnly={props.readOnly || !!props.disablePhotoEditing} />;
    case "repeating-group":
    case "damage-list":
      return <RepeatingField {...props} />;
    default:
      return null;
  }
}

function TextField({ field, value, onChange, readOnly }: RendererProps) {
  const raw = asString(value);
  const suffix = field.prefix && raw.startsWith(field.prefix) ? raw.slice(field.prefix.length) : raw;
  return (
    <div>
      <Label field={field} />
      {readOnly || field.readOnly ? (
        <ReadValue text={raw || "—"} />
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          {field.prefix && <span style={{ fontSize: "13px", color: "#94a3b8" }}>{field.prefix}</span>}
          <input
            style={inputStyle}
            value={suffix}
            placeholder={field.placeholder}
            onChange={(e) => onChange(field.prefix ? `${field.prefix}${e.target.value}` : e.target.value)}
          />
        </div>
      )}
    </div>
  );
}

/** A defect's Location: the place the inspector is in, its section's other areas, the other sections, or their own words (areaChoices.ts). */
function AreaPickerField(props: RendererProps) {
  const { field, value, onChange, readOnly } = props;
  const place = useContext(AreaContext);
  const raw = asString(value);
  const choices = place ? areaChoices(place) : [];
  const chosen = choiceOf(raw, choices);
  const [typing, setTyping] = useState(false);
  if (!place || !choices.length) return <TextField {...props} />;
  if (readOnly || field.readOnly) return <TextField {...props} />;
  // An older defect's typed location (or the inspector's own words) shows as Other, with the words kept.
  const other = !chosen && (typing || !!raw.trim());
  return (
    <div>
      <Label field={field} />
      <select
        style={inputStyle}
        aria-label={field.label}
        value={chosen ?? (other ? OTHER_LOCATION : "")}
        onChange={(e) => {
          const v = e.target.value;
          if (v === OTHER_LOCATION) {
            setTyping(true);
            if (chosen) onChange("");
          } else {
            setTyping(false);
            onChange(v ? locationValue(v) : "");
          }
        }}
      >
        <option value="">Choose…</option>
        {choices.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
        <option value={OTHER_LOCATION}>{OTHER_LOCATION}</option>
      </select>
      {other && <input style={{ ...inputStyle, marginTop: "6px" }} aria-label={`${field.label} (your own words)`} value={raw} placeholder={field.placeholder ?? "Type the location"} onChange={(e) => onChange(e.target.value)} />}
    </div>
  );
}

function TextareaField({ field, value, onChange, readOnly }: RendererProps) {
  const raw = asString(value);
  return (
    <div>
      <Label field={field} />
      {readOnly || field.readOnly ? (
        <ReadValue text={raw || "—"} />
      ) : (
        <textarea
          rows={3}
          style={{ ...inputStyle, resize: "vertical" }}
          value={raw}
          placeholder={field.placeholder}
          maxLength={field.maxLength}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  );
}

function NumericField({ field, value, onChange, readOnly }: RendererProps) {
  const raw = asString(value);
  return (
    <div>
      <Label field={field} />
      {readOnly || field.readOnly ? (
        <ReadValue text={raw || "—"} />
      ) : (
        <input type="number" style={inputStyle} value={raw} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

function DateFieldR({ field, value, onChange, readOnly }: RendererProps) {
  const raw = asString(value);
  return (
    <div>
      <Label field={field} />
      {readOnly || field.readOnly ? (
        <ReadValue text={raw || "—"} />
      ) : (
        <input type="date" style={inputStyle} value={raw} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}

/**
 * Rounded pill buttons -- yesno / pill-select / select-tiles / color-select
 * all render this way. `allowOther` (pill-select only, in practice -- the
 * other two never set it) adds the same "__other__:<text>" escape hatch
 * ChipField gives multiselects, encoded as a single scalar value here
 * instead of an array entry; `displayValue`'s `__other__:` unwrap already
 * handles both.
 */
function ToggleField({ field, value, onChange, readOnly, defaultOptions }: RendererProps & { defaultOptions?: { value: string; label: string }[] }) {
  const options = field.options?.length ? field.options : defaultOptions ?? [];
  const current = asString(value);
  const otherKey = "__other__";
  const otherActive = current === "other" || current.startsWith(`${otherKey}:`);
  const otherValue = current.startsWith(`${otherKey}:`) ? current.slice(otherKey.length + 1) : "";
  return (
    <div>
      <Label field={field} />
      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
        {options.map((o) => {
          const active = o.value === current;
          const swatch = "color" in o ? (o.color as string | undefined) : undefined;
          return (
            <button
              key={o.value}
              type="button"
              disabled={readOnly || field.readOnly}
              onClick={() => onChange(o.value)}
              style={{
                padding: "8px 16px",
                borderRadius: "20px",
                border: `1.5px solid ${active ? swatch ?? "#2563eb" : "#e5e7eb"}`,
                background: active ? swatch ?? "#2563eb" : "white",
                color: active ? "white" : "#374151",
                fontSize: "13px",
                fontWeight: 600,
                cursor: readOnly || field.readOnly ? "default" : "pointer",
              }}
            >
              {o.label}
            </button>
          );
        })}
        {field.allowOther && (
          <button
            type="button"
            disabled={readOnly || field.readOnly}
            onClick={() => onChange("other")}
            style={{
              padding: "8px 16px",
              borderRadius: "20px",
              border: `1.5px solid ${otherActive ? "#2563eb" : "#e5e7eb"}`,
              background: otherActive ? "#2563eb" : "white",
              color: otherActive ? "white" : "#374151",
              fontSize: "13px",
              fontWeight: 600,
              cursor: readOnly || field.readOnly ? "default" : "pointer",
            }}
          >
            Other
          </button>
        )}
        {options.length === 0 && !field.allowOther && <ReadValue text="—" />}
      </div>
      {field.allowOther && otherActive && (
        readOnly || field.readOnly ? (
          <div style={{ marginTop: "8px" }}>
            <ReadValue text={otherValue || "—"} />
          </div>
        ) : (
          <input
            style={{ ...inputStyle, marginTop: "8px" }}
            placeholder="Specify…"
            value={otherValue}
            onChange={(e) => onChange(e.target.value ? `${otherKey}:${e.target.value}` : "other")}
          />
        )
      )}
    </div>
  );
}

function ChipField({ field, value, onChange, readOnly }: RendererProps) {
  const selected = asStringArray(value);
  const otherKey = "__other__";
  const otherEntry = selected.find((s) => s.startsWith(`${otherKey}:`));
  const otherValue = otherEntry ? otherEntry.slice(otherKey.length + 1) : "";
  const baseSelected = selected.filter((s) => s !== "other" && !s.startsWith(`${otherKey}:`)).concat(selected.includes("other") ? ["other"] : []);

  // A chip marked `exclusive` (e.g. "No chimney present" alongside a list of
  // actual defects) can't logically be true at the same time as any other
  // option -- selecting it clears every other pick, and picking anything
  // else drops whichever exclusive chip was selected.
  const isExclusive = (v: string) => !!field.options?.find((o) => o.value === v)?.exclusive;

  function toggle(v: string) {
    const has = baseSelected.includes(v);
    let next: string[];
    if (has) {
      next = baseSelected.filter((s) => s !== v);
    } else if (isExclusive(v)) {
      next = [v];
    } else {
      next = [...baseSelected.filter((s) => !isExclusive(s)), v];
    }
    onChange(
      next
        .filter((s) => s !== "other")
        .concat(next.includes("other") ? ["other"] : [])
        .concat(next.includes("other") && otherValue ? [`${otherKey}:${otherValue}`] : []),
    );
  }
  function setOther(text: string) {
    const next = baseSelected.filter((s) => !s.startsWith(`${otherKey}:`));
    onChange([...next, ...(text ? [`${otherKey}:${text}`] : [])]);
  }

  return (
    <div>
      <Label field={field} />
      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
        {(field.options ?? []).map((o) => {
          const active = baseSelected.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              disabled={readOnly || field.readOnly}
              onClick={() => toggle(o.value)}
              style={{
                padding: "7px 14px",
                borderRadius: "8px",
                border: `1.5px solid ${active ? "#2563eb" : "#e5e7eb"}`,
                background: active ? "#eff6ff" : "white",
                color: active ? "#1d4ed8" : "#374151",
                fontSize: "13px",
                fontWeight: 600,
                cursor: readOnly || field.readOnly ? "default" : "pointer",
              }}
            >
              {o.label}
            </button>
          );
        })}
        {field.allowOther && (
          <button
            type="button"
            disabled={readOnly || field.readOnly}
            onClick={() => toggle("other")}
            style={{
              padding: "7px 14px",
              borderRadius: "8px",
              border: `1.5px solid ${baseSelected.includes("other") ? "#2563eb" : "#e5e7eb"}`,
              background: baseSelected.includes("other") ? "#eff6ff" : "white",
              color: baseSelected.includes("other") ? "#1d4ed8" : "#374151",
              fontSize: "13px",
              fontWeight: 600,
              cursor: readOnly || field.readOnly ? "default" : "pointer",
            }}
          >
            Other
          </button>
        )}
      </div>
      {field.allowOther && baseSelected.includes("other") && (
        readOnly || field.readOnly ? (
          <div style={{ marginTop: "8px" }}>
            <ReadValue text={otherValue || "—"} />
          </div>
        ) : (
          <input style={{ ...inputStyle, marginTop: "8px" }} placeholder="Specify…" value={otherValue} onChange={(e) => setOther(e.target.value)} />
        )
      )}
    </div>
  );
}

function PhotosField({ field, value, onChange: save, readOnly }: RendererProps) {
  const uploadCtx = useContext(PhotoUploadContext);
  const all = asStringArray(value);
  const uris = shownPhotoList(all, uploadCtx?.deletedPhotoIds);
  const onChange = (next: string[]) => save(withDeletedPhotosKept(all, next, uploadCtx?.deletedPhotoIds));
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The photo shown large (click a thumbnail), and the "Photos from this inspection" picker.
  const [viewing, setViewing] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0 || !uploadCtx) return;
    setUploading(true);
    setError(null);
    try {
      const uploaded = await Promise.all(
        Array.from(files).map((f) => api.uploadInspectionPhoto(f, uploadCtx.inspectionId, uploadCtx.sectionKey)),
      );
      onChange([...uris, ...uploaded.map((u) => u.url)]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  function removePhoto(i: number) {
    onChange(uris.filter((_, idx) => idx !== i));
  }

  const locked = uploadCtx?.photosLocked;
  const canUpload = !readOnly && !field.readOnly && !!uploadCtx && !locked;
  const inGallery = (uploadCtx?.gallery ?? []).some((g) => g.photos.length > 0);

  return (
    <div>
      <Label field={field} />
      {uris.length === 0 && !canUpload ? (
        <p style={{ fontSize: "12px", color: "#c1c9d4", margin: 0 }}>No photos</p>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(90px, 1fr))", gap: "6px", marginBottom: canUpload ? "10px" : 0 }}>
          {uris.map((u, i) => (
            <div key={i} style={{ position: "relative" }}>
              <button
                type="button"
                data-action="view-field-photo"
                data-readonly-ok=""
                onClick={() => setViewing(i)}
                title="Click to see it large"
                aria-label={`Show photo ${i + 1} of ${field.label} large`}
                style={{ display: "block", width: "100%", padding: 0, border: "none", background: "none", cursor: "zoom-in", borderRadius: "8px" }}
              >
                <img src={resolveMediaUrl(u)} alt="" style={{ width: "100%", aspectRatio: "4/3", objectFit: "cover", borderRadius: "8px", border: "1px solid #e5e7eb", display: "block" }} />
              </button>
              {canUpload && (
                <button
                  onClick={() => removePhoto(i)}
                  title="Remove photo"
                  style={{
                    position: "absolute", top: "3px", right: "3px", width: "18px", height: "18px", borderRadius: "50%",
                    background: "rgba(15,23,42,0.7)", color: "white", border: "none", cursor: "pointer",
                    fontSize: "11px", lineHeight: 1, display: "flex", alignItems: "center", justifyContent: "center",
                  }}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {canUpload && (
        <>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            multiple
            style={{ display: "none" }}
            onChange={(e) => handleFiles(e.target.files)}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            style={{
              fontSize: "11px", fontWeight: 600, color: "#2563eb", background: "#eff6ff", border: "1px dashed #93c5fd",
              borderRadius: "7px", padding: "7px 12px", cursor: uploading ? "wait" : "pointer",
            }}
          >
            {uploading ? "Uploading…" : "+ Add photos from device"}
          </button>
          {inGallery && (
            <button
              type="button"
              data-action="pick-inspection-photos"
              onClick={() => setPicking(true)}
              disabled={uploading}
              title="Use a photo already taken in this inspection"
              style={{
                marginLeft: "6px", fontSize: "11px", fontWeight: 600, color: "#2563eb", background: "#eff6ff", border: "1px dashed #93c5fd",
                borderRadius: "7px", padding: "7px 12px", cursor: uploading ? "wait" : "pointer",
              }}
            >
              🖼 Photos from this inspection
            </button>
          )}
          {error && <p style={{ fontSize: "11px", color: "#dc2626", margin: "6px 0 0" }}>{error}</p>}
        </>
      )}
      {locked && !readOnly && !field.readOnly && <p data-photos-locked="" style={{ fontSize: "11px", color: "#92400e", margin: uris.length ? "6px 0 0" : 0 }}>{locked}</p>}
      {viewing !== null && viewing < uris.length && (
        <PhotoLightbox
          items={uris.map((url, i) => ({ url, where: field.label, number: i + 1, count: uris.length }))}
          index={viewing}
          locked={false}
          busy={false}
          onIndex={setViewing}
          onClose={() => setViewing(null)}
        />
      )}
      {picking && uploadCtx?.gallery && (
        <InspectionPhotoPicker
          sources={uploadCtx.gallery}
          exclude={uris}
          title={`Photos from this inspection — add to “${field.label}”`}
          onAdd={(picked) => {
            onChange([...uris, ...picked]);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </div>
  );
}

function humanizeList(values: string[]): string {
  const titled = values.map((v) => v.charAt(0).toUpperCase() + v.slice(1));
  if (titled.length <= 1) return titled[0] ?? "";
  return `${titled.slice(0, -1).join(", ")} or ${titled[titled.length - 1]}`;
}

/** repeating-group / damage-list: a list of instance cards, each recursing back into SectionFieldEditor. */
function RepeatingField({ field, value, onChange, scope, readOnly, showMissing, disablePhotoEditing }: RendererProps) {
  const presentation = field.repeat?.presentation ?? "strip";
  // What each defect must have (`repeat.requiredInEach`: a description, a photo) is marked required inside it, so it is starred and,
  // with `showMissing`, outlined when blank -- the same rule the completeness checks apply (templateFields.ts incompleteDefects).
  const inEach = field.repeat?.requiredInEach ?? [];
  const itemFields = (field.itemFields ?? []).map((f) => (inEach.includes(f.key) && !f.required ? { ...f, required: true } : f));
  const place = useContext(AreaContext);

  if (presentation === "checklist") {
    const record = asAnswerTree(value) as unknown as Record<string, AnswerTree>;
    return (
      <div>
        <label style={labelStyle}>{field.label}</label>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          {(field.repeat?.fixedInstances ?? []).map((inst) => {
            const instScope = record[inst.key] ?? {};
            return (
              <div key={inst.key} style={{ borderBottom: "1px solid #f1f5f9", paddingBottom: "10px" }}>
                <SectionFieldEditor
                  fields={itemFields.map((f) => (f.key === "value" ? { ...f, label: inst.label } : f))}
                  scope={instScope}
                  onChange={(k, v) => onChange({ ...record, [inst.key]: { ...instScope, [k]: v } })}
                  readOnly={readOnly}
                  showMissing={showMissing}
                  disablePhotoEditing={disablePhotoEditing}
                />
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  const requirementMet = isRepeatRequirementMet(field, value, scope);
  const requireWhen = field.repeat?.requireWhen;
  const instances = resolveInstances(field, value);
  const isArrayBacked = presentation === "strip" || field.type === "damage-list";

  function updateArrayInstance(idx: number, k: string, v: AnswerValue) {
    const list = Array.isArray(value) ? [...(value as AnswerTree[])] : [];
    list[idx] = { ...(list[idx] ?? {}), [k]: v };
    onChange(list);
  }
  function addArrayInstance() {
    const list = Array.isArray(value) ? [...(value as AnswerTree[])] : [];
    // A new defect starts at the place the inspector is in; the Location can still be changed.
    onChange([...list, (field.type === "damage-list" ? firstLocation(itemFields, place) : undefined) ?? {}]);
  }
  function removeArrayInstance(idx: number) {
    const list = Array.isArray(value) ? [...(value as AnswerTree[])] : [];
    onChange(list.filter((_, i) => i !== idx));
  }
  function updateRecordInstance(key: string, k: string, v: AnswerValue) {
    const record = asAnswerTree(value) as unknown as Record<string, AnswerTree>;
    onChange({ ...record, [key]: { ...(record[key] ?? {}), [k]: v } });
  }
  function addRecordInstance() {
    const record = asAnswerTree(value) as unknown as Record<string, AnswerTree>;
    onChange({ ...record, [`extra_${Date.now()}`]: {} });
  }
  function removeRecordInstance(key: string) {
    const record = asAnswerTree(value) as unknown as Record<string, AnswerTree>;
    const next = { ...record };
    delete next[key];
    onChange(next);
  }
  const fixedKeys = new Set((field.repeat?.fixedInstances ?? []).map((f) => f.key));

  return (
    <div>
      <label style={labelStyle}>
        {field.label} {instances.length > 0 && `(${instances.length})`}
      </label>
      {!requirementMet && requireWhen && (
        <div
          style={{
            color: "#dc2626",
            background: "#fef2f2",
            border: "1px solid #fecaca",
            borderRadius: "8px",
            padding: "8px 12px",
            marginBottom: "10px",
            fontSize: "12px",
            fontWeight: 600,
          }}
        >
          {field.repeat?.requiredInEach && requireWhen.fieldKey === field.gate?.fieldKey ? `Add at least one defect, with ${((parts) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]))([field.repeat.requiredInEach.includes("location") && "its location", (field.repeat.requiredInEach.includes("notes") || field.repeat.requiredInEach.includes("description")) && "a description", field.repeat.requiredInEach.includes("photos") && "a photo"].filter(Boolean) as string[]) || "its details"}.` : `Add at least one defect — required because ${requireWhen.fieldKey} is ${humanizeList(requireWhen.equals)}.`}
        </div>
      )}
      {instances.length === 0 && <p style={{ fontSize: "12px", color: "#c1c9d4", margin: 0 }}>None recorded</p>}
      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        {instances.map((inst, idx) => {
          // Record-backed instances (fixed or dynamically-added) carry their
          // own stable key from resolveInstances now -- previously this
          // re-derived it by scanning `value` for an entry `===` inst.scope,
          // which fails for any fixed instance with no data yet (its scope
          // is a freshly-allocated `{}`, never reference-equal to anything
          // already stored), silently dropping every edit to that instance.
          const key = isArrayBacked ? String(idx) : inst.key;
          const removable = isArrayBacked ? instances.length > 1 || field.type === "damage-list" : key !== undefined && !fixedKeys.has(key);
          return (
            <div key={isArrayBacked ? idx : key ?? idx} style={{ background: "#f8fafc", border: "1px solid #e5e7eb", borderRadius: "10px", overflow: "hidden" }}>
              <div style={{ padding: "10px 14px", background: "white", borderBottom: "1px solid #f1f5f9", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontSize: "13px", fontWeight: 700, color: "#1a2a4a" }}>{inst.label}</span>
                {!readOnly && removable && (
                  <button
                    type="button"
                    onClick={() => (isArrayBacked ? removeArrayInstance(idx) : key !== undefined ? removeRecordInstance(key) : undefined)}
                    style={{ background: "none", border: "none", color: "#dc2626", fontSize: "12px", fontWeight: 600, cursor: "pointer", padding: 0 }}
                  >
                    Remove
                  </button>
                )}
              </div>
              <div style={{ padding: "14px" }}>
                {/* Each side, room or structure is the area a defect logged in it is at (a defect is not an area of its own). */}
                <AreaContext.Provider value={place && field.type !== "damage-list" ? { ...place, area: inst.label, areas: instances.map((i) => i.label) } : place}>
                  <SectionFieldEditor
                    fields={itemFields}
                    scope={inst.scope}
                    onChange={(k, v) => (isArrayBacked ? updateArrayInstance(idx, k, v) : key !== undefined ? updateRecordInstance(key, k, v) : undefined)}
                    readOnly={readOnly}
                    showMissing={showMissing}
                    disablePhotoEditing={disablePhotoEditing}
                  />
                </AreaContext.Provider>
              </div>
            </div>
          );
        })}
      </div>
      {!readOnly && (field.repeat?.addable ?? true) && (
        <button
          type="button"
          onClick={isArrayBacked ? addArrayInstance : addRecordInstance}
          style={{
            marginTop: "10px",
            padding: "9px 16px",
            borderRadius: "8px",
            border: `1.5px dashed ${!requirementMet && requireWhen ? "#dc2626" : "#2563eb"}`,
            background: "white",
            color: !requirementMet && requireWhen ? "#dc2626" : "#2563eb",
            fontSize: "13px",
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          + {field.repeat?.addButtonLabel ?? `Add ${field.label}`}
        </button>
      )}
    </div>
  );
}
