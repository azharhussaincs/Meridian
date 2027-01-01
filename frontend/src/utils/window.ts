import type { PatientRow } from "@/types/api";
import { formatTime } from "./format";

const horizon = 48 * 60 * 60 * 1000;

export function inWindow(time: string, open: boolean, now = Date.now()) {
  const age = now - Date.parse(time);
  return open && age >= 0 && age < horizon;
}

export function historical(p: PatientRow) {
  return p.last_assessment_at && !inWindow(p.last_assessment_at, p.assessment_open_encounter && p.admission_status === "inpatient");
}

export function predictionWindow(time: string) {
  return formatTime(time) + " – " + formatTime(new Date(Date.parse(time) + horizon).toISOString());
}
