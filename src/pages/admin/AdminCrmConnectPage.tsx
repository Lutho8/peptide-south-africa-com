import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import SEO from "@/components/SEO";

const founderOrigin = "https://svc-95ck05kq488grmrc.graphed.cloud";
export default function AdminCrmConnectPage() {
  const { user, isAdmin, loading, roleLoading } = useAuth();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function share() {
    setBusy(true);
    try {
      if (!window.opener)
        throw new Error("Open Connect store from the PSA Founder app.");
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) throw new Error("Please sign in again.");
      const response = await fetch("/api/admin-crm-export", {
        headers: { Authorization: "Bearer " + session.access_token },
        cache: "no-store",
      });
      if (!response.ok)
        throw new Error(
          "Could not load store orders. Check your admin access and retry.",
        );
      const report = await response.json();
      window.opener.postMessage(
        { type: "psa-store-orders", report },
        founderOrigin,
      );
      setStatus(
        "Orders sent. Return to the Founder app to check the import result.",
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Could not sync orders.");
    } finally {
      setBusy(false);
    }
  }
  if (loading || roleLoading)
    return <p className="container py-10">Checking access…</p>;
  return (
    <main className="container max-w-lg space-y-5 py-10">
      <SEO
        title="Connect founder app"
        description="Private PSA store connection"
        path="/admin/crm-connect"
        noindex
      />
      <h1 className="text-2xl font-semibold">Connect PSA Founder</h1>
      {!user ? (
        <Link className="underline" to="/auth?redirect=/admin/crm-connect">
          Sign in to PSA
        </Link>
      ) : !isAdmin ? (
        <p>Administrator access is required.</p>
      ) : (
        <>
          <p>
            Share your store’s orders, customer identifiers and product line
            items with your private PSA CRM. Refresh this connection whenever
            you need current sales.
          </p>
          <button
            disabled={busy}
            onClick={share}
            className="rounded-lg bg-primary p-3 text-primary-foreground"
          >
            {busy ? "Loading orders…" : "Sync store orders"}
          </button>
        </>
      )}
      {status && <p role="status">{status}</p>}
    </main>
  );
}
