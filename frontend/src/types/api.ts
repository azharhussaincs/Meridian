export type RiskCategory = "low" | "moderate" | "high";
export type Permission =
  | "patients:read"
  | "patients:read_all"
  | "patients:write"
  | "records:upload"
  | "assessments:run"
  | "assessments:review"
  | "ai:use"
  | "analytics:read"
  | "models:read"
  | "models:train"
  | "users:manage"
  | "audit:read";
export type RoleName = "admin" | "clinician" | "nurse" | "analyst";

export interface User {
  id: string;
  email: string;
  username: string | null;
  full_name: string;
  title: string | null;
  role: RoleName;
  permissions: Permission[];
}
export interface UserRow extends Omit<User, "permissions"> {
  is_active: boolean;
  created_at: string;
  last_sign_in_at: string | null;
}
export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  size: number;
}
export interface Clinician {
  id: string;
  full_name: string;
  title: string | null;
}
export type AdmissionStatus = "inpatient" | "outpatient" | "discharged";
export type ReviewPriority = "routine" | "soon" | "urgent";
export type ReviewStatus = "pending" | "agreed" | "disagreed" | "needs_information";

export interface PatientRow {
  assessment_open_encounter: boolean;
  id: string;
  mrn: string;
  full_name: string;
  given_name: string;
  family_name: string;
  birth_date: string;
  age: number;
  sex: "female" | "male";
  admission_status: AdmissionStatus;
  primary_diagnosis: string | null;
  assigned_clinician: Clinician | null;
  is_synthetic: boolean;
  risk_category: RiskCategory | null;
  risk_probability: number | null;
  review_priority: ReviewPriority | null;
  review_status: ReviewStatus | null;
  last_assessment_id: string | null;
  last_assessment_at: string | null;
}
export interface Reading {
  id: string;
  code: string;
  label: string;
  value: number;
  unit: string;
  ref_low: number | null;
  ref_high: number | null;
  observed_at: string;
  source_document_id: string | null;
}
export interface PatientDetail extends PatientRow {
  scenario: string | null;
  encounters: {
    id: string;
    kind: string;
    ward: string | null;
    reason: string;
    admitted_at: string;
    discharged_at: string | null;
    icu_transfer_at: string | null;
    disposition: string | null;
  }[];
  diagnoses: {
    id: string;
    code: string | null;
    name: string;
    status: string;
    recorded_on: string;
    source_document_id: string | null;
  }[];
  medications: {
    id: string;
    name: string;
    dose: string | null;
    route: string | null;
    frequency: string | null;
    started_on: string | null;
    stopped_on: string | null;
    source_document_id: string | null;
  }[];
  allergies: {
    id: string;
    substance: string;
    reaction: string | null;
    severity: string | null;
    recorded_on: string;
    source_document_id: string | null;
  }[];
  vitals: Reading[];
  labs: Reading[];
}
export interface ClinicalDocument {
  id: string;
  patient_id: string;
  title: string;
  kind: string;
  document_date: string | null;
  filename: string | null;
  content_type: string;
  status: "processing" | "pending" | "ready" | "failed";
  error: string | null;
  injection_flags: number;
  created_at: string;
}
export interface Entity {
  id: string;
  kind: "diagnosis" | "symptom" | "medication" | "allergy" | "procedure" | "lab" | "vital" | "date";
  text: string;
  normalized: string | null;
  code: string | null;
  code_system: string | null;
  value: number | null;
  unit: string | null;
  qualifier: string | null;
  negated: boolean;
  start_char: number;
  end_char: number;
  section: string | null;
  method: "rules" | "llm";
  review_status: "pending" | "accepted" | "rejected";
  promoted: boolean;
}
export interface DocumentDetail extends ClinicalDocument {
  text: string | null;
  entities: Entity[];
}
export interface Evidence {
  label: string;
  source_type: string;
  source_ids: string[];
  document_id: string | null;
  start_char: number | null;
  end_char: number | null;
  title: string;
  excerpt: string;
  recorded_at: string | null;
}
export interface Statement {
  text: string;
  evidence_ids: string[];
}
export interface GenerationInfo {
  provider: string;
  model: string;
  mode: "generative" | "extractive";
  notice: string | null;
  withheld_statements: number;
}
export interface SummaryOutput {
  overview: Statement[];
  identified_risk_factors: Statement[];
  supporting_evidence: Evidence[];
  missing_information: string[];
  uncertainty_notes: string[];
  generation: GenerationInfo;
}
export interface AnswerOutput {
  question: string;
  established: boolean;
  statements: Statement[];
  supporting_evidence: Evidence[];
  missing_information: string[];
  generation: GenerationInfo;
}
export interface LlmResult<T> {
  config?: {
    chunks?: number;
    retrieval_ms?: number;
    first_token_ms?: number;
    elapsed_ms?: number;
    load_ms?: number;
    prediction?: { id: string; index_time: string; category: RiskCategory; probability: number };
  };
  id: string;
  status: "queued" | "running" | "ready" | "failed";
  provider: string | null;
  model: string | null;
  output: T | null;
  error: string | null;
  created_at: string;
}
export interface Contribution {
  feature: string;
  label: string;
  value: number | null;
  unit: string | null;
  contribution: number;
  observed: boolean;
}
export interface Thresholds {
  moderate: number;
  high: number;
  rationale: string;
}
export interface AssessmentRow {
  encounter_id: string | null;
  open_encounter: boolean;
  id: string;
  patient_id: string;
  index_time: string;
  created_at: string;
  origin: string;
  probability: number;
  category: RiskCategory;
  interval_low: number;
  interval_high: number;
  data_completeness: number;
  news2_total: number | null;
  review_priority: ReviewPriority;
  review_status: ReviewStatus;
  model_version: string;
  created_by: string | null;
}
export interface Assessment extends AssessmentRow {
  patient_name: string;
  mrn: string;
  news2: { total: number; band: string; components: Record<string, number> } | null;
  priority_reasons: string[];
  missing_information: string[];
  uncertainty_notes: string[];
  contributions: Contribution[];
  contribution_unit: string;
  base_value: number;
  model: { id: string; version: string; algorithm: string; outcome: string; thresholds: Thresholds };
  evidence: Evidence[];
  summary: LlmResult<SummaryOutput> | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
}
export interface RiskDistribution {
  low: number;
  moderate: number;
  high: number;
  unassessed: number;
  total: number;
}
export interface TrendPoint {
  date: string;
  assessed: number;
  mean_probability: number;
  low: number;
  moderate: number;
  high: number;
}
export interface AssessmentBrief {
  created_at: string;
  open_encounter: boolean;
  ward: string | null;
  assessment_id: string;
  patient_id: string;
  mrn: string;
  patient_name: string;
  primary_diagnosis: string | null;
  probability: number;
  category: RiskCategory;
  review_priority: ReviewPriority;
  review_status: ReviewStatus;
  index_time: string;
  reasons: string[];
  /** The recorded values that raised the estimate most. */
  factors: { label: string; value: number | null; unit: string | null }[];
}
export interface Alert {
  index_time: string | null;
  open_encounter: boolean;
  id: string;
  patient_id: string;
  patient_name: string;
  mrn: string;
  assessment_id: string | null;
  severity: string;
  title: string;
  message: string;
  created_at: string;
  category: RiskCategory | null;
  probability: number | null;
  review_status: ReviewStatus | null;
}
export interface Dashboard {
  active_assessed: number;
  generated_at: string;
  latest_assessment_at: string | null;
  model: { version: string; algorithm: string; trained_at: string } | null;
  total_patients: number;
  inpatients: number;
  needs_review: number;
  assessments: { completed: number; reviewed: number };
  risk_distribution: RiskDistribution;
  risk_trend: TrendPoint[];
  recent_assessments: AssessmentBrief[];
  review_queue: AssessmentBrief[];
  alerts: Alert[];
  activity: { at: string; actor: string | null; text: string; patient_id: string; patient_name: string }[];
}
export interface NamedCount {
  name: string;
  count: number;
}
export interface RiskGroup extends NamedCount {
  mean_probability: number;
  low: number;
  moderate: number;
  high: number;
}
export interface Population {
  age_bands: NamedCount[];
  sex: NamedCount[];
  admission_status: NamedCount[];
  by_diagnosis: RiskGroup[];
  by_age: RiskGroup[];
  reviews: { category: RiskCategory; status: ReviewStatus; count: number }[];
}
export interface ThresholdMetrics {
  threshold: number;
  accuracy: number;
  precision: number;
  recall: number;
  specificity: number | null;
  f1: number;
  flagged_fraction: number;
  confusion_matrix: { tn: number; fp: number; fn: number; tp: number };
}
export interface ModelMetrics {
  id: string;
  version: string;
  algorithm: string;
  outcome: string;
  is_active: boolean;
  created_at: string;
  thresholds: Thresholds;
  training_data: {
    source: string;
    seed: number;
    split_method: string;
    checks?: { rows: number; patients: number; duplicate_rows: number; missing_fraction: Record<string, number> };
    splits: Record<"train" | "validation" | "test", { encounters: number; patients: number; events: number }>;
  };
  metrics: {
    n_encounters: number;
    n_patients: number;
    n_events: number;
    prevalence: number;
    roc_auc: number;
    pr_auc: number;
    ci95: { roc_auc: [number, number]; pr_auc: [number, number] };
    at_moderate_threshold: ThresholdMetrics;
    at_high_threshold: ThresholdMetrics;
    calibration: {
      brier: number;
      brier_of_constant_prediction: number;
      expected_calibration_error: number;
      slope: number;
      intercept: number;
      curve: { predicted: number; observed: number; n: number }[];
    };
    roc_curve: { x: number; y: number }[];
    pr_curve: { x: number; y: number }[];
    subgroups: {
      group: string;
      name: string;
      n: number;
      events: number;
      reliable: boolean;
      roc_auc: number | null;
      recall: number | null;
      precision: number | null;
      mean_predicted: number;
      observed_rate: number;
    }[];
    model_comparison: { algorithm: string; cv_pr_auc: number; cv_standard_error: number; validation_roc_auc: number }[];
    news2_reference: { n: number; news2_roc_auc: number; news2_pr_auc: number; model_roc_auc: number; model_pr_auc: number };
    global_importance: { feature: string; mean_abs_shap: number }[];
  };
}
export interface NewUser {
  email: string;
  username: string | null;
  full_name: string;
  title: string | null;
  role: RoleName;
  password: string;
}
export interface ModelRow {
  id: string;
  version: string;
  algorithm: string;
  is_active: boolean;
  created_at: string;
  roc_auc: number;
  pr_auc: number;
}
export interface TrainingJob {
  id: string;
  status: "queued" | "running" | "succeeded" | "failed";
  n_patients: number;
  error: string | null;
  created_at: string;
  finished_at: string | null;
}
export interface AuditRow {
  id: string;
  created_at: string;
  actor: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  outcome: string;
  request_id: string | null;
  patient_mrn: string | null;
  detail: Record<string, unknown>;
}
export interface AssessmentEvent {
  at: string;
  action: string;
  actor: string | null;
  decision: ReviewStatus | null;
}
export interface SystemStatus {
  checked_at: string;
  environment: string;
  demo_admin_password_in_use: boolean;
  services: { name: string; ok: boolean; note: string }[];
  records: Record<"patients" | "documents" | "assessments" | "ai_texts" | "audit_events" | "users" | "active_sessions", number>;
  security: { access_token_minutes: number; refresh_token_days: number; cookie_secure: boolean; login_attempts_per_minute: number; email_configured: boolean };
  ai: { setting: string; external_allowed: boolean; embedding_model: string; requests_per_minute: number };
  uploads: { max_mb: number; types: string[] };
}
export interface AiStatus {
  generative: boolean;
  provider: string;
  model: string;
  external: boolean;
  notice: string | null;
}
