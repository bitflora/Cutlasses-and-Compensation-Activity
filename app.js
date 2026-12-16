/* Cutlasses & Compensation: An ERISA Compliance Game on the High Seas
   All state lives in JS for the current page load. Anonymous analytics are
   optional; student choices remain in memory and are never sent or stored. */

/* ----------------------------- Analytics ----------------------------- */

function trackEvent(path, title) {
  try {
    if (window.goatcounter && typeof window.goatcounter.count === "function") {
      window.goatcounter.count({ path, title, event: true });
    }
  } catch (e) {
    /* analytics must never break the game */
  }
}

/* ----------------------------- Model ----------------------------- */

const BASE_SCENARIO = Object.freeze({
  pool: 100000,
  topHeavyThreshold: 0.60,
  mutinyThreshold: 0.70,
  minimumContribution: 3000,
  minimumRecipient: "swabs",
  fundingRecipient: "captain",
});

const CREW = Object.freeze({
  captain: { name: "Captain", salary: 40000, age: 55, hce: true },
  mate: { name: "First Mate", salary: 20000, age: 45, hce: true },
  swabs: { name: "Swabs", salary: 20000, age: 25, hce: false },
  deckhands: { name: "Deckhands", salary: 20000, age: 25, hce: false },
});

/* The shares are deliberately different dimensions of the same decision:
   pro-rata protects equal treatment, permitted disparity protects the
   deckhands while using the Top-Heavy floor, and age-weighting maximizes the
   Captain's qualified share. */
const FORMULAS = Object.freeze({
  prorata: {
    label: "Standard Pro-Rata",
    shares: { captain: 0.40, mate: 0.20, swabs: 0.20, deckhands: 0.20 },
  },
  disparity: {
    label: "Permitted Disparity",
    shares: { captain: 0.50, mate: 0.14, swabs: 0.02, deckhands: 0.34 },
  },
  ageweight: {
    label: "Age-Weighted",
    shares: { captain: 0.58, mate: 0.10, swabs: 0.12, deckhands: 0.20 },
  },
  officers: {
    label: "Officers' Premium",
    shares: { captain: 0.60, mate: 0.12, swabs: 0.01, deckhands: 0.27 },
  },
});

const DISTRIBUTIONS = Object.freeze({
  tortuga: { label: "Cash out in Tortuga" },
  bury: { label: "Bury the Treasure (rollover)" },
});

const state = {
  formula: null,
  distribution: null,
  predictionStatus: null,
  predictionNet: null,
  attemptNumber: 1,
  attempts: [],
  committed: false,
};

/* --------------------------- Utilities --------------------------- */

const $ = (id) => document.getElementById(id);
const show = (id) => $(id).classList.remove("hidden");
const hide = (id) => $(id).classList.add("hidden");

function gold(n) {
  return (n === 0 ? 0 : n).toLocaleString("en-US");
}

function fmtGP(n) {
  if (n === 0) return "0 GP";
  const s = gold(Math.abs(Math.round(n)));
  return (n < 0 ? "−" + s : s) + " GP";
}

function fmtPct(p) {
  return (p * 100).toFixed(1) + "%";
}

function scenarioOrDefault(scenario) {
  return scenario || BASE_SCENARIO;
}

/* ------------------------ Compliance engine ------------------------ */

// Stage 1: convert the selected formula's percentages into gross GP.
function computeGrossAllocation(formulaKey, scenario = BASE_SCENARIO) {
  const f = FORMULAS[formulaKey];
  const s = scenarioOrDefault(scenario);
  if (!f) throw new Error(`Unknown allocation formula: ${formulaKey}`);
  return Object.fromEntries(Object.keys(f.shares).map((key) => [key, Math.round(f.shares[key] * s.pool)]));
}

// Stage 2a: determine Top-Heavy status from the gross HCE share only.
function evaluateTopHeavy(gross, scenario = BASE_SCENARIO) {
  const s = scenarioOrDefault(scenario);
  const hceGross = Object.keys(CREW)
    .filter((key) => CREW[key].hce)
    .reduce((sum, key) => sum + gross[key], 0);
  const hcePctGross = hceGross / s.pool;
  return {
    hceGross,
    hcePctGross,
    topHeavy: hcePctGross > s.topHeavyThreshold,
  };
}

