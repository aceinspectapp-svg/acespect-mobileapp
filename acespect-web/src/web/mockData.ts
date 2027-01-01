export type Role = "inspector" | "reviewer" | "admin" | "client-services";
export type InspectionStatus = "draft" | "submitted" | "in-review" | "approved" | "rejected";
export type SectionReviewStatus = "pending" | "approved" | "revision-requested";

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  avatar: string;
  phone?: string;
  region?: string;
  /** Inspector's license/registration number (e.g. DBU license) -- shown alongside their name in the reviewer pane and the report cover. */
  licenseNumber?: string;
  /** Admin -> Users only: where the account stands, and details only an administrator is sent. */
  status?: "invited" | "active" | "deactivated";
  lastSignInAt?: string | null;
  twoStep?: boolean;
  /** Also holds a role in a QC client, so it is managed on the QC People page. */
  qcManaged?: boolean;
  /** May use Houspect on the phone. Without it the phone goes straight to QC ("QC only"). Everyone but an inspector always has it. */
  houspectAccess?: boolean;
  invitationExpired?: boolean;
  deactivatedAt?: string | null;
  deactivationReason?: string | null;
  createdAt?: string;
  /** The report cover's signature block, when this user is the one whose signature appears there (typically the admin/director). */
  signatureUrl?: string;
  signatureTitle?: string;
  /** Name printed under the signature -- separate from `name` (the account's
   *  own display name shown everywhere else, e.g. Team Overview) so the
   *  report can show the actual signatory's name without renaming the
   *  account. Falls back to `name` when not set. */
  signatureName?: string;
}

export interface DamageRecord {
  id: string;
  type: string;
  location: string;
  direction: string;
  widthMm: number;
  lengthMm: number;
  notes: string;
  photos: string[];
  /** Construction Stage only (not stored): the checklist row a defect was recorded against, printed when it has no location. */
  item?: string;
  /** Construction Stage only (not stored): the defect's numbered line in the report. */
  description?: string;
  /** Photo URLs from `photos` the reviewer has excluded from the generated report. */
  excludedPhotoUrls?: string[];
}

export interface FormSection {
  id: string;
  key?: string; // stable slug from backend ("driveway", …); mock uses `id` as the slug
  name: string;
  icon: string;
  status: "complete" | "partial" | "pending";
  reviewStatus: SectionReviewStatus;
  reviewComment: string;
  reportText: string;
  fields: Record<string, string | string[] | number | boolean>;
  /** Raw un-flattened answer tree captured on mobile; null for inspections submitted before this existed. */
  answers?: Record<string, unknown> | null;
  damages: DamageRecord[];
  photos: string[];
  /** Photo URLs from `photos` the reviewer has excluded from the generated report. */
  excludedPhotoUrls?: string[];
  /** How each photo prints, by photo id: { "<id>": { size: "large" } }. A photo with no entry prints at the standard size. */
  photoMeta?: Record<string, { size: "standard" | "large" }>;
  /** The reviewer's own wording of the report text, kept so it survives a re-compose (see textEdits.ts). */
  textEdits?: import("./textEdits").TextEdits;
  /** The review round in which the inspector changed or added this section after a reviewer had it; null = unchanged since (reviewRound.ts). */
  changedInRound?: number | null;
  /** What the reviewer had on it before that change: shown next to the new text, never printed. */
  previousReview?: import("./reviewRound").PreviousReview | null;
  /** Photos of this section the phone has not sent yet (its text came first); 0 or absent when the server has them all. */
  pendingPhotos?: number;
}

