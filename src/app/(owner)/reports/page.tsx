import { SalesReport } from "@/components/reports/SalesReport";
import { getItemsSoldForReport, getOrdersForReport } from "@/lib/queries/reports";
import { applyFinancialDisplayRatio, getPeriodRange, type FinancePeriod } from "@/lib/finance";
import { getCurrentProfile } from "@/lib/queries/profile";

type ReportsPageProps = {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
};

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ReportsPage({ searchParams }: ReportsPageProps) {
  const params = await searchParams;
  const period = (firstValue(params.period) as FinancePeriod) || "month";
  const range = getPeriodRange(period);
  const [orders, itemsSold, profile] = await Promise.all([
    getOrdersForReport(range.from, range.to),
    getItemsSoldForReport(range.from, range.to),
    getCurrentProfile(),
  ]);
  const ratio = profile?.profit_display_ratio ?? 1;
  const displayedOrders = orders.map((order) => ({
    ...order,
    total: applyFinancialDisplayRatio(order.total, ratio),
  }));
  const displayedItemsSold = itemsSold.map((item) => ({
    ...item,
    revenue: applyFinancialDisplayRatio(item.revenue, ratio),
  }));

  return <SalesReport orders={displayedOrders} itemsSold={displayedItemsSold} range={range} />;
}