// Stage 2b: apply the minimum contribution as a separate deterministic step.
function applyMinimumContribution(gross, topHeavyState, scenario = BASE_SCENARIO) {
  const s = scenarioOrDefault(scenario);
  const finalAlloc = { ...gross };
  const recipient = s.minimumRecipient;
  const fundingRecipient = s.fundingRecipient;
  const shortfall = Math.max(0, s.minimumContribution - gross[recipient]);
  const topHeavyAdjustment = topHeavyState.topHeavy ? shortfall : 0;

  finalAlloc[recipient] += topHeavyAdjustment;
  finalAlloc[fundingRecipient] -= topHeavyAdjustment;

  return {
    finalAlloc,
    topHeavyAdjustment,
    minimumRecipient: recipient,
    fundingRecipient,
    minimumApplied: topHeavyAdjustment > 0,
  };
}

// Stage 3: apply the nondiscrimination proxy after all minimum adjustments.
function evaluateNondiscrimination(finalAlloc, scenario = BASE_SCENARIO) {
  const s = scenarioOrDefault(scenario);
  const hceFinal = Object.keys(CREW)
    .filter((key) => CREW[key].hce)
    .reduce((sum, key) => sum + finalAlloc[key], 0);
  const hcePctFinal = hceFinal / s.pool;
  return {
    hceFinal,
    hcePctFinal,
    mutiny: hcePctFinal >= s.mutinyThreshold,
  };
}

function computeAllocation(formulaKey, scenario = BASE_SCENARIO) {
  const s = scenarioOrDefault(scenario);
  const gross = computeGrossAllocation(formulaKey, s);
  const topHeavyState = evaluateTopHeavy(gross, s);
  const minimumStage = applyMinimumContribution(gross, topHeavyState, s);
  const nondiscrimination = evaluateNondiscrimination(minimumStage.finalAlloc, s);

  return {
    formulaKey,
    gross,
    ...topHeavyState,
    ...minimumStage,
    ...nondiscrimination,
  };
}

// Distribution is intentionally independent of allocation and compliance.
function computeDistribution(alloc, distributionKey) {
  if (alloc.mutiny) {
    return {
      gross: alloc.finalAlloc.captain,
      deduction: alloc.finalAlloc.captain,
      deductionLabel: "Mutiny forfeiture",
      net: 0,
      distributionKey,
    };
  }
  if (distributionKey === "tortuga") {
    const deduction = alloc.finalAlloc.captain * 0.10;
    return {
      gross: alloc.finalAlloc.captain,
      deduction,
      deductionLabel: "10% Governor's penalty",
      net: alloc.finalAlloc.captain - deduction,
      distributionKey,
    };
  }
  if (distributionKey === "bury") {
    return {
      gross: alloc.finalAlloc.captain,
      deduction: 1000,
      deductionLabel: "1,000 GP map custodial fee",
      net: alloc.finalAlloc.captain - 1000,
      distributionKey,
    };
  }
  throw new Error(`Unknown distribution method: ${distributionKey}`);
}

function evaluatePlan(formulaKey, distributionKey, scenario = BASE_SCENARIO) {
  const allocation = computeAllocation(formulaKey, scenario);
  const distribution = computeDistribution(allocation, distributionKey);
  const status = allocation.mutiny ? "mutiny" : allocation.topHeavy ? "top-heavy" : "safe";
  return { allocation, distribution, status };
}

function proceeds(result) {
  const { net, distributionKey } = result.distribution;
  return { cash: distributionKey === "tortuga" ? net : 0,
    retirement: distributionKey === "bury" ? net : 0 };
}

/* --------------------------- UI: prediction and commit --------------------------- */

function selectedChoicesText() {
  if (!state.formula || !state.distribution) return "Choose both levers before making a forecast.";
  return `${FORMULAS[state.formula].label} + ${DISTRIBUTIONS[state.distribution].label}`;
}

function updatePredictionPanel() {
  const readyForPrediction = Boolean(state.formula && state.distribution);
  $("predictionStatus").disabled = !readyForPrediction;
  $("predictionNet").disabled = !readyForPrediction;
  $("predictionChoice").textContent = readyForPrediction
    ? `Your committed choices will be ${selectedChoicesText()}. The audit remains sealed until you commit.`
    : "Choose one formula and one distribution. The audit remains sealed while you decide.";
}

function updateFinalizeButton() {
  const ready = state.formula && state.distribution && state.predictionStatus && Number.isFinite(state.predictionNet);
  $("finalizeBtn").disabled = !ready || state.committed;
  $("finalizeHint").textContent = state.committed
    ? "This attempt is committed. Start a new recorded attempt to try another strategy."
    : ready
      ? "Forecast entered. Commit when you are ready to reveal the audit."
      : "Choose both levers, then predict the compliance state and Captain's net gold.";
}

