import { useCallback, useRef, useState } from 'react';
import type { AnswerTree } from '../components/inspection/fieldRenderers/types';
import { useInspectionDraft } from '../context/InspectionDraftContext';

/**
 * One section's answers, for the screen that edits them. Every change is worked out from the answers as they are in the draft at that
 * moment, never from the copy the screen last drew: a photo can arrive seconds after it was asked for, and by then other answers (or the
 * screen itself) may have changed.
 */
export function useSectionAnswers(sectionKey: string) {
  const draft = useInspectionDraft();
  const openedFor = useRef(draft.getTop().draftId).current;
  const [answers, setAnswers] = useState<AnswerTree>(() => draft.getAnswers(sectionKey) ?? {});

  /** False once another inspection has been opened: whatever this screen still has to say is not about that one. */
  const isOpen = useCallback(() => draft.getTop().draftId === openedFor, [draft, openedFor]);
  const latest = useCallback((): AnswerTree => draft.getAnswers(sectionKey) ?? {}, [draft, sectionKey]);
  const change = useCallback(
    (make: (latest: AnswerTree) => AnswerTree) => {
      if (!isOpen()) return;
      const next = make(latest());
      draft.setAnswers(sectionKey, next);
      setAnswers(next);
    },
    [draft, sectionKey, isOpen, latest],
  );
  return { answers, change, latest, isOpen };
}
