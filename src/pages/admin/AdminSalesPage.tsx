import { useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import SEO from "@/components/SEO";
import type { salesSummary } from "../../../api/_shared/salesSummary";

const money = (value: number | null) =>
  value === null
    ? "—"
    : new Intl.NumberFormat("en-ZA", {
        style: "currency",
        currency: "ZAR",
      }).format(value);

export default function AdminSalesPage() {
  const { user, isAdmin, roleLoading, loading } = useAuth();
  const [period, setPeriod] = useState("30");
  const report = useQuery({
    queryKey: ["sales-dashboard", user?.id, period],
    enabled: !!user && !!isAdmin && !roleLoading,
    queryFn: async (): Promise<ReturnType<typeof salesSummary>> => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) throw new Error("Sign in again");
      const res = await fetch("/api/admin-sales?period=" + period, {
        headers: { Authorization: "Bearer " + session.access_token },
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Sales records could not be loaded");
      return res.json();
    },
  });
  if (loading || roleLoading)
    return (
      <p role="status" className="container py-10">
        Checking access…
      </p>
    );
  if (!user || !isAdmin) return <Navigate to={user ? "/" : "/auth"} replace />;
  const r = report.data;
  return (
    <main className="container max-w-5xl space-y-6 py-10">
      <SEO
        title="Sales dashboard"
        description="PSA sales and costs"
        path="/admin/sales"
        noindex
      />
      <Link className="text-primary underline" to="/admin">
        Back to admin
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-3xl font-bold">Sales dashboard</h1>
        <label>
          Reporting period{" "}
          <select
            className="rounded border bg-background p-2"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
          >
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="all">All time</option>
          </select>
        </label>
      </div>
      {report.isError ? (
        <p role="alert">
          Sales data unavailable.{" "}
          <button className="underline" onClick={() => report.refetch()}>
            Retry
          </button>
        </p>
      ) : !r ? (
        <p role="status">Loading sales…</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            ZAR storefront orders with a recorded payment date. Updated{" "}
            {new Date(r.asOf).toLocaleString("en-ZA", {
              timeZone: "Africa/Johannesburg",
            })}{" "}
            SAST.
          </p>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ["Gross paid sales", money(r.gross)],
              ["Paid orders", r.count],
              ["Matched refunds", money(r.returned)],
              ["Net sales", money(r.net)],
              ["Average net order", money(r.aov)],
              ["Recorded COGS", money(r.cogs)],
              ["Marketing · booked ads", money(r.marketing)],
              ["After COGS and ads", money(r.knownContribution)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border bg-card p-4">
                <div className="text-sm text-muted-foreground">{label}</div>
                <div className="mt-2 text-xl font-semibold tabular-nums">
                  {value}
                </div>
              </div>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            Sales include amounts collected for delivery and tax. Completed
            refunds and lost chargebacks are matched to the original order
            reference or ID and attributed to its payment date. COGS and
            advertising use dated entries in the expenses ledger. A dash means
            no matching entry or insufficient data. Other marketing costs,
            fulfilment and overhead are excluded.
          </p>
          <section className="space-y-3 rounded-xl border bg-card p-5">
            <h2 className="text-xl font-semibold">
              Customer lifetime value · all time
            </h2>
            <p>
              <strong>{money(r.clv)}</strong> average observed net sales per
              identified buyer across {r.customers} buyers. {r.unidentified}{" "}
              paid orders lacked a customer identifier.
            </p>
            <h3 className="font-semibold">
              Top customers by lifetime net sales
            </h3>
            {r.top.length ? (
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Paid orders</th>
                    <th className="text-right">Net sales</th>
                  </tr>
                </thead>
                <tbody>
                  {r.top.map((row, i) => (
                    <tr className="border-t" key={i}>
                      <td className="py-2 break-all">{row.name}</td>
                      <td>{row.orders}</td>
                      <td className="text-right">{money(row.net)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p>No identified paid buyers yet.</p>
            )}
            <p className="text-sm text-muted-foreground">
              Buyers are grouped by checkout email, with account ID as a
              fallback. Lifetime value measures revenue to date. It does not
              forecast future purchases.
            </p>
          </section>
        </>
      )}
    </main>
  );
}