function updateCommitReadiness() {
  state.predictionStatus = $("predictionStatus").value || null;
  const raw = $("predictionNet").value;
  const invalid = !$("predictionNet").validity.valid;
  $("predictionNet").setAttribute("aria-invalid", String(invalid));
  state.predictionNet = invalid || raw === "" ? null : Number(raw);
  updateFinalizeButton();
  if (invalid) $("finalizeHint").textContent = "Enter a whole number from 0 to 100000 without commas.";
}

/* --------------------------- Results and reveal --------------------------- */

function predictionLabel(status) {
  return {
    safe: "Pass",
    "top-heavy": "Top-Heavy pass",
    mutiny: "Mutiny (fail)",
  }[status] || "No forecast entered";
}

function renderPredictionCheck(result) {
  const statusCorrect = state.predictionStatus === result.status;
  const netCorrect = state.predictionNet === result.distribution.net;
  const statusResult = statusCorrect ? "Correct" : "Different from outcome";
  const netResult = netCorrect ? "Exact" : `Off by ${fmtGP(Math.abs(state.predictionNet - result.distribution.net))}`;
  $("predictionCheckBody").innerHTML = `
    <tr role="row"><th scope="row" role="rowheader">Compliance forecast</th><td role="cell" data-label="Your forecast">${predictionLabel(state.predictionStatus)}</td><td role="cell" data-label="Actual result">${predictionLabel(result.status)}</td><td role="cell" data-label="Check">${statusResult}</td></tr>
    <tr role="row"><th scope="row" role="rowheader">Captain's net gold</th><td role="cell" data-label="Your forecast">${fmtGP(state.predictionNet)}</td><td role="cell" data-label="Actual result">${fmtGP(result.distribution.net)}</td><td role="cell" data-label="Check">${netResult}</td></tr>
  `;
}

function renderAllocationTable(result) {
  const alloc = result.allocation;
  const rows = Object.keys(CREW).map((key) => ({
    who: CREW[key].name,
    gross: alloc.gross[key],
    adj: key === alloc.minimumRecipient ? alloc.topHeavyAdjustment : key === alloc.fundingRecipient ? -alloc.topHeavyAdjustment : 0,
    final: alloc.finalAlloc[key],
    hce: CREW[key].hce,
  }));
  $("resultAllocBody").innerHTML = rows.map((r) => `
    <tr class="${r.hce ? "row-hce" : ""}">
      <th scope="row">${r.who}</th><td>${gold(r.gross)}</td><td>${gold(r.adj)}</td><td><strong>${gold(r.final)}</strong></td>
    </tr>
  `).join("") + `
    <tr class="row-total"><th scope="row">HCE total</th><td>${gold(alloc.hceGross)}</td><td>${gold(-alloc.topHeavyAdjustment)}</td><td><strong>${gold(alloc.hceFinal)}</strong></td></tr>
  `;
}

function renderCaptainTable(result) {
  const alloc = result.allocation;
  const dist = result.distribution;
  const captainRows = [
    ["Captain's allocation after minimum", fmtGP(alloc.finalAlloc.captain)],
    [dist.deductionLabel, "−" + fmtGP(dist.deduction).replace("−", "")],
    ["<strong>Captain's Net Gold</strong>", `<strong>${fmtGP(dist.net)}</strong>`],
  ];
  $("resultCaptainBody").innerHTML = captainRows.map(([a, b]) => `<tr><td>${a}</td><td style="text-align:right;">${b}</td></tr>`).join("");
}

