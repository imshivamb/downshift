import { useLiveQuery } from 'dexie-react-hooks';
import { db, getMeta, setMeta } from './db';
import { DEMO_SHOP, getShop, setShop, type ShopProfile } from './shop';

/** Loads the saved shop profile (or the demo shop) into the router before any message. */
export async function loadShop(): Promise<ShopProfile> {
  const saved = await db.shop.get('current');
  const profile = saved ? { ...DEMO_SHOP, ...saved.profile } : DEMO_SHOP;
  setShop(profile);
  return profile;
}

export async function saveShop(profile: ShopProfile) {
  setShop(profile);
  await db.shop.put({ id: 'current', profile, updatedAt: Date.now() });
}

export async function resetShop() {
  await saveShop(structuredClone(DEMO_SHOP));
}

/** The current profile, live. Falls back to the in-memory one while IndexedDB loads. */
export function useShop(): ShopProfile {
  return useLiveQuery(() => db.shop.get('current'), [])?.profile ?? getShop();
}

export const isOnboarded = () => getMeta<boolean>('onboarded').then(Boolean);
export const finishOnboarding = () => setMeta('onboarded', true);
