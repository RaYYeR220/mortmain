import bait from '../../../../proof/mainnet.json';
import { dayOf, monthOf } from '../ui/format.js';

/** The real schedule of the published address. Written out so that this page does not load the SDK. */
export const RENEWALS = 456;
const DAYS = 80;

const born = new Date(bait.bornAt);
export const BORN = dayOf(born);
const DAY = 86_400_000;
const opensAt = (renewal: number) => born.getTime() + renewal * DAYS * DAY;
export const opens = (renewal: number) => monthOf(new Date(opensAt(renewal)));
export const daysUntil = (renewal: number, now = Date.now()) => Math.max(0, Math.ceil((opensAt(renewal) - now) / DAY));
