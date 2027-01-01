import { useState } from "react";
import { Pencil } from "lucide-react";
import { useAppData } from "../data";
import { postDilapApi, PROPERTY_TYPES } from "../postDilapApi";
import { actionButton, Dialog, Field, input, plainButton, Problem } from "./Dialog";

/** A post-dilapidation that was sent, and not started yet. */
export interface PostJob { id: string; jobNo: string; propertyType: string; inspector: string }

/** One that was sent with the wrong property type: that is put right until its inspector has saved something in it. */
export function ChangePostTypeDialog({ job, onClose, onDone }: { job: PostJob; onClose: () => void; onDone: (notice: string) => void }) {
  const { refresh } = useAppData();
  const [propertyType, setPropertyType] = useState(job.propertyType);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const same = propertyType === job.propertyType;
  const save = async () => {
    if (busy || same) return;
    setBusy(true);
    setError(null);
    try {
      await postDilapApi.changeJobType(job.id, propertyType);
      onDone(`The property type of ${job.jobNo} is now ${propertyType}.`);
    } catch (e) {
      setError((e as Error).message || "That did not work.");
      setBusy(false);
    }
    void refresh().catch(() => undefined); // also when its inspector was first: the list then says so
  };
  return (
    <Dialog
      name="change-type"
      icon={<Pencil size={17} color="#1d4ed8" />}
      title={`Change the property type of ${job.jobNo}`}
      busy={busy}
      onClose={onClose}
      buttons={
        <>
          <button type="button" disabled={busy} onClick={onClose} style={plainButton}>Close</button>
          <button type="button" data-type-save="" disabled={same || busy} onClick={() => void save()} style={actionButton(!same && !busy)}>{busy ? "Saving…" : "Save"}</button>
        </>
      }
    >
      <span style={{ lineHeight: 1.5 }}>
        {job.inspector} has not started it yet. Once they have, its type can no longer be changed. They go through the parts of the prior report either way; its job details, notes and report follow the property type.
      </span>
      <Field label="Property type">
        <select data-type-property="" value={propertyType} disabled={busy} onChange={(e) => { setPropertyType(e.target.value); setError(null); }} style={input}>
          {PROPERTY_TYPES.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </Field>
      {error && <Problem>{error}</Problem>}
    </Dialog>
  );
}
