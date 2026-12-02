/**
 * Product terms shown to AI Ink users before their first scan.
 * Keep the version stable whenever the wording changes; accepted records are
 * bound to the SHA-256 of the exact section text as well as this version.
 */
export const INK_TERMS_VERSION = "2026-12-03.1";
export const INK_TERMS_UPDATED_AT = "3 December 2026";

export interface InkTermsSection {
  title: string;
  paragraphs: string[];
}

export const INK_TERMS_SECTIONS: InkTermsSection[] = [
  {
    title: "Agreement, scope and who operates the service",
    paragraphs: [
      "These AI Ink Terms apply when you access, upload to, or use AI Ink by Syaahii. They supplement the general Syaahii Terms of Use and Privacy Notice; mandatory rights under applicable law continue to apply. The operator is the entity identified in Syaahii's current legal notice. If that notice does not state the registered name, address, and contact details, do not assume this document supplies them.",
      "AI Ink provides writing-pattern indicators, comparisons against the sources actually available to a scan, citation metadata checks, and certain text-integrity checks. It is software, not a court, school, publisher, instructor, lawyer, or official misconduct authority.",
    ],
  },
  {
    title: "Eligibility, accounts and your authority to act",
    paragraphs: [
      "You must be legally able to accept these terms. If you are a minor, use AI Ink only with a parent, guardian, school, or other authorised adult as required by law. Institutional and employer policies still apply when you use a personal account.",
      "Keep your credentials private, use an email address you control, and report suspected account compromise. Do not share accounts to evade access, credit, rate, or institutional limits. Protected actions may require account verification or a fresh sign-in.",
    ],
  },
  {
    title: "What the analysis does",
    paragraphs: [
      "A scan may use local text statistics, stylometry, explicitly configured classifiers, optional language-model critique, source comparisons, reference metadata, and text-integrity rules. The report identifies methods and sources that ran where that information is available. A disabled, unavailable, unsupported, or timed-out method is not a completed check.",
      "Supported PDF, DOCX, TXT, Markdown, or LaTeX files are subject to the limits shown in the interface. Extraction may omit images, handwriting, scanned pages without OCR, tables, footnotes, comments, tracked changes, page layout, or formatting. Review extracted text and warnings; a text report may not represent the entire file.",
    ],
  },
  {
    title: "Writing-pattern indicators are not a finding of authorship",
    paragraphs: [
      "A 0–100 writing-pattern score is a method-dependent indicator. It is not the percentage of AI-written words, the probability a named person used AI, proof of authorship, or a disciplinary finding. A lower score does not prove human authorship; a higher score does not prove AI authorship. Short or inconclusive samples may be insufficient.",
      "False positives and false negatives occur. Language, subject, quotations, code, templates, translation, editing, second-language writing, short answers, and model changes can affect results. A highlighted passage shows a detector response, not proof that those words were machine-written. A score is not independently validated for each document and does not establish parity with another vendor.",
      "Do not use AI Ink alone to grade, accuse, discipline, hire, admit, deny payment, or make another consequential decision. A human reviewer must consider the original work, the writer's context, applicable policy, method limitations, and a fair opportunity for the affected person to respond.",
    ],
  },
  {
    title: "Similarity, source matches and academic integrity are separate questions",
    paragraphs: [
      "A match means that text resembles a source included in that scan. A displayed percentage describes only the stated method and sources. It does not decide plagiarism, permission, originality, attribution, intent, or misconduct; properly cited material can match, and unindexed material can be missed.",
      "AI Ink does not have Turnitin's private student-paper repository, every university archive, every book or website, all paywalled articles, or a complete web corpus. Crossref and OpenAlex provide metadata and records within their coverage, not universal full text. Scopus or ScienceDirect is checked only when an authorised integration runs and the report names it.",
      "Coverage depends on access, indexing, permissions, limits, and extraction. Translation, paraphrase, formatting, or an unavailable source can prevent a match. Paraphrase candidates are separate, less certain findings. Inspect the source, context, citation, licence, and location yourself.",
    ],
  },
  {
    title: "Citations, DOI checks and reference discovery",
    paragraphs: [
      "Citation checks parse text and compare identifiers or metadata with configured services. A resolved DOI does not prove that a source supports a claim; a missing DOI does not prove the source is invalid. Metadata can be incomplete or incorrect. Verify the original and follow your institution's citation rules.",
      "When you enable research or web discovery, the service sends the query or excerpts described in the control to the named provider. Results are leads, not verified quotations or substitutes for reading the source. Paywalled full text is not fetched unless an authorised integration provides it.",
    ],
  },
  {
    title: "Your submissions, permissions and academic responsibilities",
    paragraphs: [
      "Submit only material you own or have authority and a lawful basis to process. You are responsible for ensuring that uploading, analysis, and sharing do not violate another person's rights, confidentiality, contract, research agreement, or institutional rule. If acting for a class or organisation, confirm you are authorised to do so.",
      "Do not submit private student work, confidential peer review, unpublished research, exams, personal or sensitive data, trade secrets, or restricted material without the required authority, notice, and legal basis. Remove unnecessary identifiers. A personal account is not an institutional agreement.",
      "Use AI Ink for inspection and responsible review. Do not use it to disguise authorship, evade detectors, fabricate sources, remove attribution, mislead a teacher or publisher, or break an institutional rule. You remain responsible for permitted AI use, disclosure, citations, and collaboration.",
    ],
  },
  {
    title: "Optional external processing and your separate choices",
    paragraphs: [
      "Optional services are identified in the scan interface. If enabled, an external detector may receive the extracted draft; an AI critique may receive up to 5,500 characters; and research or web discovery may receive selected queries or excerpts. The settings shown for the scan control whether these optional requests are made.",
      "Each provider has its own terms, privacy, retention, location, and security practices. Syaahii cannot promise controls that a provider does not offer. Do not enable external processing for confidential material unless authorised. Turning a setting off does not retract data sent earlier.",
      "Scan settings do not replace a privacy notice, institutional agreement, or legally required consent. If you cannot tell what will be sent and to whom, leave that option off and contact Support.",
    ],
  },
  {
    title: "Reports, storage, access and deletion",
    paragraphs: [
      "AI Ink may save text, scan settings, method/provider details, source excerpts, results, and report metadata to your private account so you can reopen, export, compare, or delete the report. Only the account holder can access it unless you create a share link. A valid link may expose the fields described before sharing; revoke it when no longer needed.",
      "Review sharing controls and secure exported files. Reports may contain personal information or third-party excerpts. Limited security, billing, consent, and operational records may be retained to provide the service, prevent abuse, resolve disputes, or meet legal duties. The Privacy Notice describes retention; do not assume immediate removal from backups or providers.",
      "Use account controls or Support to request correction, export, or deletion. Deleting a visible report may not delete provider copies, lawful records, or backups before normal rotation. Requests are handled under the Privacy Notice and applicable law.",
    ],
  },
  {
    title: "Charges, credits, subscriptions and failed scans",
    paragraphs: [
      "The authenticated interface shows the credit or plan cost before a scan or batch starts. Single and batch rates may differ. Credits are service units, not cash, and do not guarantee that every provider or method will be available; mandatory rights under law remain unaffected.",
      "A scan may reserve or charge credits before completion. A failed request may be refunded under the current product rules. Timeouts, unsupported files, provider failure, or missing sources can produce partial or unavailable results. Check status before retrying to avoid duplicate charges.",
      "Payment providers process payment details under their own terms. Never send a PIN, bank password, or OTP in a report or Support message. Refunds, cancellations, and payment disputes follow the published payment terms and applicable law.",
    ],
  },
  {
    title: "Batch processing and institutional use",
    paragraphs: [
      "Batch items can complete or fail independently. A batch is not a student ranking or misconduct finding. Do not scan a class without authority, notice, and a lawful basis; batch access is not an institutional licence or data-processing agreement.",
      "Check files, sources, per-item costs, storage, and access before starting. Bulk submissions require appropriate authority and agreements. Limits on file size, text, batch size, concurrency, or queue time may apply for reliability and abuse prevention.",
    ],
  },
  {
    title: "Security and acceptable use",
    paragraphs: [
      "Without written authorisation, do not probe, overload, scrape, reverse-engineer, or interfere with AI Ink, its providers, accounts, or institutional systems. Do not evade access, payment, rate, source, or security controls; upload malware; or use the service for unlawful surveillance, harassment, fraud, or profiling.",
      "Do not fabricate citations, impersonate people, make false accusations, enable harm, or process material without authority. Do not automate or share accounts to evade limits. Do not remove report notices in a way that misleads readers about source coverage or limitations.",
      "We may pause, reject, quarantine, or restrict activity to protect users, rights, security, provider capacity, or legal obligations. Where appropriate, we provide a reason and review route. Security review is not an academic finding and does not itself authorise disclosure to another party.",
    ],
  },
  {
    title: "Service changes, errors and third-party availability",
    paragraphs: [
      "AI Ink relies on software, networks, providers, databases, parsers, and payment services that may be slow, limited, or unavailable. We may change methods, models, sources, limits, or features. Changes may affect future results; old reports change only after a new scan or identified recalculation.",
      "We cannot guarantee uninterrupted service, fixed response times, permanent free-provider access, or extraction of every file. Keep your own copies of source documents and important reports; AI Ink is not an archive or deadline service.",
    ],
  },
  {
    title: "Intellectual property and feedback",
    paragraphs: [
      "You retain rights you hold in submitted material. You give the operator limited permission to receive, store, extract, analyse, and return it as needed to provide requested features, protect the service, comply with law, and follow the Privacy Notice. Optional provider transfers use the controls described above; this clause does not transfer ownership to Syaahii.",
      "Syaahii's software, marks, and supplied materials remain protected by applicable rights. You may use your private report for lawful review or study. Do not redistribute the service or another person's work without permission.",
      "You allow us to use product suggestions to improve the service without payment or attribution. This does not grant us ownership of submitted work. Do not send confidential material as feedback without permission.",
    ],
  },
  {
    title: "Disclaimers and limits of responsibility",
    paragraphs: [
      "AI Ink is an assistive service, provided as available. To the extent permitted by law, we do not guarantee that scores, matches, citations, source records, provider outputs, or extraction are accurate, complete, unbiased, timely, or fit for a particular decision. We do not promise to find every AI passage, overlap, missing citation, fabricated source, or text alteration. Reports are not certification, verdict, or professional advice.",
      "Nothing here limits a right that applicable law makes non-waivable. Any permitted limit on responsibility applies only as allowed by law and cannot override mandatory remedies. Third-party outages, unsupported files, uncertain results, or decisions made without review may affect the service or its outputs.",
      "You decide what to submit, which optional service to enable, and whether to act on a report. Applicable law prevails if it requires a higher standard or remedy.",
    ],
  },
  {
    title: "Suspension, closure and unresolved work",
    paragraphs: [
      "You may stop using AI Ink or close your account through available controls or Support. We may restrict access for serious breach, unlawful use, security risk, provider abuse, non-payment, or legal duty. Where lawful and practical, we explain the reason and review route. Suspension is not a misconduct finding.",
      "Closing an account may end report access. Data handling after closure follows the Privacy Notice and lawful retention duties, including security, billing, disputes, and backup rotation. Terms that need to survive continue to apply as required for their purpose.",
    ],
  },
  {
    title: "Privacy, notices and user requests",
    paragraphs: [
      "Read the Privacy Notice for data categories, recipients, purposes, retention, security, and rights. Do not submit sensitive or confidential material unless you understand the processing, have authority, and meet applicable notice and legal-basis requirements.",
      "Use Syaahii Support to report an error or request access, correction, export, or deletion. Include a report ID; never send passwords, payment credentials, recovery codes, or OTPs. We may need to verify account control and will handle requests under published policy and law.",
    ],
  },
  {
    title: "Electronic acceptance and the evidence of your choice",
    paragraphs: [
      "Before a single or batch analysis, the app displays these terms and requires affirmative acceptance. Signing in, viewing a page, or uploading a file is not acceptance. The API blocks a new scan until the authenticated account has accepted the current version.",
      "Acceptance records the account ID, terms version, SHA-256 content hash, and server timestamp. This consent record does not store a public IP or browser user-agent. A changed version or text requires new acceptance before scanning.",
      "Acceptance does not waive legal rights, enable every optional provider, or confirm that a score is correct. Optional transfers use the separate scan settings. Review the current terms and version from AI Ink at any time.",
    ],
  },
  {
    title: "Complaints, legal process and disclosures",
    paragraphs: [
      "If a result seems wrong or unfair, contact Support with the report ID and issue. We may review processing, sources, extraction warnings, and method version. Review does not guarantee a different score and is not scientific validation unless a validation study was actually performed.",
      "Disclosures follow the Privacy Notice and applicable law after request verification and review. A school, employer, publisher, or law-enforcement request does not prove user conduct or grant unrestricted report access.",
    ],
  },
  {
    title: "Changes to these terms",
    paragraphs: [
      "We may revise these terms as the product, providers, privacy practices, or law changes. The current version and date appear above; material changes require acceptance before another scan. The version and content hash identify the accepted text and do not retroactively change earlier scans.",
    ],
  },
  {
    title: "Applicable law and remaining provisions",
    paragraphs: [
      "Applicable law, including mandatory consumer and data-protection rights, governs these terms. No clause removes a right to bring a claim where law allows. Publish the operator's legal identity, address, grievance contact, and any forum terms in the public legal notice; this document does not invent them.",
      "If one clause is unenforceable, the rest apply as permitted. Failure to enforce once is not a permanent waiver. These terms, general Syaahii terms, the Privacy Notice, scan settings, and mandatory law describe the service; the most specific lawful term governs a conflict.",
    ],
  },
];

export function inkTermsPlainText(): string {
  return INK_TERMS_SECTIONS.map(
    (section, index) =>
      `${index + 1}. ${section.title}\n${section.paragraphs.join("\n\n")}`,
  ).join("\n\n");
}
