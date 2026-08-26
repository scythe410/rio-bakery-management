import { describe, expect, it } from "vitest";
import { renderCustomerReceipt, renderKitchenTicket } from "../../agent/src/renderer";

const basePayload = {
  order_number: "042",
  counter_id: null,
  created_at: "2026-07-31T08:30:00.000Z",
  items: [{ name: "Chicken Kottu", qty: 1 }],
};

describe("kitchen ticket renderer", () => {
  it("prints takeaway prominently", () => {
    expect(renderKitchenTicket({ ...basePayload, source: "takeaway" })).toContain(
      "*** TAKEAWAY ***",
    );
  });

  it("prints dine-in prominently", () => {
    expect(renderKitchenTicket({ ...basePayload, source: "in_person" })).toContain(
      "*** DINE-IN ***",
    );
  });
});

describe("customer receipt renderer", () => {
  it("labels a loose-weight price by its catalog weight unit", () => {
    const receipt = renderCustomerReceipt({
      ...basePayload,
      subtotal: 600,
      total: 600,
      items: [
        {
          name: "Butter Cake",
          qty: 0.5,
          quantity_label: "500 g",
          price_unit_grams: 1000,
          unit_price: 1200,
          line_total: 600,
        },
      ],
    });
    expect(receipt).toContain("500 g @ 1200.00/kg");
  });
});
