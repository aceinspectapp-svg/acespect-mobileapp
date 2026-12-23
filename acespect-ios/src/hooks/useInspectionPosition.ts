import { useCallback } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { notePosition } from '../services/inspectionExit';

/** A section screen in front: where the inspector is in the inspection is saved (services/inspectionExit.ts). Same file in both apps. */
export function useInspectionPosition(sectionKey: string, sectionName: string): void {
  useFocusEffect(
    useCallback(() => {
      void notePosition({ sectionKey, sectionName });
    }, [sectionKey, sectionName]),
  );
}
