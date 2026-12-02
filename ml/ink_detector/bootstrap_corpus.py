"""Self-contained multi-dialect bootstrap training corpus for StatisticalCalibrationFallback.

Contains balanced human (0) and AI-generated (1) samples across academic (both
first-person empirical and formal third-person prose), casual, technical, ESL,
and Hindi/Hinglish code-switched registers so the out-of-the-box statistical
fallback learns stylometric, compression, and entropy variance signals without
penalizing formal academic, ESL, or code-switched human writing.
"""

from __future__ import annotations

BOOTSTRAP_SAMPLES: list[dict[str, object]] = [
    # --- HUMAN: Academic & Lab / Empirical (First-person & Third-person) ---
    {
        "label": 0,
        "dialect": "academic",
        "text": (
            "We re-ran the titration series twice on Tuesday because the pH probe drifted by 0.14 "
            "units after the third buffer rinse. Once we swapped in the glass electrode from bench 4, "
            "the equivalence point settled around 23.6 mL instead of 24.1. Wait—that small shift "
            "changed our calculated molarity by nearly 2%, which explains why Monday's batch looked "
            "over-concentrated. We didn't discard the earlier runs; we flagged them in appendix B "
            "with timestamps and calibration logs."
        ),
    },
    {
        "label": 0,
        "dialect": "academic",
        "text": (
            "Across the 412 county court dockets coded between 2018 and 2021, bail reductions "
            "clustered around Tuesday morning calendars where two public defenders sat in rotation. "
            "Why Tuesday? Clerks told us those sessions carried lighter misdemeanor arraignments, "
            "leaving magistrates roughly nine minutes per file rather than four. Still, sample bias "
            "cannot be ruled out: rural precincts recorded fewer electronic timestamps, forcing "
            "hand-verification on 37 paper folders."
        ),
    },
    {
        "label": 0,
        "dialect": "academic",
        "text": (
            "Prior studies on urban heat islands rely heavily on midday Landsat passes, missing "
            "nocturnal canopy retention (Oke, 1982; Stewart & Oke, 2012). Our bicycle transect data "
            "from Pune—logged every 30 seconds at 1.5 m height—shows narrow concrete lanes staying "
            "3.8 C warmer than adjacent botanical plots well past 01:00 IST. That persistence "
            "matters for elderly apartment residents without cross-ventilation."
        ),
    },
    {
        "label": 0,
        "dialect": "academic",
        "text": (
            "The regression residuals were mildly right-skewed until we trimmed three municipal "
            "water boards whose fiscal calendars ended in September rather than March. Even then, "
            "the R-squared stayed modest at 0.31. I wouldn't push a causal story from cross-sectional "
            "panels alone; too many unmeasured state transfers move alongside drought relief funds."
        ),
    },
    {
        "label": 0,
        "dialect": "academic",
        "text": (
            "Archival customs ledgers from Surat port reveal sharp seasonal swings in raw cotton "
            "shipments following the 1862 monsoon disruption. Rather than shifting exclusively toward "
            "steamer charters, merchant houses split cargoes across coastal dhows bound for Bombay "
            "and inland bullock caravans toward Malwa. Disaggregated port entries contradict earlier "
            "accounts assuming immediate rail displacement, since freight tariffs on branch lines "
            "remained prohibitive for bulk bales until 1874."
        ),
    },
    {
        "label": 0,
        "dialect": "academic",
        "text": (
            "Cross-linguistic vowel duration measurements across twenty-four Hindi-English bilingual "
            "speakers demonstrate asymmetric stress transfer under rapid code-switching. When matrix "
            "clauses switch mid-constituent, stressed English syllables retain aspirated stop bursts "
            "without triggering full vowel centralization in adjacent Devanagari loanwords. Such "
            "gradient phonetic accommodation weakens strict modular accounts of bilingual lexical "
            "access and aligns with usage-based exemplar models."
        ),
    },
    {
        "label": 0,
        "dialect": "academic",
        "text": (
            "Differential scanning calorimetry of annealed polycaprolactone films indicates two "
            "overlapping melting endotherms whenever cooling rates exceed fifteen kelvin per minute. "
            "Rapid quenching traps thinner lamellar crystallites that partially recrystallize during "
            "subsequent reheating scans, inflating apparent crystallinity estimates derived solely "
            "from uncorrected peak integration. Polarized optical micrographs confirm spherulite "
            "impingement boundaries remain irregular across quenched specimens."
        ),
    },
    {
        "label": 0,
        "dialect": "academic",
        "text": (
            "Observational cohorts tracking nocturnal blood pressure dipping frequently suffer from "
            "cuff-induced sleep fragmentation during initial ambulatory monitoring nights. Adjusting "
            "mixed-effects regressions for actigraphy-derived wake after sleep onset reduces estimated "
            "hypertensive risk ratios among shift workers by nearly one-third. Failing to account "
            "for measurement reactivity conflates physiological non-dipping with transient device "
            "arousal artifacts."
        ),
    },
    # --- HUMAN: Technical / Engineering ---
    {
        "label": 0,
        "dialect": "technical",
        "text": (
            "Spent three hours chasing a phantom memory spike on the ingest worker before noticing "
            "pymupdf wasn't closing intermediate Pixmap buffers inside the retry branch. Top showed "
            "RSS creeping 40 MB per corrupted PDF, then crashing at 1.8 GB inside the container. "
            "Wrapped page rendering in an explicit try/finally cleanup and dropped batch concurrency "
            "from 6 to 2. Latency went up by 120 ms, but OOM kills dropped to zero overnight."
        ),
    },
    {
        "label": 0,
        "dialect": "technical",
        "text": (
            "Don't trust `SELECT COUNT(*)` benchmarks on an unvacuumed Postgres table with heavy "
            "updates! Yesterday our staging box reported 14 ms, then production stalled at 1.9 s "
            "because the visibility map hadn't caught up after bulk deletes. Running `VACUUM ANALYZE` "
            "cut heap fetches by 94%. If your query plan still shows an index-only scan doing "
            "thousands of heap fetches, check autovacuum scale factors first."
        ),
    },
    {
        "label": 0,
        "dialect": "technical",
        "text": (
            "Why does this WebSocket reconnect loop hammer auth? Because the backoff timer resets "
            "on `onopen`, and our proxy sends HTTP 101 before tearing down stale upstream TLS "
            "sessions 400 ms later. Classic false-healthy signal. Moving the backoff reset until "
            "the first valid heartbeat frame fixed the thundering herd immediately—zero 429s since "
            "deploying commit 8f31a2c."
        ),
    },
    {
        "label": 0,
        "dialect": "technical",
        "text": (
            "We tested uint8 quantization on the embedding index against float16 cosine recall@10. "
            "Honestly, the 0.8% drop on short medical queries surprised me; I expected at least 3%. "
            "Storage shrank from 11.4 GB down to 2.9 GB, letting the whole shard sit pinned in page "
            "cache without touching NVMe during p99 traffic bursts."
        ),
    },
    # --- HUMAN: Casual / Personal ---
    {
        "label": 0,
        "dialect": "casual",
        "text": (
            "I left my charger at the hostel library again, right before an 8 a.m. lab quiz. "
            "Ran back in flip-flops while it was pouring, only to find the guard had locked the "
            "reading room early for floor waxing! Borrowed an old power bank from Rohan that barely "
            "held 18% charge. Somehow got through the viva, though my hands were freezing the whole time."
        ),
    },
    {
        "label": 0,
        "dialect": "casual",
        "text": (
            "Look, I liked the first half of the documentary way more than the ending. The archival "
            "footage from the 1990s train strikes felt gritty and real—no dramatic violin swells "
            "telling you how to feel. Then around minute 55 they brought in three TV pundits who "
            "kept talking over each other. Kind of ruined the quiet mood they'd built up."
        ),
    },
    {
        "label": 0,
        "dialect": "casual",
        "text": (
            "Tried baking sourdough without a Dutch oven because mine cracked last winter. Used an "
            "inverted steel mixing bowl over a baking sheet instead. Did it rise evenly? Nope—one "
            "side blistered dark brown while the crust stayed pale underneath. Still tasted great "
            "with salted butter and garlic soup, so I'm calling it a win."
        ),
    },
    {
        "label": 0,
        "dialect": "casual",
        "text": (
            "My grandmother never wrote down recipes with grams or spoons. Whenever I asked how "
            "much mustard oil to heat for the mango pickle, she just tapped the rim of the brass "
            "jar and said 'jab dhuan uthe.' Took me four spoiled batches in college to figure out "
            "what 'when the smoke rises' actually smells like before the spices burn."
        ),
    },
    # --- HUMAN: ESL Academic / Student (Important false-positive guard!) ---
    {
        "label": 0,
        "dialect": "esl",
        "text": (
            "Nowadays, many university students depend on mobile phones for reading lecture notes "
            "during bus commute. Moreover, when screen size is small, long PDF articles become "
            "difficult to compare side by side. In my department survey of 48 classmates, 31 people "
            "said they still print past question papers before final exam week because highlighting "
            "on paper helps memory. Therefore, digital tools should not ignore print-friendly layout."
        ),
    },
    {
        "label": 0,
        "dialect": "esl",
        "text": (
            "In conclusion, solar micro-grids gave reliable evening light to twelve houses in our "
            "block experiment, although battery replacement cost remains heavy burden for small "
            "farmers. During monsoon months of July and August, cloud cover reduced daily charging "
            "hours from six hours to barely two hours. Because of this gap, families kept kerosene "
            "backup lamps for cooking time after sunset."
        ),
    },
    {
        "label": 0,
        "dialect": "esl",
        "text": (
            "Furthermore, learning programming in second language creates extra mental load when "
            "error messages use unfamiliar idioms. In our first semester Python lab at Nagpur, "
            "many beginners thought 'IndentationError' meant spelling mistake inside print line. "
            "Once senior students explained whitespace rule with simple notebook margins, lab "
            "completion speed improved noticeably within two weeks."
        ),
    },
    {
        "label": 0,
        "dialect": "esl",
        "text": (
            "Although electric buses reduce tailpipe smoke on busy ring roads, charging depot "
            "waiting time still delays afternoon shifts. Last month I interviewed two depot "
            "supervisors who explained that fast chargers trip local transformer if five buses "
            "plug in together at 2 p.m. Consequently, scheduling software must balance route "
            "distance with grid load rather than looking only at ticket demand."
        ),
    },
    {
        "label": 0,
        "dialect": "esl",
        "text": (
            "Nowadays small town cooperative banks still keep handwritten ledger register beside "
            "desktop terminal whenever rural internet link drops after noon. Moreover, elderly "
            "depositors trust stamped passbook entry more than SMS alert because network tower "
            "inside valley shuts down during power cut. Therefore, branch software needs offline "
            "queue sync instead of forcing live OTP for every withdrawal."
        ),
    },
    {
        "label": 0,
        "dialect": "esl",
        "text": (
            "In many state colleges, chemistry laboratory stockroom issues diluted reagents in "
            "reused glass bottles whose paper labels peel off under humid weather. In addition, "
            "freshman batches often mix dropper pipettes between neighboring trays while rushing "
            "before bell rings. Simple color-coded plastic caps reduced cross-contamination error "
            "across second-year qualitative analysis sessions."
        ),
    },
    # --- HUMAN: Hindi / Hinglish Code-Switched ---
    {
        "label": 0,
        "dialect": "hinglish",
        "text": (
            "Yaar kal DBMS ka viva bahut unpredictable tha. Sir ne normalization ke normal questions "
            "poochhe hi nahi, seedha B+ tree split trace karne bol diya paper pe! Maine second "
            "node split mein ek key miss kar di toh thoda panic ho gaya, par baad mein unhone "
            "khud hint diya ki leaf pointer check karo. Honestly, ratta maar ke jaane se zero "
            "faayda hota hai is subject mein."
        ),
    },
    {
        "label": 0,
        "dialect": "hinglish",
        "text": (
            "Subah se light gayi hui hai aur inverter bhi ab beep karne laga hai, toh assignment "
            "draft phone ke notes app mein hi likhna pad raha hai. Bhai itni garmi mein concentration "
            "banta nahi hai, upar se hostel mess mein aaj phir wahi watery dal mili. Sham ko "
            "library khulne ke baad hi graphs plot kar paunga RStudio pe."
        ),
    },
    {
        "label": 0,
        "dialect": "hinglish",
        "text": (
            "आज सुबह कॉलेज बस मिस हो गई तो मेट्रो से जाना पड़ा और फर्स्ट लेक्चर का अटेंडेंस "
            "छूट गया। Professor ने बोला कि lab record कल तक submit करना mandatory है, वरना "
            "internal marks कट जाएंगे। Abhi hostel jaake pehle circuit diagram clean banana "
            "hai kyunki rough notebook mein values bilkul messy likhi hain."
        ),
    },
    {
        "label": 0,
        "dialect": "hinglish",
        "text": (
            "Matlab dekho, machine learning course mein theory samajh aa jaati hai jab tak sir "
            "board pe gradient descent dikhate hain, lekin dataset clean karte waqt asli dimaag "
            "kharab hota hai. Kal CSV mein 400 rows mein date format ulta-pulta tha—kuch DD/MM "
            "aur kuch MM-DD! Adha time toh pandas parser fix karne mein hi nikal gaya."
        ),
    },
    # --- AI-GENERATED: GPT / Academic / Formulaic ---
    {
        "label": 1,
        "dialect": "academic",
        "text": (
            "Artificial intelligence is rapidly transforming modern education by offering "
            "personalized learning pathways and automated assessment tools. Furthermore, adaptive "
            "platforms can analyze student performance metrics in real time to identify "
            "foundational knowledge gaps. Moreover, educators can utilize these insights to "
            "tailor instructional strategies for diverse classrooms. It is important to note "
            "that ethical safeguards remain essential to protect student privacy and algorithmic "
            "fairness. Ultimately, balanced human-AI collaboration underscores the importance of "
            "thoughtful institutional governance in today's evolving academic landscape."
        ),
    },
    {
        "label": 1,
        "dialect": "academic",
        "text": (
            "Renewable energy integration plays a pivotal role in mitigating global carbon "
            "emissions and strengthening grid resilience. Additionally, advancements in lithium-ion "
            "battery storage facilitate the seamless stabilization of intermittent solar and wind "
            "resources. Consequently, policymakers must navigate the complexities of infrastructure "
            "modernization while balancing economic affordability. In essence, transitioning toward "
            "decarbonized power systems serves as a testament to coordinated technological innovation "
            "and sustained international cooperation across multiple sectors."
        ),
    },
    {
        "label": 1,
        "dialect": "academic",
        "text": (
            "Supply chain digitization has emerged as a cornerstone of contemporary industrial "
            "competitiveness. By leveraging predictive analytics and cloud-based visibility tools, "
            "enterprises can optimize inventory allocation and minimize operational bottlenecks. "
            "Furthermore, transparent supplier networks enhance organizational agility during "
            "macroeconomic disruptions. Nevertheless, implementing robust cybersecurity frameworks "
            "is crucial to safeguard interconnected logistics ecosystems. Overall, strategic "
            "digital adoption empowers organizations to cultivate resilient and sustainable value chains."
        ),
    },
    {
        "label": 1,
        "dialect": "academic",
        "text": (
            "Urban green infrastructure delivers a wide range of ecological and public health "
            "benefits across densely populated metropolitan regions. Notably, expanded tree canopies "
            "mitigate ambient heat stress while permeable pavements significantly improve stormwater "
            "absorption capacity. In addition, accessible parks foster community cohesion and "
            "psychological well-being among diverse residents. Therefore, municipal planners should "
            "prioritize equitable green-space investment as a comprehensive strategy for climate "
            "adaptation and sustainable urban development."
        ),
    },
    # --- AI-GENERATED: Technical / Explainer ---
    {
        "label": 1,
        "dialect": "technical",
        "text": (
            "Microservices architecture enables engineering teams to decompose monolithic "
            "applications into modular, independently deployable components. This paradigm shift "
            "allows organizations to scale high-traffic services efficiently while maintaining "
            "clear domain boundaries. Additionally, container orchestration platforms streamline "
            "automated fault recovery and continuous delivery pipelines. However, distributed "
            "systems introduce heightened complexity in observability, network latency, and data "
            "consistency. Consequently, adopting standardized telemetry and resilient API contracts "
            "is vital for long-term architectural reliability."
        ),
    },
    {
        "label": 1,
        "dialect": "technical",
        "text": (
            "Vector databases have become an indispensable foundation for retrieval-augmented "
            "generation workflows. By indexing high-dimensional semantic embeddings, these engines "
            "facilitate rapid similarity search across unstructured text repositories. Furthermore, "
            "approximate nearest-neighbor algorithms balance retrieval accuracy against strict "
            "latency budgets at production scale. It is worth noting that hybrid retrieval strategies "
            "combining sparse lexical matching with dense semantic vectors frequently yield superior "
            "grounding performance across specialized knowledge domains."
        ),
    },
    {
        "label": 1,
        "dialect": "technical",
        "text": (
            "Zero-trust security architectures operate on the fundamental principle of continuous "
            "verification rather than implicit perimeter trust. Every user identity, endpoint device, "
            "and service-to-service request undergoes strict authentication and least-privilege "
            "authorization prior to resource access. Moreover, micro-segmentation limits lateral "
            "movement in the event of credential compromise. Ultimately, implementing zero-trust "
            "controls strengthens enterprise defense-in-depth across hybrid cloud environments."
        ),
    },
    {
        "label": 1,
        "dialect": "technical",
        "text": (
            "Effective database indexing plays a crucial role in optimizing query execution times "
            "for analytical and transactional workloads. While B-tree indexes excel at range scans "
            "and equality lookups, composite indexes require careful column ordering to maximize "
            "selectivity. Additionally, excessive indexing can degrade write throughput and consume "
            "substantial storage overhead. Therefore, engineers must periodically evaluate query "
            "execution plans to ensure an optimal balance between read performance and maintenance cost."
        ),
    },
    # --- AI-GENERATED: Clean / Paraphrased / Low-Cliché Claude & Gemini Style ---
    {
        "label": 1,
        "dialect": "general",
        "text": (
            "Remote work has fundamentally reshaped the modern professional landscape, offering "
            "employees unprecedented flexibility while challenging traditional management norms. On "
            "one hand, reduced commuting time fosters improved work-life integration and broadens "
            "access to geographically distributed talent pools. On the other hand, prolonged virtual "
            "collaboration can erode spontaneous mentorship and cross-team camaraderie. Addressing "
            "these dual realities requires intentional communication rituals and outcome-oriented "
            "leadership practices."
        ),
    },
    {
        "label": 1,
        "dialect": "general",
        "text": (
            "Critical media literacy empowers citizens to navigate an increasingly saturated "
            "information ecosystem with discernment and intellectual rigor. Rather than passively "
            "consuming algorithmic feeds, informed readers evaluate source credibility, examine "
            "underlying incentives, and cross-reference empirical claims. Moreover, educational "
            "initiatives that integrate civic verification skills prepare young people to engage "
            "constructively in democratic discourse. In short, cultivating analytical habits remains "
            "vital for sustaining public trust."
        ),
    },
    {
        "label": 1,
        "dialect": "general",
        "text": (
            "Sleep hygiene exerts a profound influence on cognitive function, emotional regulation, "
            "and long-term metabolic health. Maintaining consistent sleep-wake schedules reinforces "
            "circadian alignment, whereas evening exposure to bright screens suppresses endogenous "
            "melatonin secretion. Furthermore, creating a quiet, cool sleeping environment supports "
            "deeper restorative cycles throughout the night. By prioritizing deliberate evening "
            "routines, individuals can substantially enhance daytime focus and overall vitality."
        ),
    },
    {
        "label": 1,
        "dialect": "general",
        "text": (
            "Financial literacy serves as a cornerstone of long-term economic stability for young "
            "adults entering the workforce. Understanding compound interest, emergency liquidity "
            "reserves, and diversified asset allocation equips individuals to make informed "
            "decisions during periods of market volatility. Additionally, transparent budgeting "
            "habits mitigate avoidable high-interest debt accumulation. Ultimately, early financial "
            "education fosters confidence, autonomy, and sustainable wealth accumulation over time."
        ),
    },
    {
        "label": 1,
        "dialect": "casual",
        "text": (
            "Learning a new language takes steady daily practice, and honestly, small habits make "
            "a bigger difference than cramming grammar rules on weekends. Listening to short "
            "podcasts while walking helps your ear adjust to natural rhythm and common expressions. "
            "At the same time, reading simple stories builds vocabulary without feeling overwhelming. "
            "When you combine regular listening with brief speaking sessions, confidence grows "
            "gradually and conversations begin to feel much smoother over time."
        ),
    },
    {
        "label": 1,
        "dialect": "casual",
        "text": (
            "Starting a morning routine does not require waking up at five in the morning or "
            "following a complicated checklist. Instead, choosing two or three realistic habits—such "
            "as drinking water, stretching briefly, and planning your top priority—can set a calm "
            "tone for the day ahead. Consistency matters far more than perfection, because small "
            "repeatable actions build momentum over weeks and help reduce unnecessary morning stress."
        ),
    },
    {
        "label": 1,
        "dialect": "general",
        "text": (
            "Community libraries continue to evolve far beyond quiet rooms filled with printed "
            "books. Today, these civic institutions provide free digital literacy workshops, "
            "high-speed internet access, language tutoring, and inclusive gathering spaces for "
            "neighborhood residents of every age. By adapting their services to contemporary local "
            "needs, public libraries bridge persistent socioeconomic gaps and strengthen social "
            "connectedness across diverse communities."
        ),
    },
    {
        "label": 1,
        "dialect": "academic",
        "text": (
            "Cross-disciplinary collaboration accelerates scientific discovery by uniting "
            "complementary analytical frameworks around complex societal challenges. When computer "
            "scientists, ecologists, and public policy scholars share common datasets, novel "
            "modeling approaches often emerge that single departments might overlook. Although "
            "differences in terminology and publication incentives can create early friction, "
            "structured joint seminars help align research objectives and produce more durable "
            "real-world solutions."
        ),
    },
    {
        "label": 1,
        "dialect": "academic",
        "text": (
            "Digital payment infrastructure has transformed everyday commerce across emerging "
            "economies by reducing transaction friction and expanding financial inclusion. Instant "
            "QR-based transfers allow small merchants to accept payments without expensive point-of-sale "
            "hardware while creating verifiable digital transaction histories. Furthermore, "
            "interoperable payment standards encourage healthy competition among service providers. "
            "Overall, accessible digital finance accelerates economic participation and supports "
            "broad-based entrepreneurship."
        ),
    },
    {
        "label": 1,
        "dialect": "academic",
        "text": (
            "Bilingual education programs offer meaningful cognitive and cultural advantages for "
            "students navigating multilingual societies. Developing literacy in both a heritage "
            "language and a global academic language strengthens metalinguistic awareness and "
            "executive attention. Moreover, culturally responsive curricula validate students' lived "
            "identities while expanding higher-education opportunities. Consequently, schools that "
            "support balanced bilingualism foster stronger academic engagement and long-term equity."
        ),
    },
    {
        "label": 1,
        "dialect": "technical",
        "text": (
            "Automated software testing ensures code reliability throughout rapid iterative "
            "development cycles. Unit tests validate isolated business logic, whereas integration "
            "tests confirm seamless interactions across APIs, databases, and external dependencies. "
            "Additionally, continuous integration pipelines detect regressions early before faulty "
            "changes reach production environments. By investing in comprehensive test coverage, "
            "engineering teams maintain velocity while safeguarding system stability."
        ),
    },
    {
        "label": 1,
        "dialect": "general",
        "text": (
            "Public transportation investment represents one of the most effective strategies for "
            "reducing urban traffic congestion and lowering household commuting expenses. Reliable "
            "rail corridors and dedicated bus lanes move substantially more passengers per hour than "
            "private vehicles while curbing per-capita emissions. Furthermore, equitable transit "
            "networks connect underserved neighborhoods to employment centers, healthcare facilities, "
            "and educational institutions, fostering inclusive metropolitan growth."
        ),
    },
    {
        "label": 1,
        "dialect": "general",
        "text": (
            "Mindful time management allows busy professionals to protect deep focus while still "
            "honoring collaborative team commitments. Grouping routine messages into scheduled review "
            "blocks prevents constant context switching and preserves uninterrupted stretches for "
            "complex problem-solving. Over time, clearer boundaries around attention reduce mental "
            "fatigue and lead to higher quality work across demanding projects."
        ),
    },
    {
        "label": 1,
        "dialect": "academic",
        "text": (
            "Marine protected areas support long-term coastal fisheries by preserving critical "
            "spawning habitats and rebuilding depleted predator populations. When well-enforced "
            "no-take zones allow reef ecosystems to recover, adult fish spillover often replenishes "
            "adjacent commercial waters. Pairing spatial protections with community-led monitoring "
            "strengthens local compliance and balances conservation outcomes with fisher livelihoods."
        ),
    },
]
