import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { api } from "../api";
import { deleteQuestion, listed, sectionsWith, type DeletedPhoto } from "../deletedPhotos";
import type { FormSection } from "../mockData";
import { inspectionPhotoSources } from "../photoGallery";
import { photoKey } from "../reportParts";
import { whenInMelbourne } from "../when";
import { PhotoConfirm } from "./PhotoDialog";
import { mainBtn, PhotoWindow, BLUE, RED, windowBtn, type PhotoWindowGroup } from "./PhotoWindow";

const photosWord = (n: number) => `${n} photo${n === 1 ? "" : "s"}`;

/** "Deleted photos", a group for each time some were deleted. */
export function deletedGroups(photos: DeletedPhoto[]): PhotoWindowGroup[] {
  const groups = new Map<string, PhotoWindowGroup>();
  for (const p of photos) {
    const id = `${p.at} ${p.by ?? ""}`;
    const group = groups.get(id) ?? { id, name: `Deleted ${whenInMelbourne(p.at)}${p.by ? ` by ${p.by}` : ""}`, ...(p.reason ? { note: `Reason: ${p.reason}` } : {}), photos: [] };
    group.photos.push({ url: p.url, caption: listed(p.sections) });
    groups.set(id, group);
  }
  return [...groups.values()];
}

/** Every photo of the inspection by section, the photos an approved section uses not to be ticked. */
export function photoGroups(sections: FormSection[], firstId?: string): PhotoWindowGroup[] {
  const sources = inspectionPhotoSources(sections, firstId);
  const approved = new Map(sections.filter((s) => s.reviewStatus === "approved").map((s) => [s.id, s.name]));
  const lockedBy = new Map<string, string>();
  for (const s of sources) if (approved.has(s.sectionId)) for (const u of s.photos) lockedBy.set(photoKey(u), s.name);
  return sources.map((s) => ({
    id: s.sectionId,
    name: s.name,
    ...(approved.has(s.sectionId) ? { note: "Approved. Reopen it to delete its photos." } : {}),
    photos: s.photos.map((url) => ({ url, ...(lockedBy.has(photoKey(url)) ? { locked: `${lockedBy.get(photoKey(url))} is approved. Reopen it to delete this photo.` } : {}) })),
  }));
}

/**
 * "Photos" on the review page: every photo of the inspection, to look through and -- for whoever may edit it -- to delete. A deleted photo
 * leaves the report, the photo downloads and the job's folder, and waits under "Deleted photos", where it can be restored.
 */
