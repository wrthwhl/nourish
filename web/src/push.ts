// Turns reminders on for this phone. Timers need them too, to ring when the phone is locked.
import type { RemindersView } from '../../server/reminders.ts';
import { load, send } from './data.ts';

export const canPush = 'serviceWorker' in navigator && 'PushManager' in window;
export const BLOCKED = 'Notifications for Nourish are blocked. Allow them in the phone settings, under Apps, Nourish, Notifications.';

/** Whether a notification rings where the cook is. On a computer another device may do it, a phone has to ring itself. */
export async function reachesHere(): Promise<boolean> {
  if (!matchMedia('(pointer: coarse)').matches) return true;
  return !!(await thisPhone());
}

/** The address of this device, null when it gets no notifications. */
export async function thisPhone(): Promise<string | null> {
  if (!canPush || Notification.permission !== 'granted') return null;
  return (await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription())?.endpoint ?? null;
}

/** Call it from a tap: the browser asks for permission. Gives back the address of this phone, or throws what went wrong. */
export async function turnOnPush(): Promise<string> {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error(BLOCKED);
  const { key } = await load<RemindersView>('reminders');
  await navigator.serviceWorker.register('/sw.js');
  const { pushManager } = await navigator.serviceWorker.ready;
  // One made with another key would no longer work.
  await (await pushManager.getSubscription())?.unsubscribe();
  const s = (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })).toJSON();
  await send('reminders/phone', { endpoint: s.endpoint, ...s.keys });
  await load('reminders').catch(() => {});
  return s.endpoint!;
}
