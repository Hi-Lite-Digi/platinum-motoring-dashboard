import { DashboardShell } from "@/components/dashboard-shell";
import { getDashboardBootstrap } from "@/lib/pricing-service";

export default function Home() {
  return <DashboardShell {...getDashboardBootstrap()} />;
}
