const UNITS = { kg: ['g', 1000], g: ['g', 1], l: ['ml', 1000], litre: ['ml', 1000], liter: ['ml', 1000], ml: ['ml', 1] };
const round = (n) => Math.round(n * 100) / 100;

/** Scales a recipe's ingredients from its own servings to the number of people. */
export const scale = (recipe, servings) => recipe.ingredients.map((i) => ({ name: i.name, unit: i.unit, quantity: i.quantity === null ? null : round((i.quantity * servings) / recipe.servings) }));

/** Merges the same ingredient across meals, adding kg to g and l to ml. Different kinds of units stay apart. */
export function mergeIngredients(list) {
  const rows = new Map();
  for (const { name, unit = '', quantity } of list) {
    const u = unit.trim().toLowerCase();
    const [base, factor] = UNITS[u] ?? [u, 1];
    const key = `${name.trim().toLowerCase()}|${base}`;
    const row = rows.get(key) ?? { name: name.trim(), unit: base, quantity: null };
    if (quantity !== null) row.quantity = (row.quantity ?? 0) + quantity * factor;
    rows.set(key, row);
  }
  return [...rows.values()].map((r) => {
    const big = { g: 'kg', ml: 'l' }[r.unit];
    return big && r.quantity >= 1000 ? { ...r, unit: big, quantity: round(r.quantity / 1000) } : { ...r, quantity: r.quantity === null ? null : round(r.quantity) };
  }).sort((a, b) => a.name.localeCompare(b.name));
}
