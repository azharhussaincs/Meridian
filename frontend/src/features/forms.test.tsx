import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { expect, test, vi } from "vitest";
import { apiError, assessment, renderApp } from "@/test/helpers";
import { server, url } from "@/test/server";
import { ReviewForm } from "./assessment";
import { PatientForm, patientSchema } from "./PatientForm";
import { VitalsForm, vitalsSchema } from "./VitalsForm";

const vitals = { observed_at: "2026-01-01T10:00", heart_rate: "80", respiratory_rate: "14", systolic_bp: "120", diastolic_bp: "80", spo2: "97", temperature: "37.1", supplemental_oxygen: false, altered_consciousness: false };

test.each([
  ["heart_rate", "abc"], ["heart_rate", "400"], ["spo2", ""], ["temperature", "20"], ["diastolic_bp", "130"], ["observed_at", "2999-01-01T00:00"],
])("vital sign %s refuses %j", (field, value) => {
  expect(vitalsSchema.safeParse(vitals).success).toBe(true);
  expect(vitalsSchema.safeParse({ ...vitals, [field]: value }).error?.issues[0]?.path).toEqual([field]);
});

test("patients must be adults with a possible birth date", () => {
  const p = { given_name: "A", family_name: "B", birth_date: "1960-01-01", sex: "male", admission_status: "inpatient", primary_diagnosis: "", assigned_clinician_id: "" };
  expect(patientSchema.safeParse(p).success).toBe(true);
  for (const birth_date of ["2020-01-01", "1850-01-01", ""]) expect(patientSchema.safeParse({ ...p, birth_date }).success).toBe(false);
});

test("adding a patient shows field problems, then sends clean data", async () => {
  const sent = vi.fn();
  const saved = vi.fn();
  server.use(
    http.get(url("/patients/clinicians"), () => HttpResponse.json([{ id: "c1", full_name: "Dr One", title: null }])),
    http.post(url("/patients"), async ({ request }) => {
      sent(await request.json());
      return HttpResponse.json({ id: "p9", full_name: "Test Example", mrn: "SYN-9" }, { status: 201 });
    }),
  );
  renderApp(<PatientForm open onOpenChange={() => {}} onSaved={saved} />);
  const go = screen.getByRole("button", { name: "Add patient" });
  await userEvent.click(go);
  expect(await screen.findByText("Enter a given name")).toBeVisible();
  expect(screen.getByLabelText(/Given name/)).toBeInvalid();
  expect(sent).not.toHaveBeenCalled();

  await userEvent.type(screen.getByLabelText(/Given name/), " Test ");
  await userEvent.type(screen.getByLabelText(/Family name/), "Example");
  await userEvent.type(screen.getByLabelText(/Date of birth/), "1960-05-04");
  await userEvent.selectOptions(screen.getByLabelText(/^Sex/), "female");
  await userEvent.click(go);
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(sent).toHaveBeenCalledWith({
    given_name: "Test", family_name: "Example", birth_date: "1960-05-04", sex: "female", admission_status: "inpatient", primary_diagnosis: null, assigned_clinician_id: null,
  });
});

test("a refused vital sign entry stays open with its values", async () => {
  server.use(http.post(url("/patients/p1/vitals"), () => HttpResponse.json(apiError("x", "The patient was discharged"), { status: 409 })));
  const close = vi.fn();
  renderApp(<VitalsForm patientId="p1" open onOpenChange={close} />);
  for (const [label, value] of [[/Heart rate/, "88"], [/Respiratory/, "16"], [/Systolic/, "118"], [/Diastolic/, "70"], [/saturation/, "97"], [/Temperature/, "37"]] as const)
    await userEvent.type(screen.getByLabelText(label), value);
  await userEvent.click(screen.getByRole("button", { name: "Record vital signs" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("The patient was discharged");
  expect(screen.getByLabelText(/Heart rate/)).toHaveValue("88");
  expect(close).not.toHaveBeenCalled();
});

test("disagreeing needs a reason; agreeing does not", async () => {
  const sent = vi.fn();
  server.use(http.post(url("/assessments/a1/review"), async ({ request }) => {
    sent(await request.json());
    return HttpResponse.json(assessment);
  }));
  renderApp(<ReviewForm assessment={assessment} />);
  const save = screen.getByRole("button", { name: "Save review" });
  await userEvent.click(save);
  expect(await screen.findByText("Choose a decision")).toBeVisible();
  await userEvent.click(screen.getByLabelText(/I disagree/));
  await userEvent.click(save);
  expect(await screen.findByText("Explain your decision")).toBeVisible();
  expect(sent).not.toHaveBeenCalled();
  await userEvent.click(screen.getByLabelText(/I agree/));
  await userEvent.click(save);
  await waitFor(() => expect(sent).toHaveBeenCalledWith({ decision: "agreed", note: null }));
});
