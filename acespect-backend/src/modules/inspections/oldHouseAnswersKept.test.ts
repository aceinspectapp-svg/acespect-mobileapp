import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgresql://u:p@localhost:5432/app?schema=public';
process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);

// An old Dilapidation / House inspection returned to its inspector still holds answers to questions the form no longer asks (Elevations
// cladding / windows & doors / eaves, removed Dec 2026). When the phone sends the edited section back -- the background save
// (PUT /inspections/:id/sync) or the final submit -- the section is replaced by what the phone sent, so the server must store the
// answer tree exactly as sent, keys it does not know included. (The phone side: acespect-web/tests/app-returned-old-house-answers.test.mjs.)
const OLD_FRONT = {
  inScope: 'yes',
  condition: 'satisfactory_with_typical_wear_and_tear',
  cladding: ['timber_is_cracked'],
  claddingPhotos: ['/api/v1/media/11111111-1111-4111-8111-111111111111'],
  windowsDoors: ['broken_glazing'],
  eaves: ['water_stains', '__other__:sagging soffit'],
  eavesPhotos: ['/api/v1/media/22222222-2222-4222-8222-222222222222'],
  notes: 'Edited on the phone after it was returned',
};
const section = {
  key: 'elevations', name: 'Elevations', icon: '', order: 3, status: 'complete', reportText: 'x', fields: {},
  answers: { sides: { front: OLD_FRONT, left: { inScope: 'no' } } }, photos: [], damages: [],
};

test('the background save and the final submit keep every answer of an edited old section, keys the form no longer has included', async () => {
  const { syncSectionSchema, submitInspectionSchema } = await import('./inspections.schemas');
  const { sectionCreateData } = await import('./inspections.service');

  const synced = syncSectionSchema.parse({ inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: 'V-1', section });
  assert.deepEqual(synced.section.answers, section.answers);
  assert.deepEqual(sectionCreateData(synced.section).answers, section.answers, 'stored as sent');

  // The final submit's sections are checked the same way (the rest of the submit body is not what this test is about).
  const submitted = submitInspectionSchema.shape.sections.parse([section]);
  assert.deepEqual(submitted[0]!.answers, section.answers);
  assert.deepEqual(sectionCreateData(submitted[0]!).answers, section.answers, 'stored as sent');
});
