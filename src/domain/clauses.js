// Clause-level contract review, from the CUSTOMER's point of view.
// Each extracted clause (llm/schemas.js CLAUSE_TYPES, CUAD-inspired) gets a
// 0..10 score (10 = most exposure), a severity, WHY it matters in plain words,
// and what to ASK for in negotiation. Scores react to the clause's value where
// it can be parsed (a ±5 % band is worse than ±20 %, 6 months' notice worse
// than 1). Rules are a table so they can be reviewed — and tuned — by a person.

export const CLAUSE_LABEL = {
  volume_commitment: 'Volume commitment / take-or-pay', volume_tolerance: 'Volume tolerance band', exclusivity: 'Exclusivity',
  auto_renewal: 'Tacit renewal', notice_period: 'Notice period', minimum_term: 'Minimum term',
  termination_for_convenience: 'Termination for convenience', early_termination_fee: 'Early termination fee',
  unilateral_price_change: 'Unilateral price change', indexation: 'Price indexation', price_cap_floor: 'Price cap / floor',
  liability_cap: 'Liability cap', uncapped_liability: 'Uncapped liability', penalty: 'Penalty / liquidated damages',
  payment_terms: 'Payment terms', security_deposit: 'Security deposit / guarantee', change_of_control: 'Change of control',
  anti_assignment: 'Assignment restriction', governing_law: 'Governing law', dispute_resolution: 'Dispute resolution',
  force_majeure: 'Force majeure', confidentiality: 'Confidentiality', audit_rights: 'Audit rights',
  advance_payment: 'Advance payment', warranty: 'Warranty', delivery_commitment: 'Delivery date / delay', price_revision: 'Price revision before delivery',
  most_favored_nation: 'Most-favoured customer', non_compete: 'Non-compete', data_protection: 'Data protection', other: 'Other clause',
};

const pct = (v) => { const m = String(v || '').match(/(\d+(?:[.,]\d+)?)\s*%/); return m ? Number(m[1].replace(',', '.')) : null; };
const days = (v) => {
  const s = String(v || '').toLowerCase();
  const n = Number((s.match(/(\d+(?:[.,]\d+)?)/) || [])[1]?.replace(',', '.'));
  if (!Number.isFinite(n)) return null;
  if (/(year|jaar|an\b|ans\b)/.test(s)) return n * 365;
  if (/(month|maand|mois)/.test(s)) return n * 30;
  if (/(week)/.test(s)) return n * 7;
  return n;
};
const money = (v) => { const m = String(v || '').replace(/\./g, '').match(/(\d+(?:,\d+)?)/); return m ? Number(m[1].replace(',', '.')) : null; };

