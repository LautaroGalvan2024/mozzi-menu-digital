export const MENU_MAX_LINES = 25;
export const MENU_MAX_UNITS = 100;

// SQL checks the current store setting for new orders in the transaction.
// Keep the transport ceiling stable so replays can recover prior purchases.
export const MAX_STORE_UNITS = 900;

// Each line consumes at least one unit. A fully configured line can include
// 30 option UUIDs and, at checkout only, a note of 500 characters.
export const MAX_CHECKOUT_BYTES = 3 * 1_024 * 1_024;
export const MAX_STORE_ACCOUNT_BYTES = 1_536 * 1_024;

export function totalUnits(items: readonly { quantity: number }[]): number {
  return items.reduce((sum, item) => sum + item.quantity, 0);
}

export function exceedsMenuCapacity(items: readonly { quantity: number }[]): boolean {
  return items.length > MENU_MAX_LINES || totalUnits(items) > MENU_MAX_UNITS;
}
