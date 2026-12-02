"use client";
import { useEffect, useState } from "react";
import {
  MONTHLY_PLANS,
  STUDENT_MONTHLY_TIERS,
} from "@/lib/billing/subscription-plans";
import { requestJson } from "@/lib/http-client";
import { PACKS, STUDENT_CREDIT_PACKS } from "@/lib/billing/packs";
export default function PricingClient() {
  const [balance, setBalance] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    requestJson("/api/credits")
      .then(({ response, data }) => {
        if (alive && response.ok) setBalance(data.balance);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return (
    <div className="container pricing-page">
      <p className="eyebrow">Plans for learning and creating</p>
      <h1>A small pack, or a monthly routine.</h1>
      <p>
        Use credits for notes, assignments, presentations, and metered AI Ink
        3.0 checks. Practise recall and return to your saved lessons with any
        plan.
      </p>
      {balance !== null && (
        <p>
          Your balance: <strong>{balance} credits</strong>.{" "}
          <a href="/account/billing">Manage billing</a>
        </p>
      )}
      <div className="monthly-plans">
        <article className="card">
          <h2>Free</h2>
          <p className="plan-price">₹0</p>
          <strong>19 credits after email verification</strong>
          <p>Start with notes, recall practice and presentations.</p>
          <ul>
            <li>All core study tools</li>
            <li>Up to 6 slides per presentation</li>
            <li>Saved lessons, quizzes and flashcards</li>
            <li>Assignment Studio (8 credits per 1–40 page draft)</li>
            <li>AI Ink 3.0 metered scans (2 credits/scan; 1 credit/batch file)</li>
          </ul>
          <a className="btn light" href="/signup">
            Start free
          </a>
        </article>
        {STUDENT_CREDIT_PACKS.map((id) => (
          <article className="card" key={id}>
            <h2>
              {id === "try" ? "Try" : id === "starter" ? "Starter" : "Popular"}
            </h2>
            <p className="plan-price">
              ₹{PACKS[id].inr}
              <small>one-time</small>
            </p>
            <strong>{PACKS[id].credits} generation credits</strong>
            <p>
              No subscription, no autopay. Your saved lessons and recall tools
              stay available.
            </p>
            <ul>
              <li>
                Unlocks AI Ink 3.0 (AI Authorship + Originality + Batch Scans +
                Forensic PDFs)
              </li>
              <li>Assignment Studio & Presentation credits across workspaces</li>
            </ul>
            <a className="btn dark" href={`/checkout/${id}`}>
              Buy {PACKS[id].credits} credits
            </a>
          </article>
        ))}
        {STUDENT_MONTHLY_TIERS.map((id) => {
          const plan = MONTHLY_PLANS[id];
          return (
            <article className="card" key={id}>
              <h2>{plan.label}</h2>
              <p className="plan-price">
                ₹{plan.inr}
                <small>/month</small>
              </p>
              <strong>{plan.credits} credits each paid month</strong>
              <p>For a larger monthly generation workload.</p>
              <ul>
                <li>All core study tools</li>
                <li>Up to {plan.maxSlides} slides per presentation</li>
                <li>No watermark on exported PPTX</li>
                <li>
                  AI Ink 3.0 included (AI Authorship, Originality, Batch Scans
                  & QR-verified Forensic PDFs)
                </li>
                <li>Assignment Studio (8 credits per 1–40 page draft)</li>
              </ul>
              <a className="btn dark" href={`/subscribe/${id}`}>
                Choose {plan.label}
              </a>
            </article>
          );
        })}
        <article className="card">
          <h2>Team</h2>
          <p className="plan-price">Let’s talk</p>
          <p>For an institution, teaching team or professional group.</p>
          <ul>
            <li>Discuss seats and workspace requirements</li>
            <li>Agree on billing and support before rollout</li>
            <li>No automatic purchase</li>
          </ul>
          <a className="btn light" href="/enterprise">
            Contact sales
          </a>
        </article>
      </div>
      <section className="card">
        <h2>What every plan includes</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Feature</th>
                <th>Free / Try / Starter / Popular / Max</th>
                <th>Credit use</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Handwritten-style notes, PDF templates, source appendix</td>
                <td>Included</td>
                <td>1 credit per generated note section</td>
              </tr>
              <tr>
                <td>Editable PPTX presentations</td>
                <td>Included, slide limit varies by plan</td>
                <td>5 credits per completed deck</td>
              </tr>
              <tr>
                <td>Lesson flashcards, quizzes, source view and progress</td>
                <td>Included for your lessons</td>
                <td>No additional deck charge</td>
              </tr>
              <tr>
                <td>
                  Assignment Studio (Crossref/OpenAlex research, outline, A4
                  PDF/DOCX & up to 10 revisions)
                </td>
                <td>Included across all plans (1–40 content pages)</td>
                <td>8 credits flat per assignment</td>
              </tr>
              <tr>
                <td>
                  AI Ink 3.0 (AI Authorship + Originality + Batch Scans +
                  Forensic PDFs)
                </td>
                <td>
                  Credit-metered on Free; included on paid packs & Max across
                  Student & Writer workspaces
                </td>
                <td>
                  2 credits/scan or 1 credit/batch file on Free; 0 extra credits
                  with a paid pack or Max (rate-limited)
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="small">
          Only Max ₹399 is a new monthly subscription. ₹9/₹39/₹79 are one-time
          credit purchases. Max renews in INR until cancelled, for up to 120
          billing cycles. Unused credits remain in your wallet; cancellation
          stops future renewals. There is no unlimited generation allowance.
          Previously purchased credits and receipts stay available.
        </p>
      </section>
      <section className="pricing-faq">
        <h2>Billing questions</h2>
        <details>
          <summary>When do monthly credits arrive?</summary>
          <p>
            After Razorpay confirms a captured payment for your monthly invoice.
            Authorising a mandate alone does not add credits.
          </p>
        </details>
        <details>
          <summary>How do I cancel?</summary>
          <p>
            Open Billing and choose Cancel renewal. An active subscription
            cancels at the end of its current cycle. Your existing credits
            remain.
          </p>
        </details>
        <details>
          <summary>What happens if generation fails?</summary>
          <p>
            Unused note credits are returned under the generation rules. A
            failed presentation returns its 5-credit charge, and failed
            Assignment or metered AI Ink scan/batch items refund their charged
            credits automatically.
          </p>
        </details>
        <details>
          <summary>Can I pay in another currency?</summary>
          <p>
            These monthly plans currently bill in INR. International
            availability depends on your payment method and Razorpay account
            approval.
          </p>
        </details>
        <p>
          <a href="/refunds">Refund policy</a> · <a href="/terms">Terms</a> ·{" "}
          <a href="/payments">Past payment receipts</a>
        </p>
      </section>
    </div>
  );
}
