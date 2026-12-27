const factTitles = {
  DELIVERY_ACCEPTED: "Delivery accepted", BUYER_NOTIFIED: "Buyer notified",
  CLAIM_ASSIGNED: "Claim assigned", FINANCING_APPROVED: "Financing approved"
};
const fieldTitles = {
  supplier: "Supplier", buyer: "Buyer", factor: "Factor", claimAmount: "Claim amount",
  financingAmount: "Advance amount", commissionAmount: "Commission", dueDate: "Due date",
  buyerAuthorized: "Buyer authorization", acceptance: "Acceptance status",
  notificationStatus: "Notification status", claimId: "Claim ID", conditions: "Financing terms",
  documentHash: "Document hash", subjectRef: "Number / name", dealId: "Deal ID"
};
function factTitle(fact) { return Object.hasOwn(factTitles, fact) ? factTitles[fact] : fact; }
function fieldTitle(field) { return Object.hasOwn(fieldTitles, field) ? fieldTitles[field] : field; }
function displayValue(value) {
  if (value === true) return "Yes";
  if (value === false) return "No";
  if (value === null) return "No value";
  if (typeof value === "string") return ({signed: "Signed", received: "Received", unconditional: "Unconditional"})[value] || value;
  if (Array.isArray(value)) return value.map(displayValue).join(", ");
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
function conditionText(rule) {
  const c = rule.condition || {op: "eq", value: rule.equals};
  if (c.op === "eq" && !Object.hasOwn(c, "context") && typeof c.value === "boolean") return c.value ? "The source must confirm this fact" : "Expected value: No";
  const verbs = {eq: "equals", ne: "does not equal", gt: "is greater than", gte: "is at least", lt: "is less than", lte: "is at most", in: "is one of"};
  return `Value ${verbs[c.op] || c.op} ${Object.hasOwn(c, "context") ? `field “${fieldTitle(c.context)}”` : `“${displayValue(c.value)}”`}`;
}
function termDescriptions(rule) {
  return [...Object.entries(rule.attributes || {}).map(([key, path]) => `${fieldTitle(key)} — matches request field “${fieldTitle(path)}”`),
    ...Object.entries(rule.required || {}).map(([key, value]) => `${fieldTitle(key)}: ${displayValue(value)}`)];
}
function readableTerms(rule) {
  const list = node("ul", undefined, "business-terms");
  for (const text of termDescriptions(rule)) list.append(node("li", text));
  return list;
}

function sourceTitle(source) {
  return (source?.name || source?.sourceId || "Unknown source").replace(/^mock\s+/iu, "");
}
function statusTitle(status) {
  return ({ACTIVE: "Created", RESERVED: "Advance reserved", FINANCED: "Financed", SETTLED: "Settled",
    READY: "Ready", WAITING: "Waiting", REJECTED: "Rejected", UNAVAILABLE: "No data", NONE: "Not created",
    VERIFIED: "Confirmed", NOT_CHECKED: "Not checked"})[status] || "No data";
}

function retrievalTitle(status) {
  return ({present: "Received", unknown: "Unknown", unavailable: "Unavailable", rejected: "Rejected"})[status] || "Not recorded";
}
