import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import { currentUser } from "@/lib/auth/server";
import { adminScopes } from "@/lib/auth/admin";
import { approveSecurityCase, SecurityCaseError } from "@/lib/security/cases";
import { rateLimit } from "@/lib/ratelimit";

export const POST = apiHandler(async (req: Request, context: { params: Promise<{ id: string }> }) => {
  const user = await currentUser(req);
  if (!adminScopes(user).security) return NextResponse.json({ error: "MFA-verified security access required." }, { status: 403 });
  const limited = await rateLimit(req, "admin-security-case-approve", 5, 60000);
  if (limited) return limited;
  const { id } = await context.params;
  const body = await req.json().catch(() => null);
  try { return NextResponse.json({ case: await approveSecurityCase(user!, id, body?.reviewerNote) }); }
  catch (error) {
    if (error instanceof SecurityCaseError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
});
