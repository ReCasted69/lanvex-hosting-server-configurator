// pricing.js — trusted price calculation from the catalog only.
import { catalog } from './data.js';
import { effectiveResourceRange } from './validation.js';

// state: { plan, resources:{ram}, domain:{kind,id,domain}, addons:[] }
// Returns { lines:[{label, amount}], total }.
function computePriceBreakdown(state, catalogData) {
  const { settings } = catalogData;
  const plansById = catalog.plansById(catalogData);
  const addonsById = catalog.addonsById(catalogData);
  const presetsById = catalog.domainPresetsById(catalogData);

  const plan = plansById[state.plan];
  if (!plan) return { lines: [], total: 0, computable: false };

  const lines = [];
  lines.push({ label: `${plan.name} plan`, amount: plan.price });

  if (settings.resources.customSelection) {
    for (const key of ['ram']) {
      const range = effectiveResourceRange(plan, settings, key);
      const value = state.resources[key];
      const diff = Math.round((value - plan.resources[key]) * 1e6) / 1e6;
      const extraSteps = diff / range.step;
      if (extraSteps > 0 && range.pricePerExtraStep > 0) {
        const amount = Math.round(extraSteps * range.pricePerExtraStep * 100) / 100;
        lines.push({
          label: `Extra ${settings.resources[key].label} (+${diff} ${settings.resources[key].unit})`,
          amount
        });
      }
    }
  }

  if (state.domain.kind === 'preset') {
    const preset = presetsById[state.domain.id];
    if (preset && preset.price > 0) lines.push({ label: `Domain: ${preset.name}`, amount: preset.price });
  } else if (state.domain.kind === 'custom') {
    if (catalogData.domains.custom.price > 0) {
      lines.push({ label: 'Custom domain', amount: catalogData.domains.custom.price });
    }
  }

  for (const id of state.addons) {
    const addon = addonsById[id];
    if (addon && addon.price > 0) lines.push({ label: addon.name, amount: addon.price });
  }

  const total = Math.round(lines.reduce((sum, l) => sum + l.amount, 0) * 100) / 100;
  return { lines, total, computable: true };
}

export { computePriceBreakdown };
