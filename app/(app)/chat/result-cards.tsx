"use client";
// UI_GUIDE.md §4.3: dish cards and restaurant rows rendered from tool results (never from
// the model's text). "Add" calls the cart REST route, so the server guardrails still apply.
import { Clock, Plus, ShieldX, Star } from "lucide-react";
import { useState } from "react";
import { Chip, Spice, VegMark, inr } from "@/components/ui";
import { useChatActions } from "./chat-actions";

export type DishData = {
  dish_id: string;
  name: string;
  price: number;
  spice_level: number;
  veg_type: string;
  allergens: string[];
  rating: number;
  orderable?: boolean;
};
export type RestaurantData = { id: string; name: string; cuisine: string; rating: number; is_open: boolean; eta_minutes: number };

// onAdded: what happens after a successful add (on CHOOSE cards: go on to the preview).
function AddButton({ dishId, onAdded }: { dishId: string; onAdded?: () => void }) {
  const { refreshCart } = useChatActions();
  const [state, setState] = useState<{ status: "idle" | "adding" | "added" } | { status: "blocked"; code: string; message: string }>({ status: "idle" });
  async function add() {
    setState({ status: "adding" });
    const response = await fetch("/api/cart", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ dish_id: dishId }) });
    if (response.ok) {
      setState({ status: "added" });
      refreshCart();
      onAdded?.();
      return;
    }
    const error = (await response.json().catch(() => null))?.error;
    setState({ status: "blocked", code: error?.code ?? "ERROR", message: error?.hint ?? error?.message ?? "Could not add." });
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" onClick={add} disabled={state.status === "adding"} className="inline-flex items-center gap-1 rounded-[10px] border border-paprika-dark px-2.5 py-1 text-xs font-semibold text-paprika-dark hover:bg-paprika-dark hover:text-white disabled:opacity-50">
        <Plus aria-hidden className="size-3.5" /> {state.status === "added" ? "Added" : "Add"}
      </button>
      {state.status === "blocked" ? (
        <p role="alert" className="flex max-w-[14rem] items-start gap-1 text-right text-[11px] leading-snug text-nonveg">
          <ShieldX aria-hidden className="mt-px size-3.5 shrink-0" />
          <span>
            <b className="font-mono">{state.code}</b> {state.message}
          </span>
        </p>
      ) : null}
    </div>
  );
}

export function DishCard({ dish, restaurant, onAdded }: { dish: DishData; restaurant: RestaurantData; onAdded?: () => void }) {
  return (
    <article className="flex min-w-0 flex-col gap-2 rounded-[14px] border border-line bg-surface p-3">
      <div className="flex items-start gap-2">
        <VegMark vegType={dish.veg_type} />
        <div className="min-w-0 flex-1">
          <h4 className="truncate text-sm font-semibold leading-tight" title={dish.name}>{dish.name}</h4>
          <p className="truncate text-xs text-ink-muted" title={restaurant.name}>{restaurant.name}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Spice level={dish.spice_level} />
        {dish.allergens.map((a) => (
          <Chip key={a}>{a.replace("_", " ")}</Chip>
        ))}
      </div>
      <div className="mt-auto flex items-end justify-between gap-2">
        <div className="flex flex-col gap-1">
          <span className="font-semibold">{inr(dish.price)}</span>
          <span className="flex items-center gap-1.5">
            <Chip tone="eta"><Clock aria-hidden className="size-3" /> {restaurant.eta_minutes} min</Chip>
            <span className="inline-flex items-center gap-0.5 text-xs text-ink-muted"><Star aria-hidden className="size-3 fill-turmeric text-turmeric" /> {dish.rating.toFixed(1)}</span>
          </span>
        </div>
        {dish.orderable !== false && restaurant.is_open ? <AddButton dishId={dish.dish_id} onAdded={onAdded} /> : null}
      </div>
    </article>
  );
}

export function RestaurantRow({ restaurant }: { restaurant: RestaurantData }) {
  return (
    <div className="flex items-center gap-3 max-sm:flex-wrap max-sm:gap-x-2 max-sm:gap-y-1">
      <h3 className="truncate text-[15px] font-semibold" title={restaurant.name}>{restaurant.name}</h3>
      <span className="truncate text-sm text-ink-muted" title={restaurant.cuisine}>{restaurant.cuisine}</span>
      <span className="inline-flex items-center gap-0.5 text-sm"><Star aria-hidden className="size-3.5 fill-turmeric text-turmeric" /> {restaurant.rating.toFixed(1)}</span>
      <Chip tone="eta"><Clock aria-hidden className="size-3" /> {restaurant.eta_minutes} min</Chip>
      {/* Orderability comes from is_open only; hours are informational (CLAUDE.md). */}
      <Chip tone={restaurant.is_open ? "veg" : "muted"}>{restaurant.is_open ? "Open" : "Closed"}</Chip>
    </div>
  );
}

const MAX_RESTAURANTS = 3;
const MAX_MENU_DISHES = 6;

export function SearchResults({ data, onAdded }: { data: any; onAdded?: () => void }) {
  const results = (data.results ?? []).slice(0, MAX_RESTAURANTS);
  if (results.length === 0) return null;
  return (
    <div className="mt-3 flex flex-col gap-4">
      {results.map((r: any) => {
        const restaurant: RestaurantData = { id: r.restaurant_id, name: r.name, cuisine: r.cuisine, rating: r.rating, is_open: r.is_open, eta_minutes: r.eta_minutes };
        return (
          <div key={r.restaurant_id} className="flex flex-col gap-2">
            {/* Policy v4: a CHOOSE option says why it is offered ("Cheapest", "Fastest · Top rated"). */}
            {r.choice_label ? <Chip tone="info">{r.choice_label}</Chip> : null}
            <RestaurantRow restaurant={restaurant} />
            <div className="grid grid-cols-3 gap-2 max-sm:grid-cols-1">
              {r.matching_dishes.map((dish: DishData) => (
                <DishCard key={dish.dish_id} dish={dish} restaurant={restaurant} onAdded={onAdded} />
              ))}
            </div>
          </div>
        );
      })}
      {data.results.length > MAX_RESTAURANTS ? <p className="text-xs text-ink-muted">+{data.results.length - MAX_RESTAURANTS} more restaurants in the trace</p> : null}
    </div>
  );
}

export function MenuResults({ data }: { data: any }) {
  const restaurant: RestaurantData = data.restaurant;
  const orderable = (data.dishes ?? []).filter((d: DishData) => d.orderable);
  return (
    <div className="mt-3 flex flex-col gap-2">
      <RestaurantRow restaurant={restaurant} />
      {orderable.length > 0 ? (
        <div className="grid grid-cols-3 gap-2 max-sm:grid-cols-1">
          {orderable.slice(0, MAX_MENU_DISHES).map((dish: DishData) => (
            <DishCard key={dish.dish_id} dish={dish} restaurant={restaurant} />
          ))}
        </div>
      ) : (
        <p className="text-sm text-ink-muted">No dish on this menu fits your diet and allergens.</p>
      )}
      {orderable.length > MAX_MENU_DISHES ? <p className="text-xs text-ink-muted">+{orderable.length - MAX_MENU_DISHES} more safe dishes on this menu</p> : null}
    </div>
  );
}