function renderRuleEvidence(result) {
  const alloc = result.allocation;
  const topHeavySentence = alloc.topHeavy
    ? `HCEs initially received ${fmtPct(alloc.hcePctGross)}, so the Top-Heavy rule was tested.`
    : `HCEs received ${fmtPct(alloc.hcePctGross)}, so the 60% Top-Heavy threshold did not fire.`;
  const minimumSentence = alloc.topHeavyAdjustment > 0
    ? `${CREW[alloc.minimumRecipient].name} started below the ${fmtGP(BASE_SCENARIO.minimumContribution)} minimum. ${fmtGP(alloc.topHeavyAdjustment)} moved from the ${CREW[alloc.fundingRecipient].name}.`
    : alloc.topHeavy
      ? `${CREW[alloc.minimumRecipient].name} already met the ${fmtGP(BASE_SCENARIO.minimumContribution)} minimum, so no allocation moved.`
      : "No Top-Heavy minimum applied because the threshold was not triggered.";
  const ndtSentence = result.status === "mutiny"
    ? `After the minimum stage, HCEs held ${fmtPct(alloc.hcePctFinal)}, at or above the 70% mutiny line.`
    : `After the minimum stage, HCEs held ${fmtPct(alloc.hcePctFinal)}, below the 70% mutiny line.`;
  const distributionSentence = alloc.mutiny ? "The Captain forfeits the allocation before any fee or penalty applies." : `${result.distribution.deductionLabel} reduced the Captain's allocation to ${fmtGP(result.distribution.net)} net.`;
  $("ruleEvidence").innerHTML = `<ul class="evidence-list"><li>${topHeavySentence}</li><li>${minimumSentence}</li><li>${ndtSentence}</li><li>${distributionSentence}</li></ul>`;
}

function renderResults(result) {
  trackEvent("complete", "Revealed audit");
  const { allocation, status } = result;
  const { cash, retirement } = proceeds(result);
  const headline = $("resultHeadline");
  const kind = { safe: "win", "top-heavy": "ok", mutiny: "bad" }[status];
  headline.className = "result-headline result-headline--" + kind;
  headline.textContent = {
    safe: "Plan passes without a Top-Heavy warning.",
    "top-heavy": "Top-Heavy warning. The plan passes after the minimum check.",
    mutiny: "Mutiny! The plan fails. The Captain forfeits the entire share.",
  }[status];
  $("attemptLabel").textContent = "Attempt " + state.attemptNumber + " · " + selectedChoicesText();
  $("balances").textContent = "Captain · " + fmtGP(cash) + " available now and " +
    fmtGP(retirement) + " held for retirement.";
  const crew = allocation.finalAlloc;
  $("crewOutcome").textContent = (allocation.mutiny ? "Rejected proposal" : "Crew allocations") +
    " · First Mate " + fmtGP(crew.mate) + ", Swabs " + fmtGP(crew.swabs) +
    ", Deckhands " + fmtGP(crew.deckhands) + ".";
  renderPredictionCheck(result);
  renderAllocationTable(result);
  renderCaptainTable(result);
  const other = result.distribution.distributionKey === "bury" ? "tortuga" : "bury";
  const alternate = computeDistribution(allocation, other);
  $("alternative").textContent = allocation.mutiny
    ? "Changing the distribution alone would still leave the Captain with 0 GP."
    : "With the same split, " + (other === "bury" ? "a rollover would leave " : "a cash payment would provide ") +
      fmtGP(alternate.net) + (other === "bury" ? " for retirement." : " for repairs today.");
  renderRuleEvidence(result);
  $("causeExplanation").value = "";
}

/* --------------------------- Discussion summary --------------------------- */

function formatAttempt(record, index) {
  const { allocation: a, distribution: d, status } = record.result;
  const { cash, retirement } = proceeds(record.result);
  const crew = a.finalAlloc;
  return [
    "Attempt " + (index + 1) + " | " + FORMULAS[a.formulaKey].label + " | " + DISTRIBUTIONS[d.distributionKey].label,
    "Forecast " + predictionLabel(record.predictionStatus) + ", " + fmtGP(record.predictionNet) +
      " | Actual " + predictionLabel(status) + ", " + fmtGP(d.net) + " net",
    "HCE share " + fmtPct(a.hcePctGross) + " to " + fmtPct(a.hcePctFinal) +
      " | Captain to Swabs " + fmtGP(a.topHeavyAdjustment),
    (a.mutiny ? "Rejected proposal" : "Allocation") + " (GP) | Captain " + gold(crew.captain) +
      ", First Mate " + gold(crew.mate) + ", Swabs " + gold(crew.swabs) + ", Deckhands " + gold(crew.deckhands),
    (a.mutiny ? "Forfeit " : "Charge ") + fmtGP(d.deduction) +
      " | Cash now " + fmtGP(cash) + " | Retirement " + fmtGP(retirement),
    record.note.trim(),
  ].filter(Boolean).join("\n");
}

function buildDiscussionSummary() {
  return "CUTLASSES & COMPENSATION | 100,000 GP\n\n" + state.attempts.map(formatAttempt).join("\n\n");
}

