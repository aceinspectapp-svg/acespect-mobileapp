// What the tests use of the app, bundled together with the stand-ins in native.js (see load.mjs).
import React from 'react';
import * as TestRenderer from 'react-test-renderer';
export { React, TestRenderer };
export { native } from 'NATIVE';
export { InspectionDraftProvider, useInspectionDraft } from '../src/context/InspectionDraftContext';
export { DynamicSectionScreen } from '../src/screens/inspection/DynamicSectionScreen';
export { InspectionSectionsScreen } from '../src/screens/inspection/InspectionSectionsScreen';
export { PhotoAnnotator } from '../src/components/inspection/PhotoAnnotator';
export { meetsAllRequireWhen, meetsAllRequiredFields } from '../src/utils/flattenSectionToDraft';
export { missingAnswers, missingList, missingText } from '../src/utils/missingAnswers';
export { getPhotoNumber } from '../src/services/photoNumbers';
export { listDrafts, loadDraft } from '../src/services/drafts';
export { PostDilapSectionScreen } from '../src/screens/inspection/PostDilapSectionScreen';
