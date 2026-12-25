import type { Book } from './book.ts';
import { bank, links, purchase } from './money.ts';
import { overall, weekly } from './overview.ts';
export const BOOKS: Book[] = [weekly, bank, purchase, links];
export const BOOK: Record<string, Book> = Object.fromEntries([...BOOKS, overall].map((b) => [b.id, b]));
