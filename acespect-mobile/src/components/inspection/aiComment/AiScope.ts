import React from 'react';
import type { TemplateField } from '../../../services/templateApi';
import type { AnswerTree } from '../fieldRenderers/types';
import { CommentContext, describeSelections, FieldLike } from '../../../services/aiComment/commentBuilder';

/**
 * What "Write with AI" needs to know about where a note sits: every FieldListRenderer level adds its fields and
 * answers (so a note inside an elevation item can see that item's material, condition and damages), and the section
 * screen provides its title.
 */
export interface AiLayer {
  fields: TemplateField[];
  scope: AnswerTree;
  path: string[];
}

export const AiLayersContext = React.createContext<AiLayer[]>([]);
export const AiAreaContext = React.createContext<string>('');

const humanize = (key: string) =>
  key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^\w/, (c) => c.toUpperCase());

/** "Elevations — Rear elevation"-style area name from the section title and the groups the note is nested in. */
function areaOf(title: string, layers: AiLayer[]): string {
  const parts = title ? [title] : [];
  for (let i = 1; i < layers.length; i++) {
    const parent = layers[i - 1];
    const rest = layers[i].path.slice(parent.path.length);
    const field = parent.fields.find((f) => f.key === rest[0]);
    if (field?.label) parts.push(field.label);
    const instance = rest[1];
    if (instance && !/^\d+$/.test(instance) && instance !== field?.key) {
      const opt = field?.options?.find((o) => o.value === instance);
      parts.push(opt?.label ?? humanize(instance));
    }
  }
  return parts.join(' — ');
}

/** Builds the model's input for the note field `fieldKey` from the answers around it. */
export function useCommentContext(fieldKey: string, fieldLabel: string): (dictation: string) => CommentContext {
  const layers = React.useContext(AiLayersContext);
  const title = React.useContext(AiAreaContext);
  return React.useCallback(
    (dictation: string) => {
      const here = layers[layers.length - 1];
      const parent = layers[layers.length - 2];
      const selections = here ? describeSelections(here.fields as unknown as FieldLike[], here.scope, fieldKey) : [];
      // The enclosing item's own answers (e.g. the elevation's material) help too, but only the simple ones.
      if (parent) {
        for (const s of describeSelections(parent.fields as unknown as FieldLike[], parent.scope, fieldKey, 400)) {
          if (s.answer.length < 80 && !s.answer.startsWith('(')) selections.push(s);
        }
      }
      return { dictation, area: areaOf(title, layers), fieldLabel, selections };
    },
    [layers, title, fieldKey, fieldLabel],
  );
}
