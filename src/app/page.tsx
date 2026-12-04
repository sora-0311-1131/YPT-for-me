import { AuthGate } from "@/components/AuthGate";
import { DashboardShell } from "@/components/dashboard/DashboardShell";

export default function HomePage() {
  return (
    <AuthGate>
      <DashboardShell />
    </AuthGate>
  );
}
