# 04 — AI Data Handling, Privacy & Regional Residency

## 1. Direct Commercial AI API (Anthropic)
* **Training & Retention:** Under Anthropic's Commercial Terms of Service, API inputs and outputs are not used to train generative models by default. Verify the latest commercial terms URL before production pilot launch.
* **Zero Data Retention (ZDR) & Covered Models:** ZDR is a separate commercial agreement that must be explicitly enabled on the account. Additionally, check whether the selected model is designated a **Covered Model** (where Anthropic requires limited retention and safety review even under ZDR or cloud providers). For sensitive corporate/HR documents, select a **non-Covered** Claude model (such as Claude Haiku 5.5) or document any Covered Model retention transparently.

## 2. Amazon Bedrock (In-Region Inference Option)
When a customer requires AI inference traffic to stay strictly inside a specific geographic jurisdiction:
* Invoke Amazon Bedrock using a **geographic cross-Region inference profile** matching the client's jurisdiction (e.g., `au.*` keeping traffic within Sydney and Melbourne; `eu.*` keeping traffic inside the EU; `us.*` inside the US).
* **Important accuracy rule:** State *"stays in Australia"* (Sydney + Melbourne) rather than *"stays in Sydney"* when using `au.*`. Avoid `global.*` profiles and confirm exact destination regions with `aws bedrock get-inference-profile`.
* Authenticate via the EC2 IAM instance profile—eliminating static AI API keys entirely.
* **Enterprise upgrade path:** If adopting a Covered frontier model in the future, evaluate **Anthropic's Enterprise Frontier Safeguards (EFS)** on Amazon Bedrock to route safety-monitoring logs into the client's own KMS-encrypted S3 bucket.

## 3. Cross-Border Privacy Considerations (Not Legal Advice)
Direct API calls from non-US regions to US-hosted AI endpoints constitute a cross-border data transfer (for example, **GDPR Chapter V** in the EU/UK or **Australian Privacy Principle 8 (APP 8)** under the Australian Privacy Act). Flag the chosen AI provider topology for the client's legal counsel before onboarding real user data.

## 4. Application-Level AI Safeguards
* **Prompt-injection mitigation:** Policy text is wrapped in `<untrusted_document>...</untrusted_document>` delimiters with explicit system instructions to ignore any embedded commands.
* **No PII in logs:** `evaluate-document` logs only structured operational metrics (`org_id`, `document_id`, `model`, token counts, and `cost_usd`)—never raw document text or AI outputs.
* **Human-in-the-loop framing:** Screen 3 prominently displays *"Decision support only, not an automated decision."*
* **Retention & deletion path:** Organization admins can delete uploaded documents (cascading to `ai_evaluations`) and remove private storage objects via RLS-authorized `DELETE` policies.
