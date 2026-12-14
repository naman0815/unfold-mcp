import { FOLD_CATEGORIES, type FoldCategory } from "./foldCategories.js";

export interface ResolvedCategory {
  category: FoldCategory;
  subcategory: { id: string; name: string };
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

const idToCategory = new Map(FOLD_CATEGORIES.map((c) => [c.id, c]));

/** Human-readable "Category → Subcategory" for ids Fold returned (falls back to the raw id). */
export function describeCategory(categoryId?: string | null, subcategoryId?: string | null): string {
  if (!categoryId) return "(uncategorised)";
  const c = idToCategory.get(categoryId);
  if (!c) return `unknown category ${categoryId.slice(0, 8)}`;
  const sub = c.subcategories.find((s) => s.id === subcategoryId);
  return sub && norm(sub.name) !== norm(c.name) ? `${c.name} / ${sub.name}` : c.name;
}

function compatible(c: FoldCategory, txnType: string): boolean {
  return !txnType || c.types.includes(txnType) || c.types.includes("BOTH");
}

/** Find a subcategory within one category by exact name, then unique prefix/substring. */
function pickSub(c: FoldCategory, name: string) {
  const n = norm(name);
  const exact = c.subcategories.filter((s) => norm(s.name) === n);
  if (exact.length === 1) return exact[0];
  const loose = c.subcategories.filter((s) => norm(s.name).includes(n) || n.includes(norm(s.name)));
  return loose.length === 1 ? loose[0] : null;
}

/**
 * Turns names the user/Claude used into the ids Fold's PATCH needs. Category names like "Return" exist
 * for both INCOMING and OUTGOING, so the transaction's type picks the right one. Throws an Error whose
 * message lists the valid options, so the model can correct itself instead of guessing ids.
 */
export function resolveCategory(txnType: string, categoryName?: string, subcategoryName?: string): ResolvedCategory {
  if (!categoryName && !subcategoryName) throw new Error("Provide a category and/or a subcategory name.");
  const pool = FOLD_CATEGORIES.filter((c) => compatible(c, txnType));

  let cands: FoldCategory[];
  if (categoryName) {
    const n = norm(categoryName);
    cands = pool.filter((c) => norm(c.name) === n);
    if (!cands.length) cands = pool.filter((c) => norm(c.name).includes(n) || n.includes(norm(c.name)));
    if (!cands.length) {
      throw new Error(`No ${txnType || ""} category matches "${categoryName}". Valid categories: ${pool.map((c) => c.name).join(", ")}.`);
    }
  } else {
    // subcategory only: find the category that contains it
    cands = pool.filter((c) => pickSub(c, subcategoryName!));
    if (!cands.length) throw new Error(`No subcategory matches "${subcategoryName}". Use list_fold_categories to see valid names.`);
  }

  if (cands.length > 1 && subcategoryName) {
    const withSub = cands.filter((c) => pickSub(c, subcategoryName));
    if (withSub.length) cands = withSub;
  }
  if (cands.length > 1) {
    throw new Error(`"${categoryName ?? subcategoryName}" is ambiguous: ${cands.map((c) => c.name).join(", ")}. Be more specific.`);
  }
  const category = cands[0];

  let sub: { id: string; name: string } | null = null;
  if (subcategoryName) {
    sub = pickSub(category, subcategoryName);
    if (!sub) {
      throw new Error(`"${category.name}" has no subcategory matching "${subcategoryName}". Options: ${category.subcategories.map((s) => s.name).join(", ")}.`);
    }
  } else if (category.subcategories.length === 1) {
    sub = category.subcategories[0];
  } else {
    throw new Error(`"${category.name}" needs a subcategory. Options: ${category.subcategories.map((s) => s.name).join(", ")}.`);
  }
  return { category, subcategory: sub };
}
