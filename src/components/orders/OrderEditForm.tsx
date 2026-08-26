"use client";

import { useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { updateOrder } from "@/lib/actions/orders";
import type { OrderDetail } from "@/lib/order-detail";
import type { PosMenuItem } from "@/lib/queries/menu";
import { useTranslation } from "react-i18next";

type EditableLine = {
  menuItemId: string;
  qty: number;
  weightGrams: number | null;
  notes: string;
};

function initialLines(detail: OrderDetail, menuItems: PosMenuItem[]): EditableLine[] {
  return detail.items.flatMap((item) => {
    if (!item.menuItemId) return [];
    const menuItem = menuItems.find((candidate) => candidate.id === item.menuItemId);
    if (!menuItem) return [];
    return [
      {
        menuItemId: item.menuItemId,
        qty: item.qty,
        weightGrams: menuItem.sold_by_weight
          ? Number.parseFloat(item.quantityLabel ?? "") ||
            item.qty * (menuItem.price_unit_grams ?? 1000)
          : null,
        notes: item.notes ?? "",
      },
    ];
  });
}

export function OrderEditForm({
  detail,
  menuItems,
  onCancel,
  onSaved,
}: {
  detail: OrderDetail;
  menuItems: PosMenuItem[];
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const [lines, setLines] = useState(() => initialLines(detail, menuItems));
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function changeItem(index: number, menuItemId: string) {
    const menuItem = menuItems.find((item) => item.id === menuItemId);
    if (!menuItem) return;
    setLines((current) =>
      current.map((line, lineIndex) =>
        lineIndex === index
          ? {
              ...line,
              menuItemId,
              qty: 1,
              weightGrams: menuItem.sold_by_weight ? (menuItem.price_unit_grams ?? 1000) : null,
            }
          : line,
      ),
    );
  }

  function addLine() {
    const selected = new Set(lines.map((line) => line.menuItemId));
    const menuItem = menuItems.find((item) => !selected.has(item.id));
    if (!menuItem) return;
    setLines((current) => [
      ...current,
      {
        menuItemId: menuItem.id,
        qty: 1,
        weightGrams: menuItem.sold_by_weight ? (menuItem.price_unit_grams ?? 1000) : null,
        notes: "",
      },
    ]);
  }

  function save() {
    if (
      lines.length === 0 ||
      lines.some((line) => line.qty <= 0 || (line.weightGrams !== null && line.weightGrams <= 0))
    ) {
      setError(t("Add at least one item with a valid quantity."));
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await updateOrder(
        detail.id,
        lines.map((line) => ({
          menuItemId: line.menuItemId,
          qty: line.qty,
          weightGrams: line.weightGrams ?? undefined,
          notes: line.notes,
        })),
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      await onSaved();
    });
  }

  return (
    <div className="border-line flex flex-col gap-3 border-t pt-4">
      <div className="flex items-center justify-between">
        <h3 className="text-h3 text-ink">{t("Edit order")}</h3>
        <Button type="button" variant="ghost" onClick={addLine} disabled={isPending}>
          <Plus className="size-4" /> {t("Add item")}
        </Button>
      </div>

      {lines.map((line, index) => {
        const menuItem = menuItems.find((item) => item.id === line.menuItemId);
        const chosenByOtherLines = new Set(
          lines.filter((_, lineIndex) => lineIndex !== index).map((item) => item.menuItemId),
        );
        return (
          <div key={`${line.menuItemId}-${index}`} className="rounded-tile bg-surface-2 p-3">
            <div className="flex items-center gap-2">
              <select
                value={line.menuItemId}
                onChange={(event) => changeItem(index, event.target.value)}
                disabled={isPending}
                aria-label={t("Menu item")}
                className="rounded-tile border-line bg-surface text-body-sm text-ink h-11 min-w-0 flex-1 border px-3"
              >
                {menuItems.map((item) => (
                  <option key={item.id} value={item.id} disabled={chosenByOtherLines.has(item.id)}>
                    {item.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                disabled={isPending}
                aria-label={t("Remove item")}
                className="text-alert flex size-11 shrink-0 items-center justify-center"
              >
                <Trash2 className="size-4" />
              </button>
            </div>

            <div className="mt-2 grid grid-cols-2 gap-2">
              <label className="text-micro text-ink-2 flex flex-col gap-1">
                {menuItem?.sold_by_weight ? t("Weight (g)") : t("Quantity")}
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={menuItem?.sold_by_weight ? (line.weightGrams ?? "") : line.qty}
                  onChange={(event) => {
                    const value = Number(event.target.value) || 0;
                    setLines((current) =>
                      current.map((candidate, i) =>
                        i === index
                          ? menuItem?.sold_by_weight
                            ? { ...candidate, weightGrams: value }
                            : { ...candidate, qty: value }
                          : candidate,
                      ),
                    );
                  }}
                  className="rounded-tile border-line bg-surface text-body-sm text-ink h-11 border px-3"
                />
              </label>
              <label className="text-micro text-ink-2 flex flex-col gap-1">
                {t("Note")}
                <input
                  type="text"
                  value={line.notes}
                  onChange={(event) =>
                    setLines((current) =>
                      current.map((candidate, i) =>
                        i === index ? { ...candidate, notes: event.target.value } : candidate,
                      ),
                    )
                  }
                  className="rounded-tile border-line bg-surface text-body-sm text-ink h-11 border px-3"
                />
              </label>
            </div>
          </div>
        );
      })}

      {error && <p className="text-body-sm text-alert-strong">{error}</p>}
      <div className="flex gap-2">
        <Button type="button" variant="outline" className="flex-1" onClick={onCancel}>
          {t("Cancel")}
        </Button>
        <Button type="button" className="flex-1" onClick={save} disabled={isPending}>
          {isPending ? t("Saving…") : t("Save changes")}
        </Button>
      </div>
    </div>
  );
}
