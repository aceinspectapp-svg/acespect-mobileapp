import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert } from 'react-native';
import { isNetworkError } from '../services/qcCache';
import { lookupPreviousStage, prefetchPreviousStagePhotos, respondPreviousStage } from '../services/previousStage';
import { fieldsFor, withReport, type RefField } from '../previousStage/logic';
import { isClientIssuesKey, isPreviousDefectsKey, stageOfSectionKey, type PrevPhoto, type PreviousStageForInspector, type PreviousStageLookup } from '../previousStage/types';
import type { AnswerTree } from '../components/inspection/fieldRenderers/types';
import type { TemplateField } from '../services/templateApi';

export const NONE_MESSAGE = 'No previous stage details are attached. Please ask the office to upload the previous report.';
export const NO_SIGNAL_MESSAGE = "Couldn't check for previous stage details: no signal. You can carry on and check again later.";

/**
 * Previous Defects / Client List of Issues of a Construction Stage inspection: loads the office's checked previous stage details into the
 * section's answers (asking "is this your job?" first), and says so when there are none. `fields` is null while the section shows its own
 * form (nothing loaded): then it works exactly as before.
 */
export function usePreviousStage({ sectionKey, enabled, inspectionId, answers, current, replace }: {
  sectionKey: string;
  enabled: boolean;
  inspectionId: string | undefined;
  answers: AnswerTree;
  current: () => AnswerTree;
  replace: (next: AnswerTree) => void;
}) {
  const applies = enabled && !!inspectionId && (isPreviousDefectsKey(sectionKey) || isClientIssuesKey(sectionKey));
  const [report, setReport] = useState<PreviousStageForInspector | null>(null);
  const [updated, setUpdated] = useState(false);
  const replaceRef = useRef(replace);
  replaceRef.current = replace;
  const currentRef = useRef(current);
  currentRef.current = current;

  useEffect(() => {
    if (!applies || !inspectionId) return;
    const stage = stageOfSectionKey(sectionKey);
    if (!stage) return;
    let live = true;
    const hasCopy = () => !!fieldsFor(sectionKey, currentRef.current() as Record<string, unknown>);
    const noSignal = () => live && !hasCopy() && Alert.alert('Previous stage details', NO_SIGNAL_MESSAGE);
    const handle = (l: PreviousStageLookup) => {
      if (!live) return;
      if (l.state === 'linked') {
        setReport(l.report);
        const r = withReport(sectionKey, currentRef.current() as Record<string, unknown>, l.report);
        if (r.changed) {
          replaceRef.current(r.answers as AnswerTree);
          if (r.updated) setUpdated(true);
        }
        void prefetchPreviousStagePhotos(l.report);
        return;
      }
      if (l.state === 'offer') {
        const answer = (accept: boolean) => () =>
          respondPreviousStage(inspectionId, stage, l.reportId, accept).then(handle).catch((e) => {
            if (isNetworkError(e)) noSignal();
            else if (live) Alert.alert('Previous stage details', (e as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error?.message ?? 'Something went wrong. Try again later.');
          });
        Alert.alert(
          'Previous stage report',
          `Previous stage report for ${l.address || 'an address the report does not give'} — is this your job?`,
          [
            { text: 'No', style: 'cancel', onPress: answer(false) },
            { text: 'Yes', onPress: answer(true) },
          ],
          { cancelable: false },
        );
        return;
      }
      if (!hasCopy()) Alert.alert('Previous stage details', NONE_MESSAGE);
    };
    lookupPreviousStage(inspectionId, stage)
      .then(({ data }) => handle(data))
      .catch((e) => {
        if (isNetworkError(e)) noSignal();
      });
    return () => {
      live = false;
    };
  }, [applies, inspectionId, sectionKey]);

  const refFields = useMemo(() => (applies ? fieldsFor(sectionKey, answers as Record<string, unknown>) : null), [applies, sectionKey, answers]);
  /** The questions as the phone's own field renderers read them (mic and Write with AI on the notes come with the textarea). */
  const fields = useMemo(() => (refFields ? refFields.filter((f) => f.type !== 'reference').map(asTemplateField) : null), [refFields]);
  /** "Item 2: Still there?", "Note 1: Still there?", "Client point 3: Status": how the "Section incomplete" alert names each answer. */
  const missingLabels = useMemo(() => {
    const m = new Map<string, string>();
    let noun = 'Item';
    let n = 0;
    for (const f of refFields ?? []) {
      if (f.reference?.kind === 'heading') { noun = /^Notes/.test(f.reference.text) ? 'Note' : /^Client/.test(f.reference.text) ? 'Client point' : 'Item'; n = 0; }
      else if (f.reference?.kind === 'item') n++;
      else if (f.required) m.set(f.key, `${noun} ${n}: ${f.label}`);
    }
    return m;
  }, [refFields]);
  const photosOf = (itemId?: string): PrevPhoto[] => (itemId && report ? [...report.defects, ...report.notes].find((i) => i.id === itemId)?.photos ?? [] : []);
  return { refFields, fields, updated, photosOf, missingLabels };
}

export function asTemplateField(f: RefField): TemplateField {
  return {
    key: f.key,
    label: f.label,
    type: f.type as TemplateField['type'],
    order: f.order,
    ...(f.required ? { required: true } : {}),
    ...(f.placeholder ? { placeholder: f.placeholder } : {}),
    ...(f.options ? { options: f.options } : {}),
    ...(f.gate ? { gate: { fieldKey: f.gate.fieldKey, equals: f.gate.equals } } : {}),
  };
}
