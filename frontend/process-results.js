let processResultEpoch = 0;
async function loadProcessResult() {
  const epoch = ++processResultEpoch;
  try {
    const data = await api("/dashboard");
    if (epoch !== processResultEpoch) return;
    state.demoSnapshot = data; state.demoResultError = null;
    const request = state.requests.find((r) => r.id === data.dealId);
    if (request) {try {await loadAudit(request.id, true);} catch {}}
  } catch (error) {
    if (epoch !== processResultEpoch) return;
    state.demoResultError = error.message;
  }
  renderProcessResults();
}
function resultMetric(title, value, note = "") {
  const box = node("div"); box.append(node("span", title, "result-label"), node("strong", value));
  if (note) box.append(node("span", note, "result-note"));
  return box;
}
function renderProcessResults() {
  const data = state.demoSnapshot;
  for (const section of document.querySelectorAll(".process-outcome")) {
    const key = pretty([data, state.demoResultError, state.requests, monitor.audit.get(data?.dealId)?.items, monitor.audit.get(data?.dealId)?.error, state.workflows.map((w) => [w.workflowId, w.processId])]);
    if (section.resultKey === key) continue;
    section.resultKey = key;
    section.replaceChildren();
    const workflowId = data?.workflowId || state.requests.find((r) => r.id === data?.dealId)?.data.dealType;
    const integration = state.workflows.find((w) => w.workflowId === workflowId);
    section.hidden = !state.demoResultError && (!data || integration?.processId !== section.dataset.processId);
    for (const row of section.parentElement.querySelectorAll(".process-request-list [data-request-id]")) row.hidden = !section.hidden && row.dataset.requestId === data?.dealId;
    if (section.hidden) continue;
    if (state.demoResultError || !data || data.status === "UNAVAILABLE" || data.error) {
      section.append(node("h3", "Deal result"), node("p", "Could not retrieve deal state. Evidence and execution have not been checked.", "error"));
      if (state.demoResultError || data?.error) section.append(node("p", state.demoResultError || data.error, "description"));
      continue;
    }
    const request = state.requests.find((r) => r.id === data.dealId);
    const model = request ? summarize(request) : null;
    const execution = data.execution || {}, confirmed = execution.status === "CONFIRMED";
    const heading = node("div", undefined, "result-heading"), title = node("div");
    title.append(node("p", "DEAL RESULT", "eyebrow"), node("h3", `Deal #${data.displayId || 742} · Factoring`));
    
    const actions = node("div", undefined, "action-group"); actions.append(badge(statusTitle(data.status), confirmed ? "success" : "muted"), button("View deal →", () => showDeal(data.dealId))); heading.append(title, actions);
    section.append(heading);
    const facts = Object.entries(data.checks || {}), passed = facts.filter(([, status]) => status === "VERIFIED").length;
    const metrics = node("div", undefined, "result-metrics");
    const amount = confirmed ? execution.amount : data.settlement?.financingAmount;
    const decimals = data.settlement?.decimals ?? 6;
    const financingMoney = typeof amount === "number" ? new Intl.NumberFormat("en-US", {maximumFractionDigits: decimals}).format(amount / (10 ** decimals)) + " ₽" : "No data";
    metrics.append(resultMetric("Claim amount", money(data.settlement?.claimAmount)), resultMetric("Verified facts", facts.length ? `${passed} of ${facts.length}` : "No data", confirmed ? "At payment" : "Current evaluation"),
      resultMetric("Financing amount", financingMoney, confirmed ? "Paid to supplier" : "Under deal terms"),
      resultMetric("Oracle", model?.signature === "SIGNED" ? "Signed" : model?.signature === "EXPIRED" ? "Signature expired" : "Not signed"));
    section.append(metrics);
    const progress = node("div", undefined, "result-progress result-progress-compact");
    const oracleText = {READY: "Signed attestation issued", WAITING: "Waiting for required facts", REJECTED: "Business rules failed"};
    progress.append(node("p", `Oracle: ${confirmed ? "attestation used for payment" : model?.signature === "EXPIRED" ? "signature expired" : oracleText[model?.evaluation || data.evaluationStatus] || "no data"}`));
    progress.append(node("p", confirmed ? "Contract: the supplier received the advance." : execution.status === "NOT_EXECUTED" ? "Contract: payment not yet executed." : "Contract: transaction proof unavailable. Payment not confirmed."));
    section.append(progress);
    if (model) {section.append(renderStages(model), renderReasons(model));if (confirmed) section.append(transactionDetails(model));}
    section.append(button("Source responses →", () => openResponses({requestId: data.dealId})));
  }
}
