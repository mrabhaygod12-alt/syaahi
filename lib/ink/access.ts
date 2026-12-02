import { NextResponse } from "next/server";
import { currentUser, type Account } from "@/lib/auth/server";
import { collection, useMongo } from "@/lib/storage/mongo";
import { db } from "@/lib/db";
import { currentSubscription } from "@/lib/billing/subscriptions";
import { balance, grant, spend } from "@/lib/credits/store";

export const INK_SCAN_COST = 2;
export const INK_BATCH_ITEM_COST = 1;

function resolveUserId(userOrId: Account | string): string {
  return typeof userOrId === "string" ? userOrId : userOrId.id;
}

/** True when the account has an active paid subscription or a positive-amount paid order. */
export async function hasInkPlan(userOrId: Account | string): Promise<boolean> {
  const userId = resolveUserId(userOrId);
  if (!userId) return false;
  const subscription = await currentSubscription(userId);
  if (
    subscription &&
    subscription.currentEnd > Date.now() / 1000 &&
    !!subscription.lastPayment &&
    !["halted", "expired"].includes(subscription.status)
  ) {
    return true;
  }
  if (useMongo()) {
    return !!(await (await collection("orders")).findOne({
      user: userId,
      paid: true,
      amount: { $gt: 0 },
      paymentId: { $type: "string", $ne: "" },
    }));
  }
  return !!db()
    .prepare(
      "SELECT id FROM orders WHERE user_id=? AND paid=1 AND amount>0 AND payment_id IS NOT NULL AND payment_id<>'' LIMIT 1",
    )
    .get(userId);
}

/**
 * Cross-workspace entitlement (student & writer):
 * Unlocks via an active paid subscription, a paid historical order (`amount > 0`),
 * or sufficient wallet credits (`balance >= minCredits`, so welcome/admin credits work).
 */
export async function inkEntitled(
  userOrId: Account | string,
  minCredits = 1,
): Promise<boolean> {
  const userId = resolveUserId(userOrId);
  if (!userId) return false;
  if (await hasInkPlan(userId)) return true;
  const required = Math.max(1, Math.floor(minCredits));
  const walletCredits = await balance(userId);
  return walletCredits >= required;
}

/**
 * Returns an HTTP response when the account lacks authentication or entitlement,
 * or `null` when the request may proceed. Both `student` and `writer` workspaces are permitted.
 */
export async function inkAccessError(
  user: Account | null,
  requirePlan = true,
  minCredits = 1,
): Promise<NextResponse | null> {
  if (!user) {
    return NextResponse.json(
      { error: "Please sign in to use AI Ink." },
      { status: 401 },
    );
  }
  if (requirePlan && !(await inkEntitled(user, minCredits))) {
    const required = Math.max(1, Math.floor(minCredits));
    return NextResponse.json(
      {
        error:
          required > 1
            ? `AI Ink requires an active plan, a purchased pack, or at least ${required} credits.`
            : "AI Ink is included with an active plan, a purchased pack, or available wallet credits.",
        code: "INK_PLAN_REQUIRED",
        requiredCredits: required,
      },
      { status: 402 },
    );
  }
  return null;
}

export async function inkAccount(
  req: Request,
  requirePlan = true,
  minCredits = 1,
) {
  const user = await currentUser(req);
  const response = await inkAccessError(user, requirePlan, minCredits);
  if (response) return { response };
  return { user: user! };
}

export async function reserveInkCredits(
  userId: string,
  cost: number,
): Promise<{
  charged: number;
  remaining: number | null;
  mode: "plan" | "credits";
}> {
  if (await hasInkPlan(userId)) {
    return { charged: 0, remaining: null, mode: "plan" };
  }
  const units = Math.max(1, Math.floor(cost));
  const remaining = await spend(userId, units);
  return { charged: units, remaining, mode: "credits" };
}

export async function refundInkCredits(
  userId: string,
  amount: number,
  eventId: string,
): Promise<void> {
  if (!Number.isSafeInteger(amount) || amount <= 0) return;
  await grant(userId, amount, eventId);
}