function renderSummary() {
  $("summary").textContent = buildDiscussionSummary();
  hide("summaryFallback");
  hide("fallbackLabel");
  showCopyStatus("");
}

function showCopyStatus(msg) {
  $("copyStatus").textContent = msg;
}

async function copyDiscussionSummary() {
  const summary = buildDiscussionSummary();
  renderSummary();
  trackEvent("copy-summary", "Requested summary copy");
  try {
    await navigator.clipboard.writeText(summary);
    showCopyStatus("Summary copied. Paste it into the discussion board.");
  } catch (err) {
    const fallback = $("summaryFallback");
    const label = $("fallbackLabel");
    fallback.value = summary;
    fallback.classList.remove("hidden");
    label.classList.remove("hidden");
    fallback.focus();
    fallback.select();
    showCopyStatus("Clipboard copy was blocked. Copy the text from the box below.");
  }
}

/* --------------------------- Wiring --------------------------- */

function resetCurrentAttempt(startNewAttempt = false) {
  if (startNewAttempt) state.attemptNumber += 1;
  state.formula = null;
  state.distribution = null;
  state.predictionStatus = null;
  state.predictionNet = null;
  $("predictionNet").removeAttribute("aria-invalid");
  state.committed = false;
  document.querySelectorAll('input[name="formula"]').forEach((el) => { el.checked = false; });
  document.querySelectorAll('input[name="distribution"]').forEach((el) => { el.checked = false; });
  $("predictionStatus").value = "";
  $("predictionNet").value = "";
  $("causeExplanation").value = "";
  updatePredictionPanel();
  updateFinalizeButton();
}

function commitAttempt() {
  if (state.committed || !state.formula || !state.distribution || !state.predictionStatus || !Number.isFinite(state.predictionNet)) return;
  const result = evaluatePlan(state.formula, state.distribution);
  state.committed = true;
  state.attempts.push({
    result, note: "", predictionStatus: state.predictionStatus, predictionNet: state.predictionNet,
  });
  renderResults(result);
  hide("sec-game");
  openSection("sec-results", $("resultHeadline"));
}

function openSection(id, target = $(id).querySelector("h2")) {
  show(id);
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
  $(id).scrollIntoView({ block: "start", behavior: "instant" });
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll('input[name="formula"]').forEach(input => {
      const shares = FORMULAS[input.value].shares;
      const line = document.createElement("span");
      line.className = "choice-row__sub split";
      line.textContent = Object.entries(shares)
        .map(([key, share]) => CREW[key].name + " " + Math.round(100 * share) + "%").join(", ");
      input.nextElementSibling.appendChild(line);
    });

    $("beginBtn").addEventListener("click", () => {
      trackEvent("start", "Set sail (began game)");
      hide("sec-welcome");
      openSection("sec-game");
    });

    document.querySelectorAll('input[name="formula"]').forEach((el) => {
      el.addEventListener("change", () => {
        state.formula = el.value;
        updatePredictionPanel();
        updateCommitReadiness();
      });
    });

    document.querySelectorAll('input[name="distribution"]').forEach((el) => {
      el.addEventListener("change", () => {
        state.distribution = el.value;
        updatePredictionPanel();
        updateCommitReadiness();
      });
    });

    $("predictionStatus").addEventListener("change", updateCommitReadiness);
    $("predictionNet").addEventListener("input", updateCommitReadiness);
    $("causeExplanation").addEventListener("input", () => {
      state.attempts.at(-1).note = $("causeExplanation").value;
      renderSummary();
    });
    $("finalizeBtn").addEventListener("click", commitAttempt);

    $("playAgainBtn").addEventListener("click", () => {
      trackEvent("play-again", "Started a new recorded attempt");
      hide("sec-results");
      hide("sec-summary");
      resetCurrentAttempt(true);
      openSection("sec-game");
    });

    $("toSummary").addEventListener("click", () => {
      renderSummary();
      openSection("sec-summary");
    });

    $("copyBtn").addEventListener("click", copyDiscussionSummary);
    $("printBtn").addEventListener("click", () => window.print());

    updatePredictionPanel();
    updateFinalizeButton();
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    BASE_SCENARIO,
    CREW,
    FORMULAS,
    DISTRIBUTIONS,
    computeGrossAllocation,
    evaluateTopHeavy,
    applyMinimumContribution,
    evaluateNondiscrimination,
    computeAllocation,
    computeDistribution,
    evaluatePlan,
    proceeds,
  };
}
