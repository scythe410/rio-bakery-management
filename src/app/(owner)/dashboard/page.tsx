import { DashboardShell } from "@/components/dashboard/DashboardShell";
import {
  getTodaysExpenseTotal,
  getTodaysOrders,
  getTodaysPrintJobs,
} from "@/lib/queries/dashboard";
import { getStockLevels } from "@/lib/queries/inventory";
import { getCurrentProfile } from "@/lib/queries/profile";

export default async function DashboardPage() {
  const [orders, expensesToday, stockLevels, profile] = await Promise.all([
    getTodaysOrders(),
    getTodaysExpenseTotal(),
    getStockLevels(),
    getCurrentProfile(),
  ]);

  const printJobs = await getTodaysPrintJobs(orders.map((o) => o.id));

  return (
    <DashboardShell
      initialOrders={orders}
      initialPrintJobs={printJobs}
      initialStockLevels={stockLevels}
      expensesToday={expensesToday}
      financialDisplayRatio={profile?.profit_display_ratio ?? 1}
    />
  );
}
