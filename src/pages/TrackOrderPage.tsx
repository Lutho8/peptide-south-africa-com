import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import CourierShipmentTracking from "@/components/CourierShipmentTracking";
import PaymentProofUpload from "@/components/PaymentProofUpload";
import SEO from "@/components/SEO";
import { formatZAR } from "@/lib/price";
import { buildWhatsAppUrl } from "@/lib/contact";

type Result = { status: string; total: number; currency: string; waybill?: string | null; shipmentUnavailable?: boolean };

const paymentLabels: Record<string, string> = {
  pending: "Awaiting bank confirmation",
  paid: "Payment confirmed",
  cancelled: "Order cancelled",
  failed: "Payment could not be confirmed",
};

export default function TrackOrderPage() {
  const { hash } = useLocation();
  const token = hash.slice(1);
  return <OrderTracking key={token} token={token} />;
}

function OrderTracking({ token }: { token: string }) {
  const [result, setResult] = useState<Result | null>(null);
  const [message, setMessage] = useState("");
  const [refreshCount, setRefreshCount] = useState(0);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    if (!token) setMessage("Open the secure link in your EFT instructions email to check your order.");
    setChecking(Boolean(token));
    if (!token) return;

    const controller = new AbortController();
    fetch("/api/guest-order-status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      referrerPolicy: "no-referrer",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (controller.signal.aborted) return;
        if (!response.ok) {
          if (response.status === 429) {
            setMessage("Please wait a minute before checking again.");
            return;
          }
          if (response.status === 404) setResult(null);
          setMessage(response.status === 404
            ? "This tracking link is invalid or expired. Contact support for help locating your order."
            : "Order status is temporarily unavailable. Try checking again.");
          return;
        }
        const data: Result = await response.json();
        if (controller.signal.aborted) return;
        setResult(data);
        setMessage("");
      })
      .catch(() => {
        if (!controller.signal.aborted) setMessage("Order status is temporarily unavailable. Try checking again.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setChecking(false);
      });
    return () => controller.abort();
  }, [token, refreshCount]);

  useEffect(() => {
    if (result?.status !== "pending" || checking) return;
    const refresh = () => {
      if (document.visibilityState === "visible") setRefreshCount((count) => count + 1);
    };
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setTimeout(refresh, 20_000);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.clearTimeout(timer);
    };
  }, [result, checking]);

  return (
    <>
      <SEO title="Track your order" description="Check your payment and shipment tracking" path="/track-order" noindex />
      <div className="container py-8 sm:py-20">
        <div className="mx-auto max-w-md rounded-2xl border bg-card p-5 sm:p-7">
          <h1 className="font-display text-3xl font-bold">Track your order</h1>
          <div className="mt-5 text-sm" role="status" aria-label="Order payment status">
            {checking && !result && <p>Checking your order…</p>}
            {message && <p className="text-muted-foreground">{message}</p>}
            {result && (
              <div className="space-y-3">
                <p>Payment status <strong>{paymentLabels[result.status] ?? "Contact support for an update"}</strong></p>
                <p>Total <strong>{formatZAR(Number(result.total))}</strong></p>
                {result.status === "pending" && <p className="text-muted-foreground">Already paid? Please don’t pay again. This page checks automatically when you return and while it’s open. We’ll email you once we’ve matched the deposit to your order.</p>}
              </div>
            )}
          </div>
          {!token && <Link className="mt-3 inline-flex min-h-11 items-center text-sm text-primary underline" to="/account">View orders in your account</Link>}
          {result?.status === "paid" && <CourierShipmentTracking key={result.waybill} waybill={result.waybill} unavailable={result.shipmentUnavailable} />}
          {token && result?.status === "pending" && <PaymentProofUpload key={token} token={token} />}
          {token && (
            <button type="button" disabled={checking} className="mt-4 min-h-11 w-full rounded-lg sm:w-auto border px-4 py-2 text-sm font-semibold disabled:opacity-60" onClick={() => setRefreshCount((count) => count + 1)}>
              Check again
            </button>
          )}
          <p className="mt-6 text-sm">
            <a className="text-primary underline" href={buildWhatsAppUrl("Hi PSA, please help me find my order.")} target="_blank" rel="noreferrer">WhatsApp us</a>
            {" · "}
            <a className="text-primary underline" href="mailto:support@peptide-south-africa.com">Contact support</a>
            {" · "}
            <Link className="text-primary underline" to="/shop">Continue shopping</Link>
          </p>
        </div>
      </div>
    </>
  );
}
