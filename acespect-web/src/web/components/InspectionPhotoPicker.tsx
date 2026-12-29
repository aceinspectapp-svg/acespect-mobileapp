import { useMemo, useState } from "react";
import { photoKey } from "../reportParts";
import type { PhotoSource } from "../photoGallery";
import { BLUE, mainBtn, PhotoWindow, windowBtn } from "./PhotoWindow";

/**
 * "Photos from this inspection" -- the phone's picker on the review page: every photo already taken in the inspection, a group per section
 * (the one being reviewed first), without those already in the place they are added to. Tick any number, then "Add"; the photos are
 * used again where they are added (not uploaded again).
 */
export function InspectionPhotoPicker({ sources, exclude = [], title = "Photos from this inspection", onAdd, onClose }: {
  sources: PhotoSource[];
  /** Photos already where they would be added: not offered. */
  exclude?: string[];
  title?: string;
  onAdd: (urls: string[]) => void;
  onClose: () => void;
}) {
  const groups = useMemo(() => {
    const out = new Set(exclude.map(photoKey));
    return sources.map((g) => ({ id: g.sectionId, name: g.name, photos: g.photos.filter((u) => !out.has(photoKey(u))).map((url) => ({ url })) })).filter((g) => g.photos.length > 0);
  }, [sources, exclude]);
  const [chosen, setChosen] = useState<string[]>([]);
  return (
    <PhotoWindow
      name="picker"
      title={title}
      hint="Tick the photos to add. They are used again here, not uploaded again."
      groups={groups}
      empty="No other photos in this inspection yet."
      chosen={chosen}
      onChosen={setChosen}
      onClose={onClose}
      footer={
        <>
          <button type="button" data-action="picker-cancel" onClick={onClose} style={windowBtn}>Cancel</button>
          <button type="button" data-action="picker-add" disabled={chosen.length === 0} onClick={() => onAdd(chosen)} style={mainBtn(BLUE, chosen.length > 0)}>
            {chosen.length === 0 ? "Add" : chosen.length === 1 ? "Add 1 photo" : `Add ${chosen.length} photos`}
          </button>
        </>
      }
    />
  );
}
