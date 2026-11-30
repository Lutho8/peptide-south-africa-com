import { useState, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";

type OrderAccess = { token: string; orderId?: never } | { orderId: string; token?: never };

export default function PaymentProofUpload(access: OrderAccess) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const file = new FormData(form).get("proof");
    if (!(file instanceof File) || !file.size || file.size > 3 * 1024 * 1024) {
      setMessage("Choose a PDF, JPG or PNG up to 3 MB.");
      return;
    }
    setBusy(true);
    setMessage("");
    try {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (access.orderId) {
        const { data } = await supabase.auth.getSession();
        if (!data.session) {
          setMessage("Sign in again to upload proof for your order.");
          return;
        }
        headers.Authorization = `Bearer ${data.session.access_token}`;
      }
      const encoded = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.readAsDataURL(file);
      });
      const response = await fetch("/api/eft-payment-proof", {
        method: "POST",
        headers,
        body: JSON.stringify({ ...access, file: encoded }),
        referrerPolicy: "no-referrer",
      });
      const result = await response.json();
      if (response.ok && result.received === true) {
        form.reset();
        setMessage("Proof received. We’ll email you when the bank deposit is matched.");
      } else {
        setMessage(result.error || "Upload failed. Try again or contact support.");
      }
    } catch {
      setMessage("Upload failed. Try again or contact support.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="mt-5 rounded-lg border p-4">
      <summary className="cursor-pointer text-sm font-semibold">Upload proof of payment (optional)</summary>
      <form className="mt-3 space-y-3 text-sm" onSubmit={upload}>
        <p>Already paid? A receipt can help us locate your deposit. PDF, JPG or PNG up to 3 MB.</p>
        <input name="proof" type="file" accept=".pdf,.jpg,.jpeg,.png" aria-label="Proof of payment file" required disabled={busy} className="block w-full min-w-0" />
        <button type="submit" disabled={busy} className="min-h-11 rounded-lg border px-4 font-semibold disabled:opacity-60">
          {busy ? "Uploading…" : "Submit proof"}
        </button>
        {message && <p role="status">{message}</p>}
      </form>
    </details>
  );
}
