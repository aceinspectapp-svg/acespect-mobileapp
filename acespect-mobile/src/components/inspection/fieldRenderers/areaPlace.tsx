import React from 'react';
import { View } from 'react-native';
import type { TemplateField } from '../../../services/templateApi';
import { OTHER_LOCATION, areaChoices, choiceOf, locationValue, type AreaPlace } from '../../../utils/areaChoices';
export { firstLocation } from '../../../utils/areaChoices';
import { instancesOf } from '../../../utils/missingAnswers';
import { PillSelectFieldRenderer, TextFieldRenderer } from './leafRenderers';
import type { AnswerTree, FieldRendererProps } from './types';

/**
 * Where a defect is logged, for its Location (client feedback, Dec 22 2026; utils/areaChoices.ts): the section screen gives the section
 * and the inspection's sections, and every FieldListRenderer level adds its fields and answers, so a defect can find the side, room or
 * structure it sits in. The same file in both apps.
 */
export const AreaSectionContext = React.createContext<{ section: string; sections: string[] } | null>(null);

export interface AreaLevel {
  fields: TemplateField[];
  scope: AnswerTree;
  path: string[];
}
export const AreaLevelsContext = React.createContext<AreaLevel[]>([]);

/** The place for these levels: the nearest side, room or structure around them (a defect itself is not an area). */
export function placeIn(where: { section: string; sections: string[] }, levels: AreaLevel[]): AreaPlace {
  for (let i = levels.length - 1; i >= 1; i--) {
    const parent = levels[i - 1]!;
    const [groupKey, instanceKey] = levels[i]!.path.slice(parent.path.length);
    const group = parent.fields.find((f) => f.key === groupKey);
    if (!group || group.type !== 'repeating-group') continue;
    const all = instancesOf(group, parent.scope[group.key]);
    const here = all.find((x) => x.key === instanceKey);
    if (here) return { ...where, area: here.label, areas: all.map((x) => x.label) };
  }
  return { ...where };
}

/** The place a field is in, or null where the screen does not say (Location is then a text box). */
export function useAreaPlace(): AreaPlace | null {
  const where = React.useContext(AreaSectionContext);
  const levels = React.useContext(AreaLevelsContext);
  return React.useMemo(() => (where ? placeIn(where, levels) : null), [where, levels]);
}

/** A defect's Location: the place the inspector is in, its section's other areas, the other sections, or their own words. */
export function AreaPickerRenderer(props: FieldRendererProps) {
  const { field, value, onChange, missing } = props;
  const place = useAreaPlace();
  const [typing, setTyping] = React.useState(false);
  const choices = place ? areaChoices(place) : [];
  if (!choices.length) return <TextFieldRenderer {...props} />;
  const raw = typeof value === 'string' ? value : '';
  const chosen = choiceOf(raw, choices);
  // An older defect's typed location (or the inspector's own words) shows as Other, with the words kept.
  const other = !chosen && (typing || !!raw.trim());
  const pick: TemplateField = { ...field, type: 'pill-select', areaPicker: undefined, options: [...choices, OTHER_LOCATION].map((c) => ({ value: c, label: c })) };
  return (
    <View>
      <PillSelectFieldRenderer
        {...props}
        field={pick}
        value={chosen ?? (other ? OTHER_LOCATION : undefined)}
        missing={missing && !other}
        onChange={(v) => {
          const picked = typeof v === 'string' ? v : '';
          if (picked === OTHER_LOCATION) {
            setTyping(true);
            if (chosen) onChange('');
          } else {
            setTyping(false);
            onChange(picked ? locationValue(picked) : '');
          }
        }}
      />
      {other && <TextFieldRenderer {...props} field={{ ...field, areaPicker: undefined, label: `${field.label.replace(/\s*\*$/, '')} (your own words)` }} value={raw} />}
    </View>
  );
}
