import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import { currentUser } from "@/lib/auth/server";
import { cancelAlternateEmailRequest, getAlternateEmail, removeAlternateEmail, requestAlternateEmail, AlternateEmailError } from "@/lib/auth/alternate-email";
import { rateLimit } from "@/lib/ratelimit";

export const GET = apiHandler(async (req: Request) => {
  const user = await currentUser(req);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  const limited = await rateLimit(req, "alternate-email-read", 30, 60000);
  if (limited) return limited;
  const contact = await getAlternateEmail(user.id);
  return NextResponse.json({ contact: contact ? { email: contact.email, verifiedAt: contact.verifiedAt } : null });
});

export const POST = apiHandler(async (req: Request) => {
  const user = await currentUser(req);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  const limited = await rateLimit(req, "alternate-email-request", 3, 60 * 60000);
  if (limited) return limited;
  const body = await req.json().catch(() => null);
  try {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AlternateEmailError("Enter a valid contact email.");
    if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM || !process.env.NEXT_PUBLIC_APP_URL)
      return NextResponse.json({ error: "Contact email verification is temporarily unavailable." }, { status: 503 });
    const pending = await requestAlternateEmail(user.id, user.email, body.email);
    const link = new URL("/profile", process.env.NEXT_PUBLIC_APP_URL);
    link.hash = `alternate-email=${pending.token}`;
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM,
        to: [pending.email],
        subject: "Verify your alternate Syaahi contact email",
        text: `Confirm this address as a contact-only email for your Syaahi account. It cannot be used to sign in or recover your account. This link expires in one hour and works only while signed in to the requesting account:\n${link.href}\nIf you did not request this, ignore this message.`,
      }),
      signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    if (!response?.ok) {
      await cancelAlternateEmailRequest(user.id);
      return NextResponse.json({ error: "We could not send the verification email. Please try again later." }, { status: 502 });
    }
    return NextResponse.json({ sent: true, email: pending.email, expiresAt: pending.expiresAt }, { status: 202 });
  } catch (error) {
    if (error instanceof AlternateEmailError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
});

export const DELETE = apiHandler(async (req: Request) => {
  const user = await currentUser(req);
  if (!user) return NextResponse.json({ error: "Please sign in." }, { status: 401 });
  const limited = await rateLimit(req, "alternate-email-remove", 5, 60000);
  if (limited) return limited;
  await removeAlternateEmail(user.id);
  return NextResponse.json({ removed: true });
});
