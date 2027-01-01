"""Small curated vocabulary for the extraction rules. It is deliberately limited: a term that is not here is not
extracted, and nothing is inferred from its absence."""

DIAGNOSES: dict[str, tuple[str, str]] = {
    "hypertension": ("Essential hypertension", "I10"),
    "type 2 diabetes mellitus": ("Type 2 diabetes mellitus", "E11.9"),
    "type 2 diabetes": ("Type 2 diabetes mellitus", "E11.9"),
    "t2dm": ("Type 2 diabetes mellitus", "E11.9"),
    "chronic obstructive pulmonary disease": ("Chronic obstructive pulmonary disease", "J44.9"),
    "copd": ("Chronic obstructive pulmonary disease", "J44.9"),
    "acute decompensated heart failure": ("Heart failure", "I50.9"),
    "congestive heart failure": ("Heart failure", "I50.9"),
    "heart failure": ("Heart failure", "I50.9"),
    "chronic kidney disease, stage 3": ("Chronic kidney disease, stage 3", "N18.3"),
    "chronic kidney disease": ("Chronic kidney disease", "N18.9"),
    "ckd": ("Chronic kidney disease", "N18.9"),
    "atrial fibrillation": ("Atrial fibrillation", "I48.91"),
    "coronary artery disease": ("Coronary artery disease", "I25.10"),
    "malignant neoplasm of colon": ("Malignant neoplasm of colon", "C18.9"),
    "colon cancer": ("Malignant neoplasm of colon", "C18.9"),
    "asthma": ("Asthma", "J45.909"),
    "hyperlipidaemia": ("Hyperlipidaemia", "E78.5"),
    "hyperlipidemia": ("Hyperlipidaemia", "E78.5"),
    "depressive disorder": ("Depressive disorder", "F32.9"),
    "hypothyroidism": ("Hypothyroidism", "E03.9"),
    "community-acquired pneumonia": ("Pneumonia, unspecified organism", "J18.9"),
    "pneumonia": ("Pneumonia, unspecified organism", "J18.9"),
    "sepsis": ("Sepsis, unspecified organism", "A41.9"),
    "acute kidney injury": ("Acute kidney injury", "N17.9"),
    "gastrointestinal haemorrhage": ("Gastrointestinal haemorrhage", "K92.2"),
    "gastrointestinal bleed": ("Gastrointestinal haemorrhage", "K92.2"),
    "cellulitis": ("Cellulitis", "L03.90"),
    "osteoarthritis of knee": ("Osteoarthritis of knee", "M17.9"),
    "pulmonary embolism": ("Pulmonary embolism", "I26.99"),
    "deep vein thrombosis": ("Deep vein thrombosis", "I82.409"),
    "stroke": ("Cerebral infarction", "I63.9"),
}
SYMPTOMS = [
    "productive cough", "cough", "fever", "dyspnoea", "dyspnea", "shortness of breath", "breathlessness", "confusion",
    "rigors", "orthopnoea", "peripheral oedema", "ankle swelling", "wheeze", "increased sputum", "nausea", "vomiting",
    "fatigue", "reduced urine output", "melaena", "dizziness", "leg pain", "erythema", "knee pain", "chest pain",
    "abdominal pain", "headache", "palpitations", "syncope", "diarrhoea",
]  # fmt: skip
MEDICATIONS = [
    "amoxicillin", "clarithromycin", "piperacillin-tazobactam", "flucloxacillin", "furosemide", "bisoprolol",
    "ramipril", "amlodipine", "metformin", "gliclazide", "insulin glargine", "salbutamol", "tiotropium",
    "prednisolone", "beclometasone", "apixaban", "warfarin", "aspirin", "atorvastatin", "sertraline", "levothyroxine",
    "sodium chloride 0.9%", "pantoprazole", "omeprazole", "enoxaparin", "paracetamol", "ibuprofen", "naproxen",
    "morphine", "vancomycin", "doxycycline", "penicillin", "co-amoxiclav", "ceftriaxone",
]  # fmt: skip
ALLERGENS = [
    "penicillin", "amoxicillin", "sulfonamides", "trimethoprim", "codeine", "latex", "ibuprofen", "nsaids", "aspirin",
    "iodinated contrast", "peanuts", "shellfish", "clarithromycin",
]  # fmt: skip
PROCEDURES = [
    "chest x-ray", "chest radiograph", "echocardiogram", "ct pulmonary angiogram", "ct abdomen", "ct head",
    "renal ultrasound", "upper gi endoscopy", "gastroscopy", "colonoscopy", "blood cultures", "blood transfusion",
    "total knee arthroplasty", "arterial blood gas", "electrocardiogram", "ecg", "urinary catheterisation",
    "sputum culture", "spirometry",
]  # fmt: skip
# Units are matched case-insensitively. A value whose unit differs from the stored unit is not converted.
MEASURES: dict[str, tuple[str, list[str], str]] = {
    "heart_rate": ("vital", ["heart rate", "pulse", "hr"], r"bpm|/min|beats/min"),
    "respiratory_rate": ("vital", ["respiratory rate", "resp rate", "rr"], r"/min|breaths/min"),
    "spo2": ("vital", ["oxygen saturation", "spo2", "sats"], r"%"),
    "temperature": ("vital", ["temperature", "temp"], r"°C|degC|C\b"),
    "lactate": ("lab", ["lactate"], r"mmol/L"),
    "creatinine": ("lab", ["creatinine"], r"[µμu]mol/L"),
    "urea": ("lab", ["urea"], r"mmol/L"),
    "wbc": ("lab", ["white cell count", "white blood cell count", "wbc", "wcc"], r"(?:x ?)?10\^9/L"),
    "crp": ("lab", ["c-reactive protein", "crp"], r"mg/L"),
    "sodium": ("lab", ["sodium"], r"mmol/L"),
    "potassium": ("lab", ["potassium"], r"mmol/L"),
    "haemoglobin": ("lab", ["haemoglobin", "hemoglobin", "hb"], r"g/L"),
    "platelets": ("lab", ["platelets", "platelet count"], r"(?:x ?)?10\^9/L"),
    "glucose": ("lab", ["glucose"], r"mmol/L"),
    "albumin": ("lab", ["albumin"], r"g/L"),
}
# Drug-class cross-checks used only to flag a discrepancy for a clinician, never to block or prescribe.
ALLERGY_CLASSES: dict[str, set[str]] = {
    "penicillin": {"amoxicillin", "flucloxacillin", "piperacillin-tazobactam", "co-amoxiclav", "penicillin"},
    "ibuprofen": {"ibuprofen", "naproxen", "aspirin"},
    "nsaids": {"ibuprofen", "naproxen", "aspirin"},
    "clarithromycin": {"clarithromycin"},
}
