---
docId: MD01-DOC-12
slug: publishing
section: Open Publishing & Trust
order: 16
title: Publishing, Sandboxing, Flagging & DMCA
summary: Prepare an open submission, understand release isolation and review holds, and follow the copyright notice and counter-notice procedure.
---

## 1. Admission to the catalogue

**MD-01 · SDK 0.2.0 · [mdeck.games](https://mdeck.games).** Publication is open by default. Any authoring tool is eligible. No proprietary studio, Makebelieve installation or studio tax is required. Eligibility does not waive automated [TRC](https://mdeck.games/docs/trc) checks, account limits, rights or content policy. This volume describes the `@mdeck/publish` policy and service contract. A local pack is not an upload or proof of acceptance. Verify the live submission and designated-agent channels before sending personal information.

```text
 .mcart -> validate bytes + TRC -> identity / quota / rating / rights
                                           |
                                  digest and policy gate
                                           |
                              published release -> isolated player
                                  |                    |
                         community review        safety hold
                                  |
                       separate legal notice -> tombstone -> counter process
```

Use a stable `gameId` and a unique `releaseId`. Supply title, SDK version, release SHA-256, archive byte count, estimated resident bytes, maximum texture edge, rating, descriptors, license and attestations. Retain the exact [archive and validation report](https://mdeck.games/docs/packaging). The submission requires `trcPassed: true` and an empty `trcErrorCodes` list from a clean result; do not substitute a self-declared pass for validation. A source URL is optional and must be HTTPS without embedded credentials.

| Publisher tier | Releases per UTC day |
| --- | --- |
| `new` | 3 |
| `verified` | 15 |
| `trusted` | 50 |
| `suspended` | 0 |

Rate limits count releases, not local builds. An exhausted quota is not a hardware fault. Wait for a new UTC day. A suspension requires resolution of the underlying action.

### Creator account and release management

1. First drag the `.mcart` onto the [3D MDeck 01 console](https://mdeck.games/play). A local sideload is a test, not a public release or a Seal.
2. Use your [mdeck.games creator account](https://mdeck.games/login) and open [Creator Studio](https://mdeck.games/studio). Create a Game Box or select your existing game. Review title, description, cover, screenshots and controls alongside the actual build.
3. Choose a translucent physical cartridge color preset. For example, set `shell` to `atomic-violet`, `sunset-orange`, `crystal-cyan` or `toxic-lime` in the authoring descriptor. Verify the label is readable against the shell.
4. Submit the exact archive after reviewing rating, licenses and attestations. For an update, select the same game, increment the version and use a unique release ID. Change `saveSchema` only when the save format requires it. Keep the old archive and digest for comparison.
5. Check release history and verification status in Studio. Review download and play analytics separately: a download is not proof of a completed play session. Do not add tracking calls to the game.

The [CLI](https://mdeck.games/docs/packaging), [MCP tools](https://mdeck.games/docs/mcp) and [Makebelieve Studio](https://mdeck.games/docs/makebelieve) are alternative submission paths, not exceptions to review.

### MDeck Seal of Quality

The automated gate applies to a specific release, not every future version of a title. Review the outcome of all three stages before claiming the Seal.

| Stage | Evidence and decision |
| --- | --- |
| 1 · Static TRC and silicon limits | Validate the exact archive, SDK range, entry, art, hashes, file count, compressed and resident bytes, texture sizes, GLB geometry and sandbox rules. Correct any faults and repack. |
| 2 · Automated headless playtest | Boot the game, exercise input, sample FPS and verify rendered screenshots. A boot error, unresponsive controls, blank frames or sustained poor performance require investigation. Reproduce the sequence on the console. |
| 3 · Nintendo-rules multimodal content safety | Review the listing, artwork and captured gameplay alongside technical findings. Sexual or NSFW content, extreme violence, hate, scams and network escapes are prohibited. A mature rating does not override these rules. |

A local static pass only addresses part of this gate. If a stage is pending or unavailable, report that state rather than a pass. For a failed review retain the release ID, hash and diagnostics, fix the issue and submit a new build for verification. The Seal does not certify ownership or replace manual accessibility and device testing.

### MD-Link release evidence

The Seal of Quality checks the **release**, not a permanent multiplayer permission. The approved release supplies the capability and archive SHA-256. Rollback restores that release’s capability, including no Link Play for legacy solo versions. Stage 2 QA supplies a disconnected `host.net`: boot, play, pause and eject without a lobby, account or second player.

For [MD-Link](https://mdeck.games/docs/multiplayer) also verify that an invite requires explicit confirmation. Treat all peer state and names as untrusted input. Validate bounds, never interpret messages as code and do not collect private details. The console relay is not an exemption from the E-07 ban on direct cartridge network access.

### Service entry points

The following routes belong to the publishing service, **not** the cartridge. Use a creator session for submission. A local `publish-check` does not call these endpoints.

| Method and path | Purpose |
| --- | --- |
| `GET /api/v1/policy` | Read policy and UTC limits. |
| `POST /api/v1/publish/preflight` | Check submission metadata against the account and live policy. |
| `POST /api/v1/publish/submit` | Submit against an already staged archive. The service verifies the archive; this is not a binary upload route. |
| `POST /api/v1/flags` | Send a cartridge ID, category, details and optional evidence. |
| `GET /api/v1/tombstones` | Review public copyright disposition records. |

### Rating and rights record

Choose `E` (Everyone), `E10+` (Everyone 10+), `T` (Teen) or `M` (Mature). These are creator declarations, not a claim of third-party certification. Supply unique descriptors from `mild-violence`, `flashing-lights`, `horror`, `language`, or `none` alone. Review the most intense playable scene, not just the cover.

Select `MIT`, `Apache-2.0`, `CC-BY-4.0`, `All-Rights-Reserved` or `Custom`. The [SDK's MIT license](https://github.com/cyscott/mdeck-sdk) does not license a soundtrack, model, trademark or illustration. Retain permissions and attribution for each component. Free distribution alone does not authorize a fan game.

```ts
// Creator checklist, not an automated assertion of ownership.
const checks = [
  'originalOrLicensed', 'noMalwareOrNetworkEscape',
  'accurateContentRating', 'acceptsOpenPlatformTerms',
]
```

All four confirmations must be true. Do not submit hidden trackers, miners, data theft, malware, sandbox escapes, phishing, fraud, spam, impersonation, threats, doxxing, targeted harassment, unlawful exploitation or unauthorized copies. A rating does not legalize prohibited material.

## 2. Execution boundary

```text
 https://mdeck.games                     https://<releaseHash24>.cart.mdeck.games
 +--------------------------+           +-----------------------------------+
 | account, OS, scoped save |<--------->| sandbox="allow-scripts"            |
 | source + session checks  | postMessage | game canvas, HUD, local media    |
 +--------------------------+           +-----------------------------------+
```

`releaseHash24` is the first 24 lowercase hex characters of the archive SHA-256. It selects the serving host, **not** the full integrity digest. Without `allow-same-origin` the iframe has an opaque runtime origin. Do not grant it host cookies, account credentials or parent DOM access.

| Channel | Enforcement |
| --- | --- |
| Network | The hosted policy's `connect-src 'none'` blocks fetch. The local console can resolve packaged assets to in-memory URLs; neither path permits external calls. |
| Code | Same-source scripts; `wasm-unsafe-eval` permits WebAssembly compilation, not JavaScript `eval` or `new Function`. No nested frames, plug-ins or workers. |
| Device | Camera, microphone, geolocation, payment and USB permissions denied. No form submissions or custom base URL. |
| HAL bridge | Typed `postMessage` envelopes, per-load session, expected source window, origin, field checks and bounds. No arbitrary remote calls. |

The host sends initialization, input, pause/resume/eject, CRT/mute and save-read results. The cartridge side can report readiness, faults, telemetry or a bounded save write. MD-Link exchanges bounded `net:tx` and `net:rx` messages over the private port. The parent checks the specific frame window and session as well as the opaque origin string `null`; `null` alone identifies no particular frame. The child checks the parent window, session and expected host origin. Rotate the session on navigation. Game logic uses the [HAL ports](https://mdeck.games/docs/hal), not hand-written bridge messages. The trusted local preview is not this sandbox.

## 3. Reports and anti-brigading

Report a specific cartridge, category, reproducible details and optional supporting evidence. Include the release and affected screen. Do not post private contact data. The service assigns trust; reporters do not choose their own weight. The same reporter flagging the same game in the same category again is a duplicate, not new corroboration. Scores are separated by category and review round; unrelated accusations do not add together.

| Trust | Weight |
| --- | --- |
| Anonymous or unverified | 0.5 |
| Member | 1 |
| Verified creator | 2 |
| Trusted steward | 3 |

| Category | Effect in the SDK policy |
| --- | --- |
| `broken_unplayable` | Health warning and recheck request, not a takedown. |
| `copyright_ip` | Copyright guidance, not a legal notice or strike. |
| `unrated_mature`, `spam_impersonation` | Score 3 queues review. Ordinary quarantine requires at least five identified reporters with identified score at least 8. |
| `malware_sandbox`, `illegal_harmful` | Urgent quarantine only for these safety categories: at least two reporters and score at least 4, or a trusted steward supplying evidence. |

This is not a vote to delete a title. For example, a crowd of anonymous rating complaints can trigger review but cannot meet the identified-reporter quarantine test. Safety reports use a different threshold and can temporarily interrupt play; a hold does not establish guilt. The steward evidence path permits urgent intervention without waiting for a second report. Weighting reduces abuse, not the possibility of false reports.

A moderator records a reason and may dismiss, warn, correct a rating, quarantine, remove or ban a hash. Resolution starts a new review round. A policy hold, a broken-game warning and a copyright tombstone are independent decisions. For a disputed finding, retain the game and release IDs, digest, decision and evidence that addresses the stated reason. Do not re-upload blocked material.

## 4. Copyright notice: 17 U.S.C. § 512(c)(3)(A)

Only the owner of an exclusive right or an authorized representative should send a formal notice to the designated agent. The service intake route is `POST /api/v1/dmca/notices`. A community flag is not a substitute. Identify the exact item at `https://mdeck.games/g/<gameId>` and include the release ID where known.

A written notice must substantially include **all six elements**:

1. A physical or electronic signature of the person authorized to act for the owner of the exclusive right allegedly infringed.
2. Identification of the copyrighted work claimed to be infringed, or a representative list if multiple works at one online site are covered by a single notice.
3. Identification of the allegedly infringing material or activity to be removed or disabled, and information reasonably sufficient to locate it. Give the game URL, release, scene and specific asset where possible.
4. Information reasonably sufficient to contact the complaining party, such as address, telephone number and, if available, email address.
5. A statement of good-faith belief that the disputed use is not authorized by the copyright owner, its agent or the law.
6. A statement that the information is accurate and, under penalty of perjury, that the complaining party is authorized to act for the owner of the exclusive right allegedly infringed.

The electronic form uses the legal name as the matching signature and requests mailing address and email. Consider applicable permissions and legal exceptions before signing. Knowingly material misrepresentations can create liability under § 512(f).

**Disposition.** On processing a valid takedown, disable access expeditiously and notify the publisher. The release becomes `dmca_tombstoned`. The public tombstone identifies the notice, date, claimant organization or name, game, release and counter-notice instructions. It is not a public copy of private correspondence, address or telephone number. An active SHA-256 block prevents redistribution of the identical archive (E-14). A digest match identifies bytes, not the legal status of all related works.

## 5. Counter-notice: 17 U.S.C. § 512(g)

If removal resulted from mistake or misidentification, the affected subscriber may submit a signed counter-notice to the designated agent through `POST /api/v1/dmca/counter-notices`. This is a legal communication forwarded to the claimant. Include:

1. Physical or electronic signature and the notice and release identifiers.
2. Identification of the removed or disabled material and the location where it appeared before removal.
3. A statement under penalty of perjury of a good-faith belief that removal or disabling resulted from mistake or misidentification.
4. Name, address and telephone number; consent to jurisdiction of the federal district court for the address, or, if outside the United States, any judicial district where the service provider may be found; and acceptance of service of process from the original notifying party or its agent. The electronic form also requests email.

| Event | Required handling |
| --- | --- |
| Valid counter-notice received | Record receipt; promptly forward a copy to the original notifier and inform them of intended restoration. |
| Before business day 10 | Retain the hold. The clock runs from receipt, not forwarding. |
| **10–14 business days after receipt** | Restore access no earlier than day 10 and no later than day 14 unless the designated agent first receives notice that the claimant filed an action seeking a court order restraining the subscriber from the relevant infringing activity. |
| Qualifying court action | Record the court reference and maintain a court hold pending resolution. A mere objection is not notice of a filed action. |
| Restoration | Lift the matching DMCA hash block, mark the tombstone restored, reverse that strike and restore prior visibility subject to independent restrictions. |

The reference scheduler counts in UTC, excluding the receipt day and weekends. Confirm statutory deadlines with the agent; an overdue case needs attention, not a new waiting period.

## 6. Repeat-infringer rule

Each processed takedown adds one strike. **Three unreversed strikes suspend publishing**; informal reports do not count. A successful reversal removes the corresponding strike. Falling below three reverses a suspension imposed solely for repeat infringement, not an unrelated safety restriction. Keep notice IDs and disposition records.

See [17 U.S.C. § 512](https://uscode.house.gov/view.xhtml?req=granuleid:USC-prelim-title17-section512&num=0&edition=prelim) and the [U.S. Copyright Office designated-agent directory](https://www.copyright.gov/dmca-directory/). This procedure is not legal advice.
