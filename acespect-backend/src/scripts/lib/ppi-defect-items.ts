// The Pre-Purchase defect-record questions (Location, Element, Defect Type and its kinds, crack size, notes, photos), as every
// Pre-Purchase defect list asks them. Copied from Commercial Fences (pp_fences_damages) so a new list asks exactly the same.
import type { Field } from './align-helpers';

export const PPI_DEFECT_ITEMS: Field[] = [
  {
    "key": "location",
    "type": "text",
    "label": "Location",
    "order": 0,
    "required": true
  },
  {
    "key": "element",
    "type": "text",
    "label": "Element (which part of the location, e.g. walls, kerb, slab)",
    "order": 1,
    "required": true
  },
  {
    "key": "damageType",
    "type": "pill-select",
    "label": "Defect Type",
    "order": 2,
    "options": [
      {
        "label": "Cracking",
        "value": "cracking"
      },
      {
        "label": "Surface Damage",
        "value": "surface_damage"
      },
      {
        "label": "Material Deterioration",
        "value": "material_deterioration"
      },
      {
        "label": "Movement / Displacement",
        "value": "movement_displacement"
      },
      {
        "label": "Moisture-Related Evidence",
        "value": "moisture_evidence"
      },
      {
        "label": "Operational Defects",
        "value": "operational_defects"
      },
      {
        "label": "Previous Repairs",
        "value": "previous_repairs"
      },
      {
        "label": "Safety Issues",
        "value": "safety_issues"
      }
    ],
    "required": true,
    "allowOther": true
  },
  {
    "key": "sub_cracking",
    "gate": {
      "equals": "cracking",
      "fieldKey": "damageType"
    },
    "type": "pill-select",
    "label": "Cracking severity",
    "order": 3,
    "options": [
      {
        "label": "Hairline (≤0.1mm — Damage Category 0)",
        "value": "hairline"
      },
      {
        "label": "Fine (≤1.0mm — Damage Category 1)",
        "value": "fine"
      },
      {
        "label": "Moderate (≤5.0mm — Defect Category 2)",
        "value": "moderate"
      },
      {
        "label": "Major (>5.0mm and ≤15mm — Defect Category 3)",
        "value": "major"
      },
      {
        "label": "Significant (>15mm — Defect Category 4)",
        "value": "significant"
      }
    ],
    "required": true,
    "allowOther": true
  },
  {
    "key": "sub_surface",
    "gate": {
      "equals": "surface_damage",
      "fieldKey": "damageType"
    },
    "type": "pill-select",
    "label": "Surface damage type",
    "order": 4,
    "options": [
      {
        "label": "Chips",
        "value": "chips"
      },
      {
        "label": "Scratches",
        "value": "scratches"
      },
      {
        "label": "Impact damage",
        "value": "impact_damage"
      },
      {
        "label": "Abrasion",
        "value": "abrasion"
      }
    ],
    "required": true,
    "allowOther": true
  },
  {
    "key": "sub_material",
    "gate": {
      "equals": "material_deterioration",
      "fieldKey": "damageType"
    },
    "type": "pill-select",
    "label": "Deterioration type",
    "order": 5,
    "options": [
      {
        "label": "Corrosion/Rust",
        "value": "corrosion_rust"
      },
      {
        "label": "Rot",
        "value": "rot"
      },
      {
        "label": "Spalling",
        "value": "spalling"
      },
      {
        "label": "Concrete cancer",
        "value": "concrete_cancer"
      },
      {
        "label": "Decay",
        "value": "decay"
      },
      {
        "label": "Weathering",
        "value": "weathering"
      }
    ],
    "required": true,
    "allowOther": true
  },
  {
    "key": "sub_movement",
    "gate": {
      "equals": "movement_displacement",
      "fieldKey": "damageType"
    },
    "type": "pill-select",
    "label": "Movement type",
    "order": 6,
    "options": [
      {
        "label": "Leaning",
        "value": "leaning"
      },
      {
        "label": "Settlement indicators",
        "value": "settlement_indicators"
      },
      {
        "label": "Separation",
        "value": "separation"
      },
      {
        "label": "Bulging",
        "value": "bulging"
      },
      {
        "label": "Misalignment",
        "value": "misalignment"
      }
    ],
    "required": true,
    "allowOther": true
  },
  {
    "key": "sub_moisture",
    "gate": {
      "equals": "moisture_evidence",
      "fieldKey": "damageType"
    },
    "type": "pill-select",
    "label": "Moisture evidence",
    "order": 7,
    "options": [
      {
        "label": "Water staining",
        "value": "water_staining"
      },
      {
        "label": "Dampness",
        "value": "dampness"
      },
      {
        "label": "Efflorescence",
        "value": "efflorescence"
      },
      {
        "label": "Mould",
        "value": "mould"
      }
    ],
    "required": true,
    "allowOther": true
  },
  {
    "key": "sub_operational",
    "gate": {
      "equals": "operational_defects",
      "fieldKey": "damageType"
    },
    "type": "pill-select",
    "label": "Operational defect",
    "order": 8,
    "options": [
      {
        "label": "Doors tight/not closing",
        "value": "doors_tight_not_closing"
      },
      {
        "label": "Windows tight/not closing",
        "value": "windows_tight_not_closing"
      },
      {
        "label": "Gates sagging",
        "value": "gates_sagging"
      },
      {
        "label": "Garage doors out of alignment/not closing",
        "value": "garage_doors_out_of_alignment_not_closing"
      },
      {
        "label": "Other movable elements",
        "value": "other_movable_elements"
      }
    ],
    "required": true,
    "allowOther": true
  },
  {
    "key": "sub_repairs",
    "gate": {
      "equals": "previous_repairs",
      "fieldKey": "damageType"
    },
    "type": "pill-select",
    "label": "Repair type",
    "order": 9,
    "options": [
      {
        "label": "Crack patching",
        "value": "crack_patching"
      },
      {
        "label": "Repainting",
        "value": "repainting"
      },
      {
        "label": "Replacement materials",
        "value": "replacement_materials"
      },
      {
        "label": "Structural repairs",
        "value": "structural_repairs"
      }
    ],
    "required": true,
    "allowOther": true
  },
  {
    "key": "sub_safety",
    "gate": {
      "equals": "safety_issues",
      "fieldKey": "damageType"
    },
    "type": "pill-select",
    "label": "Safety issue",
    "order": 10,
    "options": [
      {
        "label": "Tripping hazard",
        "value": "tripping_hazard"
      },
      {
        "label": "Leaning wall",
        "value": "leaning_wall"
      },
      {
        "label": "Unsafe pool safety barrier",
        "value": "unsafe_pool_safety_barrier"
      },
      {
        "label": "Missing balustrades/rails",
        "value": "missing_balustrades_rails"
      }
    ],
    "required": true,
    "allowOther": true
  },
  {
    "key": "crackStartLocation",
    "gate": {
      "equals": "cracking",
      "fieldKey": "damageType"
    },
    "type": "text",
    "label": "Starting from location",
    "order": 11,
    "required": true
  },
  {
    "key": "direction",
    "gate": {
      "equals": "cracking",
      "fieldKey": "damageType"
    },
    "type": "pill-select",
    "label": "Running",
    "order": 12,
    "options": [
      {
        "label": "Vertical",
        "value": "vertical"
      },
      {
        "label": "Diagonal",
        "value": "diagonal"
      },
      {
        "label": "Horizontal",
        "value": "horizontal"
      }
    ],
    "required": true,
    "allowOther": true
  },
  {
    "key": "widthMm",
    "gate": {
      "equals": "cracking",
      "fieldKey": "damageType"
    },
    "type": "numeric",
    "unit": "mm",
    "label": "Width",
    "order": 13,
    "required": true
  },
  {
    "key": "lengthMm",
    "gate": {
      "equals": "cracking",
      "fieldKey": "damageType"
    },
    "type": "numeric",
    "unit": "mm",
    "label": "Length",
    "order": 14,
    "required": true
  },
  {
    "key": "notes",
    "type": "textarea",
    "label": "Notes",
    "order": 15,
    "required": false
  },
  {
    "key": "photos",
    "type": "photos",
    "label": "Photographs",
    "order": 16,
    "required": false
  }
];
