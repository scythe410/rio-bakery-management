import { Decimal } from "decimal.js";
import type { MenuMainCategory } from "@/lib/menu-classification";

export type CartMenuItem = {
  id: string;
  name: string;
  price: number;
  mainCategory?: MenuMainCategory;
  requiresKitchenPrep: boolean;
  soldByWeight: boolean;
  priceUnitGrams: number | null;
};

export type CartLine = {
  menuItemId: string;
  name: string;
  unitPrice: number;
  mainCategory?: MenuMainCategory;
  requiresKitchenPrep: boolean;
  qty: number;
  weightGrams: number | null;
  priceUnitGrams: number | null;
  notes: string;
};

export type CartState = {
  lines: CartLine[];
};

export type CartAction =
  | { type: "add"; item: CartMenuItem }
  | { type: "increment"; menuItemId: string }
  | { type: "decrement"; menuItemId: string }
  | { type: "setWeight"; menuItemId: string; weightGrams: number }
  | { type: "setNotes"; menuItemId: string; notes: string }
  | { type: "remove"; menuItemId: string }
  | { type: "clear" };

export const initialCartState: CartState = { lines: [] };

/**
 * Pure cart state transitions. The tile tap itself is the "optimistic
 * update" (DESIGN.md trap) — there's no server round trip for anything
 * except the final confirm, so local state changes are already instant.
 */
export function cartReducer(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case "add": {
      const existing = state.lines.find((line) => line.menuItemId === action.item.id);
      if (existing) {
        if (existing.weightGrams !== null) return state;
        return {
          lines: state.lines.map((line) =>
            line.menuItemId === action.item.id ? { ...line, qty: line.qty + 1 } : line,
          ),
        };
      }
      return {
        lines: [
          ...state.lines,
          {
            menuItemId: action.item.id,
            name: action.item.name,
            unitPrice: action.item.price,
            mainCategory: action.item.mainCategory,
            requiresKitchenPrep: action.item.requiresKitchenPrep,
            qty: 1,
            weightGrams: action.item.soldByWeight ? action.item.priceUnitGrams : null,
            priceUnitGrams: action.item.priceUnitGrams,
            notes: "",
          },
        ],
      };
    }
    case "increment":
      return {
        lines: state.lines.map((line) =>
          line.menuItemId === action.menuItemId ? { ...line, qty: line.qty + 1 } : line,
        ),
      };
    case "decrement":
      return {
        lines: state.lines
          .map((line) =>
            line.menuItemId === action.menuItemId ? { ...line, qty: line.qty - 1 } : line,
          )
          .filter((line) => line.qty > 0),
      };
    case "setNotes":
      return {
        lines: state.lines.map((line) =>
          line.menuItemId === action.menuItemId ? { ...line, notes: action.notes } : line,
        ),
      };
    case "setWeight":
      return {
        lines: state.lines.map((line) =>
          line.menuItemId === action.menuItemId && line.weightGrams !== null
            ? {
                ...line,
                weightGrams: Math.max(0, action.weightGrams),
                qty: Math.max(0, action.weightGrams) / (line.priceUnitGrams ?? 1),
              }
            : line,
        ),
      };
    case "remove":
      return { lines: state.lines.filter((line) => line.menuItemId !== action.menuItemId) };
    case "clear":
      return { lines: [] };
    default:
      return state;
  }
}

export function cartLineTotal(line: CartLine): Decimal {
  return new Decimal(line.unitPrice).times(line.qty);
}

export function cartSubtotal(state: CartState): Decimal {
  return state.lines.reduce((sum, line) => sum.plus(cartLineTotal(line)), new Decimal(0));
}

export function cartItemCount(state: CartState): number {
  return state.lines.reduce((sum, line) => sum + (line.weightGrams === null ? line.qty : 1), 0);
}

/** Whether this order will produce a kitchen ticket — mirrors create_order's own check. */
export function cartHasKitchenPrepLine(state: CartState): boolean {
  return state.lines.some((line) => line.requiresKitchenPrep);
}
