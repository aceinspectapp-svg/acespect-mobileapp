import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { CONSTRUCTION_STAGE_SECTIONS, templatableKeysFor, templatableSectionsFor } from './templates.sections';

describe('sections an admin can edit, per inspection type', () => {
  it('Construction Stage lists Job Information and every stage section, not the house sections', () => {
    const keys = templatableKeysFor('construction_stage');
    assert.equal(keys[0], 'job-info');
    assert.equal(keys.length, 1 + CONSTRUCTION_STAGE_SECTIONS.length);
    assert.ok(keys.includes('sd_site_facilities') && keys.includes('pci_summary'));
    assert.ok(!keys.includes('driveway') && !keys.includes('custom_structure'));
  });
  it('the other inspection types list their 12 sections and the extra structure / room form', () => {
    for (const type of ['dilapidation', 'pre_purchase', 'investigations']) {
      const sections = templatableSectionsFor(type);
      assert.equal(sections.length, 13, type);
      assert.deepEqual(sections.at(-1), { key: 'custom_structure', name: 'Extra structure / room' });
    }
  });
  it('every section has a name to show in the admin list', () => {
    for (const type of ['construction_stage', 'dilapidation']) assert.ok(templatableSectionsFor(type).every((s) => s.name.trim().length > 0));
  });
});
