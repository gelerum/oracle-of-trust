const monitor = {audit: new Map(), health: new Map(), selected: null, epoch: 0};
const formatTime = (value) => value ? new Date(typeof value === "number" ? value * 1000 : value).toLocaleString("en-US") : "Time unavailable";
const money = (value, decimals = 6, unit = "₽") => typeof value === "number" ? new Intl.NumberFormat("en-US", {maximumFractionDigits: 2}).format(value / 10 ** decimals) + " " + unit : "No data";
function statusStyle(status) {return ["VERIFIED", "READY", "SIGNED", "CONFIRMED"].includes(status) ? "success" : ["REJECTED", "EXPIRED", "ERROR"].includes(status) ? "failed" : ["WAITING", "PROCESSING"].includes(status) ? "waiting" : "muted";}
function requestName(request) {return request.id === state.demoSnapshot?.dealId ? `Deal #${state.demoSnapshot.displayId || 742}` : request.data.subjectRef;}
function payloadField(workflow, payload, semantic) {
  const name = Object.keys(workflow?.attestation?.bindings || {}).find((key) => workflow.attestation.bindings[key].runtime === semantic || workflow.attestation.bindings[key].context === semantic);
  return payload?.[name || semantic];
}
function networkName(workflow) {return workflow?.network === "local" && state.caps?.networks?.local?.chainId === 31337 ? "Anvil / Local" : workflow?.network || "No data";}
function requestProfile(request) {return state.workflows.find((w) => w.workflowId === request.data.dealType);}
function requestProcess(request) {return state.processes.find((p) => p.processId === requestProfile(request)?.processId);}
function snapshotFor(request) {return state.demoSnapshot?.dealId === request.id && !state.demoResultError ? state.demoSnapshot : null;}
async function loadAudit(requestId, force = false) {
  const cached = monitor.audit.get(requestId);
  if (!force && cached?.items) return cached.items;
  if (cached?.pending) return cached.pending;
  const entry = {...cached, error: null}; monitor.audit.set(requestId, entry);
  entry.pending = api(`/requests/${encodeURIComponent(requestId)}/evidence`).then((items) => {entry.items = items;return items;}).catch((error) => {entry.error = error.message; throw error;}).finally(() => {entry.pending = null;});
  return entry.pending;
}
function summarize(request) {
  const snapshot = snapshotFor(request), record = monitor.audit.get(request.id), workflow = requestProfile(request), process = requestProcess(request);
  const context = {...request.data, ...request.data.parameters};
  const requirements = process?.requirements || {}, items = record?.items || [], latest = {};
  for (const row of items) if (requirements[row.fact_type]) latest[row.fact_type] = row;
  const checks = snapshot?.checks || Object.fromEntries(Object.keys(requirements).map((fact) => {
    const row = latest[fact], rules = row?.details?.rules?.status;
    const expired = row?.raw?.expiresAt && row.raw.expiresAt * 1000 <= Date.now();
    return [fact, rules === "READY" && row.accepted && !expired ? "VERIFIED" : rules === "REJECTED" || row?.details?.validation?.status === "REJECTED" ? "REJECTED" : "WAITING"];
  }));
  const execution = snapshot?.execution || {}, paid = execution.status === "CONFIRMED";
  const evaluation = paid ? "READY" : snapshot?.evaluationStatus || request.result?.status || "WAITING";
  const signedResult = request.result?.attestation || (request.result?.signature ? request.result.payload : null);
  const payload = paid ? execution.attestation || signedResult : signedResult;
  const expiresAt = payloadField(workflow, payload, "expiresAt"), issuedAt = payloadField(workflow, payload, "issuedAt");
  const signature = paid ? "SIGNED" : payload ? expiresAt && expiresAt * 1000 <= Date.now() ? "EXPIRED" : "SIGNED" : "NOT_CHECKED";
  const reasons = paid ? [] : [...new Set([...(request.result?.reasons || []), ...items.filter((r) => latest[r.fact_type] === r && (!r.accepted || r.details?.rules?.status === "REJECTED")).flatMap((r) => r.details?.rules?.reasons?.length ? r.details.rules.reasons : [r.reason])])];
  const states = Object.values(checks), count = states.filter((v) => v === "VERIFIED").length;
  const received = Object.keys(requirements).filter((fact) => latest[fact]?.raw?.evidenceId).length;
  const stages = [received === states.length && received > 0 ? "VERIFIED" : record?.error ? "NOT_CHECKED" : received > 0 || items.length ? "WAITING" : "NOT_CHECKED", paid || evaluation === "READY" ? "VERIFIED" : evaluation === "REJECTED" ? "REJECTED" : items.length ? "WAITING" : "NOT_CHECKED", signature === "SIGNED" ? "VERIFIED" : signature === "EXPIRED" ? "EXPIRED" : "NOT_CHECKED", paid ? "CONFIRMED" : execution.status === "ERROR" || execution.status === "FAILED" ? "ERROR" : execution.status === "NOT_EXECUTED" && signature === "SIGNED" ? "WAITING" : "NOT_CHECKED"];
  const chainError = snapshot?.error || (state.demoSnapshot?.dealId === request.id ? state.demoResultError : null);
  return {request, context, snapshot, workflow, process, items, latest, checks, execution, paid, evaluation, payload, signature, issuedAt, expiresAt, reasons, count, chainError, total: states.length, stages, loading: !record?.items && Boolean(record?.pending), error: record?.error, date: items.at(-1)?.created_at || null};
}
function reasonText(reason) {
  let text = String(reason || "No reason provided");
  if (/private.?key|secret|password|authorization|api.?key|access.?token/i.test(text)) return "This response contains restricted fields. Details are hidden.";
  if (/validation error|extra_forbidden/i.test(text)) return "The response does not match the registered schema";
  for (const [code, title] of Object.entries(factTitles)) text = text.replaceAll(code, title);
  const translations = {"negative or condition not satisfied": "the source did not confirm the fact or the condition failed", "negative or rejected": "source refused confirmation", "business attributes mismatch": "response fields do not match the deal", "unauthorized source": "source not authorized to confirm this fact", "unauthorized authority": "source not allowed by the process rule", "unauthorized fact type": "source not authorized for this fact type", "duplicate evidence": "duplicate evidence", "expired or future evidence": "evidence expired or dated in the future", "document mismatch": "document hash mismatch", "deal mismatch": "deal ID mismatch", "no enabled source": "no enabled source", "source access denied": "source access denied", "invalid source signature": "invalid source signature", "source signature mismatch": "source signature does not match the trusted address", "source unavailable": "source unavailable", "VERIFIED": "verified"};
  for (const [from, to] of Object.entries(translations).sort((a,b) => b[0].length - a[0].length)) text = text.replaceAll(from, to);
  return text.replaceAll("ReadTimeout", "read timeout").replaceAll("ConnectTimeout", "connection timeout").replaceAll("ConnectError", "connection error").replaceAll("HTTPStatusError", "HTTP error");
}
function renderStages(model) {
  const list = node("ol", undefined, "control-stages");
  ["Data received", "Conditions checked", "Oracle signature", "Payment made"].forEach((label, index) => {
    const stage = model.stages[index], item = node("li", undefined, statusStyle(stage));
    item.append(node("strong", `${index + 1}. ${label}`), node("span", ["VERIFIED", "CONFIRMED"].includes(stage) ? "Success" : ["ERROR", "REJECTED", "EXPIRED"].includes(stage) ? "Error" : stage === "WAITING" ? "Waiting" : "Not checked"));list.append(item);
  });return list;
}
function renderReasons(model) {
  const box = node("div", undefined, "control-reasons");
  if (!model.reasons.length) return box;
  box.append(node("strong", "Why payment is blocked"));
  const list = node("ul");for (const reason of model.reasons) list.append(node("li", reasonText(reason)));box.append(list);return box;
}
function transactionDetails(model) {
  const details = node("details", undefined, "control-technical");details.append(node("summary", "Financing transaction"));
  const grid = node("dl", undefined, "detail-grid"), execution = model.execution;
  for (const [label, value] of [["Status", model.paid ? "Executed" : execution.status === "NOT_EXECUTED" ? "Not executed" : "Proof unavailable"], ["Hash", execution.transactionHash || "No confirmed hash"], ["Block", execution.blockNumber ?? "No data"], ["Amount", model.paid ? money(execution.amount, model.snapshot?.settlement?.decimals ?? 6, "₽") : "Transfer not confirmed"], ["Recipient", execution.supplier || "Not confirmed"]]) detailEntry(grid, label, value);
  details.append(grid);return details;
}
function attestationDetails(model) {
  const details = node("details", undefined, "control-technical");details.append(node("summary", "Technical details"));const payload = model.payload || {}, grid = node("dl", undefined, "detail-grid");
  for (const [label, value] of [["Oracle address", model.execution.signer || state.caps?.oracleSigner || "No data"], ["Issued", model.issuedAt ? formatTime(model.issuedAt) : "No data"], ["Expires", model.expiresAt ? formatTime(model.expiresAt) : "No data"], ["Document hash (documentHash)", payloadField(model.workflow, payload, "documentHash") || model.context.documentHash || "No data"], ["Attestation number (nonce)", payloadField(model.workflow, payload, "nonce") ?? "No data"], ["Signing domain", model.workflow?.attestation?.name || "No data"], ["Domain version", model.workflow?.attestation?.version || "No data"]]) detailEntry(grid, label, value);
  details.append(node("p", model.paid ? "The contract accepted this attestation at payment time. Expiry does not reverse a completed payment." : "The contract can accept this attestation only before it expires.", "description"), node("p", "The document hash links the attestation to the deal document. The attestation number (nonce) prevents reuse. The domain and version determine how the signature is verified.", "description"), grid);return details;
}
function historyEvents(model) {
  const events = [{title: "Deal registered", time: null, source: "Deal registry", result: "Details saved", style: "muted"}];
  for (const item of model.items) {
    if (["gateway", "registry"].includes(item.source_id) && !model.process?.requirements[item.fact_type]) {
      events.push({title: item.fact_type === "CHAIN_STATE" ? "Contract state check" : "System check", time: item.created_at, source: "Oracle", result: reasonText(item.reason), style: item.accepted ? "success" : "failed"});continue;
    }
    events.push({title: `Response: ${factTitle(item.fact_type)}`, time: item.created_at, source: sourceTitle(state.sources.find((s) => s.sourceId === item.source_id) || {name: item.source_id}), result: item.accepted ? "Evidence verified" : reasonText(item.reason), style: item.accepted ? "success" : item.details?.rules?.status === "WAITING" ? "waiting" : "failed", evidence: item});
    if (["READY", "REJECTED"].includes(item.details?.rules?.status)) events.push({title: `Condition: ${factTitle(item.fact_type)}`, time: item.created_at, source: "Oracle", result: item.details.rules.status === "READY" ? "Condition met" : item.details.rules.reasons.map(reasonText).join("; "), style: item.details.rules.status === "READY" ? "success" : "failed"});
  }
  if (model.payload) events.push({title: "EIP-712 attestation issued", time: model.issuedAt || null, source: "Oracle", result: model.signature === "EXPIRED" ? "Expired" : "Signed", style: model.signature === "EXPIRED" ? "waiting" : "success"});
  if (model.paid) {
    events.push({title: "Transaction submitted", time: null, source: "Anvil", result: `Transaction found on chain: ${model.execution.transactionHash}`, style: "success"});
    events.push({title: "Financing confirmed", time: null, source: "Smart contract", result: `Block ${model.execution.blockNumber}; ${money(model.execution.amount, model.snapshot?.settlement?.decimals ?? 6, "₽")}; recipient ${model.execution.supplier || "not provided by the API"}`, style: "success"});
  }
  const eventTime = (event) => !event.time ? event.title === "Deal registered" ? -Infinity : Infinity : typeof event.time === "number" ? event.time : Math.floor(new Date(event.time).getTime() / 1000);
  return events.sort((a,b) => eventTime(a) - eventTime(b));
}
function renderTimeline(model) {
  const list = node("ol", undefined, "control-timeline");
  for (const event of historyEvents(model)) {
    const item = node("li", undefined, event.style);item.append(node("strong", event.title), node("p", `${formatTime(event.time)} · ${event.source}`, "description"), node("p", event.result));
    if (event.evidence) item.append(button("Response and checks →", () => inspectResponse(event.evidence)));list.append(item);
  }return list;
}
async function showDeal(requestId) {
  monitor.selected = requestId;
  showPage("deal");
}
async function loadDealPanel(force = true) {
  const request = state.requests.find((r) => r.id === monitor.selected) || state.requests.find((r) => r.id === state.demoSnapshot?.dealId);
  if (!request) {delete $("deal-control").dataset.requestId;$("deal-control").replaceChildren(node("p", "Deal not found in registry.", "empty"));return;}
  monitor.selected = request.id;const epoch = ++monitor.epoch;
  const current = $("deal-control");
  const sameDeal = current.dataset.requestId === request.id;
  if (!sameDeal) current.replaceChildren(node("p", "Loading checks…", "description"));
  if (request.id === state.demoSnapshot?.dealId || !state.demoSnapshot) await loadProcessResult();
  try {await loadAudit(request.id, force);} catch {}
  if (epoch !== monitor.epoch || $("page-deal").hidden) return;
  const model = summarize(state.requests.find((r) => r.id === request.id) || request);
  const container = document.createDocumentFragment();
  $("deal-title").textContent = requestName(request);
  const overview = node("div", undefined, "control-overview");
  overview.append(resultMetric("Financing", money(model.paid ? model.execution.amount : model.snapshot?.settlement?.financingAmount ?? model.context.financingAmount, model.snapshot?.settlement?.decimals ?? 6, "₽")), resultMetric("Verified facts", `${model.count} of ${model.total}`), resultMetric("Status", model.paid ? "Financed" : model.chainError ? "Unknown state" : model.evaluation === "REJECTED" ? "Blocked" : "Awaiting execution"));container.append(overview);
  const parties = node("dl", undefined, "detail-grid deal-parties");
  for (const key of ["supplier", "buyer", "factor"]) detailEntry(parties, fieldTitle(key), model.context[key] || "Not provided by the API");
  detailEntry(parties, "Due date", model.context.dueDate ? new Date(model.context.dueDate * 1000).toLocaleDateString("en-US") : "No data");container.append(parties);
  if (model.chainError) container.append(node("p", "Contract state unavailable: " + model.chainError, "error"));
  container.append(renderStages(model));if (model.error) container.append(node("p", `Could not load audit history: ${model.error}`, "error"));
  container.append(renderReasons(model), node("h2", "Checks"));
  const wrap = node("div", undefined, "table-scroll"), table = node("table"), head = node("tr");for (const text of ["Condition", "Source", "Result"]) head.append(node("th", text));const thead = node("thead");thead.append(head);table.append(thead);
  const tbody = node("tbody");for (const [fact, rule] of Object.entries(model.process?.requirements || {})) {
    const row = node("tr"), factCell = node("td");factCell.append(button(factTitle(fact), () => showFactAudit(model, fact)));
    const result = node("td");result.append(badge(statusTitle(model.checks[fact] || "NOT_CHECKED"), statusStyle(model.checks[fact] || "NOT_CHECKED")));
    const source = model.latest[fact]?.source_id;
    row.append(factCell, node("td", (source ? [source] : rule.sources).map((id) => sourceTitle(state.sources.find((s) => s.sourceId === id) || {name: id})).join(" / ")), result);tbody.append(row);
  }table.append(tbody);wrap.append(table);container.append(wrap);
  const sections = node("div", undefined, "control-sections"), oracle = node("section", undefined, "card control-box"), contract = node("section", undefined, "card control-box");
  oracle.append(node("h2", "Oracle"), node("p", "Oracle of Trust checks source evidence against the deal terms and signs the result. The contract verifies the signature before releasing funds.", "description"), node("p", model.evaluation === "READY" ? "All required conditions met" : model.evaluation === "REJECTED" ? "Conditions not met" : "Awaiting evidence"), badge(model.signature === "SIGNED" ? model.paid ? "Attestation used for payment" : "Attestation signed" : model.signature === "EXPIRED" ? "Signature expired" : "No signed attestation", statusStyle(model.signature)), attestationDetails(model));
  contract.append(node("h2", "Smart contract"), node("p", model.paid ? "Financed" : "Financing not confirmed"), node("p", `Network: ${networkName(model.workflow)}`, "description"), node("p", model.workflow?.verifyingContract || "Address unavailable", "mono"), transactionDetails(model));
  contract.append(node("p", model.snapshot?.status === "SETTLED" ? "Contract reports full repayment" : "Buyer repayment not confirmed", "description"));
  sections.append(oracle, contract);container.append(sections);
  const timeline = node("details", undefined, "control-technical");timeline.append(node("summary", "Audit timeline"), renderTimeline(model));container.append(timeline);
  // Capture UI state after the requests finish, including changes made while loading.
  const expanded = sameDeal ? [...current.querySelectorAll("details")].map((detail) => detail.open) : [];
  [...container.querySelectorAll("details")].forEach((detail, index) => {detail.open = expanded[index] || false;});
  const scrollX = window.scrollX, scrollY = window.scrollY;
  current.replaceChildren(container);
  current.dataset.requestId = request.id;
  if (sameDeal) window.scrollTo({left: scrollX, top: scrollY, behavior: "instant"});
}
function showFactAudit(model, fact) {
  $("detail-title").textContent = factTitle(fact);const container = $("detail-content");container.replaceChildren(node("h3", "Configured field checks"), readableTerms(model.process.requirements[fact]));
  const rows = model.items.filter((item) => item.fact_type === fact);
  if (!rows.length) container.append(node("p", "No source responses for this condition yet.", "description"));
  for (const item of rows.slice().reverse()) {
    const box = node("div", undefined, "audit-entry");box.append(node("strong", sourceTitle(state.sources.find((s) => s.sourceId === item.source_id) || {name: item.source_id})), node("p", formatTime(item.created_at), "description"), node("p", item.details?.rules?.status === "READY" ? "Recorded result: condition met" : reasonText(item.reason)), button("Fields and response →", () => inspectResponse(item)));container.append(box);
  }
  $("detail-dialog").showModal();
}
async function hydrateHistory() {
  const pending = state.requests.map((r) => loadAudit(r.id));renderRequests();
  await Promise.allSettled(pending);renderRequests();
}
function safeAuditValue(value, depth = 0) {
  if (depth > 8) return "Hidden";
  if (typeof value === "string") return value.length > 300 ? "Long content hidden" : value;
  if (Array.isArray(value)) return value.slice(0, 30).map((item) => safeAuditValue(item, depth + 1));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, /private.?key|secret|password|authorization|api.?key|access.?token|refresh.?token|document(?!hash)|credit.?agreement|loan.?agreement|file.?content|attachment|^(content|body|text|personalData)$/i.test(key) ? "Hidden" : safeAuditValue(item, depth + 1)]));
  return value;
}
function safeEvidence(raw) {
  return safeAuditValue(Object.fromEntries(Object.entries(raw || {}).filter(([key]) => ["schemaVersion", "evidenceId", "sourceId", "factType", "dealId", "subjectRef", "value", "retrievalStatus", "documentHash", "observedAt", "expiresAt", "attributes", "sourceProof"].includes(key))));
}
function responseFields(item) {
  const request = state.requests.find((r) => r.id === item.deal_id), process = request && requestProcess(request), rule = process?.requirements[item.fact_type];
  const box = node("div");
  if (!rule || !request) return box;
  box.append(node("h3", "Response fields and process rules"));
  const fields = Object.fromEntries(Object.entries(rule.attributes || {}).map(([key, path]) => {
    let expected = {...request.data, ...request.data.parameters}; for (const part of path.split(".")) expected = expected?.[part];return [key, expected];
  }));Object.assign(fields, rule.required || {});
  const wrap = node("div", undefined, "table-scroll"), table = node("table"), head = node("tr");for (const label of ["Field", "Source response", "Expected by process"]) head.append(node("th", label));const thead = node("thead");thead.append(head);table.append(thead);const body = node("tbody");
  for (const [key, expected] of Object.entries(fields)) {const row = node("tr");row.append(node("td", fieldTitle(key)), node("td", displayValue(safeAuditValue(item.raw?.attributes?.[key] ?? "Not provided"))), node("td", displayValue(safeAuditValue(expected ?? "Not provided"))));body.append(row);}table.append(body);wrap.append(table);box.append(wrap, node("p", "The result below was recorded when the response arrived. The conditions above reflect the current process configuration.", "hint"));return box;
}
