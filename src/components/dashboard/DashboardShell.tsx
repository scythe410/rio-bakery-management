"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ShoppingBag,
  Package,
  ArrowUpRight,
  ArrowDownRight,
  TrendingUp,
  ChevronRight,
  CheckCircle2,
  Clock,
  XCircle,
  Boxes,
  CalendarCheck,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { reprintJob } from "@/lib/actions/print";
import { PrintStatus } from "@/components/patterns/PrintStatus";
import {
  colomboToday,
  countLowStock,
  getUnresolvedPrintFailures,
  sumCompletedRevenue,
  summariseOrders,
  type DashboardOrder,
  type DashboardPrintJob,
  type StockLevel,
} from "@/lib/dashboard";
import { Decimal } from "decimal.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type DashboardShellProps = {
  initialOrders: DashboardOrder[];
  initialPrintJobs: DashboardPrintJob[];
  initialStockLevels: StockLevel[];
  expensesToday: number;
  financialDisplayRatio: number;
};

const PRINT_TARGET_LABELS: Record<string, string> = {
  customer_receipt: "Customer receipt",
  kitchen_ticket: "Kitchen ticket",
};

// ---------------------------------------------------------------------------
// Local primitive helpers
// ---------------------------------------------------------------------------

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-[24px] bg-white p-5 ${className}`}>{children}</div>;
}

function Chip({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "green" | "yellow" | "black";
}) {
  const tones: Record<string, string> = {
    neutral: "bg-neutral-100 text-neutral-700",
    green: "bg-[var(--accent-green)] text-white",
    yellow: "bg-[var(--accent-yellow)] text-black",
    black: "bg-black text-white",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

function IconBubble({
  children,
  tone = "black",
}: {
  children: React.ReactNode;
  tone?: "black" | "yellow" | "green" | "white";
}) {
  const tones: Record<string, string> = {
    black: "bg-black text-white",
    yellow: "bg-[var(--accent-yellow)] text-black",
    green: "bg-[var(--accent-green)] text-white",
    white: "bg-white text-black shadow",
  };
  return (
    <div
      className={`flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full ${tones[tone]}`}
    >
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sidebar nav — all 11 items, wired to real routes
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

/**
 * Rowner — dashboard content. Renders inside (owner)/layout.tsx's persistent
 * AppShell (topbar + sidebar), which now owns the nav chrome this component
 * used to duplicate. Data is seeded from the server and patched live via a
 * single Supabase Realtime channel opened once on mount.
 */
export function DashboardShell({
  initialOrders,
  initialPrintJobs,
  initialStockLevels,
  expensesToday,
  financialDisplayRatio,
}: DashboardShellProps) {
  // -------------------------------------------------------------------------
  // Live state — seeded from server, patched via Realtime
  // -------------------------------------------------------------------------
  const [orders, setOrders] = useState(() => new Map(initialOrders.map((o) => [o.id, o])));
  const [printJobs, setPrintJobs] = useState(() => new Map(initialPrintJobs.map((j) => [j.id, j])));
  const [stockLevels, setStockLevels] = useState(
    () => new Map(initialStockLevels.map((s) => [s.id, s])),
  );

  const ordersRef = useRef(orders);
  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);

  useEffect(() => {
    const supabase = createClient();
    const today = colomboToday();

    const channel = supabase
      .channel("dashboard-shell")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "orders" }, (p) => {
        const r = p.new as {
          id: string;
          status: DashboardOrder["status"];
          total: number;
          order_number: string;
          order_day: string;
        };
        if (r.order_day !== today) return;
        setOrders((cur) =>
          new Map(cur).set(r.id, {
            id: r.id,
            status: r.status,
            total: r.total,
            orderNumber: r.order_number,
            orderDay: r.order_day,
          }),
        );
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "orders" }, (p) => {
        const r = p.new as {
          id: string;
          status: DashboardOrder["status"];
          total: number;
          order_number: string;
          order_day: string;
        };
        setOrders((cur) => {
          if (!cur.has(r.id) && r.order_day !== today) return cur;
          return new Map(cur).set(r.id, {
            id: r.id,
            status: r.status,
            total: r.total,
            orderNumber: r.order_number,
            orderDay: r.order_day,
          });
        });
      })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "print_jobs" }, (p) => {
        const r = p.new as {
          id: string;
          order_id: string;
          target: DashboardPrintJob["target"];
          status: DashboardPrintJob["status"];
          last_error: string | null;
          created_at: string;
        };
        if (!ordersRef.current.has(r.order_id)) return;
        setPrintJobs((cur) =>
          new Map(cur).set(r.id, {
            id: r.id,
            orderId: r.order_id,
            target: r.target,
            status: r.status,
            lastError: r.last_error,
            createdAt: r.created_at,
          }),
        );
      })
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "print_jobs" }, (p) => {
        const r = p.new as {
          id: string;
          order_id: string;
          target: DashboardPrintJob["target"];
          status: DashboardPrintJob["status"];
          last_error: string | null;
          created_at: string;
        };
        setPrintJobs((cur) => {
          if (!cur.has(r.id)) return cur;
          return new Map(cur).set(r.id, {
            id: r.id,
            orderId: r.order_id,
            target: r.target,
            status: r.status,
            lastError: r.last_error,
            createdAt: r.created_at,
          });
        });
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "inventory_items" }, (p) => {
        const r = p.new as { id: string; qty_on_hand: number; low_stock_threshold: number };
        setStockLevels((cur) =>
          new Map(cur).set(r.id, {
            id: r.id,
            qtyOnHand: r.qty_on_hand,
            lowStockThreshold: r.low_stock_threshold,
          }),
        );
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  // -------------------------------------------------------------------------
  // Derived values
  // -------------------------------------------------------------------------
  const orderList = useMemo(() => [...orders.values()], [orders]);
  const summary = useMemo(() => summariseOrders(orderList), [orderList]);
  const income = useMemo(() => sumCompletedRevenue(orderList), [orderList]);
  const displayedIncome = useMemo(
    () => income.mul(financialDisplayRatio),
    [income, financialDisplayRatio],
  );
  const displayedExpenses = useMemo(
    () => new Decimal(expensesToday).mul(financialDisplayRatio),
    [expensesToday, financialDisplayRatio],
  );
  const netProfit = useMemo(
    () => income.minus(expensesToday).mul(financialDisplayRatio),
    [income, expensesToday, financialDisplayRatio],
  );
  const orderNumbers = useMemo(
    () => new Map(orderList.map((o) => [o.id, o.orderNumber])),
    [orderList],
  );
  const failures = useMemo(
    () => getUnresolvedPrintFailures([...printJobs.values()], orderNumbers),
    [printJobs, orderNumbers],
  );
  const lowStockCount = useMemo(() => countLowStock([...stockLevels.values()]), [stockLevels]);

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------
  return (
    <>
      {/* Header / breadcrumb */}
      <section className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <div className="flex items-center gap-2 text-xs text-neutral-500">
            <span>Rio Bakers Hut</span>
            <ChevronRight className="h-3 w-3" />
            <span className="font-medium text-neutral-800">Dashboard</span>
          </div>
          <h1 className="mt-1 text-3xl font-light tracking-tight text-neutral-900">
            Today&apos;s overview
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/orders"
            className="inline-flex items-center gap-2 rounded-full bg-neutral-100 px-3.5 py-2 text-sm text-neutral-700 transition-colors hover:bg-neutral-200"
          >
            <ShoppingBag className="h-3.5 w-3.5" /> Orders
          </Link>
          <Link
            href="/reports"
            className="inline-flex items-center gap-2 rounded-full bg-black px-4 py-2 text-sm text-white transition-opacity hover:opacity-90"
          >
            <TrendingUp className="h-3.5 w-3.5" /> View report
          </Link>
        </div>
      </section>

      {/* ── Today's sales hero card ────────────────────────────── */}
      <Card className="relative overflow-hidden">
        {/* Yellow wash — one luminous panel per screen, desktop only */}
        <div
          className="pointer-events-none absolute top-0 right-0 hidden h-full w-1/2 rounded-r-[24px] md:block"
          style={{
            background: "linear-gradient(120deg, transparent 0%, rgba(250,255,127,0.4) 100%)",
          }}
        />
        <div className="relative">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm text-neutral-500">
              <TrendingUp className="h-4 w-4" /> Today&apos;s sales
            </div>
            <Chip tone="green">
              <ArrowUpRight className="h-3 w-3" /> Live
            </Chip>
          </div>
          <div className="mt-3 flex min-w-0 flex-wrap items-baseline gap-1">
            <span className="text-xs font-medium text-neutral-500">LKR</span>
            <span className="text-5xl font-light tracking-tight text-neutral-900 tabular-nums">
              {formatAmount(displayedIncome)}
            </span>
          </div>
          <p className="mt-2 text-sm text-neutral-500">
            {summary.completed === 0
              ? "No completed orders yet today."
              : `${summary.completed} completed order${summary.completed === 1 ? "" : "s"} so far today.`}
          </p>
          <Link
            href="/orders"
            className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-neutral-800 transition-opacity hover:opacity-70"
          >
            See all orders <ChevronRight className="h-3 w-3" />
          </Link>
        </div>
      </Card>

      {/* ── Order status pills ──────────────────────────────────── */}
      <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {(
          [
            {
              label: "Total orders",
              value: summary.total,
              sub: "Today",
              icon: ShoppingBag,
              bg: "#f5f5f5",
              iconBg: "#000",
              iconColor: "#fff",
              text: "text-neutral-800",
              href: "/orders",
            },
            {
              label: "Completed",
              value: summary.completed,
              sub: "Paid",
              icon: CheckCircle2,
              bg: "rgba(12,151,98,0.10)",
              iconBg: "var(--accent-green)",
              iconColor: "#fff",
              text: "text-[var(--accent-green)]",
              href: "/orders?status=completed",
            },
            {
              label: "Pending",
              value: summary.pending,
              sub: "Open",
              icon: Clock,
              bg: "rgba(250,255,127,0.5)",
              iconBg: "var(--accent-yellow)",
              iconColor: "#000",
              text: "text-neutral-800",
              href: "/orders?status=open",
            },
            {
              label: "Cancelled",
              value: summary.cancelled,
              sub: "Voided",
              icon: XCircle,
              bg: "rgba(239,68,68,0.08)",
              iconBg: "#ef4444",
              iconColor: "#fff",
              text: "text-red-600",
              href: "/orders?status=cancelled",
            },
          ] as const
        ).map((stat) => (
          <Link
            key={stat.label}
            href={stat.href}
            className="block rounded-[20px] p-4 transition-transform duration-150 hover:scale-[1.02]"
            style={{ background: stat.bg }}
          >
            <div className="flex items-start justify-between">
              <div
                className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full"
                style={{ background: stat.iconBg, color: stat.iconColor }}
              >
                <stat.icon className="h-4 w-4" />
              </div>
              <span className="text-[10px] font-medium tracking-wider text-neutral-500 uppercase">
                {stat.sub}
              </span>
            </div>
            <div className={`mt-4 text-3xl font-light ${stat.text}`}>{stat.value}</div>
            <div className="mt-1 text-xs font-medium text-neutral-600">{stat.label}</div>
          </Link>
        ))}
      </section>

      {/* ── Finance + right column ──────────────────────────────── */}
      <section className="grid grid-cols-12 gap-4">
        {/* Net profit card */}
        <Card className="col-span-12 md:col-span-7">
          <div className="flex items-center justify-between">
            <div className="text-sm font-medium text-neutral-500">Net profit today (estimated)</div>
            <Chip tone="black">Est.</Chip>
          </div>
          <div className="mt-3 flex items-baseline gap-1">
            <span className="text-xs font-medium text-neutral-500">LKR</span>
            <span className="text-4xl font-light text-neutral-900 tabular-nums">
              {formatAmount(netProfit)}
            </span>
          </div>
          <div className="mt-5 grid grid-cols-2 gap-3">
            {/* Income pill */}
            <Link
              href="/finance"
              className="min-w-0 rounded-[20px] p-4 transition-opacity hover:opacity-90"
              style={{ background: "rgba(12,151,98,0.08)" }}
            >
              <div
                className="flex items-center gap-1.5 text-sm font-medium"
                style={{ color: "var(--accent-green)" }}
              >
                <ArrowUpRight className="h-4 w-4" /> Income
              </div>
              {/* flex-wrap + min-w-0: a long amount (e.g. 1,050.00) can be wider
                          than this pill's half of a 2-column mobile grid. Wrapping the
                          amount to its own line keeps it inside the pill without
                          shrinking the digits (same fix as StatCard's, T2) */}
              <div className="mt-2 flex min-w-0 flex-wrap items-baseline gap-1">
                <span className="text-xs text-neutral-500">LKR</span>
                <span className="text-2xl font-light tabular-nums">
                  {formatAmount(displayedIncome)}
                </span>
              </div>
            </Link>
            {/* Expenses pill */}
            <Link
              href="/finance"
              className="min-w-0 rounded-[20px] bg-neutral-100 p-4 transition-opacity hover:opacity-90"
            >
              <div className="flex items-center gap-1.5 text-sm font-medium text-neutral-600">
                <ArrowDownRight className="h-4 w-4" /> Expenses
              </div>
              <div className="mt-2 flex min-w-0 flex-wrap items-baseline gap-1">
                <span className="text-xs text-neutral-500">LKR</span>
                <span className="text-2xl font-light tabular-nums">
                  {formatAmount(displayedExpenses)}
                </span>
              </div>
            </Link>
          </div>
          <Link
            href="/finance"
            className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-neutral-800 transition-opacity hover:opacity-70"
          >
            Open Finance <ChevronRight className="h-3 w-3" />
          </Link>
        </Card>

        {/* Right column */}
        <div className="col-span-12 flex flex-col gap-4 md:col-span-5">
          {/* Low stock card */}
          <Card className="flex-1">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-neutral-800">
                <Boxes className="h-4 w-4 text-neutral-500" /> Low stock
              </div>
              <Link
                href="/inventory"
                className="text-xs text-neutral-500 transition-colors hover:text-neutral-800"
              >
                View all <ChevronRight className="inline h-3 w-3" />
              </Link>
            </div>
            {lowStockCount === 0 ? (
              <div className="flex items-center gap-3">
                <IconBubble tone="green">
                  <CheckCircle2 className="h-4 w-4" />
                </IconBubble>
                <div>
                  <div className="text-sm font-medium text-neutral-800">All stocked up</div>
                  <div className="text-xs text-neutral-500">No items below reorder level</div>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-3">
                <IconBubble tone="yellow">
                  <Boxes className="h-4 w-4" />
                </IconBubble>
                <div className="flex-1">
                  <div className="text-sm font-medium text-neutral-800">
                    {lowStockCount} item{lowStockCount === 1 ? "" : "s"} low
                  </div>
                  <div className="text-xs text-neutral-500">Below reorder threshold</div>
                </div>
                <Link
                  href="/inventory?lowStock=1"
                  className="inline-flex flex-shrink-0 items-center gap-1 rounded-full bg-black px-3 py-1.5 text-xs text-white transition-opacity hover:opacity-80"
                >
                  View <ArrowUpRight className="h-3 w-3" />
                </Link>
              </div>
            )}
          </Card>

          {/* Bookings card */}
          <Card className="flex-1">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-medium text-neutral-800">
                <CalendarCheck className="h-4 w-4 text-neutral-500" /> Today&apos;s bookings
              </div>
              <Link
                href="/bookings"
                className="text-xs text-neutral-500 transition-colors hover:text-neutral-800"
              >
                View all <ChevronRight className="inline h-3 w-3" />
              </Link>
            </div>
            <div className="rounded-[16px] bg-neutral-100 p-3">
              <div className="text-sm text-neutral-700">Bookings module — coming in step 17.</div>
              <div className="mt-1.5 text-xs text-neutral-500">
                Reservation tracking not yet active.
              </div>
            </div>
          </Card>
        </div>
      </section>

      {/* ── Unresolved print failures ───────────────────────────── */}
      {failures.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="text-[10px] font-semibold tracking-wider text-neutral-400 uppercase">
            Failed prints
          </div>
          <div className="flex flex-col gap-2">
            {failures.map((failure) => (
              <div
                key={failure.id}
                className="flex flex-col gap-2 rounded-[20px] border border-red-100 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-light text-neutral-900 tabular-nums">
                    {failure.orderNumber}
                  </span>
                  <span className="text-sm text-neutral-500">
                    {PRINT_TARGET_LABELS[failure.target] ?? failure.target}
                  </span>
                </div>
                <PrintStatus status="failed" onReprint={() => reprintJob(failure.id)} />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── Mobile quick-action strip ───────────────────────────── */}
      <div className="md:hidden">
        <div className="grid grid-cols-2 gap-3">
          <Link
            href="/orders/new"
            className="flex items-center justify-between rounded-[20px] bg-black px-4 py-3.5 text-white"
          >
            <div>
              <div className="text-[10px] tracking-wider text-white/60 uppercase">Quick</div>
              <div className="mt-0.5 text-sm font-semibold">New order</div>
            </div>
            <ArrowUpRight className="h-4 w-4 flex-shrink-0" />
          </Link>
          <Link
            href="/inventory"
            className="flex items-center justify-between rounded-[20px] px-4 py-3.5"
            style={{ background: "var(--accent-yellow)" }}
          >
            <div>
              <div className="text-[10px] tracking-wider text-black/60 uppercase">Check</div>
              <div className="mt-0.5 text-sm font-semibold">Inventory</div>
            </div>
            <Package className="h-4 w-4 flex-shrink-0" />
          </Link>
        </div>
      </div>

      {/* Bottom breathing room */}
      <div className="h-4" />
    </>
  );
}

// ---------------------------------------------------------------------------
// Helper
// ---------------------------------------------------------------------------

function formatAmount(value: Decimal | number): string {
  const d = value instanceof Decimal ? value : new Decimal(value);
  return d.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
