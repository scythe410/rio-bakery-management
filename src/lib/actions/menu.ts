"use server";

import { createClient } from "@/lib/supabase/server";
import { getCurrentProfile } from "@/lib/queries/profile";
import { uploadMenuItemImage } from "@/lib/menu-image-upload";
import type { Database } from "@/types/database";
import type { MenuMainCategory, MenuSchedule } from "@/lib/menu-classification";

export type ImageUploadResult = { ok: true; url: string } | { ok: false; error: string };

/**
 * Server-action wrapper for menu item image uploads.
 * Runs with the server Supabase session so auth.uid() is always set
 * correctly — avoids the browser client RLS mismatch with SSR cookies.
 */
export async function uploadMenuItemImageAction(formData: FormData): Promise<ImageUploadResult> {
  const file = formData.get("file");
  if (!(file instanceof File)) return { ok: false, error: "No file provided." };

  const profile = await getCurrentProfile();
  if (!profile) return { ok: false, error: "Not authenticated." };

  const supabase = await createClient();
  return uploadMenuItemImage(supabase, profile.business_id, file);
}

type TaxCategory = Database["public"]["Enums"]["tax_category"];

export type MenuItemInput = {
  name: string;
  categoryId: string | null;
  price: number;
  imageUrl: string | null;
  available: boolean;
  mainCategory: MenuMainCategory;
  availabilitySchedule: MenuSchedule;
  requiresKitchenPrep: boolean;
  taxCategory: TaxCategory;
  soldByWeight: boolean;
  priceUnitGrams: number | null;
};

export type MenuItemResult = { ok: true; id: string } | { ok: false; error: string };

/** Single-row insert under RLS's owner/manager menu_items_write policy. */
export async function createMenuItem(input: MenuItemInput): Promise<MenuItemResult> {
  const profile = await getCurrentProfile();
  if (!profile) return { ok: false, error: "not authenticated" };

  const supabase = await createClient();
  // The migration adds these fields before the linked generated types can be
  // refreshed. Keep the cast at the write boundary; regenerate database.ts
  // immediately after the staging migration is applied.
  const insert = {
    business_id: profile.business_id,
    name: input.name,
    category_id: input.categoryId,
    price: input.price,
    image_url: input.imageUrl,
    available: input.available,
    main_category: input.mainCategory,
    availability_schedule: input.availabilitySchedule,
    requires_kitchen_prep: input.requiresKitchenPrep,
    tax_category: input.taxCategory,
    sold_by_weight: input.soldByWeight,
    price_unit_grams: input.soldByWeight ? input.priceUnitGrams : null,
  };
  const { data, error } = await supabase
    .from("menu_items")
    .insert(insert as never)
    .select("id")
    .single();

  if (error) return { ok: false, error: error.message };
  return { ok: true, id: data.id };
}

export async function updateMenuItem(id: string, input: MenuItemInput): Promise<MenuItemResult> {
  const supabase = await createClient();
  const update = {
    name: input.name,
    category_id: input.categoryId,
    price: input.price,
    image_url: input.imageUrl,
    available: input.available,
    main_category: input.mainCategory,
    availability_schedule: input.availabilitySchedule,
    requires_kitchen_prep: input.requiresKitchenPrep,
    tax_category: input.taxCategory,
    sold_by_weight: input.soldByWeight,
    price_unit_grams: input.soldByWeight ? input.priceUnitGrams : null,
  };
  const { error } = await supabase
    .from("menu_items")
    .update(update as never)
    .eq("id", id);

  if (error) return { ok: false, error: error.message };
  return { ok: true, id };
}

/** Quick toggle from the list row — a partial update, not the full edit form. */
export async function setMenuItemAvailability(
  id: string,
  available: boolean,
): Promise<MenuItemResult> {
  const supabase = await createClient();
  const { error } = await supabase.from("menu_items").update({ available }).eq("id", id);

  if (error) return { ok: false, error: error.message };
  return { ok: true, id };
}

export type RecipeLineInput = { inventoryItemId: string; qty: number };

export type RecipeResult = { ok: true } | { ok: false; error: string };

/**
 * Replaces a menu item's full recipe in one call — delete then insert, not a
 * diff. Recipe builder edits are infrequent, low-line-count, and owner/manager
 * only, so there's no concurrency case worth a diff against the previous set.
 */
export async function replaceMenuItemRecipe(
  menuItemId: string,
  lines: RecipeLineInput[],
): Promise<RecipeResult> {
  const profile = await getCurrentProfile();
  if (!profile) return { ok: false, error: "not authenticated" };

  const supabase = await createClient();

  const { error: deleteError } = await supabase
    .from("recipe_items")
    .delete()
    .eq("menu_item_id", menuItemId);
  if (deleteError) return { ok: false, error: deleteError.message };

  if (lines.length === 0) return { ok: true };

  const { error: insertError } = await supabase.from("recipe_items").insert(
    lines.map((line) => ({
      business_id: profile.business_id,
      menu_item_id: menuItemId,
      inventory_item_id: line.inventoryItemId,
      qty: line.qty,
    })),
  );
  if (insertError) return { ok: false, error: insertError.message };

  return { ok: true };
}
