# Social platform review — inventory, drafts and audit (2026-08-04)

F3 of the social publishing factory (`docs/social-factory-buildout.md`, §0, §3
F3, §5). Human decision of 2026-08-04: **prepare the inventory and the drafts,
submit nothing.**

What this document is: the complete list of review gates with an explicit
signer per gate, the scope inventory the gateway is allowed to request, every
artifact an agent can write before a human touches a portal, and a compliance
audit of the tree as it stands today.

What it is not: a submission. No account was created, no form filled, no
platform contacted. Every draft below is marked **DRAFT** and none has been
reviewed by a human. Nothing in this file changes the recorded decisions of the
plan; where a platform doc contradicts the plan, §5 says so instead of quietly
rewriting it.

> **Status note, 2026-08-14 (10 days later).** This document was committed
> exactly as it was written, without touching up its claims: it is a dated
> audit and rewriting it would turn it into something else. Two things have
> changed since then and it is worth knowing them before acting on §6:
> the `social-calendar` brick and `scripts/social-gates/f0.mjs` **already
> exist** (PR #8, open), so "F0 is not implemented" is no longer true; and as
> of today the factory has an identity plane of its own (Supabase Auth,
> `docs/auth-architecture.md`), which is where the accounts these platform
> reviews end up demanding will live. None of this changes a single
> conclusion about the review gates, which are still human.

Every policy claim carries the doc URL and the date it was read (all reads:
**2026-08-04**). Claims that could not be settled against a doc are in §7,
`UNVERIFIED`, not in the tables.

---

## 1. Review gates

Columns: what it unlocks · the artifact it requires · **who acts** (the portal
work needs a legal identity, so most of these are human-only) · status ·
dependency on F2 evidence.

### Google / YouTube

| Gate | Unlocks | Artifact required | Who acts | Status (2026-08-04) | Needs F2 evidence? |
|---|---|---|---|---|---|
| G1 — Cloud project + YouTube Data API v3 enabled | any `videos.insert` call at all | a Google Cloud project owned by a Google account; API toggled on; OAuth client + redirect URI `https://social.brotea.dev/oauth/youtube/callback` | **Human** (Google account = a legal identity; billing identity attaches here) | Not started | No |
| G2 — Consent screen out of *Testing* (OAuth app verification) | refresh tokens that outlive 7 days, and >100 refresh tokens per account/client | app homepage on a verified domain; privacy policy hosted **within the domain that hosts the homepage** and linked from it, disclosing how Google user data is accessed/used/stored/shared; domain ownership verified in Search Console **by a project owner or editor**; demo video showing the end-to-end flow including the complete consent screen with the exact scopes requested | **Human** submits (Search Console + GCP owner). Agent writes the policy copy and the video shot list | Not started — homepage/privacy pages **do not exist** (§6, B1) | **Yes** — the demo video is F2 footage |
| G3 — Publishing audit (compliance audit) | uploads stop being forced `private` | *YouTube API Services — Audit and Quota Extension Form* (`support.google.com/youtube/contact/yt_api_form`); compliance evidence for the API project | **Human** submits (form is bound to the project owner's Google identity) | Not started | **Yes** — the audit describes real behaviour; F2 is what makes the description true |
| G4 — Quota extension | more than the default upload allowance | **the same form as G3** — audit and quota extension are one submission; an extension inside 12 months of a passed audit reuses it | **Human** | Not started | Only for the volume argument |

Notes.
- In *Testing*, "a Google Cloud Platform project with an OAuth consent screen
  configured for an external user type and a publishing status of 'Testing' is
  issued a refresh token expiring in 7 days", and there is "a limit of 100
  refresh tokens per Google Account per OAuth 2.0 client ID"
  (<https://developers.google.com/identity/protocols/oauth2>, 2026-08-04). G2 is
  therefore a hard prerequisite for any unattended refresh scheduler (F4), not a
  cosmetic step.
- "All videos uploaded via the `videos.insert` endpoint from unverified API
  projects created after 28 July 2020 will be restricted to private viewing
  mode", removed only by an audit "to verify compliance with the Terms of
  Service" (<https://developers.google.com/youtube/v3/docs/videos/insert>,
  2026-08-04).
- G3/G4 are one form
  (<https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits>,
  2026-08-04). Treat them as two gates with one artifact, not two submissions.

### Meta (Facebook Pages + Instagram)

Strictly ordered: each gate is a prerequisite of the next.

| Gate | Unlocks | Artifact required | Who acts | Status (2026-08-04) | Needs F2 evidence? |
|---|---|---|---|---|---|
| M1 — Business Verification | advanced access for permissions, and letting other Businesses' users grant them: "apps that request advanced access for permissions … must be connected to a Business that has completed Business Verification. Until then, app users from other Businesses will be unable to grant these apps permissions and all features will be inactive" | legal business entity details + business documents (list lives in the Business Manager Help Center); "only someone with an Admin role in the Business will be able to complete the verification process" | **Human, Business Admin.** Not delegable to an agent — it is an identity proof | Not started | No |
| M2 — Access Verification | the Tech-Provider permission set: the list of 31 permissions includes `pages_manage_posts`, `instagram_business_content_publish` and `business_management` | business admins must "categorize and describe how the business uses other businesses' data to provide a service for those businesses" | **Human** submits; **agent** drafts the description (§3.1) | Not started | Partly — the description must match what F2 actually does |
| M3 — App Review | Live mode: publishing on Pages/IG accounts whose owners hold **no** role on the app | one screen recording per permission and feature: "make sure they demonstrate actions that require the permissions and features you are requesting"; if a reviewer cannot confirm the need from the recording, the permission is not approved | **Human** submits from the App Dashboard; **agent** drafts use-case text and the shot list; **F2 records** | Not started | **Yes — hard dependency.** No F2, no submission |
| M4 — annual Data Protection Assessment | keeps access after approval; recurring | the assessment itself, plus the data-security evidence Meta's *Data Security Requirements* asks for; "an admin of the app will be given 60 days to complete the assessment or risk losing platform access" | **Human, app administrator** (and a budget owner: independent security evidence is procurement, not code) | Not started; **must exist as a dated calendar item with a named owner before M3 is submitted** | No |

Notes.
- The gate the plan calls the sleeper is real and it lies to you: with Access
  Verification missing, endpoints reject calls with **error code `100`**,
  "Unsupported get request. Object with ID <OBJECT_ID> does not exist, cannot be
  loaded due to missing permissions, or does not support this operation"
  (<https://developers.facebook.com/docs/development/release/access-verification>,
  2026-08-04). That message reads as a bad object id or a wrong Page — days get
  lost debugging the request. **Rule for F2 and F4: any Meta `code 100` on a
  call whose object id we just read back from the same API is treated as an
  Access-Verification finding first and a bug second.** Access Verification also
  "processes decisions within approximately 5 days" (same doc).
- Business Verification:
  <https://developers.facebook.com/docs/development/release/business-verification>,
  2026-08-04. App Review screen recordings:
  <https://developers.facebook.com/docs/app-review/submission-guide/screen-recordings/>,
  2026-08-04. DPA:
  <https://developers.facebook.com/docs/development/maintaining-data-access/data-protection-assessment>,
  2026-08-04.
- Development mode (what F2 runs on) needs none of M1–M4: "Apps in Development
  mode can only request permissions from role users, and only permissions with
  standard or advanced access levels", and "any data generated while an app is in
  Development mode, such as test posts, can only be seen by role users"
  (<https://developers.facebook.com/docs/development/build-and-test/app-modes/>,
  2026-08-04). The second half of that sentence is a product fact, not a
  footnote: **a dev-mode post is not a public post**, so an F2 pilot cannot be
  sold as reach.

### TikTok

| Gate | Unlocks | Artifact required | Who acts | Status (2026-08-04) | Needs F2 evidence? |
|---|---|---|---|---|---|
| T1 — Content Posting API audit | viewership beyond `SELF_ONLY`, and more than 5 posting users per 24 h | audit submission for the API client "to verify compliance with our Terms of Service"; `video.publish` scope approval | **Human** (developer-account owner) | Not started | **Yes** — the audit reviews the real posting UX |
| T2 — URL-property (domain) verification for `PULL_FROM_URL` | server-side media pull instead of `FILE_UPLOAD` | "the supplied URL must be under the path of a domain or URL prefix API Clients have ownership on. The ownership needs to be verified through the Manage URL properties flow on the Manage Apps page in your TT4D app" | **Human** in the TT4D portal; **agent** can publish the DNS/well-known proof once told which host | Not started. Target prefix: `https://social.brotea.dev/media/` (F4) — the host does not exist yet | No |

Notes.
- Unaudited reality, verbatim: "Unaudited API Clients can only post contents in
  `SELF_ONLY` viewership", "Unaudited API Clients can allow up to 5 users to post
  in a 24 hour window", and "all user accounts using the API client to post must
  be set to private at the time of posting"
  (<https://developers.tiktok.com/doc/content-sharing-guidelines/>, 2026-08-04).
  The third clause is the one that kills a pilot: the *customer's* account must
  be private while we post, which no real brand will accept. Pre-audit TikTok is
  `handoff`, full stop.
- Even after T1 there are caps: "there will be a 24-hour active creator cap for
  each API client" and a daily posting cap "typically around 15 posts per day /
  creator account" (same doc). The scheduler must model these as caps, per §4.5.

### LinkedIn

No gate, by decision 1 — and therefore nothing to submit, ever, in v1. See §2.5.

---

## 2. Scope inventory

The rule this inventory exists to enforce: **every scope the code requests must
appear here, and nothing here that the code does not need.** An extra scope is a
rejection risk, not a convenience.

### 2.1 YouTube

| Scope | Why we need it | Gate |
|---|---|---|
| `https://www.googleapis.com/auth/youtube.upload` — "Manage your YouTube videos" | the only scope `videos.insert` needs: upload the file and set `status.publishAt` for server-side scheduling | G2 (verification) + G3 (audit) |
| **not requested:** `youtube.force-ssl`, `youtube`, `youtube.readonly`, `youtubepartner` | `force-ssl` grants "see, edit, and permanently delete your YouTube videos, ratings, comments and captions" — delete rights we have no use for and would have to justify in the demo video | — |
| **not requested (v1):** `yt-analytics.readonly` | analytics is a separate product decision with its own retention regime (§3.2, retention) | needs the *Analytics & Reporting* use case |

Scope names and descriptions:
<https://developers.google.com/youtube/v3/guides/auth/installed-apps>,
2026-08-04.

### 2.2 Facebook Pages

| Scope | Why we need it | Gate |
|---|---|---|
| `pages_show_list` | enumerate the Pages the authorizing person manages, so the operator can pick one; also verifies Page ownership. **The plan's §5 list omits it and the connect flow cannot work without it** | M2, M3 |
| `pages_read_engagement` | read the connected Page's name/metadata to render it in the calendar, and read back a published post | M2, M3 |
| `pages_manage_posts` | "create, modify, and delete Page publications" — the actual publish call, with `scheduled_publish_time` | M2 (on the Access Verification list), M3 |
| **not requested:** `business_management` | only needed for non-expiring **business-integration system-user** tokens, which §5 of the plan *prefers*. It is on the Access Verification list, so adding it widens the Tech-Provider review. **Open decision — see §4.8**; until a human decides, the inventory is user tokens + refresh | — |
| **not requested:** `pages_manage_engagement`, `pages_messaging`, `ads_management`, `ads_read` | we do not moderate comments, do not do messaging, do not touch ads | — |

Per-permission definitions and the App Review requirement for each:
<https://developers.facebook.com/docs/permissions/>, 2026-08-04.

### 2.3 Instagram

**This is an open decision, not an inventory.** Meta ships two mutually
exclusive login flavours with different scope names, and the plan picked scope
names from one while describing the topology of the other:

| Flavour | Scopes | Notes |
|---|---|---|
| Instagram API **with Facebook Login** (IG account linked to a Page — matches the plan's Pages topology) | `instagram_basic`, `instagram_content_publish`, `pages_read_engagement` (+ `ads_management`/`ads_read` *only* if the user's Page role comes via Business Manager) | the plan's §5 names these two |
| Instagram API **with Instagram Login** (no Page) | `instagram_business_basic`, `instagram_business_content_publish` | `instagram_business_content_publish` is what appears on the **Access Verification** permission list |

Required by either: the container → publish flow (`POST /media` →
`POST /media_publish`), because Instagram has no server-side scheduling.
Publishing limit: "Instagram accounts are limited to 100 API-published posts
within a 24-hour moving period", carousels counting as one, enforced at
`POST /media_publish`
(<https://developers.facebook.com/docs/instagram-platform/content-publishing>,
2026-08-04).

**Recommendation for the human (§4.8):** Facebook Login flavour, because the
product already needs Pages, and one connect flow beats two. Then the requested
set is exactly `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`,
`instagram_basic`, `instagram_content_publish` — five scopes, no more.

### 2.4 TikTok

| Scope | Why we need it | Gate |
|---|---|---|
| `user.info.basic` | identify the authorizing creator (open id, handle) to store an `accounts` row | Login Kit |
| `video.publish` | Direct Post — the only scope that posts to the creator's account, by `FILE_UPLOAD` or `PULL_FROM_URL`: "get approval and authorization of the `video.publish` scope" | **T1** |
| **not requested (v1):** `video.upload` | upload-as-draft. Worth revisiting as an honest pre-audit path (draft lands in the creator's app, human taps post) — but it is a different UX from `handoff` and needs its own decision | — |

<https://developers.tiktok.com/doc/content-posting-api-get-started/>, 2026-08-04.

### 2.5 LinkedIn — **zero write scopes, deliberately**

This is an entry, not an omission. The gateway requests **no LinkedIn scope of
any kind in v1**: not `w_member_social`, not `w_organization_social`, not
`rw_organization_admin`, and no read scope either.

Grounds: LinkedIn's API Terms of Use §3.1 forbids, in clause **26**, to "use the
Content or the APIs to automate posting on the LinkedIn Services"
(<https://www.linkedin.com/legal/l/api-terms-of-use>, read 2026-08-04). Our
product *is* automated posting. There is no scope configuration that makes a
scheduler compliant, and a rejected LinkedIn app is burned permanently — so the
compliant design is not a narrower scope, it is no scope.

Consequences that must hold in code, and are gate-checked:
- a LinkedIn variant terminates at `state='handoff'`, never at a POST
  (§4.1 of the plan makes `handoff` terminal-by-design);
- the string `w_member_social` — or any LinkedIn write scope — appearing anywhere
  in the tree is a **blocker**, not a warning;
- LinkedIn member data is never stored, because none is ever fetched. This also
  moots the LinkedIn retention question, which we could not settle (§7, U3).

Revisit only with an MDP partnership, and only as a new recorded decision.

---

## 3. Drafts an agent can write now

Everything in §3 is **DRAFT**, unreviewed, unsubmitted. Names, legal entity,
addresses and dates are placeholders marked `<…>` precisely so that no draft can
be pasted into a portal by accident.

### 3.1 Use-case descriptions — DRAFT

**Meta, Access Verification (Tech Provider) — DRAFT.**

> `<LEGAL ENTITY>` operates Brotea, a service that builds and hosts a content
> calendar application for each of its business customers. Each customer is a
> separate business that owns its own Facebook Page and Instagram business
> account. Brotea does not own or operate those assets and does not advertise on
> them.
>
> Our customers' staff connect their own Page and Instagram business account to
> our application by granting permissions through Facebook Login. We use that
> access for exactly one service: scheduling and publishing the customer's own
> organic content to the customer's own Page and Instagram account at a time the
> customer chose, and showing the customer whether each publication succeeded.
>
> We access other businesses' data solely to provide that publishing service to
> those same businesses. We do not resell, aggregate, license or analyse it for
> any other party, and no customer can see another customer's data: each customer
> is served by a separate deployed application with its own database, and
> platform credentials are held per connected account in a single gateway service
> that authorises every request against that customer's own end-user session.

**Meta, App Review, per permission — DRAFT.**

| Permission | Draft justification |
|---|---|
| `pages_show_list` | "After the customer grants access, we show them the list of Facebook Pages they manage so they can choose which Page this content calendar publishes to. Without it we cannot present a Page picker and the customer would have to paste a Page ID by hand." |
| `pages_read_engagement` | "We read the connected Page's name and profile picture to label the calendar, and we read back a post we published so the customer sees the live post rather than our own record of it. We do not read comments or messages." |
| `pages_manage_posts` | "This is the product. The customer writes a post in our calendar, picks a date and time, and approves it; at that time we create the post on the customer's own Page, using `scheduled_publish_time` where the customer scheduled it. We also delete a post at the customer's explicit request from the same screen." |
| `instagram_basic` | "We read the Instagram business account linked to the connected Page — username and account id — so the customer can confirm they are publishing to the right account, and so we can attach the resulting media id to their calendar entry." |
| `instagram_content_publish` | "The customer's approved image or video and caption are published to the customer's own Instagram business account at the scheduled time, via the media-container then media-publish flow. Instagram has no server-side scheduling, so our scheduler holds the content until the chosen minute." |

**Google / YouTube audit — DRAFT.**

> Brotea's content calendar lets a business schedule its own videos to its own
> YouTube channel. A channel owner authorises our application with the
> `youtube.upload` scope only. We upload the video file the customer supplied,
> with the title, description and tags the customer wrote, and set
> `status.publishAt` to the time the customer chose so YouTube itself makes the
> video public at that moment. We request no read scope, we do not retrieve or
> display any other channel's data, we do not aggregate metrics across channels,
> and we show no YouTube data to anyone but the authorising channel's own staff.
> API Data we do hold (video ids and upload results) exists only to show the
> customer the state of their own scheduled uploads and is deleted or refreshed
> within 30 days.

**TikTok Content Posting audit — DRAFT.**

> A creator or brand connects their own TikTok account to their content calendar
> and grants `video.publish`. Our application posts only content the account
> owner authored and explicitly approved in our interface, at a time they chose.
> Before publishing we show the creator the exact caption, the video, the
> privacy/viewership setting, the commercial-content disclosure toggles and the
> interaction settings, and we do not alter any of them afterwards. Nothing is
> posted without an explicit per-post approval; there is no bulk or unattended
> posting from content we generated. Until this audit is granted we post only in
> `SELF_ONLY` viewership, and our interface tells the creator so before they
> schedule anything.

### 3.2 Data-handling and deletion answers — DRAFT

Shared answer set for M2/M3/M4, G2/G3 and T1. Each line is also a design
constraint on F4 — if the gateway does not do this, the answer becomes a lie.

- **What we collect.** Per connected account: the platform's own account
  identifier and handle, the granted scopes, the access/refresh token and its
  expiry, and the results of our own publish calls (post id, URL, HTTP status,
  error code). Nothing else. No follower lists, no comments, no other person's
  profile, no scraping of any kind.
- **Where it lives.** One gateway service (`social.brotea.dev`) with its own
  Postgres, on infrastructure `<LEGAL ENTITY>` controls in `<REGION>`. Editorial
  content (the customer's drafts, images, calendar) lives in that customer's own
  per-app database and never mixes with another customer's.
- **Encryption.** Tokens are stored encrypted at rest (`accounts.token_ciphertext`);
  the key is held in a 0600 service credential file and in the runtime
  environment of that one service, and is never a build argument, never in a
  browser bundle, never in a log or an event payload.
- **Who can read it.** Only the gateway. A customer's browser never holds a
  platform token and never holds a workspace-wide credential: it sends that end
  user's own session token, which the gateway validates against that customer's
  own auth server on every request (§4.4 of the plan). Brotea staff access is
  limited to `<NAMED ROLE>` for operational debugging and is logged.
- **Third parties.** Publication outcomes and, for human-handoff networks, the
  post copy and media are sent to the customer's own private Telegram topic,
  because a human must act there. Telegram is therefore a sub-processor and must
  be named in the privacy policy. **No platform token, no member's personal data
  and no credential fragment is ever sent to Telegram.**
- **Retention.**
  - Tokens: until the customer disconnects, the token is revoked, or its refresh
    window closes; then purged.
  - YouTube API Data: deleted or refreshed within **30 calendar days**
    (Developer Policies III.E.4). Statistics beyond that only if the *Analytics &
    Reporting* use case is accepted, and then at most **36 calendar months**.
  - Publish attempt bodies: 30 days, redacted (see §6, S3).
  - Platform member data is **never exported to a customer** and never exposed in
    a customer-facing download.
- **Deletion on request.** Two paths: in-product "disconnect account", which
  revokes upstream and purges the ciphertext and identifiers; and a public
  instructions page (§3.4) for anyone who cannot reach the product. Completed
  within `<N>` days, confirmed to the requester.
- **Meta data deletion specifically.** Meta requires one of two things:
  "developers need to specify either a data deletion callback instruction URL or
  a callback URL found in Basic Settings for your app"
  (<https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback>,
  2026-08-04). The callback flavour receives an HMAC-SHA256 signed request and
  must answer `{ url: '<url>', confirmation_code: '<code>' }` over HTTPS.
  **Recommendation:** ship the *instructions URL* for F3, because it is a static
  page and needs no server; add the signed callback with F4, when there is a
  server that can verify the signature. Do not promise the callback before F4.
- **DPA (M4) evidence — human, not agent.** Meta's assessment asks for
  independent security evidence. Decisions a human owns: which certification
  route (SOC 2 Type II vs ISO 27001), which assessor, which pen-test vendor, and
  the budget. The only agent-side prerequisite is that the answers above are true
  of the code.

### 3.3 Screencast shot list — what F2 must record

Constraints these shots satisfy: Meta wants one recording per permission and
feature, and "if our reviewers are unable to confirm that your app requires a
specific permission or feature based on your recordings, it will not be
approved"; Google wants "the end-to-end flow of your app including the OAuth
grant process" showing "the complete OAuth Consent Screen" with "the same exact
scopes you are requesting". Record in Development mode from a role user's own
account. Narrate or subtitle in English. One file per shot, no cuts inside a
shot, browser URL bar visible throughout.

| # | Shot | Proves | Must be visible on screen |
|---|---|---|---|
| 1 | Connect a Facebook Page from the calendar's empty state | `pages_show_list` | the whole consent dialog, unscrolled, showing exactly the five requested permissions; then the Page picker listing the operator's Pages |
| 2 | The connected Page renders in the calendar header | `pages_read_engagement` | Page name and avatar fetched live, not typed |
| 3 | Compose → approve → schedule a Page post, then the post on the Page | `pages_manage_posts` | the chosen date/time in the app, then the real Page post and its URL |
| 4 | Delete that post from the same screen | `pages_manage_posts` (delete path) | the confirm dialog, then the post gone from the Page |
| 5 | The linked Instagram business account appears with its handle | `instagram_basic` | handle and account id shown as read from the API |
| 6 | Compose → approve → publish an image post to Instagram | `instagram_content_publish` | container created, then the live IG post |
| 7 | Disconnect the account | deletion path for M3/M4 answers | the account disappears and a re-connect needs consent again |
| 8 | The data-deletion instructions page, reached from the product | the deletion answer in §3.2 | the URL in §3.4 |
| 9 | YouTube: consent screen → upload → scheduled slot → the video listed **private** | G2 demo video + G3 | the complete Google consent screen with `youtube.upload` only, and the private badge |
| 10 | TikTok: the pre-post review screen with caption, viewership, disclosure and interaction settings, then the `SELF_ONLY` post | T1 | that the creator saw and confirmed every setting before posting |
| 11 | A LinkedIn slot reaching **handoff** — a Telegram card, no API call | decision 1 in action; useful in the Meta/Google narrative as evidence of restraint | the variant row state `handoff` and the card |
| 12 | The pre-review honesty copy on the composer | §6, B2 | the YouTube "forced private" and TikTok `SELF_ONLY` notices, rendered from `src/locales/*.json`, in **both** shipped languages |

Shot 12 is not optional decoration: it is the artifact that proves the product
did not promise what a pending audit forbids.

### 3.4 Privacy-policy and data-deletion URLs — DRAFT

Platform requirements these satisfy: Google wants the privacy policy "hosted
within the domain that hosts your homepage" and "linked on your homepage",
disclosing "how your app accesses, uses, stores, and/or shares Google user
data"; Meta wants a Privacy Policy URL and one of the two data-deletion URLs;
TikTok's app registration wants terms and privacy URLs.

| Purpose | Draft URL | Ships where | Notes |
|---|---|---|---|
| App homepage | `https://social.brotea.dev/` | F4, but a static placeholder can ship earlier | must "accurately represent and identify" the app and link the privacy policy |
| Privacy policy | `https://social.brotea.dev/privacy` | **can ship now** as a static page | same host as the homepage satisfies Google's "within the domain" rule without argument |
| Data-deletion instructions (Meta's instructions-URL option) | `https://social.brotea.dev/data-deletion` | **can ship now** | the F3-ready option; no server needed |
| Data-deletion callback (Meta's callback option) | `POST https://social.brotea.dev/data-deletion/facebook` | **F4 only** — needs HMAC-SHA256 verification and a JSON `{url, confirmation_code}` reply | do not register it before it exists |
| Terms of use | `https://social.brotea.dev/terms` | can ship now | TikTok app registration |
| Domain ownership | `brotea.dev` verified in Google Search Console; `https://social.brotea.dev/media/` verified as a TikTok URL property | human | one DNS/registrar action each |

**Two facts a human must know before this table is actionable.** First, none of
these pages exists: no template in `templates/` ships a privacy, terms or legal
page (verified 2026-08-04; see §6, B1), so this is new copy, in
`src/locales/en.json` + `es.json` like everything else. Second, the copy needs a
legal identity — controller name, registered address, contact email, and the
answer to "who is the data controller for the customer's audience data" — which
an agent cannot invent (§4.7).

**Draft outline for `/privacy`** (sections only; the prose needs the identity
above): who we are · what we do with a connected social account · the exact
fields we store per network · that tokens are encrypted and never leave the
gateway · sub-processors, naming Telegram and the hosting provider · retention
per §3.2, stating the YouTube 30-day rule explicitly and by name · how to delete
(both paths) · that platform member data is never sold, licensed or exported ·
contact and complaint route · last-updated date.

**Draft outline for `/data-deletion`**: what happens when you disconnect an
account in the product (revocation upstream + purge) · how to request deletion
without product access, with the contact address · what we delete and what we
must keep and why · how long it takes · how you get confirmation.

---

## 4. Blocked on a human — itemised

Ordered by what unblocks the most. Each item says what an agent needs back.

1. **A legal identity for the platform apps.** Legal entity name, registered
   address, phone, country, and the business documents Meta's Business
   Verification asks for. *Needed for:* M1, and therefore M2→M3→M4. *Give the
   agent:* nothing — this one never leaves the human's hands. *Give the drafts:*
   the entity name and address so `<LEGAL ENTITY>` placeholders can be filled.
2. **A Google account + Cloud project owner.** Create the project, enable
   YouTube Data API v3, configure the consent screen, create the OAuth client
   with redirect `https://social.brotea.dev/oauth/youtube/callback`. *Needed
   for:* G1→G2→G3. *Give the agent:* the client id (the secret goes only to
   `~/.config/brotea/social-gateway.env`, never to the agent's transcript).
3. **Search Console verification of `brotea.dev`** by an account that is a GCP
   project owner or editor. *Needed for:* G2. *Give the agent:* the TXT record to
   publish, if DNS is agent-reachable; otherwise nothing.
4. **A TikTok developer account and app**, then the URL-property verification for
   the `PULL_FROM_URL` prefix. *Needed for:* T1, T2. *Give the agent:* the
   verification file/record content to host.
5. **App roles on real accounts, for F2.** A human must grant a role on the Meta
   app to the owner of the Brotea Facebook Page and Instagram business account,
   authorise the YouTube channel, and provide a TikTok account that is **private
   at the time of posting**. *Needed for:* F2 at all, and therefore every
   screencast and every audit. Without this, F3 stalls behind F2 and no amount of
   drafting helps.
6. **Accepting platform terms.** The YouTube Developer Policies amendment for the
   *Analytics & Reporting* use case (only if we want statistics beyond 30 days),
   and the Meta developer terms. An agent must never click "I accept" on a legal
   agreement.
7. **Legal sign-off on §3.4's copy**, plus the controller/processor answer for
   customer audience data. *Give the agent:* the entity details and the approved
   position; the agent writes the bilingual locale entries and the pages.
8. **Two product decisions that change the scope set** (§2.2, §2.3):
   - Instagram with **Facebook Login** (recommended: one connect flow, matches
     the Pages topology, scopes `instagram_basic` + `instagram_content_publish`)
     or with **Instagram Login** (`instagram_business_basic` +
     `instagram_business_content_publish`)?
   - System-user tokens for Pages, as §5 of the plan prefers — which means
     requesting `business_management` and widening Access Verification — or user
     tokens plus a refresh scheduler, which keeps the requested set at five
     scopes? *An agent must not pick this: it is a review-surface trade, not an
     implementation detail.*
9. **A named owner and a date for the annual DPA (M4)**, before M3 is submitted.
   Meta gives an app admin 60 days once asked; an unowned 60-day clock is how
   platform access is lost.
10. **Budget owner for security evidence** (SOC 2 / ISO 27001 route, assessor,
    pen-test vendor) for M4, and for any Google restricted-scope assessment if
    the scope set ever grows into that tier.

---

## 5. Corrections to the plan of record

Read against platform docs on 2026-08-04, four numbers in
`docs/social-factory-buildout.md` are stale or over-precise. Recorded here
rather than edited in, since the plan is merged; fold them in when Appendix B is
next revised (the F3 gate 4 in the `social-buildout` skill asks for exactly
this).

| Plan says | Docs say (2026-08-04) | Consequence |
|---|---|---|
| §0: `videos.insert` = 1600 units ⇒ ~6 uploads/day on the default 10k/day quota; §4.5 repeats "~6 YouTube uploads/day" | "The `search.list` and `videos.insert` methods have their own quota buckets. Each of these methods has a default daily limit of 100 per day", each call costing 1 quota (<https://developers.google.com/youtube/v3/determine_quota_cost>, 2026-08-04) | the upload ceiling is ~100/day in a **separate bucket**, not ~6/day out of the shared 10k. §4.5's cap model and any "we can only do 6" customer statement are wrong by more than an order of magnitude |
| §0 and §4.5: "~50 published posts / 24 h / account" for Instagram | "Instagram accounts are limited to 100 API-published posts within a 24-hour moving period" (<https://developers.facebook.com/docs/instagram-platform/content-publishing>, 2026-08-04) | the scheduler's over-booking refusal should key on 100, and on a *moving* window, not a calendar day |
| §3 F3 and Appendix B: Meta App Review "~20 days per round" | Meta's own submission tutorial says "you should receive a decision within a week" (<https://developers.facebook.com/docs/resp-plat-initiatives/individual-processes/app-review/submission-guide>, 2026-08-04). Access Verification separately "processes decisions within approximately 5 days" | the ~20-day figure is third-party reporting, not Meta's stated expectation and not something we measured. See §7, U1 — do not schedule on either number |
| §5: Meta scope list is `pages_manage_posts`, `pages_read_engagement`, `instagram_content_publish`, `instagram_basic` | `pages_show_list` is required to enumerate Pages; `instagram_content_publish`/`instagram_basic` belong to the Facebook-Login flavour while Access Verification's list names `instagram_business_content_publish` | §2.2/§2.3: add `pages_show_list`, and pick a login flavour explicitly (§4.8) |

One thing the plan got exactly right and is worth restating: Access Verification
fails as a misleading `code 100`. That is now quoted verbatim in §1.

---

## 6. Compliance audit of the tree (2026-08-04)

Scope of the audit: the working tree at `/home/ubuntu/brotea`, on `main`, with
`docs/social-factory-buildout.md` present. No git command was run (another agent
holds this tree). F0–F2 are **not implemented**: there is no social app, no
`social-calendar` brick, no gateway, no adapter, and `scripts/social-gates/` does
not exist. So most checks pass by absence, which is worth stating plainly rather
than dressing up as compliance.

### Blockers

**B1 — the artifacts every gate requires do not exist anywhere in the fleet.**
Check 6 (review artifacts). Verified 2026-08-04: no privacy, terms, legal or
data-deletion page exists in `templates/astro`, `templates/react` or any
feature brick (checked again on 2026-08-15: `landing-astro`, `web-next` and
`api-fastapi` have since been deleted, and none of the templates that replaced
them ship one either) — the search for
`*privac*`, `*legal*`, `*terms*`, `*aviso*` across `/home/ubuntu/brotea/templates`
returns nothing. Google's verification requires a privacy policy hosted within
the homepage's domain and linked from it; Meta requires a privacy policy URL plus
one data-deletion URL; TikTok requires terms and privacy URLs. **Nothing can be
submitted to any of the three platforms in this state.** This blocks F3
submission, not today's tree.
*Remedy:* ship §3.4's four static pages as bilingual locale copy
(`src/locales/en.json` + `es.json`, never hardcoded) on a host under
`brotea.dev`, then have a human approve the legal identity in them. The Meta
callback flavour waits for F4; the instructions URL does not.

**B2 — no reserved copy keys for the degraded-mode disclosures, and no gate that
would notice.** Check 5 (pre-review honesty). `src/locales/locales.test.mjs`
(`/home/ubuntu/brotea/templates/astro/src/locales/locales.test.mjs`) enforces key
parity, no-empty, sortedness, placeholder survival and plural forms — it cannot
enforce that a publish button is accompanied by "this upload will be private
until YouTube's audit completes". Today nothing over-promises, because no social
copy exists at all: a grep for `publish|youtube|tiktok|instagram` across every
`*.json` under `i18n/`, `templates/` and `feature-templates/` matches no file.
The moment F0 renders a composer, silence becomes a false claim.
*Remedy:* F0 ships, in `en.json` **and** `es.json`, before any publish affordance
renders: `social.notice.youtube_private`, `social.notice.tiktok_self_only`,
`social.notice.linkedin_handoff`, and the F0 gate asserts all three keys exist
and are referenced. Draft copy (DRAFT):
- `social.notice.youtube_private` — en: "Until YouTube approves our publishing
  audit, every upload stays private on your channel. We will tell you when that
  changes." es: "Hasta que YouTube apruebe nuestra auditoría de publicación, cada  <!-- lang-sweep: allow -->
  subida queda privada en tu canal. Te avisaremos cuando eso cambie."  <!-- lang-sweep: allow -->
- `social.notice.tiktok_self_only` — en: "TikTok posting is not available yet:
  until our audit is approved, TikTok only allows private posts from private
  accounts. We will send this slot to Telegram so you can post it yourself." es:
  "Publicar en TikTok todavía no está disponible: hasta que aprueben nuestra  <!-- lang-sweep: allow -->
  auditoría, TikTok solo permite publicaciones privadas desde cuentas privadas.  <!-- lang-sweep: allow -->
  Te enviaremos esta franja a Telegram para que la publiques tú."  <!-- lang-sweep: allow -->
- `social.notice.linkedin_handoff` — en: "LinkedIn is always a handoff: their
  terms do not allow automated posting, so we prepare the post and you publish
  it." es: "LinkedIn es siempre entrega manual: sus condiciones no permiten
  publicar de forma automática, así que preparamos el contenido y lo publicas  <!-- lang-sweep: allow -->
  tú."

### Should-fix

**S1 — `provision-services.mjs` will inline any env a brick marks `build: true`,
with no `PUBLIC_` check.** Checks 2 and 3.
`/home/ubuntu/brotea/scripts/provision-services.mjs` builds `wanted[key] =
{ value, build: !!envDef.build }` (lines ~61 and ~71) and then flips every such
env to build-time in Coolify (lines ~93–104) purely on the brick's word. Nothing
in the C1 contract prevents a future `feature.json` from declaring a client
secret or a gateway admin token as a build arg, and a build arg in a static app
is a published string. Today no brick does this, and the whole current
build-time set is harmless: `PUBLIC_BUILD_COMMIT`, `PUBLIC_GLITCHTIP_DSN`,
`PUBLIC_NEWSLETTER_ENDPOINT`, `PUBLIC_PB_URL`, `PUBLIC_REQUIREMENTS_ENDPOINT`,
`PUBLIC_UMAMI_SRC`, `PUBLIC_UMAMI_WEBSITE_ID` — no platform secret, and no
`PUBLIC_SOCIAL_*` yet.
*Remedy:* assert `/^PUBLIC_/.test(key)` before pushing a uuid onto
`buildtimeUuids`, and fail the provisioning run otherwise; add a build-output
grep gate in the same spirit as the forms-endpoint gate, asserting `dist/`
contains no `*_SECRET`/`*_TOKEN`-shaped value.

**S2 — the house webhook pattern is a query-string shared secret, and the social
gateway will inherit it unless something stops it.** Check 4.
`/home/ubuntu/brotea/requirements-api/src/server.js` gates three endpoints on
`url.searchParams.get('secret')` (lines 111, 168, 202) with no HMAC anywhere in
the file. That surface predates this vertical and is named as gap 7 in the plan,
so it is not itself the new-surface blocker — but it is the only worked example
in the repo, and `POST /webhooks/:network` is a **new** surface where a
query-string secret **is** a blocker. Secondary point: a secret in a query string
lands in reverse-proxy access logs by construction.
*Remedy:* F4's gate must assert that `/webhooks/:network` rejects a request with
a valid body and an invalid/absent signature header, and that no social route
reads `secret` from the query string. Separately, plan a rotation for the
existing surface and move its secret to a header.

**S3 — the house pattern for inbound webhooks logs the provider's payload into
`events`, which is how a token or member data reaches the platform DB.** Checks
2 and 7. `requirements-api/src/server.js` (lines ~214–222) inserts an
`email.event_received` row carrying provider fields including the recipient
address; the comment explains, correctly, why every inbound call must leave a
trace. Copied to `POST /webhooks/:network` this would persist whatever a platform
sends — and Meta and Google error bodies can echo the request URL, including an
`access_token` parameter.
*Remedy:* for social webhooks and for `publish_attempts.error_body`, store a
redacted record only — network, event type, HTTP status, a hashed external id —
and strip `access_token`, `code`, `refresh_token`, `client_secret` and
`signed_request` before any write. Assert the redaction in a unit test, since a
regression here is silent.

**S4 — no retention rule exists anywhere in the design.** Check 7. The plan's
§4.1 gateway tables (`publish_attempts.error_body`, `media`,
`accounts.token_ciphertext`) have no TTL and no deletion job, and neither the
plan nor the chassis mentions YouTube's storage limit. YouTube's Developer
Policies III.E.4 caps stored API Data at 30 calendar days, after which a
developer "must either delete or refresh the stored data"; statistics may be kept
up to "36 calendar months" only by accepting the *Analytics & Reporting* use case
amendment, and video titles, creator names, descriptions and comment text stay on
the 30-day rule regardless
(<https://developers.google.com/youtube/terms/developer-policies> and
<https://developers.google.com/youtube/terms/derived-metrics-policy>, both read
2026-08-04; the derived-metrics policy is dated 2026-06-01).
*Remedy:* a retention job in F4 with the 30-day rule as a hard default, the
36-month exception gated on a recorded acceptance of the amendment, and an
explicit "no export of platform member data to customers" rule in the dashboard
design. A dashboard that caches beyond this is a blocker when it ships.

**S5 — Telegram is an undeclared sub-processor for customer content.** Check 6 /
data handling. F1's whole design pushes the post copy, hashtags and media to a
project's Telegram topic (plan §3 F1), and F3's answers and the privacy policy
must say so. Nobody has said so yet.
*Remedy:* name Telegram in §3.4's privacy copy and in the §3.2 answer set — done
above as a draft — and add to F1's gate: the card contains no token, no
credential fragment and no third party's personal data.

### Notes (things that pass, and why)

- **N1 — zero OAuth scopes in the tree, and zero LinkedIn write scopes.**
  Check 1. Searching every `*.mjs`, `*.js`, `*.ts`, `*.json`, `*.astro` and
  `*.md` outside `node_modules` for `pages_manage_posts`, `pages_read_engagement`,
  `pages_show_list`, `instagram_content_publish`, `instagram_basic`,
  `business_management`, `video.publish`, `video.upload`, `user.info.basic`,
  `youtube.upload`, `youtube.force-ssl`, `yt-analytics`, `w_member_social`,
  `w_organization_social`, `rw_organization_admin` and `r_liteprofile` finds
  matches only in `docs/social-factory-buildout.md` §5 (prose). `linkedin`
  appears exactly once outside that section, as a value in the
  `variants.network` enum at `docs/social-factory-buildout.md:277`. No code
  requests any scope, and no LinkedIn write scope exists anywhere. This must stay
  true: it is F2's gate 5.
- **N2 — no secret in any build output.** Check 2. All 18 `dist/` trees under
  `projects/` (including worktree builds) were scanned for client-secret and
  vault-key key names, PEM private-key headers and the token shapes Meta, Google,
  GitHub, Slack and TikTok issue. **Zero files matched in every tree.** A
  tree-wide sweep outside `node_modules`, `dist/`, `tmp/`, `.git` and `secrets/`
  also matched **zero files**. Reported as assertions; no matched value was read,
  printed or stored, and no `.env*` or `secrets/` file was opened.
- **N3 — secret hygiene in `.gitignore` is correct.**
  `/home/ubuntu/brotea/.gitignore` excludes `secrets/`, `.env`, `.env.*`,
  `*.pem`, `*.key`, `id_rsa*`, `dist/`, `projects/`, `wt-*/` and — with a comment
  explaining exactly why — `.claude/settings.local.json`, which is present on
  disk and was **not** opened. Generated apps repeat `dist` and `.env*` in their
  own template `.gitignore`.
- **N4 — the auth boundary of §4.4 is right on paper and unimplemented in code.**
  Check 3. `PUBLIC_SOCIAL_WORKSPACE` and `PUBLIC_SOCIAL_API` do not exist in the
  tree; the brick sketch in plan §4.3 declares only those two as build args, which
  is the correct shape — an identifier and a URL, with authorization carried by
  the end user's own PocketBase token. There is no path today where a browser
  holds a workspace-wide bearer token. Re-audit when F4 lands; the F4 gate
  already asserts the 401/403 case.
- **N5 — redirect URIs are unregistered and correctly centralised in the
  design.** Check 4. No redirect URI, callback URL or OAuth client id appears
  anywhere in the tree. Plan §4.2 pins every callback to `social.brotea.dev`,
  never per app, which is the rule. The audit of the real registrations happens
  when a human creates the apps (§4, items 2 and 4).
- **N6 — Meta `code 100` handling has nowhere to live yet.** Check 6. Worth
  pre-registering as an F2/F4 requirement: log the Access-Verification
  interpretation next to the raw error, or the first reviewer-blocking failure
  will read as a Page-id bug.

### Review-gate status table

| Gate | Status | Owner | Date | What is missing |
|---|---|---|---|---|
| G1 Google project + API enabled | not started | human | 2026-08-04 | Google account, project, OAuth client |
| G2 Consent screen out of Testing | not started | human submits / agent drafts | 2026-08-04 | homepage + privacy page (B1), Search Console verification, F2 demo video |
| G3 YouTube publishing audit | not started | human | 2026-08-04 | G1, G2, F2 evidence; the Audit & Quota form |
| G4 Quota extension | not started | human | 2026-08-04 | same form as G3; volume argument |
| M1 Business Verification | not started | human, Business Admin | 2026-08-04 | legal entity documents |
| M2 Access Verification | not started | human submits / agent drafted §3.1 | 2026-08-04 | M1; final scope decision (§4.8) |
| M3 App Review | not started | human submits / F2 records | 2026-08-04 | M1, M2, all 12 screencasts, privacy + data-deletion URLs |
| M4 annual DPA | **not scheduled** | unassigned — needs a named owner | 2026-08-04 | owner, date, security-evidence route and budget |
| T1 TikTok Content Posting audit | not started | human | 2026-08-04 | developer account, app, F2 posting UX |
| T2 TikTok URL-property verification | not started | human | 2026-08-04 | `social.brotea.dev` (F4) must exist first |

**Verdict line for the gates: 0 of 10 gates submitted; 10 pending, 8 of them
blocked on a human legal identity or portal action; M4 has no owner, which is
itself the most urgent item.**

### Audit verdict

**CLEAR TO ENABLE** — with a stated scope, because "clear" here means something
narrow: the tree contains no requested scope, no platform credential, no publish
path, no OAuth client, no secret in any build output, and no UI copy that
promises what a pending audit forbids. There is nothing live to gate, and nothing
in the tree that would fail a review today.

It stops being clear the moment F0/F2 land. B1 and B2 are already blockers of
their own actions — B1 blocks any F3 submission, B2 blocks shipping a composer —
and neither is downgraded here because F3 is early. Four conditions must hold
before the next `CLEAR TO ENABLE` can mean anything:

1. the three `social.notice.*` keys exist in `en.json` and `es.json` and render
   (B2);
2. §3.4's privacy and data-deletion pages are live under `brotea.dev` with
   human-approved legal identity (B1);
3. `provision-services.mjs` refuses a non-`PUBLIC_` build arg (S1);
4. `/webhooks/:network` verifies an HMAC signature and stores only redacted
   bodies (S2, S3).

---

## 7. `UNVERIFIED`

Claims that are load-bearing somewhere and that could **not** be settled against
a platform doc actually fetched. None of these is stated as fact anywhere above.

**U1 — Meta App Review turnaround.** The plan's "~20 days per round" is 2026
third-party reporting, not measured and not Meta's own number. What we did find
is narrower and cheaper: Meta's submission tutorial says "you should receive a
decision within a week"
(<https://developers.facebook.com/docs/resp-plat-initiatives/individual-processes/app-review/submission-guide>,
2026-08-04), and Access Verification "processes decisions within approximately 5
days"
(<https://developers.facebook.com/docs/development/release/access-verification>,
2026-08-04). Neither is an SLA, and the App Review FAQ page states no timing at
all (<https://developers.facebook.com/docs/resp-plat-initiatives/individual-processes/app-review/AR-FAQs/>,
2026-08-04). *What would settle it:* our own measurement — record submitted-at
and decided-at for M2 and each M3 round in the `events` table and let the
schedule follow observed data. Until then, schedule F3 on "unknown, between one
week and several rounds", never on 20 days.

**U2 — exact Meta development-mode publishing limits for role-assigned
accounts.** F2 depends on this. What the docs do say: only role users can use a
dev-mode app, permissions are limited to those with standard or advanced access
levels, and "any data generated while an app is in Development mode, such as test
posts, can only be seen by role users"
(<https://developers.facebook.com/docs/development/build-and-test/app-modes/>,
2026-08-04). What they do **not** say: any numeric per-day publishing cap
specific to development mode. The account-level Instagram cap of 100
API-published posts per rolling 24 h is documented and presumably applies
regardless (<https://developers.facebook.com/docs/instagram-platform/content-publishing>,
2026-08-04), but whether dev mode narrows it, and whether Page publishing has an
equivalent, is unconfirmed. Note also the visibility clause: dev-mode posts being
visible only to role users may make an F2 "real post" not publicly viewable,
which changes what F2 can honestly demonstrate. *What would settle it:* F2 day
one, empirically — publish to a role-user Page and IG account, count until the
API refuses, record the error code and the count in `publish_attempts`, and check
in a logged-out browser whether the post is publicly visible. The plan already
says to test this rather than trust documentation; keep it that way.

**U3 — LinkedIn's member-data retention windows (48 h activity / 24 h profile,
no export to customers).** These circulate as LinkedIn platform rules, and our
own compliance checklist repeats them, but the API Terms of Use we read state no
time-based windows: §4.1 forbids capturing, copying, caching or storing Content
except as expressly permitted, §4.3 permits Profile Data storage narrowly and
allows refresh only "when the Member is actually using your Application and not
on an automated schedule", and §4.4 requires deletion on request
(<https://www.linkedin.com/legal/l/api-terms-of-use>, 2026-08-04). *Impact
today: none* — v1 requests no LinkedIn scope, so no LinkedIn data is ever
fetched (§2.5). *What would settle it:* the LinkedIn Developer Program data
restrictions page or an MDP agreement, read before any LinkedIn revisit. Clause
26 itself — the ground for decision 1 — **is** verified.

**U4 — whether TikTok's Content Posting audit requires a demo video, and what
else the submission asks for.** The content-sharing guidelines document the
unaudited restrictions and the audit's purpose but not the submission form's
contents (<https://developers.tiktok.com/doc/content-sharing-guidelines/>,
2026-08-04). Shot 10 in §3.3 is drafted on the assumption that it does, which is
cheap insurance. *What would settle it:* opening the audit form in the TT4D
portal — a human action, after item 4 of §4.

**U5 — YouTube's audit form contents and turnaround.** The audit and quota
extension share one form
(<https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits>,
2026-08-04), and the 12-month re-audit window is documented, but the form's
questions and any decision timeline are not. *What would settle it:* the form
itself, which a human opens under item 2 of §4.

**U6 — whether `youtube.upload` is classified sensitive or restricted.** Google
states that "apps that request access to scopes categorized as *sensitive* or
*restricted* must complete Google's OAuth app verification"
(<https://support.google.com/cloud/answer/13463073>, 2026-08-04) and that
restricted scopes additionally require "an annual security assessment from a
Google empanelled group of security assessors"
(<https://support.google.com/cloud/answer/13464321>, 2026-08-04). The scope-list
page we fetched did not render the YouTube rows, so we cannot say which tier
`youtube.upload` is in. *Why it matters:* the restricted tier adds a recurring
paid assessment to G2, which would change the cost of owning the asset. *What
would settle it:* the sensitivity label shown next to the scope in the Google
Cloud Console consent-screen configuration, visible to the human doing item 2.

---

## Sources

All read 2026-08-04.

- YouTube `videos.insert` (forced-private for unverified projects, audit):
  <https://developers.google.com/youtube/v3/docs/videos/insert>
- YouTube quota costs and the separate upload bucket:
  <https://developers.google.com/youtube/v3/determine_quota_cost>
- YouTube audit and quota extension form:
  <https://developers.google.com/youtube/v3/guides/quota_and_compliance_audits>
- YouTube API Services Developer Policies (30-day storage, III.E.4):
  <https://developers.google.com/youtube/terms/developer-policies>
- YouTube derived-metrics and data-storage policy (36 months, *Analytics &
  Reporting* use case; dated 2026-06-01):
  <https://developers.google.com/youtube/terms/derived-metrics-policy>
- YouTube Data API OAuth scopes:
  <https://developers.google.com/youtube/v3/guides/auth/installed-apps>
- Google OAuth 2.0 (7-day refresh tokens in *Testing*, 100-token limit):
  <https://developers.google.com/identity/protocols/oauth2>
- Google OAuth app verification overview:
  <https://support.google.com/cloud/answer/13463073>
- Google OAuth verification requirements (homepage, privacy policy, Search
  Console, demo video, restricted-scope assessment):
  <https://support.google.com/cloud/answer/13464321>
- Meta app modes (development vs live):
  <https://developers.facebook.com/docs/development/build-and-test/app-modes/>
- Meta Business Verification:
  <https://developers.facebook.com/docs/development/release/business-verification>
- Meta Access Verification (Tech Provider, permission list, error code 100, ~5
  days): <https://developers.facebook.com/docs/development/release/access-verification>
- Meta App Review overview:
  <https://developers.facebook.com/docs/app-review>
- Meta App Review submission tutorial ("a decision within a week"):
  <https://developers.facebook.com/docs/resp-plat-initiatives/individual-processes/app-review/submission-guide>
- Meta App Review screen recordings:
  <https://developers.facebook.com/docs/app-review/submission-guide/screen-recordings/>
- Meta permissions reference:
  <https://developers.facebook.com/docs/permissions/>
- Meta Data Protection Assessment (annual, 60 days):
  <https://developers.facebook.com/docs/development/maintaining-data-access/data-protection-assessment>
- Meta data deletion callback / instructions URL:
  <https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback>
- Instagram content publishing (scopes per login flavour, 100 posts / 24 h):
  <https://developers.facebook.com/docs/instagram-platform/content-publishing>
- TikTok content sharing guidelines (`SELF_ONLY`, 5 users/24 h, private accounts,
  URL-property ownership, creator caps):
  <https://developers.tiktok.com/doc/content-sharing-guidelines/>
- TikTok Content Posting API get started (`video.publish`):
  <https://developers.tiktok.com/doc/content-posting-api-get-started/>
- LinkedIn API Terms of Use (§3.1 clause 26; §4.1, §4.3, §4.4):
  <https://www.linkedin.com/legal/l/api-terms-of-use>
