let processRenderKey = "";
function renderProcesses() {
  const key = pretty([state.processes, state.sources, state.workflows, state.statuses, state.requests, state.loadingCatalog]);
  if (key === processRenderKey) return;
  processRenderKey = key;
  const container = $("process-cards"); container.replaceChildren();
  for (const process of state.processes) {
    const facts = Object.entries(process.requirements), sourceIds = [...new Set(facts.flatMap(([, rule]) => rule.sources))];
    const integrations = state.workflows.filter((w) => w.processId === process.processId);
    const card = node("article", undefined, "business-process");
    const heading = node("div", undefined, "business-heading"), title = node("div");
    title.append(node("p", "PROCESS SETTINGS", "eyebrow"), node("h2", process.name), node("p", `Sources: ${sourceIds.length} · Required facts: ${facts.length}`, "description"));
    const actions = node("div", undefined, "action-group");
    actions.append(badge(process.enabled ? "Enabled" : "Disabled", process.enabled ? "success" : "muted"), button("Edit process", () => editProcess(process), "secondary"));
    heading.append(title, actions); card.append(heading);
    const linked = node("div", undefined, "process-linked"); linked.append(node("span", "Smart contract: "));
    for (const integration of integrations) linked.append(button(integration.name, () => showPage("workflows")));
    if (!integrations.length) linked.append(node("span", "not connected")); card.append(linked);
    const sourceGrid = node("div", undefined, "process-sources");
    sourceGrid.setAttribute("aria-label", "Process sources and evidence");
    for (const id of sourceIds) {
      const source = state.sources.find((s) => s.sourceId === id), group = node("section", undefined, "process-source");
      const supplied = facts.filter(([, rule]) => rule.sources.includes(id));
      const label = node("div", undefined, "process-source-heading");
      label.append(source ? button(sourceTitle(source), () => sourceDetail(source), "process-source-name") : node("strong", id), node("span", `Facts: ${supplied.length}`, "description"));
      group.append(label);
      const list = node("ul", undefined, "process-source-facts");
      for (const [fact] of supplied) list.append(node("li", factTitle(fact)));
      group.append(list); sourceGrid.append(group);
    }
    card.append(sourceGrid);
    const dealsHeading = node("div", undefined, "process-deals-heading");
    dealsHeading.append(node("h3", "Deals"), button("+ Add deal", () => {
      editJson("request");
      const context = JSON.parse($("json-input").value); context.workflowId = integrations[0]?.workflowId || ""; $("json-input").value = pretty(context);
    }, "secondary")); card.append(dealsHeading);
    const requestList = node("div", undefined, "process-request-list");
    for (const request of state.requests.filter((r) => integrations.some((w) => w.workflowId === r.data.dealType))) {
      const row = node("div", undefined, "row");
      row.append(button(request.data.subjectRef.startsWith("test-supply-742") ? "Deal #742" : request.data.subjectRef, () => {
        if (state.demoSnapshot?.dealId === request.id) showDeal(request.id); else requestDetail(request);
      }), badge("Check: " + statusTitle(request.result?.status || "WAITING")));
      row.dataset.requestId = request.id; requestList.append(row);
    }
    card.append(requestList);
    const outcome = node("section", undefined, "process-outcome"); outcome.dataset.processId = process.processId; outcome.hidden = true; card.append(outcome);
    const rulesDetail = node("details", undefined, "process-rules-detail"); rulesDetail.append(node("summary", "All conditions and fields"));
    const ruleHeading = node("div", undefined, "business-table-heading");
    ruleHeading.append(node("h3", "Conditions and fields")); rulesDetail.append(ruleHeading);
    const table = node("table", undefined, "business-table"), head = node("thead"), hr = node("tr");
    for (const title of ["Required event", "Provider", "Checks"]) hr.append(node("th", title)); head.append(hr); table.append(head);
    const body = node("tbody");
    for (const [fact, rule] of facts) {
      const row = node("tr"), what = node("td"), who = node("td"), checks = node("td");
      what.append(node("strong", factTitle(fact)));
      for (const id of rule.sources) {const source = state.sources.find((s) => s.sourceId === id); who.append(source ? button(sourceTitle(source), () => sourceDetail(source)) : node("span", id));}
      checks.append(node("strong", conditionText(rule)), readableTerms(rule)); row.append(what, who, checks); body.append(row);
    }
    table.append(body); const scroll = node("div", undefined, "business-table-scroll"); scroll.append(table); rulesDetail.append(scroll);
    const bottom = node("div", undefined, "business-bottom");
    bottom.append(node("p", "Configured checks.", "description"), button("View requests →", () => document.querySelector('[data-page="requests"]').click()));
    const contracts = node("div", undefined, "process-contracts"); contracts.append(node("h3", "Linked contracts"));
    for (const integration of integrations) contracts.append(button(integration.name, () => showPage("workflows")));
    bottom.append(contracts);
    const technical = node("details", undefined, "business-identifiers"); technical.append(node("summary", "Technical IDs"));
    const ids = node("dl", undefined, "detail-grid"); detailEntry(ids, "Process", process.processId);
    for (const [fact] of facts) detailEntry(ids, factTitle(fact), fact); technical.append(ids); bottom.append(technical); rulesDetail.append(bottom); card.append(rulesDetail); container.append(card);
  }
  renderProcessResults();
  if (!state.processes.length) container.append(node("p", state.loadingCatalog ? "Loading processes…" : "No processes loaded. Create one or check the server connection.", "empty"));
}
function processField(title, input) {const label = node("label", title); label.append(input); return label;}
function addProcessFact(fact = "", rule = {sources: [], equals: true}) {
  const card = node("div", undefined, "process-fact"), grid = node("div", undefined, "form-grid");
  const factHeading = node("h3", factTitle(fact) || "New fact", "fact-editor-title"); card.append(factHeading);
  const factInput = node("input"); factInput.name = "fact"; factInput.value = fact; factInput.required = true; factInput.setAttribute("list", "known-facts");
  const sources = node("select"); sources.name = "sources"; sources.multiple = true; sources.required = true;
  function sourceOptions() {
    const selected = [...sources.selectedOptions].map((o) => o.value);
    sources.replaceChildren();
    for (const source of state.sources.filter((s) => s.factTypes.includes(factInput.value))) {
      const option = node("option", `${sourceTitle(source)}${source.enabled ? "" : " · disabled"}`); option.value = source.sourceId;
      option.selected = (selected.length ? selected : rule.sources).includes(source.sourceId); sources.append(option);
    }
    for (const id of rule.sources.filter((id) => ![...sources.options].some((o) => o.value === id))) {const option = node("option", `${id} · unsupported fact`); option.value = id; option.selected = true; sources.append(option);}
  }
  sourceOptions(); factInput.addEventListener("change", () => {sourceOptions(); factHeading.textContent = factTitle(factInput.value) || "New fact";});
  const op = node("select"); op.name = "operator";
  for (const [value, text] of [["eq", "Equals"], ["ne", "Does not equal"], ["gt", "Greater than"], ["gte", "At least"], ["lt", "Less than"], ["lte", "At most"], ["in", "One of"]]) {const option = node("option", text); option.value = value; op.append(option);}
  const condition = rule.condition || {op: "eq", value: rule.equals}; op.value = condition.op;
  const origin = node("select"); origin.name = "expectedOrigin";
  for (const [value, text] of [["value", "Fixed value"], ["context", "Request field"]]) {const option = node("option", text); option.value = value; origin.append(option);}
  origin.value = Object.hasOwn(condition, "context") ? "context" : "value";
  const expected = node("input"); expected.name = "expected"; expected.required = true; expected.value = origin.value === "context" ? condition.context : pretty(condition.value);
  const expectedLabel = processField("Required value", expected);
  const booleanChoice = node("select"); booleanChoice.name = "booleanAnswer";
  for (const [value, text] of [["true", "Yes · confirmed"], ["false", "No · negative"], ["custom", "Custom value / field"]]) {const option = node("option", text); option.value = value; booleanChoice.append(option);}
  const useBoolean = origin.value === "value" && typeof condition.value === "boolean";
  booleanChoice.value = useBoolean ? String(condition.value) : "custom";
  expected.hidden = useBoolean; expectedLabel.append(booleanChoice);
  booleanChoice.addEventListener("change", () => {expected.hidden = booleanChoice.value !== "custom"; if (expected.hidden) {origin.value = "value"; expected.value = booleanChoice.value;}});
  origin.addEventListener("change", () => {if (origin.value === "context") {booleanChoice.value = "custom"; expected.hidden = false;}});
  grid.append(processField("Fact type", factInput), processField("Trusted sources · select one or more", sources), processField("Condition", op), processField("Compare with", origin), expectedLabel);
  const preview = node("div", undefined, "terms-preview");
  preview.append(node("strong", "Additional checks"), readableTerms(rule));
  const extra = node("details"); extra.append(node("summary", "Advanced field settings · JSON"));
  for (const [name, title] of [["attributes", "Response field → request field · JSON"], ["required", "Required response values · JSON"]]) {const input = node("textarea"); input.name = name; input.className = "code"; input.rows = 3; input.value = pretty(rule[name] || {}); extra.append(processField(title, input));}
  card.append(grid); if (termDescriptions(rule).length) card.append(preview);
  card.append(extra, button("Remove fact", () => card.remove()));
  $("process-facts").append(card);
}
function editProcess(process = null) {
  document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());
  state.editingProcess = process;
  const form = $("process-form"); form.reset();
  $("process-title").textContent = process?.name || "Add business process";
  form.elements.processId.value = process?.processId || ""; form.elements.processId.readOnly = Boolean(process);
  form.elements.name.value = process?.name || ""; form.elements.enabled.checked = process?.enabled ?? true;
  form.elements.contextSchema.value = pretty(process?.contextSchema || {type: "object"});
  $("process-facts").replaceChildren(); $("known-facts").replaceChildren(...[...new Set(state.sources.flatMap((s) => s.factTypes))].map((fact) => {const option = node("option"); option.value = fact; return option;}));
  for (const [fact, rule] of Object.entries(process?.requirements || {})) addProcessFact(fact, rule);
  if (!process) addProcessFact();
  form.querySelector(".form-error").textContent = ""; $("process-dialog").showModal();
}
$("add-process").addEventListener("click", () => editProcess());
$("add-process-fact").addEventListener("click", () => addProcessFact());
$("process-form").addEventListener("submit", async (event) => {
  event.preventDefault(); const form = event.target;
  try {
    const requirements = {};
    for (const card of $("process-facts").children) {
      const input = (name) => card.querySelector(`[name="${name}"]`);
      const fact = input("fact").value.trim();
      if (!fact || Object.hasOwn(requirements, fact)) throw new Error("Enter unique, nonempty fact types.");
      const origin = input("expectedOrigin").value;
      const rule = {sources: [...input("sources").selectedOptions].map((o) => o.value), condition: {op: input("operator").value,
        [origin]: origin === "context" ? input("expected").value.trim() : JSON.parse(input("expected").value)}};
      for (const key of ["attributes", "required"]) {const value = JSON.parse(input(key).value); if (Object.keys(value).length) rule[key] = value;}
      requirements[fact] = rule;
    }
    const definition = {processId: form.elements.processId.value.trim(), name: form.elements.name.value.trim(), enabled: form.elements.enabled.checked,
      contextSchema: JSON.parse(form.elements.contextSchema.value), requirements};
    await api(state.editingProcess ? `/processes/${definition.processId}` : "/processes", {method: state.editingProcess ? "PUT" : "POST", body: pretty(definition)});
    $("process-dialog").close(); banner("Business process saved.", true); await refresh();
  } catch (error) {form.querySelector(".form-error").textContent = error.message;}
});

renderProcesses();

if (state.caps && !$("page-processes").hidden) loadProcessResult();
