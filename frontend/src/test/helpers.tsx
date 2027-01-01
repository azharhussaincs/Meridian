import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import type { Assessment, Evidence, User } from "@/types/api";

export function renderApp(ui: ReactNode, path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

export const apiError = (code: string, message: string, details: { field: string; message: string }[] = []) => ({ error: { code, message, request_id: "r1", details } });

export const user: User = {
  id: "u1", email: "c@demo.example.com", username: null, full_name: "Dr Test Clinician", title: null, role: "clinician",
  permissions: ["patients:read", "patients:write", "assessments:run", "assessments:review", "ai:use"],
};

export const evidence: Evidence = {
  label: "E1", source_type: "lab", source_ids: ["l1"], document_id: null, start_char: null, end_char: null,
  title: "Creatinine trend", excerpt: "Creatinine rose from 90 to 184", recorded_at: null,
};

export const assessment = {
  id: "a1", patient_id: "p1", patient_name: "Test Example", mrn: "SYN-1", probability: 0.3, category: "high", review_status: "pending",
} as Assessment;