export function InspectionPhotosWindow({ inspectionId, sections, firstId, canEdit, onDelete, onRestore, onClose }: {
  inspectionId: string;
  sections: FormSection[];
  /** The section being reviewed: listed first. */
  firstId?: string;
  canEdit: boolean;
  onDelete: (urls: string[], reason?: string) => Promise<{ photos: string[]; sections: string[] }>;
  onRestore: (ids: string[]) => Promise<{ photos: string[]; sections: string[]; atEnd: string[] }>;
  onClose: () => void;
}) {
  const [view, setView] = useState<"photos" | "deleted">("photos");
  const [chosen, setChosen] = useState<string[]>([]);
  const [deleted, setDeleted] = useState<DeletedPhoto[]>([]);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ text: string; undo?: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => { if (canEdit) setDeleted(await api.deletedPhotos(inspectionId)); }, [canEdit, inspectionId]);
  useEffect(() => { load().catch(() => setError("The deleted photos could not be loaded. Close this window and open it again.")); }, [load]);

  const photos = useMemo(() => photoGroups(sections, firstId), [sections, firstId]);
  const total = new Set(photos.flatMap((g) => g.photos.map((p) => photoKey(p.url)))).size;
  const show = (next: typeof view) => { setView(next); setChosen([]); };

  async function run(work: () => Promise<{ text: string; undo?: string[] }>) {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      setDone(await work());
      setChosen([]);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  const remove = (reason?: string) => run(async () => {
    const got = await onDelete(chosen, reason);
    return { text: `${photosWord(got.photos.length)} deleted from ${listed(got.sections)}.`, undo: got.photos };
  });
  const restore = (ids: string[]) => run(async () => {
    const got = await onRestore(ids);
    const moved = got.atEnd.length ? ` ${listed(got.atEnd)} ${got.atEnd.length === 1 ? "was" : "were"} changed since, so there ${got.photos.length === 1 ? "it is" : "they are"} with the section's other photos.` : "";
    return { text: `${photosWord(got.photos.length)} restored to ${listed(got.sections)}.${moved}` };
  });
  const answer = (yes: boolean, reason?: string) => { setAsking(false); if (yes) void remove(reason); };
  const chosenIds = deleted.filter((p) => chosen.some((u) => photoKey(u) === photoKey(p.url))).map((p) => p.id);
  const ready = chosen.length > 0 && !busy;

  const tab = (id: typeof view, label: string) => (
    <button type="button" role="tab" aria-selected={view === id} data-photos-view={id} disabled={busy} onClick={() => show(id)} style={{ ...tabStyle, ...(view === id ? { color: "#1d4ed8", borderBottom: "2px solid #2563eb" } : {}) }}>{label}</button>
  );
  return (
    <PhotoWindow
      name="photos"
      title="Photos of this inspection"
      hint={!canEdit ? "Click a photo to see it large." : view === "photos" ? "Tick the photos to delete. The ⤢ on a photo shows it large." : "Deleted photos are in no report or download. Tick the ones to put back."}
      top={
        <>
          {canEdit && (
            <div role="tablist" style={{ display: "flex", gap: "6px", padding: "0 18px", borderBottom: "1px solid #e5e7eb" }}>
              {tab("photos", `Photos (${total})`)}
              {tab("deleted", `Deleted photos (${deleted.length})`)}
            </div>
          )}
          {(done || error) && (
            <div role={error ? "alert" : "status"} data-photos-message="" style={{ display: "flex", alignItems: "center", gap: "12px", padding: "8px 18px", fontSize: "12.5px", color: error ? "#b91c1c" : "#166534", background: error ? "#fef2f2" : "#f0fdf4", borderBottom: `1px solid ${error ? "#fecaca" : "#bbf7d0"}` }}>
              <span>{error ?? done?.text}</span>
              {!error && done?.undo && <button type="button" data-action="photos-undo" disabled={busy} onClick={() => void restore(done.undo!)} style={{ ...windowBtn, padding: "3px 10px" }}>Undo</button>}
            </div>
          )}
        </>
      }
      groups={view === "photos" ? photos : deletedGroups(deleted)}
      empty={view === "photos" ? "No photos in this inspection yet." : "No deleted photos."}
      chosen={chosen}
      onChosen={canEdit && !busy ? setChosen : undefined}
      onClose={() => { if (!busy) onClose(); }}
      footer={
        <>
          <button type="button" data-action="photos-close" disabled={busy} onClick={onClose} style={windowBtn}>Close</button>
          {canEdit && (view === "photos" ? (
            <button type="button" data-action="photos-delete" disabled={!ready} onClick={() => setAsking(true)} style={mainBtn(RED, ready)}>
              {busy ? "Saving…" : chosen.length ? `Delete ${photosWord(chosen.length)}` : "Delete"}
            </button>
          ) : (
            <button type="button" data-action="photos-restore" disabled={!ready} onClick={() => void restore(chosenIds)} style={mainBtn(BLUE, ready)}>
              {busy ? "Saving…" : chosen.length ? `Restore ${photosWord(chosen.length)}` : "Restore"}
            </button>
          ))}
        </>
      }
    >
      {asking && <PhotoConfirm message={deleteQuestion(chosen.length, sectionsWith(inspectionPhotoSources(sections), chosen))} ok={`Delete ${photosWord(chosen.length)}`} danger askReason onAnswer={answer} />}
    </PhotoWindow>
  );
}

const tabStyle: CSSProperties = { background: "none", border: "none", borderBottom: "2px solid transparent", padding: "9px 6px", fontSize: "12.5px", fontWeight: 700, color: "#64748b", cursor: "pointer" };