export interface Inspection {
  id: string;
  jobNo: string;
  address: string;
  suburb: string;
  client: string;
  inspectorId: string;
  reviewerId: string | null;
  date: string;
  submittedAt: string | null;
  type: string;
  propertyType: string;
  status: InspectionStatus;
  overallProgress: number;
  sections: FormSection[];
  notes: string;
  /**
   * The reviewer's own report headings for this inspection (item 13, components/SectionHeading.tsx), printed in place of the template's:
   * a section's own heading under its key, one of the template's part headings under "PART::<heading>".
   */
  sectionHeadings?: Record<string, string>;
  /** Link to the folder holding this job's photos (generated from the job number); null when photo storage isn't set up. */
  photoArchiveUrl?: string | null;
  /** Photos of this inspection that are deleted (item 11, backend web/deletedPhotos.service.ts): never printed, numbered, counted or shown. */
  deletedPhotoIds?: string[];
  /** Where the photos were placed in Egnyte ({batch}/{job}) and whether the office needs to look at it; null before any placement. */
  egnyte?: { status: "ok" | "needs_review" | "unassigned" | "failed"; path: string | null; message: string | null; checkedAt: string | null } | null;
  /** False for a row from the light list: `sections` then carry only name / status / review state, with no answers, photos or damages.
   *  The full inspection is fetched when one is opened (see useInspectionDetail in data.tsx). Absent or true: complete. */
  detail?: boolean;
  /** True when another reviewer holds this inspection: only its job, address, status and assignee are sent, nothing to open. */
  restricted?: boolean;
  /** The latest change to the inspection or any of its sections (ISO time). */
  updatedAt?: string;
  /** When the inspection first reached the server (ISO time). */
  createdAt?: string;
  /** Sent back to the inspector to be corrected (a draft again; the reviewer is kept): when, by whom and why. Null otherwise. */
  returned?: { at: string; byId: string | null; reason: string; revisions?: { key: string; name: string; comment: string }[] } | null;
  /** How many times it has been sent back. */
  returnCount?: number;
  /** Passed to another inspector with "Send to…": who holds it while it is a draft (null = the inspector who did it, `inspectorId`). */
  withInspectorId?: string | null;
  /** The first reviewer it was given to. */
  originalReviewerId?: string | null;
  /** Which copy of the draft this is: a draft save is based on it, and refused (STALE_COPY) if the phone saved a newer copy since. */
  saveNumber?: number;
  lastSavedAt?: string | null;
  /** When it was sent for review from the phone (null when sent from the web). */
  submittedFromPhoneAt?: string | null;
  /** Post-dilapidation made from an original report (postdilap/): its sections are `pd_<original section id>`. */
  baselineReportId?: string | null;
  /** Set for a post-dilapidation: the prior report it is compared with, as the lists name it (`id` opens it for an admin; all null when
   *  another reviewer holds the inspection). Null or absent: an inspection of its own. */
  priorReport?: { id: string | null; jobNo: string | null; dateText: string | null } | null;
  /**
   * Made by the office for its inspector ("New inspection", officeJobs.ts), until they have saved something in it; null or absent for any
   * other. `notStarted`: not opened by them yet, so an admin can still change or cancel it. `dateSet` false: `date` is only the day it was made.
   */
  officeJob?: { byId: string; notStarted: boolean; dateSet: boolean; stageId: string | null } | null;
  /** Not an inspection yet: a post-dilapidation an admin is preparing, by how far its prior report is (preparing.ts). Never from the server. */
  preparing?: PreparingState;
}

/* ─── Inspection templates (admin-defined form structure) ──────────── */
export type TemplateStatus = "draft" | "published" | "archived";
export type TemplateFieldType =
  | "text" | "textarea" | "numeric" | "date"
  | "yesno"
  | "pill-select"
  | "select-tiles"
  | "color-select"
  | "chip-multiselect"
  | "photos"
  | "repeating-group"
  | "damage-list";

export interface TemplateFieldOption {
  value: string;
  label: string;
  icon?: string;
  color?: string;
}

/** Generalizes "hasDamage === 'yes' reveals the damages list" to any field. */
export interface FieldGate {
  fieldKey: string;
  equals: string;
  /** A second condition that must hold too (kept as is by the editor). */
  also?: { fieldKey: string; equals?: string; equalsAny?: string[] };
}

export interface RepeatConfig {
  presentation: "strip" | "fixed-tabs" | "nested" | "checklist";
  fixedInstances?: { key: string; label: string }[];
  addable?: boolean;
  addButtonLabel?: string;
  minInstances?: number;
  maxInstances?: number;
  /** When set, an addable instance's card title uses that instance's answer for this itemField key instead of generic numbering. */
  titleFieldKey?: string;
}

export interface TemplateField {
  key: string;
  label: string;
  type: TemplateFieldType;
  order: number;
  required?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  maxLength?: number;
  unit?: string;
  options?: TemplateFieldOption[];
  allowOther?: boolean;
  gate?: FieldGate;
  repeat?: RepeatConfig; // present only when type is repeating-group | damage-list
  itemFields?: TemplateField[]; // recursive sub-schema for one repeating instance
  sectionLetter?: string;
  /** Answers (option values) that record a defect: on the phone they open the "Tell us about this defect" form under the row. */
  defectOn?: string[];
}

