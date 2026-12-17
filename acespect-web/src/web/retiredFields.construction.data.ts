import type { TemplateField } from "./templateFields";

/**
 * Construction Stage / House and Apartment, December 2026 (acespect-backend/src/scripts/align-construction-form-dec17-2026.ts): Description
 * no longer asks "Plans & specifications" (and its "Other plans or documents — specify"), "Client list of issues" or for the photos of the
 * property against its neighbours. Each is the question exactly as it was on the form, per stage (generated from the template snapshot
 * before the change). Read by retiredFields.ts.
 */
export const CONSTRUCTION_RETIRED: Record<string, { group: string | null; before: string; fields: TemplateField[] }[]> = {
  "construction_stage|apartment|fr_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "Where the property sits against neighbouring properties, structures and the streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "previousDefectsList",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specifications",
          "order": 12,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics",
              "value": "schematics"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited documents",
              "value": "limited_documents"
            },
            {
              "label": "Other",
              "value": "other"
            }
          ],
          "required": true
        },
        {
          "key": "plansSpecsOther",
          "gate": {
            "fieldKey": "plansSpecs",
            "equalsAny": [
              "other"
            ]
          },
          "type": "textarea",
          "label": "Other plans or documents — specify",
          "order": 13
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 15,
          "options": [
            {
              "label": "Yes",
              "value": "yes"
            },
            {
              "label": "N/A",
              "value": "n_a"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|apartment|fx_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "The site in relation to neighbouring properties and streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "previousDefectsList",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specs",
          "order": 19,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics",
              "value": "schematics"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited docs",
              "value": "limited_docs"
            }
          ],
          "required": true
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 21,
          "options": [
            {
              "label": "N/A",
              "value": "n_a"
            },
            {
              "label": "Yes attached",
              "value": "yes_attached"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|apartment|lf_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "The site in relation to neighbouring properties and streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "previousDefectsList",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specs",
          "order": 19,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics",
              "value": "schematics"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited docs",
              "value": "limited_docs"
            }
          ],
          "required": true
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 21,
          "options": [
            {
              "label": "N/A",
              "value": "n_a"
            },
            {
              "label": "Yes attached",
              "value": "yes_attached"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|apartment|lu_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "The site in relation to neighbouring properties and streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "previousDefectsList",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specs",
          "order": 19,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics",
              "value": "schematics"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited docs",
              "value": "limited_docs"
            }
          ],
          "required": true
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 21,
          "options": [
            {
              "label": "N/A",
              "value": "n_a"
            },
            {
              "label": "Yes attached",
              "value": "yes_attached"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|apartment|pci_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "The location of the property in relation to neighbouring properties / structures / streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "previousDefectsList",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specifications",
          "order": 15,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics (Off the Plan)",
              "value": "schematics_off_the_plan"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited documents",
              "value": "limited_documents"
            },
            {
              "label": "Other",
              "value": "other"
            }
          ],
          "required": true
        },
        {
          "key": "plansSpecsOther",
          "gate": {
            "fieldKey": "plansSpecs",
            "equalsAny": [
              "other"
            ]
          },
          "type": "textarea",
          "label": "Other plans or documents — specify",
          "order": 16
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 18,
          "options": [
            {
              "label": "Yes",
              "value": "yes"
            },
            {
              "label": "N/A",
              "value": "n_a"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|apartment|pp_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "Where the property sits against neighbouring properties, structures and the streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specifications",
          "order": 12,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics",
              "value": "schematics"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited documents",
              "value": "limited_documents"
            },
            {
              "label": "Other",
              "value": "other"
            }
          ],
          "required": true
        },
        {
          "key": "plansSpecsOther",
          "gate": {
            "fieldKey": "plansSpecs",
            "equalsAny": [
              "other"
            ]
          },
          "type": "textarea",
          "label": "Other plans or documents — specify",
          "order": 13
        },
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 14,
          "options": [
            {
              "label": "Yes",
              "value": "yes"
            },
            {
              "label": "N/A",
              "value": "n_a"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|apartment|sd_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "Where the property sits against neighbouring properties, structures and the streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "previousDefectsList",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specifications",
          "order": 12,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics",
              "value": "schematics"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited documents",
              "value": "limited_documents"
            },
            {
              "label": "Other",
              "value": "other"
            }
          ],
          "required": true
        },
        {
          "key": "plansSpecsOther",
          "gate": {
            "fieldKey": "plansSpecs",
            "equalsAny": [
              "other"
            ]
          },
          "type": "textarea",
          "label": "Other plans or documents — specify",
          "order": 13
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 15,
          "options": [
            {
              "label": "Yes",
              "value": "yes"
            },
            {
              "label": "N/A",
              "value": "n_a"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|apartment|sf_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "Where the property sits against neighbouring properties, structures and the streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "previousDefectsList",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specifications",
          "order": 12,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics",
              "value": "schematics"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited documents",
              "value": "limited_documents"
            },
            {
              "label": "Other",
              "value": "other"
            }
          ],
          "required": true
        },
        {
          "key": "plansSpecsOther",
          "gate": {
            "fieldKey": "plansSpecs",
            "equalsAny": [
              "other"
            ]
          },
          "type": "textarea",
          "label": "Other plans or documents — specify",
          "order": 13
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 15,
          "options": [
            {
              "label": "Yes",
              "value": "yes"
            },
            {
              "label": "N/A",
              "value": "n_a"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|residential_house|fr_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "Where the property sits against neighbouring properties, structures and the streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "previousDefectsList",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specifications",
          "order": 12,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics",
              "value": "schematics"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited documents",
              "value": "limited_documents"
            },
            {
              "label": "Other",
              "value": "other"
            }
          ],
          "required": true
        },
        {
          "key": "plansSpecsOther",
          "gate": {
            "fieldKey": "plansSpecs",
            "equalsAny": [
              "other"
            ]
          },
          "type": "textarea",
          "label": "Other plans or documents — specify",
          "order": 13
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 15,
          "options": [
            {
              "label": "Yes",
              "value": "yes"
            },
            {
              "label": "N/A",
              "value": "n_a"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|residential_house|fx_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "The site in relation to neighbouring properties and streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "previousDefectsList",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specs",
          "order": 19,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics",
              "value": "schematics"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited docs",
              "value": "limited_docs"
            }
          ],
          "required": true
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 21,
          "options": [
            {
              "label": "N/A",
              "value": "n_a"
            },
            {
              "label": "Yes attached",
              "value": "yes_attached"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|residential_house|lf_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "The site in relation to neighbouring properties and streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "previousDefectsList",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specs",
          "order": 19,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics",
              "value": "schematics"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited docs",
              "value": "limited_docs"
            }
          ],
          "required": true
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 21,
          "options": [
            {
              "label": "N/A",
              "value": "n_a"
            },
            {
              "label": "Yes attached",
              "value": "yes_attached"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|residential_house|lu_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "The site in relation to neighbouring properties and streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "previousDefectsList",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specs",
          "order": 19,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics",
              "value": "schematics"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited docs",
              "value": "limited_docs"
            }
          ],
          "required": true
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 21,
          "options": [
            {
              "label": "N/A",
              "value": "n_a"
            },
            {
              "label": "Yes attached",
              "value": "yes_attached"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|residential_house|pci_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "The location of the property in relation to neighbouring properties / structures / streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "previousDefectsList",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specifications",
          "order": 19,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics (Off the Plan)",
              "value": "schematics_off_the_plan"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited documents",
              "value": "limited_documents"
            },
            {
              "label": "Other",
              "value": "other"
            }
          ],
          "required": true
        },
        {
          "key": "plansSpecsOther",
          "gate": {
            "fieldKey": "plansSpecs",
            "equalsAny": [
              "other"
            ]
          },
          "type": "textarea",
          "label": "Other plans or documents — specify",
          "order": 20
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 22,
          "options": [
            {
              "label": "Yes",
              "value": "yes"
            },
            {
              "label": "N/A",
              "value": "n_a"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|residential_house|pp_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "Where the property sits against neighbouring properties, structures and the streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specifications",
          "order": 12,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics",
              "value": "schematics"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited documents",
              "value": "limited_documents"
            },
            {
              "label": "Other",
              "value": "other"
            }
          ],
          "required": true
        },
        {
          "key": "plansSpecsOther",
          "gate": {
            "fieldKey": "plansSpecs",
            "equalsAny": [
              "other"
            ]
          },
          "type": "textarea",
          "label": "Other plans or documents — specify",
          "order": 13
        },
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 14,
          "options": [
            {
              "label": "Yes",
              "value": "yes"
            },
            {
              "label": "N/A",
              "value": "n_a"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|residential_house|sd_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "Where the property sits against neighbouring properties, structures and the streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "previousDefectsList",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specifications",
          "order": 12,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics",
              "value": "schematics"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited documents",
              "value": "limited_documents"
            },
            {
              "label": "Other",
              "value": "other"
            }
          ],
          "required": true
        },
        {
          "key": "plansSpecsOther",
          "gate": {
            "fieldKey": "plansSpecs",
            "equalsAny": [
              "other"
            ]
          },
          "type": "textarea",
          "label": "Other plans or documents — specify",
          "order": 13
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 15,
          "options": [
            {
              "label": "Yes",
              "value": "yes"
            },
            {
              "label": "N/A",
              "value": "n_a"
            }
          ],
          "required": true
        }
      ]
    }
  ],
  "construction_stage|residential_house|sf_description": [
    {
      "group": null,
      "before": "constructedBy",
      "fields": [
        {
          "key": "neighbourPhotos",
          "type": "photos",
          "label": "Where the property sits against neighbouring properties, structures and the streetscape",
          "order": 2
        }
      ]
    },
    {
      "group": null,
      "before": "previousDefectsList",
      "fields": [
        {
          "key": "plansSpecs",
          "type": "chip-multiselect",
          "label": "Plans & specifications",
          "order": 12,
          "options": [
            {
              "label": "Full set of drawings",
              "value": "full_set_of_drawings"
            },
            {
              "label": "Working drawings",
              "value": "working_drawings"
            },
            {
              "label": "Schematics",
              "value": "schematics"
            },
            {
              "label": "List of specifications",
              "value": "list_of_specifications"
            },
            {
              "label": "Limited documents",
              "value": "limited_documents"
            },
            {
              "label": "Other",
              "value": "other"
            }
          ],
          "required": true
        },
        {
          "key": "plansSpecsOther",
          "gate": {
            "fieldKey": "plansSpecs",
            "equalsAny": [
              "other"
            ]
          },
          "type": "textarea",
          "label": "Other plans or documents — specify",
          "order": 13
        }
      ]
    },
    {
      "group": null,
      "before": "",
      "fields": [
        {
          "key": "clientIssuesList",
          "type": "pill-select",
          "label": "Client list of issues (print or refer to it and answer every item)",
          "order": 15,
          "options": [
            {
              "label": "Yes",
              "value": "yes"
            },
            {
              "label": "N/A",
              "value": "n_a"
            }
          ],
          "required": true
        }
      ]
    }
  ]
};
