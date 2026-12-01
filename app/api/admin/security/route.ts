import { NextRequest, NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import { currentUser } from "@/lib/auth/server";
import { adminEligibility, adminScopes } from "@/lib/auth/admin";
import { recentIncidents } from "@/lib/security/abuse";
import { evidenceKeyConfigured, listIncidentEvidence } from "@/lib/security/evidence";
import { listSecurityCases } from "@/lib/security/cases";
import { rateLimit } from "@/lib/ratelimit";
export const GET = apiHandler(async (req: NextRequest) => {
  const user = await currentUser(req);
  if (!adminEligibility(user).security)
    return NextResponse.json({ error: "Not available." }, { status: 403 });
  const limited = await rateLimit(req, "admin-security-read", 30, 60000);
  if (limited) return limited;
  if (!adminScopes(user).security || user?.adminAuthenticated !== true || !user.adminMfaEnrolled)
    return NextResponse.json({ incidents: [], evidence: [], cases: [], needsMfa: true, evidenceKeyConfigured: evidenceKeyConfigured() });
  const [incidents, evidence, cases] = await Promise.all([
    recentIncidents(), listIncidentEvidence(), listSecurityCases(user!),
  ]);
  await (await import("@/lib/admin/audit")).audit(user!.id, "security-console", "security.queue.view", "Viewed incident and evidence metadata.");
  const evidenceIds = new Set(evidence.map((item) => item.id));
  return NextResponse.json({
    incidents: incidents.map((incident) => ({ ...incident, evidenceAvailable: evidenceIds.has(incident.id) })),
    evidence, cases, needsMfa: false, evidenceKeyConfigured: evidenceKeyConfigured(),
  });
});
