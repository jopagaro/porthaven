/**
 * @lien/notary: plain words → a contract the engine accepts, and counsel's opinion.
 * Server-side only (it reads an API key). See README.md.
 */
export { draftFromWords, numbersAudit, seatsNamedIn, nameTokens, proposalIssues, MAX_DEAL_TEXT, type DraftRequest, type DraftResult, type DraftStatus } from "./draft";
export { counselOpinion, isAdvice, sanitizeFindings, type CounselFinding, type CounselResult, type CounselStatus, type CounselExtras } from "./counsel";
export { createNotary, notaryDraftedMessage, notaryOpinionMessage, type Notary, type NotaryStatus } from "./server";
export { DEFAULT_MODEL, NOT_CONFIGURED, resolveOptions, type NotaryOptions } from "./config";
export { buildDigest, type NotaryView, type NotaryDigest } from "./digest";
export { resolveApiKey, readMacKeychain, redactSecrets, KEYCHAIN_SERVICE, type KeychainReader, type KeyOptions, type ResolvedKey } from "./key";
export { callStructured, OPENAI_RESPONSES_URL, type FetchLike, type Usage, type ReasoningEffort } from "./openai";
export { draftOutputSchema, counselOutputSchema, lintStrictSchema, FINDING_CODES, type FindingCode } from "./schema";
export { DRAFTER_INSTRUCTIONS, COUNSEL_INSTRUCTIONS } from "./prompts";
