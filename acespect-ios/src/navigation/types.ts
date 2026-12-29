import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { InspectionDraftSelection } from '../types/inspection';
import { JobSetupData } from '../types/jobSetup';

/** Screens available before authentication. */
export type AuthStackParamList = {
  Login: undefined;
  SignUp: undefined;
  /** Activate an account an administrator created (a client, builder, trade or inspector invited to QC). */
  AcceptInvitation: { token?: string } | undefined;
  /** Ask for a password reset link. `email`: what was typed on the Login screen, if anything. */
  ForgotPassword: { email?: string } | undefined;
};

/** Screens available once authenticated. */
export type AppStackParamList = {
  // Purpose gate — first screen after login. Chooses which flow to enter;
  // does not itself belong to either one.
  SelectPurpose: undefined;
  SelectInspectionType: undefined;
  // Sync/storage preferences — Wi-Fi-only upload toggle, local storage usage.
  Settings: undefined;
  // Admin-published template versions this inspector hasn't accepted yet —
  // accepting one only affects inspections started after that point.
  TemplateUpdates: undefined;
  // Post-Dilapidation jobs admin has pushed to the signed-in inspector.
  AssignedJobs: undefined;
  // Inspections the reviewer sent back to this inspector to be corrected.
  ReturnedInspections: undefined;
  // Inspection Setup · Step 1 of 2 — receives the wizard's selection.
  // `fromHub`: opened from the Inspection Sections hub to review/edit an
  // already-started inspection, rather than as the first screen of a brand
  // new one -- changes what "Next" does (return to the hub vs. continue the
  // linear setup into Step 2).
  JobInformation: { selection: InspectionDraftSelection; fromHub?: boolean };
  // Inspection Setup · Step 2 of 2 — receives the completed job setup.
  InspectionSetupStep2: { data: JobSetupData };
  // Inspection Sections hub — landing screen after setup. `completedId` is set
  // when a finished section navigates back to update progress.
  InspectionSections: { data: JobSetupData; completedId?: string };
  // Individual section screens.
  // One shared screen for every section of a Construction Stage inspection; the key picks the template.
  StageSection: { sectionKey: string; sectionName: string; icon: string; order: number };
  /** One section of a post-dilapidation job's original report (services/postDilap.ts). */
  PostDilapSection: { baselineSectionId: string; title: string; order: number };
  DrivewaySection: undefined;
  PavingPaths: undefined;
  Fences: undefined;
  RetainingWalls: undefined;
  GarageCarport: undefined;
  Elevations: undefined;
  RoofChimneys: undefined;
  PoolSpa: undefined;
  InternalAreas: undefined;
  NotesPostProject: undefined;
  // "Add extra structure / room" — inspector names a one-off section not
  // covered by the fixed list (a pergola, granny flat, spare room, etc).
  AddCustomSection: undefined;
  // Every photo of the open inspection, by section: full screen, zoom, delete (item 12).
  PhotoGallery: undefined;
  // Renders the shared generic template for one inspector-added custom
  // section. `sectionKey` is that instance's own unique draft key;
  // `sectionName` is what the inspector typed for it.
  CustomSection: { sectionKey: string; sectionName: string };
  // Final overview — receives the live completion map + job setup data.
  ReportSummary: { completed: Record<string, boolean>; data: JobSetupData };

  // ─── QC flow — separate from the Houspect screens above, entered via
  // SelectPurpose. See src/screens/qc/*. Client/project/property config and
  // defect creation/assignment are admin-only now (acespect-web's QC
  // section) — mobile is "my assigned defects/tasks", scoped one property at
  // a time: QcHome lists the properties you have assigned work in, each
  // opening QcPropertyHome's module grid (Defects + Tasks live; Drawings/
  // Inspections/Daily Reports are placeholders), which branch into the
  // Defects list (view/edit a defect's own details) and the Tasks list
  // (site-visit activity log, comments + photos, free status dropdown).
  QcHome: undefined;
  QcPropertyHome: { propertyId: string };
  QcDefectsList: { propertyId: string };
  QcTasksList: { propertyId: string };
  QcTaskDetail: { taskId: string };
  QcDefectDetail: { defectId: string };
  QcInspections: undefined;
  QcInspection: { inspectionId: string };
  QcInspectionComplete: { inspectionId: string };
  QcNotifications: undefined;
  // The defects feed (every defect your role can see), raising a defect, the account screen,
  // project documents and unplanned inspections.
  QcMyDefects: { status?: string } | undefined;
  QcNewDefect: { projectId?: string } | undefined;
  QcAccount: undefined;
  QcProjects: undefined;
  QcProjectDocs: { projectId: string; name: string };
  QcNewInspection: undefined;
};

export type AuthScreenProps<T extends keyof AuthStackParamList> =
  NativeStackScreenProps<AuthStackParamList, T>;

export type AppScreenProps<T extends keyof AppStackParamList> =
  NativeStackScreenProps<AppStackParamList, T>;