export interface Template {
  id: string;
  inspectionType: string;
  propertyType: string;
  sectionKey: string;
  name: string;
  version: number;
  status: TemplateStatus;
  fields: TemplateField[];
  createdById: string;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TemplateSummaryRow {
  sectionKey: string;
  /** The section's name, from the server's list of sections for the profile (older servers leave it out). */
  name?: string;
  publishedVersion: number | null;
  publishedAt: string | null;
  hasDraft: boolean;
  draftId: string | null;
}

export const TEMPLATE_STATUS_CONFIG: Record<TemplateStatus, { label: string; color: string; bg: string }> = {
  draft:     { label: "Draft",     color: "#64748b", bg: "#f1f5f9" },
  published: { label: "Published", color: "#16a34a", bg: "#dcfce7" },
  archived:  { label: "Archived",  color: "#94a3b8", bg: "#f8fafc" },
};

/* ─── Users ─────────────────────────────────────────────────────── */
export const USERS: User[] = [
  { id: "u1", name: "Admin User",       email: "admin@acespect.com.au",    role: "admin",     avatar: "AU", region: "VIC", signatureTitle: "Director – Houspect Victoria", signatureUrl: "/houspect-signature.png", signatureName: "Dinuke De Coonghe" },
  { id: "u2", name: "James Thompson",   email: "james@acespect.com.au",    role: "inspector", avatar: "JT", phone: "0412 345 678", region: "VIC" },
  { id: "u3", name: "Priya Nair",       email: "priya@acespect.com.au",    role: "inspector", avatar: "PN", phone: "0423 456 789", region: "VIC" },
  { id: "u4", name: "Sarah Chen",       email: "sarah@acespect.com.au",    role: "reviewer",  avatar: "SC", region: "VIC" },
  { id: "u5", name: "Michael Torres",   email: "michael@acespect.com.au",  role: "reviewer",  avatar: "MT", region: "VIC" },
  { id: "u6", name: "Emma Wilson",      email: "emma@acespect.com.au",     role: "inspector", avatar: "EW", phone: "0434 567 890", region: "NSW" },
];

/* ─── Inspections ────────────────────────────────────────────────── */
export const INSPECTIONS: Inspection[] = [
  {
    id: "INS-001",
    jobNo: "HV-24-0891",
    address: "24 Smith Street",
    suburb: "Fitzroy VIC 3065",
    client: "BuildRight Construction Pty Ltd",
    inspectorId: "u2",
    reviewerId: "u4",
    date: "2024-06-15",
    submittedAt: "2024-06-15T16:42:00",
    type: "Dilapidation",
    propertyType: "Residential House",
    status: "in-review",
    overallProgress: 100,
    notes: "Adjacent construction works — 3-storey residential development. Access to rear yard limited by stored materials.",
    sections: [
      {
        id: "job-info",
        name: "Job Information",
        icon: "📋",
        status: "complete",
        reviewStatus: "approved",
        reviewComment: "",
        reportText: "Pre-construction dilapidation survey conducted at 24 Smith Street, Fitzroy VIC 3065 on 15 June 2024. Inspection commissioned by BuildRight Construction Pty Ltd (Job No. HV-24-0891). Weather conditions were fine at the time of inspection. Inspector: James Thompson.",
        fields: {
          clientName: "BuildRight Construction Pty Ltd",
          clientAttn: "Sarah Mitchell",
          clientEmail: "accounts@buildright.com.au",
          yourReference: "BR-2024-118",
          ourReference: "HV-24-0891",
          jobNo: "HV-24-0891",
          date: "2024-06-15",
          weather: "Fine",
          inspector: "James Thompson",
          inspectorRegistration: "DBU 42135",
          address: "24 Smith Street, Fitzroy VIC 3065",
          propertyOwner: "Margaret & David Wilson",
          propertyOwnerEmail: "mdwilson@bigpond.com",
          firstPhotoNo: "1",
          lastPhotoNo: "87",
          postProject: "No",
        },
        damages: [],
        photos: [],
      },
      {
        id: "description",
        name: "Description & Overview",
        icon: "🏠",
        status: "complete",
        reviewStatus: "approved",
        reviewComment: "",
        reportText: "The subject property is a double-storey brick veneer residential dwelling estimated to be constructed circa 1985. The property has a hipped tile roof, aluminium windows, and timber fencing to the boundaries. Street frontage is approximately 8.5 metres. The block is generally flat. The property appears to be in fair to average condition overall at the time of inspection.",
        fields: {
          constructionType: "House",
          constructedYear: "circa 1985",
          streetFrontage: "8.5m",
          blockSlope: "Flat",
          wallCladding: ["Brick veneer"],
          foundations: ["Concrete slab"],
          roofDesign: "Hipped",
          roofCovering: "Tiles",
          windows: ["Aluminium"],
          overview: "Double-storey brick veneer dwelling in fair to average condition.",
        },
        damages: [],
        photos: ["https://images.unsplash.com/photo-1568605114967-8130f3a36994?w=400&q=80", "https://images.unsplash.com/photo-1570129477492-45c003edd2be?w=400&q=80"],
      },
      {
        id: "driveway",
        name: "Driveway",
        icon: "🚗",
        status: "complete",
        reviewStatus: "pending",
        reviewComment: "",
        reportText: "The driveway is constructed of exposed aggregate concrete and is in generally fair condition. One diagonal crack was observed measuring approximately 2mm wide × 450mm long, located 2.1m from the garage door. The crack is consistent with normal thermal movement and does not indicate structural concern at the time of inspection.",
        fields: {
          material: "Exposed aggregate concrete",
          condition: "Fair",
          drainage: "Adequate",
          notableCracking: "Yes",
          firstPhoto: "3",
          lastPhoto: "11",
        },
        damages: [
          {
            id: "d1",
            type: "Crack",
            location: "2.1m from garage door, centre of driveway",
            direction: "Diagonal",
            widthMm: 2,
            lengthMm: 450,
            notes: "Consistent with thermal movement. No structural concern noted.",
            photos: ["https://images.unsplash.com/photo-1564558396203-c6bfb71b73e7?w=400&q=80"],
          },
        ],
        photos: ["https://images.unsplash.com/photo-1558618666-fcd25c85cd64?w=400&q=80"],
      },
      {
        id: "paving",
        name: "Paving & Paths",
        icon: "🛤️",
        status: "complete",
        reviewStatus: "pending",
        reviewComment: "",
        reportText: "The front paving is constructed of clay pavers in satisfactory condition with typical wear. The side path is concrete in fair condition. No significant cracking or subsidence was observed to the paving at the time of inspection.",
        fields: {
          frontMaterial: "Clay pavers",
          frontCondition: "Satisfactory",
          sideMaterial: "Concrete",
          sideCondition: "Fair",
          notableCracking: "No",
          firstPhoto: "12",
          lastPhoto: "19",
        },
        damages: [],
        photos: [],
      },
      {
        id: "fences",
        name: "Fences",
        icon: "🪵",
        status: "complete",
        reviewStatus: "revision-requested",
        reviewComment: "Please clarify the height of the timber paling fence and confirm whether it is shared with the neighbouring property.",
        reportText: "The front boundary is defined by a 1.2m high painted timber paling fence in fair condition with minor weathering observed. The side boundaries are defined by 1.8m high timber paling fences. One section of the left boundary fence (approx. 1.2m long) has a leaning post that requires monitoring.",
        fields: {
          frontFenceMaterial: "Timber paling",
          frontFenceHeight: "1.2m",
          frontFenceCondition: "Fair",
          sideFenceMaterial: "Timber paling",
          sideFenceHeight: "1.8m",
          sideFenceCondition: "Fair",
          notableDamage: "Leaning post — left boundary",
          firstPhoto: "20",
          lastPhoto: "31",
        },
        damages: [
          {
            id: "d2",
            type: "Leaning",
            location: "Left boundary fence — 4m from front corner",
            direction: "Horizontal",
            widthMm: 0,
            lengthMm: 1200,
            notes: "One fence post is leaning outward. Section approximately 1.2m. Monitor post construction.",
            photos: [],
          },
        ],
        photos: [],
      },
      {
        id: "elevations",
        name: "Elevations",
        icon: "🧱",
        status: "complete",
        reviewStatus: "pending",
        reviewComment: "",
        reportText: "Front elevation: The brick veneer cladding is in generally satisfactory condition. Two hairline diagonal cracks were observed above the garage window opening — crack 1 measures 0.5mm × 120mm and crack 2 measures 0.3mm × 90mm. These are consistent with typical brick veneer shrinkage. The window frames and eaves appear in satisfactory condition.\n\nLeft side elevation: Brick veneer in fair condition. No significant cracking observed. One downpipe connection appears loose at the base.\n\nRear elevation: Access was limited by stored construction materials. The visible brickwork appears in satisfactory condition.\n\nRight side elevation: Brick veneer in satisfactory condition. Eaves linings show minor weathering.",
        fields: {
          frontCondition: "Satisfactory",
          frontObstruction: "None",
          leftCondition: "Fair",
          leftObstruction: "None",
          rearCondition: "Satisfactory",
          rearObstruction: "Stored construction materials",
          rightCondition: "Satisfactory",
          firstPhoto: "32",
          lastPhoto: "58",
        },
        damages: [
          {
            id: "d3",
            type: "Crack",
            location: "Front elevation — above garage window, left side",
            direction: "Diagonal",
            widthMm: 0.5,
            lengthMm: 120,
            notes: "Hairline diagonal crack consistent with brick veneer shrinkage.",
            photos: [],
          },
          {
            id: "d4",
            type: "Crack",
            location: "Front elevation — above garage window, right side",
            direction: "Diagonal",
            widthMm: 0.3,
            lengthMm: 90,
            notes: "Hairline diagonal crack consistent with brick veneer shrinkage.",
            photos: [],
          },
        ],
        photos: [],
      },
      {
        id: "roof",
        name: "Roof Covering & Chimneys",
        icon: "🏗️",
        status: "complete",
        reviewStatus: "pending",
        reviewComment: "",
        reportText: "The roof covering is concrete tiles in generally satisfactory condition. The roof was inspected from ground level and from an upstairs window. No cracked or missing tiles were observed. The gutters and downpipes appear to be in serviceable condition. There are no chimneys present.",
        fields: {
          upperRoofVisibility: "Observed from upstairs window",
          roofMaterial: "Concrete tiles",
          generalCondition: "Satisfactory",
          chimneyPresent: "No",
          moistureObservations: "No issues observed",
          firstPhoto: "59",
          lastPhoto: "67",
        },
        damages: [],
        photos: [],
      },
      {
        id: "internal",
        name: "Internal Areas",
        icon: "🛋️",
        status: "complete",
        reviewStatus: "pending",
        reviewComment: "",
        reportText: "The internal areas of the dwelling were inspected throughout. The entry and hallway are in satisfactory condition. The living and dining areas present with minor surface cracking to the cornice junction, consistent with normal building movement. The kitchen is in fair condition. Bedrooms 1 and 2 are in satisfactory condition. The bathroom and laundry show minor grout deterioration typical of age. No significant structural defects were observed to the internal areas at the time of inspection.",
        fields: {
          generalCondition: "Satisfactory to fair",
          renovationsPresent: "No",
          safetyAdvisories: "No",
          roomsNotAccessed: "No",
          bouncyFloors: "No",
          bindingDoors: "No",
        },
        damages: [
          {
            id: "d5",
            type: "Crack",
            location: "Living room — cornice junction, north wall",
            direction: "Horizontal",
            widthMm: 0.5,
            lengthMm: 350,
            notes: "Minor surface crack at cornice junction, consistent with normal building movement.",
            photos: [],
          },
        ],
        photos: [],
      },
      {
        id: "notes",
        name: "Notes & Post Project",
        icon: "📝",
        status: "complete",
        reviewStatus: "pending",
        reviewComment: "",
        reportText: "No post-project updates are applicable at this time. No significant safety matters were noted during the inspection. Access to the rear yard was limited by stored construction materials from the adjacent site — this area was photographed and noted as a limitation. The inspection was conducted in accordance with standard dilapidation survey methodology.",
        fields: {
          safetyMatters: "No",
          postProject: "No",
          additionalNotes: "Access to rear yard limited by stored construction materials from adjacent site.",
        },
        damages: [],
        photos: [],
      },
    ],
  },
  {
    id: "INS-002",
    jobNo: "HV-24-0902",
    address: "87 Wellington Road",
    suburb: "Collingwood VIC 3066",
    client: "Apex Developments Pty Ltd",
    inspectorId: "u3",
    reviewerId: "u4",
    date: "2024-06-18",
    submittedAt: "2024-06-18T14:30:00",
    type: "Dilapidation",
    propertyType: "Residential House",
    status: "submitted",
    overallProgress: 100,
    notes: "New 4-storey apartment development adjacent. Both pre and post inspection required.",
    sections: [
      {
        id: "job-info-2",
        name: "Job Information",
        icon: "📋",
        status: "complete",
        reviewStatus: "pending",
        reviewComment: "",
        reportText: "Pre-construction dilapidation survey conducted at 87 Wellington Road, Collingwood VIC 3066 on 18 June 2024. Inspection commissioned by Apex Developments Pty Ltd (Job No. HV-24-0902). Weather: Fine. Inspector: Priya Nair.",
        fields: {
          clientName: "Apex Developments Pty Ltd",
          jobNo: "HV-24-0902",
          date: "2024-06-18",
          weather: "Fine",
          inspector: "Priya Nair",
          address: "87 Wellington Road, Collingwood VIC 3066",
          firstPhotoNo: "1",
          lastPhotoNo: "62",
        },
        damages: [],
        photos: [],
      },
      {
        id: "description-2",
        name: "Description & Overview",
        icon: "🏠",
        status: "complete",
        reviewStatus: "pending",
        reviewComment: "",
        reportText: "The subject property is a single-storey brick veneer dwelling estimated circa 1972. Hipped tile roof, timber windows, colorbond fencing. Street frontage approximately 9.0 metres. Block is flat.",
        fields: {
          constructionType: "House",
          constructedYear: "circa 1972",
          streetFrontage: "9.0m",
          blockSlope: "Flat",
          wallCladding: ["Brick veneer"],
          foundations: ["Timber stumps"],
          roofDesign: "Hipped",
          roofCovering: "Tiles",
          windows: ["Timber"],
        },
        damages: [],
        photos: ["https://images.unsplash.com/photo-1570129477492-45c003edd2be?w=400&q=80"],
      },
      {
        id: "driveway-2",
        name: "Driveway",
        icon: "🚗",
        status: "complete",
        reviewStatus: "pending",
        reviewComment: "",
        reportText: "The driveway is constructed of concrete in generally satisfactory condition. A longitudinal crack was observed measuring 3mm wide × 600mm long near the street kerb. Consistent with normal ground movement.",
        fields: {
          material: "Concrete",
          condition: "Satisfactory",
          drainage: "Adequate",
          notableCracking: "Yes",
          firstPhoto: "4",
          lastPhoto: "12",
        },
        damages: [
          {
            id: "d-w2-1",
            type: "Crack",
            location: "Near street kerb, left side",
            direction: "Longitudinal",
            widthMm: 3,
            lengthMm: 600,
            notes: "Normal ground movement crack.",
            photos: [],
          },
        ],
        photos: [],
      },
      {
        id: "fences-2",
        name: "Fences",
        icon: "🪵",
        status: "complete",
        reviewStatus: "revision-requested",
        reviewComment: "Please confirm the material of the rear boundary fence and whether it is within the property boundary.",
        reportText: "The front boundary is defined by a 1.0m high colorbond fence in satisfactory condition. Side boundaries are 1.8m colorbond in fair condition. No significant damage or movement observed.",
        fields: {
          frontFenceMaterial: "Colorbond",
          frontFenceHeight: "1.0m",
          frontFenceCondition: "Satisfactory",
          sideFenceMaterial: "Colorbond",
          sideFenceHeight: "1.8m",
          sideFenceCondition: "Fair",
        },
        damages: [],
        photos: [],
      },
    ],
  },
  {
    id: "INS-003",
    jobNo: "HV-24-0915",
    address: "12 Chapel Lane",
    suburb: "Richmond VIC 3121",
    client: "Richmond Council",
    inspectorId: "u2",
    reviewerId: null,
    date: "2024-06-20",
    submittedAt: null,
    type: "Dilapidation",
    propertyType: "Residential House",
    status: "draft",
    overallProgress: 65,
    notes: "",
    sections: [],
  },
  {
    id: "INS-004",
    jobNo: "HV-24-0876",
    address: "55 Collins Street",
    suburb: "Melbourne VIC 3000",
    client: "Metro Rail Authority",
    inspectorId: "u6",
    reviewerId: "u5",
    date: "2024-06-10",
    submittedAt: "2024-06-10T17:00:00",
    type: "Dilapidation",
    propertyType: "Commercial Properties",
    status: "approved",
    overallProgress: 100,
    notes: "",
    sections: [],
  },
  {
    id: "INS-005",
    jobNo: "HV-24-0923",
    address: "3 Park Avenue",
    suburb: "Hawthorn VIC 3122",
    client: "GreenBuild Pty Ltd",
    inspectorId: "u3",
    reviewerId: "u5",
    date: "2024-06-22",
    submittedAt: "2024-06-22T15:15:00",
    type: "Pre-Purchase",
    propertyType: "Residential House",
    status: "in-review",
    overallProgress: 100,
    notes: "",
    sections: [],
  },
];

/* ─── Helpers ────────────────────────────────────────────────────── */
export function getUser(id: string): User | undefined {
  return USERS.find(u => u.id === id);
}

/** The signatory on every report cover -- the same person regardless of which inspector did the fieldwork, matching the reference report template. */
export function getReportSigner(): User | undefined {
  return USERS.find((u) => u.role === "admin");
}

export function getInspectionsByInspector(inspectorId: string): Inspection[] {
  return INSPECTIONS.filter(i => i.inspectorId === inspectorId);
}

export function getInspectionsForReviewer(reviewerId: string): Inspection[] {
  return INSPECTIONS.filter(i => i.reviewerId === reviewerId && i.status !== "draft");
}

export function getInspectionById(id: string): Inspection | undefined {
  return INSPECTIONS.find(i => i.id === id);
}

export const STATUS_CONFIG: Record<InspectionStatus, { label: string; color: string; bg: string }> = {
  draft:      { label: "Draft",      color: "#64748b", bg: "#f1f5f9" },
  submitted:  { label: "Submitted",  color: "#d97706", bg: "#fef3c7" },
  "in-review":{ label: "In Review",  color: "#2563eb", bg: "#eff6ff" },
  approved:   { label: "Approved",   color: "#16a34a", bg: "#dcfce7" },
  rejected:   { label: "Rejected",   color: "#dc2626", bg: "#fee2e2" },
};

/** A draft its reviewer sent back to the inspector to be corrected. */
export const RETURNED_STATUS = { label: "Returned to inspector", color: "#9a3412", bg: "#ffedd5" } as const;

/** True while a returned inspection is with its inspector (back to draft, waiting to be sent for review again). */
export const isReturned = (i: Pick<Inspection, "status" | "returned">): boolean => i.status === "draft" && !!i.returned;

/**
 * When its inspector sent this draft in from the phone, or null. The phone's Submit uploads the inspection but does not send it for review:
 * the inspector does that on the website, and until then it is still a draft (or "Returned to inspector"). One returned since counts again
 * only when it is sent again.
 */
export function sentFromPhoneAt(i: Pick<Inspection, "status" | "returned" | "submittedFromPhoneAt">): string | null {
  const at = i.submittedFromPhoneAt;
  if (i.status !== "draft" || !at) return null;
  return i.returned && Date.parse(i.returned.at) >= Date.parse(at) ? null : at;
}

/** What an inspection's status is made of, for the badges, lists and counts. */
export type StatusParts = Pick<Inspection, "status" | "returned" | "preparing">;

/** A post-dilapidation being prepared: its prior report is being read, could not be read, waits to be checked, or was checked but not sent. */
export type PreparingState = "processing" | "failed" | "draft" | "checked";
export const PREPARING_STATUS: Record<PreparingState, { label: string; color: string; bg: string }> = {
  processing: { label: "Reading the report", color: "#2563eb", bg: "#eff6ff" },
  failed: { label: "Could not read", color: "#b91c1c", bg: "#fef2f2" },
  draft: { label: "Check the report", color: "#b45309", bg: "#fffbeb" },
  checked: { label: "Checked, not sent", color: "#15803d", bg: "#f0fdf4" },
};

/**
 * The status badge for an inspection: "Returned to inspector" for a returned draft, otherwise its status. For one still being prepared: how far its prior report is.
 */
export function statusConfigOf(i: StatusParts): { label: string; color: string; bg: string } {
  if (i.preparing) return PREPARING_STATUS[i.preparing];
  return isReturned(i) ? RETURNED_STATUS : STATUS_CONFIG[i.status];
}

export const REVIEW_STATUS_CONFIG: Record<SectionReviewStatus, { label: string; color: string; bg: string }> = {
  pending:             { label: "Pending",          color: "#64748b", bg: "#f1f5f9" },
  approved:            { label: "Approved",         color: "#16a34a", bg: "#dcfce7" },
  "revision-requested":{ label: "Needs Revision",   color: "#d97706", bg: "#fef3c7" },
};
