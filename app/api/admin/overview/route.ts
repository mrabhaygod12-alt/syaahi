import { reviewList } from "@/lib/growth/reviews";
import { serviceStatus } from "@/lib/admin/services";
import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import { currentUser } from "@/lib/auth/server";
import { adminScopes } from "@/lib/auth/admin";
import { recentAudit } from "@/lib/admin/audit";
import { listReviewStories, listContentReports } from "@/lib/writing/stories";
import { listTickets } from "@/lib/support";
import { rateLimit } from "@/lib/ratelimit";
import { recentIncidents } from "@/lib/security/abuse";
import { listSecurityCases } from "@/lib/security/cases";
export const GET = apiHandler(async (req: Request) => {
  const u = await currentUser(req),
    scopes = adminScopes(u);
  if (!Object.values(scopes).some(Boolean))
    return NextResponse.json(
      { error: "Verified administrator access required." },
      { status: 403 },
    );
  const limited = await rateLimit(req, "admin-overview", 30, 60000);
  if (limited) return limited;
  const verifiedSecurityScope = scopes.security && u?.adminAuthenticated === true && !!u.adminMfaEnrolled;
  const [review, reports, tickets, events, feedback, services, securityIncidents, securityCases] =
    await Promise.all([
      scopes.editorial ? listReviewStories() : [],
      scopes.editorial ? listContentReports() : [],
      scopes.support ? listTickets() : [],
      scopes.users ? recentAudit() : [],
      scopes.editorial ? reviewList("pending") : [],
      scopes.users ? serviceStatus() : null,
      verifiedSecurityScope ? recentIncidents() : [],
      verifiedSecurityScope ? listSecurityCases(u!) : [],
    ]);
  return NextResponse.json({
    scopes,
    reviewQueue: review.length,
    pendingReviews: feedback.length,
    services,
    openReports: reports.filter((t) => t.status === "open").length,
    activeTickets: tickets.filter(
      (t) => !["resolved", "closed"].includes(t.status),
    ).length,
    flaggedSecurityIncidents: securityIncidents.length,
    pendingSecurityCases: securityCases.filter((item) => item.status === "pending_approval").length,
    countsLimitedTo: 100,
    audit: events,
  });
});
