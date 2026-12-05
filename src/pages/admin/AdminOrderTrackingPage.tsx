import { useState, type FormEvent } from "react";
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
  const [waybill, setWaybill] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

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
        body: JSON.stringify({ orderReference, waybill }),
        referrerPolicy: "no-referrer",
      });
      const result = await response.json();
      if (!response.ok) {
        setError(result.error || "The waybill could not be saved.");
        return;
      }
      setSaved(`Waybill ${result.waybill} is available to the customer on order ${result.orderReference}.`);
      setOrderReference("");
      setWaybill("");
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
        <form className="mt-6 space-y-4 rounded-xl border bg-card p-5" onSubmit={save}>
          <div className="space-y-2">
            <Label htmlFor="order-reference">PSA order or EFT reference</Label>
            <Input id="order-reference" value={orderReference} onChange={(event) => setOrderReference(event.target.value)} placeholder="PSA-ABC123" required maxLength={19} disabled={saving} autoComplete="off" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="courier-waybill">The Courier Guy waybill</Label>
            <Input id="courier-waybill" value={waybill} onChange={(event) => setWaybill(event.target.value)} required maxLength={64} disabled={saving} autoComplete="off" spellCheck={false} />
          </div>
          <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save waybill"}</Button>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {saved && <p role="status" className="text-sm">{saved}</p>}
        </form>
      </div>
    </div>
  );
}
