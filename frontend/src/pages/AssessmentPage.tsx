import { useParams } from "react-router";
import { Async, PageSkeleton } from "@/components/ui/feedback";
import { AssessmentReport } from "@/features/assessment";
import { useAssessment } from "@/hooks/useData";

export default function AssessmentPage() {
  const { id } = useParams();
  const query = useAssessment(id);
  return (
    <Async query={query} skeleton={<PageSkeleton />}>
      {(a) => (
        <AssessmentReport
          key={a.id}
          assessment={a}
          trail={[{ label: "Patient Registry", to: "/patients" }, { label: a.patient_name, to: `/patients/${a.patient_id}` }, { label: "Assessment report" }]}
        />
      )}
    </Async>
  );
}
