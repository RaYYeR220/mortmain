import bait from '../../../../proof/mainnet.json';
import { dayOf, monthOf } from '../ui/format.js';

/** The real schedule of the published address. Written out so that this page does not load the SDK. */
export const RENEWALS = 456;
export const DAYS = 80;

const born = new Date(bait.bornAt);
export const BORN = dayOf(born);
export const opens = (renewal: number) => monthOf(new Date(born.getTime() + renewal * DAYS * 86_400_000));
