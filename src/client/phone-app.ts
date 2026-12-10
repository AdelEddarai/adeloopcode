/**
 * The Friday iPhone app, as the desktop points people to it: where to get it (Apple's TestFlight, while it is in testing), and the
 * two marks the new-thread card and Settings › Phone share on this device (Arun, 2026-11-24: "here is the testflight code too",
 * "a persistent tag or something in the new thread page where it will show the user that they can now use ios mobile app").
 */

/** Friday's public TestFlight link: the camera opens TestFlight, which joins the test and installs the app. The one place it is set. */
export const TESTFLIGHT_URL = "https://testflight.apple.com/join/wBTjys6Z";

const GOT = "friday.phone.gotApp";
const CARD = "friday.phone.card";

const read = (k: string) => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v);
  } catch {
    // A mark on this device only: losing it shows the card or the first step again, nothing more.
  }
};

/** The person said they have the app: Settings › Phone starts at Pair it. */
export const gotApp = (): boolean => read(GOT) === "1";
export const markGotApp = (): void => write(GOT, "1");

/** The new-thread card was answered and put away: it doesn't come back on this device. */
export const cardHidden = (): boolean => read(CARD) === "hidden";
export const hideCard = (): void => write(CARD, "hidden");

/** A device as /api/phone lists it. */
export interface PhoneDevice {
  id: string;
  name: string;
  kind?: "phone" | "computer";
  at: number;
  seen: number;
  notifies?: true;
}
