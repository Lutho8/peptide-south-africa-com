import { useState, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate } from "react-router-dom";
import SEO from "@/components/SEO";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";

export default function AdminOrderTrackingPage() {
  const { loading, user, isAdmin, roleLoading } = useAuth();
  const [orderReference, setOrderReference] = useState("");
  const [deliveryTime, setDeliveryTime] = useState("");
  const [confirmDelivery, setConfirmDelivery] = useState(false);
  const [waybill, setWaybill] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  const queue = useQuery({
    queryKey: ["pending-picks", user?.id],
    enabled: !!user && isAdmin && !roleLoading,
    queryFn: async () => {
      const { data, error } = await supabase.from("orders")
        .select("public_ref, paid_at, shipments!shipments_web_order_id_fkey!inner(status, tracking_number)")
        .eq("status", "paid")
        .eq("shipments.status", "pending_pick")
        .is("shipments.tracking_number", null)
        .order("paid_at", { ascending: true, nullsFirst: false })
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(25)
        .returns<{ public_ref: string }[]>();
      if (error) throw error;
      return data;
    },
  });

  const missingShipments = useQuery({
    queryKey: ["paid-without-shipment", user?.id],
    enabled: !!user && isAdmin && !roleLoading,
    queryFn: async () => {
      const { data, error } = await supabase.from("orders")
        .select("public_ref, shipments!shipments_web_order_id_fkey()")
        .eq("status", "paid").is("shipments", null)
        .order("paid_at", { ascending: true, nullsFirst: false })
        .order("created_at").order("id").limit(25);
      if (error) throw error;
      return data;
    },
  });

  if (loading || roleLoading) return <p className="container py-12" role="status">Checking access…</p>;
  if (!user) return <Navigate to="/auth" replace />;
  if (!isAdmin) return <Navigate to="/" replace />;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setSaved("");
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("Sign in again before saving the waybill.");
      const response = await fetch("/api/admin-order-waybill", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ orderReference, waybill, deliveredAt: confirmDelivery ? new Date(deliveryTime).toISOString() : undefined }),
        referrerPolicy: "no-referrer",
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error || "The waybill could not be saved.");
        return;
      }
      setDeliveryTime("");
      setSaved(result.deliveredAt ? `Delivery recorded for ${result.orderReference}.` : `Waybill ${result.waybill} is available to the customer on order ${result.orderReference}.`);
      setOrderReference("");
      setWaybill("");
      void queue.refetch();
      void missingShipments.refetch();
    } catch {
      setError("The waybill could not be saved. Check your sign-in and try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="container py-12">
      <SEO title="Order tracking admin" description="Manage courier waybills" path="/admin/order-tracking" noindex />
      <div className="mx-auto max-w-lg">
        <Link to="/admin" className="text-sm text-primary underline">Back to admin</Link>
        <h1 className="mt-4 font-display text-3xl font-bold">Order tracking</h1>
        <p className="mt-2 text-muted-foreground">After handing the parcel to The Courier Guy, enter the waybill printed on its label. Locker collection PINs come from the courier and should stay private.</p>
        <section className="mt-6">
          <h2 className="font-semibold">Paid orders without a shipment</h2>
          {missingShipments.isLoading && <p role="status">Loading orders…</p>}
          {missingShipments.isError && <p role="alert">Could not load orders without shipments.</p>}
          {missingShipments.data?.length === 0 && <p>Every paid order has a shipment record.</p>}
          <ol className="list-inside list-decimal">
            {missingShipments.data?.map(order => (
              <li key={order.public_ref}><button type="button" className="py-1 text-primary underline" onClick={() => {
                setOrderReference(order.public_ref); setWaybill(""); setConfirmDelivery(false); setDeliveryTime("");
              }}>{order.public_ref}</button></li>
            ))}
          </ol>
        </section>
        <section className="mt-6">
          <h2 className="font-semibold">Awaiting picking · oldest payment first</h2>
          {queue.isLoading && <p role="status">Loading orders…</p>}
          {queue.isError && <p role="alert">Could not load the picking queue.</p>}
          {queue.data?.length === 0 && <p>No paid orders awaiting picking.</p>}
          <ol className="list-inside list-decimal">
            {queue.data?.map(order => (
              <li key={order.public_ref}>
                <button type="button" className="py-1 text-primary underline" onClick={() => setOrderReference(order.public_ref)}>
                  {order.public_ref}
                </button>
              </li>
            ))}
          </ol>
        </section>
        <form className="mt-6 space-y-4 rounded-xl border bg-card p-5" onSubmit={save}>
          <div className="space-y-2">
            <Label htmlFor="order-reference">PSA order or EFT reference</Label>
            <Input id="order-reference" value={orderReference} onChange={(event) => setOrderReference(event.target.value)} placeholder="PSA-ABC123" required maxLength={19} disabled={saving} autoComplete="off" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="courier-waybill">The Courier Guy waybill</Label>
            <Input id="courier-waybill" value={waybill} onChange={(event) => setWaybill(event.target.value)} required maxLength={64} disabled={saving} autoComplete="off" spellCheck={false} />
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={confirmDelivery} onChange={e => setConfirmDelivery(e.target.checked)} />
            Record courier-confirmed delivery for this saved waybill
          </label>
          {confirmDelivery && <label className="block">Confirmed delivery time ({Intl.DateTimeFormat().resolvedOptions().timeZone})
            <Input type="datetime-local" required value={deliveryTime} onChange={e => setDeliveryTime(e.target.value)} />
          </label>}
          <Button type="submit" disabled={saving}>{saving ? "Saving…" : confirmDelivery ? "Confirm delivery" : "Save waybill"}</Button>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {saved && <p role="status" className="text-sm">{saved}</p>}
        </form>
      </div>
    </div>
  );
}
