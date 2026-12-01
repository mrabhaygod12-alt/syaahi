"use client";
import { useEffect, useState } from "react";
import { requestJson } from "@/lib/http-client";
import "./AlternateEmailSettings.css";

type Contact = { email: string; verifiedAt: string } | null;
export default function AlternateEmailSettings() {
  const [contact, setContact] = useState<Contact>(null);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const result = await requestJson("/api/user/alternate-email");
        if (!result.response.ok) throw new Error(result.data.error || "Could not load contact email.");
        if (live) setContact(result.data.contact);
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : "Could not load contact email.");
      } finally { if (live) setLoaded(true); }
    };
    void load();
    const match = location.hash.match(/^#alternate-email=([a-f0-9]{64})$/);
    if (match) {
      history.replaceState(null, "", location.pathname + location.search);
      setBusy(true);
      requestJson("/api/user/alternate-email/verify", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: match[1] }),
      }).then((result) => {
        if (!result.response.ok) throw new Error(result.data.error || "That verification link expired.");
        if (live) { setContact(result.data.contact); setMessage("Alternate contact email verified."); }
      }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "Could not verify that address."); })
        .finally(() => { if (live) setBusy(false); });
    }
    return () => { live = false; };
  }, []);
  async function change(method: "POST" | "DELETE") {
    setBusy(true); setError(""); setMessage("");
    try {
      const result = await requestJson("/api/user/alternate-email", {
        method,
        ...(method === "POST" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) } : {}),
      });
      if (!result.response.ok) throw new Error(result.data.error || "Could not update contact email.");
      if (method === "POST") setMessage(`Verification link sent to ${result.data.email}. It expires in one hour.`);
      else { setContact(null); setMessage("Alternate contact email removed."); setEmail(""); }
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update contact email."); }
    finally { setBusy(false); }
  }
  return (
    <section className="card alternate-email-settings" aria-labelledby="alternate-email-title">
      <p className="eyebrow">CONTACT DETAILS</p>
      <h2 id="alternate-email-title">Alternate contact email</h2>
      <p>This verified address is for contact only. It cannot be used to sign in or recover your account. Only you can see the full address in your settings.</p>
      {!loaded ? <p role="status">Loading contact email…</p> : contact ? (
        <div className="alternate-email-current">
          <p><strong>{contact.email}</strong><br /><small>Verified {new Date(contact.verifiedAt).toLocaleDateString()}</small></p>
          <button className="btn light" type="button" disabled={busy} onClick={() => void change("DELETE")}>Remove address</button>
        </div>
      ) : (
        <form onSubmit={(event) => { event.preventDefault(); void change("POST"); }}>
          <label htmlFor="alternate-contact-email">Email address</label>
          <input id="alternate-contact-email" type="email" autoComplete="email" maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
          <button className="btn dark" type="submit" disabled={busy || !email.trim()}>{busy ? "Sending…" : "Send verification link"}</button>
        </form>
      )}
      {message && <p className="alternate-email-message" role="status">{message}</p>}
      {error && <p className="alternate-email-error" role="alert">{error}</p>}
    </section>
  );
}
