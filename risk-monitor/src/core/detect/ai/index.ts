import type { DetectorImpl } from './types.ts';
import { detectors as pay } from './pay.ts';
import { detectors as card } from './card.ts';
import { detectors as journal } from './journal.ts';
import { detectors as benford } from './benford.ts';
import { detectors as trend } from './trend.ts';
import { detectors as dup } from './dup.ts';
import { detectors as network } from './network.ts';
import { detectors as peer } from './peer.ts';
import { detectors as text } from './text.ts';

export const DETECTOR_IMPLS: DetectorImpl[] = [...pay, ...card, ...journal, ...benford, ...trend, ...dup, ...network, ...peer, ...text];
