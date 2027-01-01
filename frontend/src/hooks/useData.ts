import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/services/api";
import type {
  AiStatus,
  Alert,
  Assessment,
  AssessmentEvent,
  AssessmentRow,
  ClinicalDocument,
  Clinician,
  Dashboard,
  DocumentDetail,
  LlmResult,
  ModelMetrics,
  ModelRow,
  AnswerOutput,
  Page,
  PatientDetail,
  PatientRow,
  Population,
  SystemStatus,
  TrainingJob,
  TrendPoint,
} from "@/types/api";

export const showError = (e: Error) => toast.error(e.message);

export interface PatientFilters {
  q?: string;
  category?: string;
  status?: string;
  clinician_id?: string;
  diagnosis?: string;
  sort?: string;
  order?: string;
  page?: number;
  size?: number;
}
export const usePatients = (filters: PatientFilters, enabled = true) =>
  useQuery({
    queryKey: ["patients", filters],
    queryFn: () => api.get<Page<PatientRow>>("/patients", { ...filters }),
    placeholderData: keepPreviousData,
    enabled,
  });
export const usePatient = (id?: string) =>
  useQuery({ queryKey: ["patient", id], queryFn: () => api.get<PatientDetail>(`/patients/${id}`), enabled: !!id });
export const useClinicians = (enabled = true) =>
  useQuery({
    queryKey: ["clinicians"],
    queryFn: () => api.get<Clinician[]>("/patients/clinicians"),
    staleTime: 600_000,
    enabled,
  });
export const useDiagnoses = () =>
  useQuery({ queryKey: ["diagnoses"], queryFn: () => api.get<string[]>("/patients/diagnoses"), staleTime: 300_000 });
export const useDocuments = (patientId?: string) =>
  useQuery({
    queryKey: ["documents", patientId],
    queryFn: () => api.get<ClinicalDocument[]>(`/patients/${patientId}/records`),
    enabled: !!patientId,
    refetchInterval: (q) => (q.state.data?.some((d) => d.status === "processing") ? 1500 : false),
  });
export const useDocument = (id?: string | null) =>
  useQuery({ queryKey: ["document", id], queryFn: () => api.get<DocumentDetail>(`/records/${id}`), enabled: !!id });
export const useAssessments = (patientId?: string) =>
  useQuery({
    queryKey: ["assessments", patientId],
    queryFn: () => api.get<AssessmentRow[]>(`/patients/${patientId}/assessments`),
    enabled: !!patientId,
  });
export const useAssessment = (id?: string) =>
  useQuery({ queryKey: ["assessment", id], queryFn: () => api.get<Assessment>(`/assessments/${id}`), enabled: !!id });
export const useAssessmentEvents = (id: string) =>
  useQuery({ queryKey: ["assessment-events", id], queryFn: () => api.get<AssessmentEvent[]>(`/assessments/${id}/history`) });
export const waitLimit = 15 * 60 * 1000;
const watch = (item?: LlmResult<unknown>) =>
  !!item && ["queued", "running"].includes(item.status) && Date.now() - Date.parse(item.created_at) < waitLimit;

export const useAskHistory = (patientId: string, poll = true) =>
  useQuery({
    queryKey: ["ask-history", patientId],
    queryFn: () => api.get<LlmResult<AnswerOutput>[]>("/ai/history", { patient_id: patientId }),
    // A written answer replaces the excerpts when it is ready.
    refetchInterval: (q) => (poll && q.state.data?.some(watch) ? 2500 : false),
  });
export const useSystemStatus = () =>
  useQuery({ queryKey: ["system-status"], queryFn: () => api.get<SystemStatus>("/system/status") });
export const useDashboard = () =>
  useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api.get<Dashboard>("/analytics/dashboard"),
    refetchInterval: 60_000,
  });
export const useAlerts = (enabled: boolean) =>
  useQuery({ queryKey: ["alerts"], queryFn: () => api.get<Alert[]>("/alerts"), refetchInterval: 60_000, enabled });
export const useTrend = (days: number, status: string) =>
  useQuery({
    queryKey: ["trend", days, status],
    queryFn: () => api.get<TrendPoint[]>("/analytics/risk-trend", { days, status }),
  });
export const usePopulation = (days: number, status: string) =>
  useQuery({
    queryKey: ["population", days, status],
    queryFn: () => api.get<Population>("/analytics/population", { days, status, assessed_only: "true" }),
  });
export const useAiStatus = (enabled = true) =>
  useQuery({ queryKey: ["ai-status"], queryFn: () => api.get<AiStatus>("/ai/status"), staleTime: 30_000, enabled });
export const useModels = () => useQuery({ queryKey: ["models"], queryFn: () => api.get<ModelRow[]>("/models") });
export const useModelMetrics = (id?: string) =>
  useQuery({
    queryKey: ["model-metrics", id],
    queryFn: () => api.get<ModelMetrics>(`/models/${id}/metrics`),
    enabled: !!id,
  });
export const useTrainingJob = () =>
  useQuery({
    queryKey: ["training-job"],
    queryFn: () => api.get<TrainingJob | null>("/models/jobs/latest"),
    refetchInterval: (q) => (["queued", "running"].includes(q.state.data?.status ?? "") ? 3000 : false),
  });

/** Follows a queued summary or answer until it finishes. */
export const useLlmResult = <T>(initial: LlmResult<T> | null | undefined) =>
  useQuery({
    queryKey: ["llm", initial?.id],
    queryFn: () => api.get<LlmResult<T>>(`/ai/summaries/${initial?.id}`),
    initialData: initial ?? undefined,
    enabled: !!initial && ["queued", "running"].includes(initial.status),
    refetchInterval: (q) => (watch(q.state.data) ? 2500 : false),
  });

export function useRunAssessment() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (patientId: string) => api.post<Assessment>("/assessments", { patient_id: patientId }),
    onSuccess: (a) => {
      client.setQueryData(["assessment", a.id], a);
      for (const key of ["assessments", "dashboard", "alerts", "patients", "population", "trend"])
        client.invalidateQueries({ queryKey: [key] });
      client.invalidateQueries({ queryKey: ["patient", a.patient_id] });
    },
    onError: showError,
  });
}
export function useAcknowledgeAlert() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<void>(`/alerts/${id}/acknowledge`),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: ["alerts"] });
      client.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: showError,
  });
}
