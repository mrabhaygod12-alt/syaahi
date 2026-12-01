import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextRequest } from "next/server";

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "syaahi-admin-control-room-"));
process.env.DATA_BACKEND = "sqlite";
process.env.MONGODB_URI = "";
delete process.env.VERCEL;
process.env.TRUST_PROXY_HEADERS = "false";
process.env.APP_ROLE = "all";
process.env.ADMIN_MFA_ENFORCE = "1";
process.env.ADMIN_MFA_KEY = Buffer.alloc(32, 41).toString("base64");
process.env.SECURITY_EVIDENCE_KEY = Buffer.alloc(32, 97).toString("base64");
process.env.SECURITY_HASH_SALT = "control-room-test-hash-salt";
process.env.BACKEND_PROXY_SECRET = "test-backend-proxy-secret-with-more-than-32-characters";
process.env.ADMIN_EMAILS = "control-root@example.test,control-reviewer@example.test";
process.env.WORKER_MODE = "external";

async function main() {
  let replica: any;
  if (process.argv.includes("--mongo")) {
    const { MongoMemoryReplSet } = await import("mongodb-memory-server");
    replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    process.env.MONGODB_URI = replica.getUri();
    process.env.DATA_BACKEND = "mongo";
  }
  try {
    const auth = await import("../lib/auth/server");
    const mfa = await import("../lib/auth/admin-mfa");
    const accounts = await import("../lib/admin/accounts");
    const sessions = await import("../lib/auth/session-security");
    const alternate = await import("../lib/auth/alternate-email");
    const evidence = await import("../lib/security/evidence");
    const abuse = await import("../lib/security/abuse");
    const cases = await import("../lib/security/cases");
    const { adminEligibility, adminScopes } = await import("../lib/auth/admin");
    const { markEmailVerified } = await import("../lib/billing/rewards");
    const root = await auth.register("Control Root", "control-root@example.test", "root-control-password");
    const reviewer = await auth.register("Control Reviewer", "control-reviewer@example.test", "review-control-password");
    const learner = await auth.register("Control Learner", "control-learner@example.test", "learner-control-password");
    for (const user of [root, reviewer, learner]) await markEmailVerified(user.id);
    const cookieFor = async (user: any) => (await auth.startSession(user, new Request("https://www.syaahii.in", { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/132.0" } }))).headers.get("set-cookie")!.split(";")[0];
    const rootCookie = await cookieFor(root), reviewerCookie = await cookieFor(reviewer), learnerCookie = await cookieFor(learner);
    const req = (path: string, body?: unknown, cookie = rootCookie, extra: Record<string, string> = {}) => new NextRequest("https://www.syaahii.in" + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { origin: "https://www.syaahii.in", cookie, "content-type": "application/json", ...extra },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const actorFor = async (cookie: string) => (await auth.currentUser(req("/api/auth", undefined, cookie)))!;
    async function enroll(cookie: string, password: string) {
      const current = await actorFor(cookie);
      const setup = await mfa.beginMfa(current, req("/api/admin/mfa", undefined, cookie), password);
      await mfa.confirmMfa(current, req("/api/admin/mfa", undefined, cookie), setup.id, mfa.totp(setup.secret));
      return actorFor(cookie);
    }
    const rootActor = await enroll(rootCookie, "root-control-password");
    const reviewerActor = await enroll(reviewerCookie, "review-control-password");
    assert.equal(adminScopes(rootActor).security, true);
    assert.equal(adminScopes(await actorFor(learnerCookie)).security, false);
    assert.equal(adminEligibility({ ...learner, adminRole: "security" }).security, true);
    assert.equal(adminEligibility({ ...learner, adminRole: "security" }).users, false, "Security scope is separate from user administration.");

    const firstPage = await accounts.managedUsers({ limit: 1, sort: "id_asc" });
    assert.equal(firstPage.users.length, 1);
    assert.ok(firstPage.nextCursor, "The directory returns a stable next cursor.");
    const nextPage = await accounts.managedUsers({ limit: 1, sort: "id_asc", cursor: firstPage.nextCursor! });
    assert.equal(nextPage.users.length, 1);
    assert.notEqual(firstPage.users[0].id, nextPage.users[0].id);
    await assert.rejects(() => accounts.managedUsers({ limit: 1, sort: "id_asc", cursor: firstPage.nextCursor!, q: "different-filter" }), /expired|refresh/i, "Cursors are bound to the selected filters.");
    const stableId = await accounts.managedUserById(learner.id);
    assert.equal(stableId?.id, learner.id);

    const pending = await alternate.requestAlternateEmail(learner.id, learner.email, "learner-contact@example.test");
    assert.equal(await alternate.getAlternateEmail(learner.id), null, "A pending address is not shown as verified.");
    const verified = await alternate.verifyAlternateEmail(learner.id, pending.token);
    assert.equal(verified?.email, "learner-contact@example.test");
    await assert.rejects(() => alternate.verifyAlternateEmail(learner.id, pending.token), /invalid or expired/i, "A verification token cannot be replayed.");
    const expired = await alternate.requestAlternateEmail(learner.id, learner.email, "learner-next-contact@example.test");
    if (process.env.DATA_BACKEND === "mongo") await (await import("../lib/storage/mongo")).collection("alternate_email_tokens").then((col) => col.updateOne({ user: learner.id }, { $set: { expiresAt: new Date(Date.now() - 1) } }));
    else (await import("../lib/db")).db().prepare("UPDATE alternate_email_tokens SET expires=0 WHERE user_id=?").run(learner.id);
    await assert.rejects(() => alternate.verifyAlternateEmail(learner.id, expired.token), /invalid or expired/i, "Expired alternate-email tokens are rejected.");
    assert.equal((await alternate.getAlternateEmail(learner.id))?.email, "learner-contact@example.test", "A failed email change preserves the current verified contact.");

    const sessionId = sessions.sessionKey(req("/api/auth"))!;
    const beforeSession = (await sessions.activeSessions(root.id, sessionId))[0];
    assert.ok(beforeSession.createdAt && beforeSession.lastActiveAt);
    const activityBase = Date.now();
    await sessions.touchSession(sessionId, root.id, activityBase + 6 * 60000);
    const touched = (await sessions.activeSessions(root.id, sessionId))[0];
    assert.notEqual(touched.lastActiveAt, beforeSession.lastActiveAt, "Session activity is recorded after five minutes.");
    await sessions.touchSession(sessionId, root.id, activityBase + 7 * 60000);
    const throttled = (await sessions.activeSessions(root.id, sessionId))[0];
    assert.equal(throttled.lastActiveAt, touched.lastActiveAt, "Session activity writes are throttled to five minutes.");

    const trapReq = (ip: string) => new Request("https://www.syaahii.in/api/security/trap", { headers: { "x-syaahi-proxy": process.env.BACKEND_PROXY_SECRET!, "x-syaahi-client-ip": ip } });
    const untrustedReq = new Request("https://www.syaahii.in/api/security/trap", { headers: { "x-syaahi-client-ip": "8.8.8.8" } });
    const untrustedId = createHash("sha256").update("untrusted-proxy-test").digest("hex");
    assert.equal(await evidence.captureIncidentEvidence(untrustedReq, untrustedId), false, "An untrusted client IP header cannot become incident evidence.");
    for (let i = 0; i < 12; i++) await abuse.recordTrap(trapReq("8.8.8.8"), "path-probe");
    const flagged = await evidence.listIncidentEvidence();
    assert.equal(flagged.length, 1, "Raw IP capture starts only after the flagged-event threshold.");
    const retainedFor = Date.parse(flagged[0].expiresAt!) - Date.parse(flagged[0].createdAt);
    assert.ok(Math.abs(retainedFor - 90 * 86400000) < 100, "Incident evidence expires after 90 days.");
    assert.equal(flagged[0].vpnProxy.status, "unknown");
    assert.equal(flagged[0].region, null);
    const decrypted = await evidence.readIncidentEvidence(flagged[0].id);
    assert.deepEqual(decrypted, { available: true, ip: "8.8.8.8" });
    process.env.SECURITY_EVIDENCE_KEY = "";
    assert.equal((await evidence.readIncidentEvidence(flagged[0].id)).available, false, "Evidence fails closed when the decryption key is unavailable.");
    assert.equal(await evidence.captureIncidentEvidence(trapReq("9.9.9.9"), untrustedId), false, "Evidence is not captured when the encryption key is missing.");
    process.env.SECURITY_EVIDENCE_KEY = Buffer.alloc(32, 97).toString("base64");
    for (let i = 0; i < 12; i++) await abuse.recordTrap(trapReq("1.1.1.1"), "form-trap");
    const multiple = await evidence.listIncidentEvidence();
    assert.equal(multiple.length, 2);

    const pendingCase = await cases.createSecurityCase(rootActor, {
      targetId: learner.id,
      authority: "Synthetic issuing authority",
      reference: `CASE-${randomUUID()}`,
      verificationNotes: "Synthetic test verifies issuer callback and signed request record.",
      scopes: ["account_profile", "sessions", "security_evidence"],
      evidenceIds: [flagged[0].id],
    });
    assert.equal(pendingCase.approvals.length, 1);
    await assert.rejects(() => cases.approveSecurityCase(rootActor, pendingCase.id, "Same administrator cannot approve their own case."), /distinct MFA-verified/i);
    await assert.rejects(() => cases.exportSecurityCase(rootActor, pendingCase.id), /two distinct/i, "Unapproved cases cannot be exported.");
    await assert.rejects(() => cases.approveSecurityCase({ ...reviewerActor, adminAuthenticated: false }, pendingCase.id, "Expired MFA cannot approve this case."), /Fresh MFA-verified/i, "An expired MFA step-up cannot approve a disclosure.");
    const approvedCase = await cases.approveSecurityCase(reviewerActor, pendingCase.id, "Checked the test authority response and signed request.");
    assert.equal(approvedCase.status, "approved");
    assert.equal(new Set(approvedCase.approvals.map((item) => item.actor)).size, 2);
    const exportReport = await cases.exportSecurityCase(rootActor, pendingCase.id);
    assert.equal((exportReport.data as any).securityEvidence[0].publicIp, "8.8.8.8");
    const { checksum, exportedAt, ...unsigned } = exportReport;
    void exportedAt;
    assert.equal(checksum.value, createHash("sha256").update(JSON.stringify(unsigned)).digest("hex"));

    const held = await cases.createSecurityCase(rootActor, {
      authority: "Synthetic issuing authority",
      reference: `HOLD-${randomUUID()}`,
      verificationNotes: "Synthetic test verifies the record and preservation period.",
      scopes: ["security_evidence"],
      evidenceIds: [multiple[1].id],
      requestLegalHold: true,
      legalHoldReason: "Preserve this synthetic incident while the test case remains open.",
    });
    const heldApproved = await cases.approveSecurityCase(reviewerActor, held.id, "Reviewed the requested preservation scope and case record.");
    assert.equal(heldApproved.legalHold.active, true);
    const heldEvidence = (await evidence.listIncidentEvidence()).find((item) => item.id === multiple[1].id);
    assert.equal(heldEvidence?.legalHold, true, "A legal hold prevents normal evidence expiry.");
    assert.equal(heldEvidence?.expiresAt, null, "Held evidence is shown without a false expiry date.");

    const expiryTestId = multiple[0].id;
    if (process.env.DATA_BACKEND === "mongo") {
      await (await import("../lib/storage/mongo")).collection("security_evidence").then((col) => col.updateOne({ _id: expiryTestId }, { $set: { expiresAt: new Date(Date.now() - 1) } }));
    } else {
      (await import("../lib/db")).db().prepare("UPDATE security_evidence SET expires_at=0 WHERE id=?").run(expiryTestId);
    }
    assert.equal(await evidence.expiredEvidenceBeforeDelete(), 1, "Expired incident evidence is deleted after its audit entry is written.");
    assert.equal((await evidence.listIncidentEvidence()).some((item) => item.id === expiryTestId), false);
    const auditEntries = await (await import("../lib/admin/audit")).auditForTarget(expiryTestId);
    assert.ok(auditEntries.some((event) => event.action === "security.evidence.expire"));

    console.log(`Admin control room checks passed (${process.env.DATA_BACKEND}).`);
  } finally {
    if (replica) {
      const { mongo } = await import("../lib/storage/mongo");
      await (await mongo()).client.close();
      await replica.stop();
    }
  }
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
