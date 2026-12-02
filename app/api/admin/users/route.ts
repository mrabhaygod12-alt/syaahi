import { NextResponse } from "next/server";
import { apiHandler } from "@/lib/api-handler";
import { currentUser } from "@/lib/auth/server";
import { adminScopes } from "@/lib/auth/admin";
import {
  managedUsers,
  managedUserById,
  privateStudyDocumentCount,
  changeManagedUser,
  AdminInputError,
} from "@/lib/admin/accounts";
import { rateLimit } from "@/lib/ratelimit";
import {
  grantAdminCredits,
  recentAdminCreditLedger,
} from "@/lib/admin/credits";
import { audit, auditForTarget } from "@/lib/admin/audit";
import { activeSessions } from "@/lib/auth/session-security";
import { getAlternateEmail, maskContactEmail } from "@/lib/auth/alternate-email";
export const GET = apiHandler(async (req: Request) => {
  const u = await currentUser(req);
  if (!adminScopes(u).users)
    return NextResponse.json(
      { error: "Verified user administrator required." },
      { status: 403 },
    );
  const limited = await rateLimit(req, "admin-user-read", 60, 60000);
  if (limited) return limited;
  const url = new URL(req.url),
    id = url.searchParams.get("id");
  try {
    if (id) {
      const user = await managedUserById(id);
      if (!user)
        return NextResponse.json({ error: "User not found." }, { status: 404 });
      const { balance } = await import("@/lib/credits/store"),
        { userOrders } = await import("@/lib/billing/orders"),
        { listStories } = await import("@/lib/writing/stories"),
        { listTickets } = await import("@/lib/support");
      const { currentSubscription } = await import("@/lib/billing/subscriptions");
      const { countRecords } = await import("@/lib/workspace-records");
      const { indexSummary } = await import("@/lib/ink/source-index");
      const { inkEntitled } = await import("@/lib/ink/access");
      const [
        credits,
        orders,
        stories,
        tickets,
        subscription,
        creditLedger,
        sessions,
        studyDocuments,
        alternateContact,
        inkReportCount,
        inkBatchCount,
        inkIndexSources,
        hasInkAccess,
      ] = await Promise.all([
        balance(id),
        userOrders(id),
        listStories(id),
        listTickets(id),
        currentSubscription(id),
        recentAdminCreditLedger(id),
        activeSessions(id, null),
        privateStudyDocumentCount(id),
        getAlternateEmail(id),
        countRecords("ink-report", id),
        countRecords("ink-batch", id),
        indexSummary(id),
        inkEntitled(id, 1),
      ]);
      await audit(u!.id, id, "account.view");
      const adminEvents = await auditForTarget(id);
      const publishedStories = stories.filter((s) => s.status === "published");
      return NextResponse.json({
        user: { ...user, alternateContactEmail: maskContactEmail(alternateContact?.email), alternateContactVerifiedAt: alternateContact?.verifiedAt || null },
        activity: {
          credits, creditLedger, orders, subscription,
          storyCount: stories.length,
          publishedStoryCount: publishedStories.length,
          privateStudyDocumentCount: studyDocuments,
          inkReportCount,
          inkBatchCount,
          inkIndexSourceCount: inkIndexSources.length,
          inkEntitled: hasInkAccess,
          stories: publishedStories.slice(0, 10).map((s) => ({ id: s.id, title: s.title, status: s.status, updatedAt: s.updatedAt, slug: s.slug })),
          tickets,
          sessions: sessions.map((session) => ({ device: session.device, method: session.method, createdAt: session.createdAt, lastActiveAt: session.lastActiveAt, expiresAt: session.expiresAt, revoked: false })),
          adminEvents,
        },
      });
    }
    const query = {
      q: id || (url.searchParams.get("q") || "").trim(),
      status: url.searchParams.get("status") || "all",
      workspace: url.searchParams.get("workspace") || "all",
      role: url.searchParams.get("role") || "all",
      verified: url.searchParams.get("verified") || "all",
      sort: (url.searchParams.get("sort") || "created_desc") as any,
      cursor: url.searchParams.get("cursor") || undefined,
      limit: Number(url.searchParams.get("limit") || 25),
    };
    const page = await managedUsers(query);
    await audit(
      u!.id,
      "user-directory",
      "account.directory.view",
      `sort ${query.sort}; status ${query.status}; workspace ${query.workspace}; role ${query.role}; verified ${query.verified}; returned ${page.users.length}`,
    );
    return NextResponse.json(page);
  } catch (e) {
    if (!(e instanceof AdminInputError)) throw e;
    return NextResponse.json({ error: e.message }, { status: e.status });
  }
});
export const POST = apiHandler(async (req: Request) => {
  const u = await currentUser(req);
  if (!adminScopes(u).users)
    return NextResponse.json(
      { error: "Verified user administrator required." },
      { status: 403 },
    );
  const limited = await rateLimit(req, "admin-user-change", 20, 60000);
  if (limited) return limited;
  try {
    const body = await req.json();
    if (body?.action === "credit-grant")
      return NextResponse.json({
        grant: await grantAdminCredits(u!, body),
      });
    return NextResponse.json({
      control: await changeManagedUser(u!, body),
    });
  } catch (e) {
    if (!(e instanceof AdminInputError)) throw e;
    return NextResponse.json({ error: e.message }, { status: e.status });
  }
});