// [base score, why, ask, (clause) => adjusted score]
const RULES = {
  volume_commitment: [8, 'You pay for the committed volume even when you use less — investments in PV, batteries or efficiency turn into payments for energy you never take.', 'Replace take-or-pay with a tolerance band (±20 % or wider) and a carve-out for own-generation projects.'],
  volume_tolerance: [5, 'Consumption outside the band is billed at a penalty or a different price; a narrow band punishes growth, savings and new on-site generation.', 'Ask for ±20 % or wider, and for volume changes from announced investments to be excluded.',
    (c) => { const p = pct(c.value || c.excerpt); return p == null ? 5 : p < 10 ? 9 : p < 20 ? 7 : p <= 30 ? 4 : 2; }],
  exclusivity: [7, 'You may not buy from another supplier (or sell back to another party) — it blocks splitting volume, PPAs and flexibility sales.', 'Limit exclusivity to the contracted volume and exclude own generation, PPAs and flexibility markets.'],
  auto_renewal: [6, 'The contract continues on terms you did not renegotiate unless you terminate in time.', 'Ask for renewal only on explicit confirmation, or a short renewal term (12 months max) at market price.'],
  notice_period: [4, 'The longer the notice, the earlier you must decide — often before the next offers are known.', 'Ask for 1 month notice, or notice that can be given any time before the end date.',
    (c) => { const d = days(c.value || c.excerpt); return d == null ? 4 : d > 120 ? 8 : d > 60 ? 6 : d > 30 ? 4 : 2; }],
  minimum_term: [4, 'You are locked in for this period regardless of how prices or your site evolve.', 'Prefer ≤ 3 years, or a right to exit at a fixed fee.',
    (c) => { const d = days(c.value || c.excerpt); return d == null ? 4 : d > 3 * 365 ? 7 : d > 2 * 365 ? 5 : 3; }],
  termination_for_convenience: [3, 'Check who may terminate early: a right only for the supplier means they can walk away when prices rise.', 'Make any early-termination right mutual.'],
  early_termination_fee: [6, 'Leaving early costs money — it decides whether switching to a better offer is worth it.', 'Cap the fee at the actual hedging cost, or a fixed amount per remaining MWh.',
    (c) => { const m = money(c.value); return m != null && m === 0 ? 1 : 6; }],
  unilateral_price_change: [8, 'The supplier may change prices or the formula during the contract; you carry the risk without having agreed.', 'Remove it, or limit it to regulated components with a right to terminate without fee.'],
  indexation: [5, 'Your price follows a market index, so a price spike reaches your invoice directly.', 'Combine with a cap, partial fixing (clicks) or a hedge for the base volume.'],
  price_cap_floor: [3, 'A cap protects you; a floor alone means you do not benefit when market prices fall.', 'A floor should come with a cap at a comparable distance.',
    (c) => (/floor|vloer|plancher|minimum/i.test(`${c.excerpt} ${c.summary}`) && !/cap|plafond|maximum/i.test(`${c.excerpt} ${c.summary}`) ? 6 : 2)],
  liability_cap: [4, "The supplier's liability is limited — damage from a supply failure above the cap stays with you.", 'Make the cap mutual and at least one year of contract value; exclude gross negligence.'],
  uncapped_liability: [9, 'Your liability is not limited — one incident can cost more than the whole contract.', 'Cap liability at the contract value, exclude indirect damage.'],
  penalty: [6, 'A fixed amount is due when a condition is missed, regardless of the real damage.', 'Tie penalties to actual, documented cost and make them mutual.'],
  payment_terms: [3, 'Short terms strain cash flow and trigger interest or suspension quickly.', 'Ask for 30 days and a reminder before any suspension.',
    (c) => { const d = days(c.value || c.excerpt); return d == null ? 3 : d < 15 ? 6 : d < 30 ? 4 : 2; }],
  security_deposit: [4, 'Cash or a bank guarantee is tied up for the duration.', 'Ask for release after 12 months of on-time payment.'],
  change_of_control: [3, 'A change in ownership can let the supplier terminate or re-price.', 'Limit to a change of control to a competitor.'],
  anti_assignment: [2, 'You cannot transfer the contract when you sell or reorganise the site without consent.', 'Allow assignment to affiliates and buyers of the site.'],
  governing_law: [2, 'Which law applies when there is a dispute.', 'Prefer Belgian law.',
    (c) => (/belg|belgi|belgique/i.test(`${c.value} ${c.excerpt}`) ? 1 : 5)],
  dispute_resolution: [3, 'Where and how disputes are decided — arbitration abroad is slow and costly.', 'Prefer the courts of your seat, or a Belgian arbitration body.'],
  force_majeure: [3, 'Events that excuse performance; a broad definition lets the supplier stop supply in a crisis.', 'Exclude price increases and supplier insolvency from force majeure.'],
  confidentiality: [1, 'Terms must be kept confidential — usually harmless.', 'Make sure you may share terms with advisers and your EMS provider.'],
  audit_rights: [2, 'One party may inspect the other’s records.', 'Make it mutual with reasonable notice.'],
  most_favored_nation: [1, 'You get terms at least as good as other customers — in your favour.', 'Keep it.'],
  non_compete: [7, 'You may not engage in competing activity (e.g. selling energy or flexibility yourself).', 'Remove, or limit narrowly in scope and time.'],
  data_protection: [2, 'How metering and personal data are processed.', 'Check that metering data may be shared with your EMS.'],
  // Works and equipment quotes
  advance_payment: [6, 'Money paid before delivery is at risk if the supplier fails, and it removes your leverage over the result.', 'Limit the advance to 10–20 %, against a bank guarantee; pay the balance at commissioning and acceptance.',
    (c) => { const p = pct(c.value || c.excerpt); return p == null ? 6 : p >= 50 ? 9 : p >= 30 ? 7 : p >= 10 ? 5 : 3; }],
  warranty: [5, 'Defects after the warranty are at your cost; equipment meant to run 15–20 years with a short warranty shifts that risk to you.', 'Ask for 5 years on parts and labour, and a performance guarantee (output, efficiency) where it applies.',
    (c) => { const d = days(c.value || c.excerpt); if (d == null) return 5; const m = d / 30; return m < 12 ? 8 : m < 24 ? 6 : m < 60 ? 4 : 2; }],
  delivery_commitment: [5, 'Without a firm date and a delay penalty, a late delivery costs you the savings the investment was for.', 'Ask for a firm date with a delay penalty (e.g. 0.5 % per week, capped at 10 %).',
    (c) => (/indicati|zonder garantie|sans garantie|without (any )?(guarantee|commitment)|no (delay )?penalt|without (a )?(delay )?penalt|(geen|zonder) (vertragings)?boete|sans p[ée]nalit|onder voorbehoud/i.test(`${c.value || ''} ${c.excerpt || ''}`) ? 8 : /boete|penalt|pénalit/i.test(c.excerpt || '') ? 2 : 4)],
  price_revision: [7, 'The price can still rise before delivery (materials, exchange rates): the quote is not a fixed price.', 'Ask for a fixed price until delivery, or a cap on any revision and the right to cancel above it.'],
  other: [3, 'A clause that does not fit the standard list — read it.', 'Review with procurement or legal.'],
};

export function scoreClauses(clauses = []) {
  return clauses.map((c) => {
    const [base, why, ask, adjust] = RULES[c.type] || RULES.other;
    const score = Math.max(0, Math.min(10, Math.round(adjust ? adjust(c) : base)));
    return {
      type: c.type, label: CLAUSE_LABEL[c.type] || c.type, article: c.article, value: c.value,
      excerpt: c.excerpt, summary: c.summary,
      score, severity: score >= 7 ? 'high' : score >= 4 ? 'medium' : 'low', why, ask,
    };
  }).sort((a, b) => b.score - a.score);
}
