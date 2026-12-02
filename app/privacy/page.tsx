import { pageMeta } from "@/lib/seo";
export const metadata = pageMeta({
  title: "Privacy Policy",
  description:
    "Read how Syaahi handles account details, study material, AI processing, payments and privacy requests.",
  path: "/privacy",
});
import { PageHero, Prose, H } from "@/components/site";
const sections = [
  [
    "AI Ink document checks",
    "AI Ink stores extracted submission text, comparison excerpts and private report snapshots with your account. It does not add papers to a shared student repository. Sources explicitly added to your private index retain their text and fingerprints until removed; deleting a source does not remove excerpts in older reports. Research discovery is off by default: enabling it sends selected excerpts to OpenAlex and Crossref to retrieve available abstracts. Optional web discovery sends selected excerpts to a configured search provider; DOI verification sends identifiers to Crossref and a licensed Scopus integration when configured. External detector models are off by default; when enabled for a scan, the full submitted text is sent to configured detector services, which may include a separately hosted model endpoint. The optional AI writing-pattern critique is also off by default and sends up to 5,500 characters to the configured AI provider; its qualitative rating is included as one low-weight signal in the report ensemble. Writing-pattern scores are heuristic indicators, not probabilities, estimates of AI-written words, or confidence intervals, and none of these checks can prove who wrote a document. Figures and images are not assessed. Importing a public article URL contacts that site after network-address and robots checks. PDF exports are generated on the application server using bundled fonts. Your private reports are excluded from public indexing.",
  ],
  [
    "Writer images, workspace preference and presentations",
    "We store your selected student or writer starting workspace, rich-text drafts, up to ten saved draft versions, and uploaded writer images. Images are resized and re-encoded to WebP without original metadata, and remain private until referenced in an approved public guide. Publication makes the guide and its referenced images publicly accessible; takedown revokes future access. Presentation briefs, reference text, outlines, slides, language, template, generation status and speaker notes are saved privately under your account. Generating slides sends the submitted text to a configured AI provider. PPTX downloads remain on your device once downloaded. Subscription records include plan, mandate/subscription and invoice/payment identifiers, paid period, cancellation status and ledger events. Payment credentials remain with Razorpay.",
  ],
  [
    "Textbook retrieval and voice practice",
    "Textbook uploads store extracted page text and page numbers privately under your account. When vector search is enabled, excerpts are sent to Gemini for embeddings; Qdrant stores vectors and account/document identifiers for account-scoped retrieval. Deleting a textbook immediately revokes access and clears extracted text; vector deletion is retried by the background worker. Live interview practice streams microphone audio directly to Gemini only during the session. Syaahi does not save raw audio recordings. Transcripts remain temporary unless you explicitly choose Save privately. Up to 20 saved sessions retain the target role, transcript, save time and any requested coaching report. Creating a report sends the saved transcript to a configured AI provider. You can delete a saved session and report from its page; this removes the active application record, not independent provider records, backups or downloaded copies.",
  ],
  [
    "Campus and institution applications",
    "Applications store your account name and email, institution, programme, proposal, requested seat count, consent and review status. Authorised administrators can review these details and retain an internal decision history. Contact Support to request correction or deletion. Submission or acceptance does not itself create an employment relationship or an institutional partnership.",
  ],
  [
    "Email verification and rewards",
    "Email verification stores a hashed, one-hour token and your verification time. When email delivery is configured, Resend processes the recipient address and verification message. Google accounts are verified using the confirmed Google identity. Referral reward balances and transfer events are stored separately from the study wallet; verification can qualify the inviter for a promotional reward. Neither verification tokens nor reward credits are cash.",
  ],
  [
    "Terms acceptance and support",
    "Password and Google sign-in require explicit acceptance of the current Terms. We save the accepted version and time with your account. Support tickets retain your subject, category, messages, status and timestamps; you and authorised support staff can access them. Do not include passwords, API keys or payment card details in tickets.",
  ],
  [
    "Account and session data",
    "The service stores your name, primary email address, salted password hash, and account creation time. Passwords are not stored as plaintext. A hashed session token and expiry are stored on the server; a session cookie signs you in for up to seven days. Session device class, creation time, and last activity are recorded for session management; activity timestamps are updated at most once every five minutes per active session. Ordinary sign-ins do not store a raw IP address. An optional alternate contact email is stored only after you verify it and is not a sign-in or recovery credential; Resend processes the verification message when configured.",
  ],
  [
    "Security incidents and legal requests",
    "A short-lived, rotating salted IP hash may be used to limit repeated abusive requests. Raw public IP evidence is captured only when a defined security incident reaches its flag threshold and only if the installation has configured a dedicated encryption key. It is encrypted at rest and scheduled for deletion after 90 days unless a case-specific, reviewed legal hold is approved; if the key is missing or invalid, raw IP evidence is not retained. Approximate IP-derived region and VPN/proxy assessment are unavailable unless an operator configures a named provider and updates this notice; without one they are shown as unknown. A legal-request export is manually verified, limited to a recorded case scope, requires approval by two distinct MFA-verified administrators, and is audit-logged. Syaahi does not automatically send account data to authorities or provide bulk profile exports.",
  ],
  [
    "Google sign-in",
    "When configured, Google sign-in uses Supabase to verify your identity. We store the verified identity identifier, name and email, then issue an application session. A matching password account is not automatically merged. Supabase and Google handle their respective authentication records under their own policies.",
  ],
  [
    "Shared lessons and reviews",
    "Folders, quiz attempts, flashcard review dates, collaborator membership and section comments are saved to your account. Anyone holding an active share link can read its generated notes. Joining requires an account; editor links allow editing. Shared lessons exclude the original private source text and source link. Revocation stops future access through that invitation but cannot recall copies already made.",
  ],
  [
    "Referrals",
    "Referral codes link a new account to an inviter. We record eligibility and verified reward events. The referral dashboard shows counts rather than referred users’ email addresses.",
  ],
  [
    "Material and generated content",
    "The app stores lesson topics, extracted source text, source links, generated sections, selected language, and study progress. Uploaded files are processed for extraction; the original uploaded file is not intentionally retained by the application. Extracted text is retained inside a saved lesson until that lesson is deleted.",
  ],
  [
    "Writer Studio and community guides",
    "Writer Studio stores a draft’s title, summary, body, tags, review status, review note, and publication date. Drafts and guides awaiting review are visible to their author and authorised editors. A guide made public displays the submitted author name, title, text, tags, and publication date. Do not put private personal information, credentials, or confidential material in a guide intended for publication.",
  ],
  [
    "Interview practice context",
    "AI interview practice can process an answer, optional target role, and optional job requirements to produce feedback. This context is sent to the configured AI provider for that request and should not contain confidential interview questions, passwords, identity documents, or sensitive personal information.",
  ],
  [
    "AI processing",
    "Relevant note prompts and excerpts are sent to configured AI providers. Groq and Gemini are the default supported route; additional providers can be enabled by the operator. Screenshot extraction uses Gemini; audio transcription uses Gemini when configured. Downloadable study speech uses Gemini; chat voice playback also uses Gemini. Providers apply their own retention and training terms, and free tiers may differ from paid tiers. Do not submit confidential material without checking those terms.",
  ],
  [
    "External requests",
    "When Find sources is enabled, the server sends your topic to Wikipedia’s public API and stores the retrieved excerpt and article link with the lesson. Topic-specific GeeksforGeeks or W3Schools reading links open a Google site search only when you click them; Google receives the search phrase, and those pages are not automatically fetched or copied into your notes. YouTube intake requests captions for the supplied video. The public interface may request fonts from Google Fonts. Payment checkout loads Razorpay only when you choose to buy credits.",
  ],
  [
    "Payments and operational data",
    "The server records order IDs, payment IDs, amounts, credit reservations, and ledger entries. Payment credentials are entered in the payment processor’s checkout, not stored by this application. Hosting and provider services may keep technical logs under their own policies.",
  ],
  [
    "Storage and retention",
    "Local mode uses SQLite on its host; cloud mode uses the operator’s configured MongoDB Atlas database. No automatic account-retention schedule or backup-erasure schedule is configured by this code. Deleting an inactive lesson removes its saved payload from the active database; it does not erase records already retained independently by providers or backups.",
  ],
  [
    "Your controls",
    "Review extracted text before generation, remove an attachment before submitting, delete inactive lessons, and sign out on shared devices. Contact the installation operator through Support for account access, correction, or deletion requests. Do not assume an unsent support draft has been received.",
  ],
  [
    "Deployment notice",
    "This page describes current software behaviour. The operator must publish its legal identity, contact details, hosting region, provider arrangements, and applicable retention policy before a public commercial launch. No certification or blanket compliance claim is made here.",
  ],
];
export default function Policy() {
  return (
    <>
      <PageHero
        kicker="Trust & transparency"
        title="Privacy & your study material"
        lede="A factual description of how this installation handles data."
      />
      <Prose>
        <p className="small">Updated 2 December 2026 · Current installation</p>
        {sections.map(([title, body], i) => (
          <section key={title}>
            <H>
              {i + 1}. {title}
            </H>
            <p>{body}</p>
          </section>
        ))}
        <p>
          Questions? <a href="/support">Contact the operator</a>.
        </p>
      </Prose>
    </>
  );
}
