import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alignSection } from './align-dilap-floor-other-dec2026';
import type { Field } from './lib/align-helpers';

const pill = (key: string): Field => ({ key, type: 'pill-select', label: 'Level', order: 0, options: [{ label: 'Ground floor', value: 'ground_floor' }] });

test('floor level questions in rooms get "Other"; nothing else changes; second run is a no-op', () => {
  const fields: Field[] = [
    { key: 'rooms', type: 'repeating-group', label: 'Rooms', order: 0, itemFields: [pill('floorLevel'), pill('wh_floorLevel'), pill('generalCondition')] },
    { key: 'floorLevelNotes', type: 'text', label: 'Notes', order: 1 },
  ];
  assert.equal(alignSection('internal_areas', fields), true);
  const items = fields[0]!.itemFields!;
  assert.equal(items[0]!.allowOther, true);
  assert.equal(items[1]!.allowOther, true);
  assert.equal(items[2]!.allowOther, undefined);
  assert.equal(fields[1]!.allowOther, undefined);
  assert.equal(alignSection('internal_areas', fields), false);
});
