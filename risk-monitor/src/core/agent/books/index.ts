import type { Book } from './book.ts';
import { overseas, revenue, stock } from './business.ts';
import { bank, links, purchase } from './money.ts';
import { overall, weekly } from './overview.ts';
import { access, card } from './people.ts';

/** 화면에 보이는 차례 */
export const BOOKS: Book[] = [weekly, bank, card, overseas, purchase, revenue, access, stock, links];
/** 종합 점검은 목표에 맞는 절차가 없을 때만 쓴다 */
export const BOOK: Record<string, Book> = Object.fromEntries([...BOOKS, overall].map((b) => [b.id, b]));
