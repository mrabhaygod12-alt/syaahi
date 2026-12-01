import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import { currentUser } from "@/lib/auth/server";
import { AlternateEmailError, verifyAlternateEmail } from "@/lib/auth/alternate-email";
import { rateLimit } from "@/lib/ratelimit";

export const POST = apiHandler(async (req: Request) => {
  const user = await currentUser(req);
  if (!user) return NextResponse.json({ error: "Sign in to the account that requested this email change." }, { status: 401 });
  const limited = await rateLimit(req, "alternate-email-verify", 8, 5 * 60000);
  if (limited) return limited;
  const body = await req.json().catch(() => null);
  try {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new AlternateEmailError("Verification link is invalid or expired.");
    const contact = await verifyAlternateEmail(user.id, body.token);
    return NextResponse.json({ contact: contact ? { email: contact.email, verifiedAt: contact.verifiedAt } : null });
  } catch (error) {
    if (error instanceof AlternateEmailError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
});
