import type { Rule } from './types.ts';
import { RULES as purchase } from './purchase.ts';
import { RULES as contract } from './contract.ts';
import { RULES as sales } from './sales.ts';
import { RULES as finance } from './finance.ts';
import { RULES as treasury } from './treasury.ts';
import { RULES as stock } from './stock.ts';
import { RULES as entity } from './entity.ts';
import { RULES as card } from './card.ts';
import { RULES as people } from './people.ts';
import { RULES as itsec } from './itsec.ts';
import { RULES as safety } from './safety.ts';

export const ALL_RULES: Rule[] = [...purchase, ...contract, ...sales, ...finance, ...treasury, ...stock, ...entity, ...card, ...people, ...itsec, ...safety];
export const RULE: Map<string, Rule> = new Map(ALL_RULES.map((r) => [r.id, r]));
