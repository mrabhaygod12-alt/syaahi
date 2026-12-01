import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import { currentUser } from "@/lib/auth/server";
import { adminScopes } from "@/lib/auth/admin";
import { createSecurityCase, listSecurityCases, SecurityCaseError } from "@/lib/security/cases";
import { rateLimit } from "@/lib/ratelimit";

export const GET = apiHandler(async (req: Request) => {
  const user = await currentUser(req);
  if (!adminScopes(user).security) return NextResponse.json({ error: "MFA-verified security access required." }, { status: 403 });
  const limited = await rateLimit(req, "admin-security-cases-read", 30, 60000);
  if (limited) return limited;
  try { return NextResponse.json({ cases: await listSecurityCases(user!) }); }
  catch (error) {
    if (error instanceof SecurityCaseError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
});

export const POST = apiHandler(async (req: Request) => {
  const user = await currentUser(req);
  if (!adminScopes(user).security) return NextResponse.json({ error: "MFA-verified security access required." }, { status: 403 });
  const limited = await rateLimit(req, "admin-security-case-create", 5, 60000);
  if (limited) return limited;
  const body = await req.json().catch(() => null);
  try { return NextResponse.json({ case: await createSecurityCase(user!, body) }, { status: 201 }); }
  catch (error) {
    if (error instanceof SecurityCaseError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
});
