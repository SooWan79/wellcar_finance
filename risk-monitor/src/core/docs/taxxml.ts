// 국세청 표준 전자세금계산서(XML). 글자를 짐작하지 않고 정해진 칸을 그대로 읽는다.
import type { DocLine } from '../api/contract.ts';
import { decodeText } from '../connect/files.ts';
import type { Extracted } from './extract.ts';
import { tagsOf, unescapeXml } from './plaintext.ts';

/** 머리말에 적힌 문자셋을 따른다. 오래된 발급 프로그램은 EUC-KR로 적는다 */
export function xmlText(b: Uint8Array): string {
  const head = new TextDecoder('latin1').decode(b.subarray(0, 200));
  const cs = /encoding\s*=\s*["']([\w-]+)["']/i.exec(head)?.[1];
  if (cs && !/^utf-?8$/i.test(cs)) { try { return new TextDecoder(cs).decode(b); } catch { /* 모르는 문자셋이면 내용으로 짐작한다 */ } }
  return decodeText(b);
}

const inner = (xml: string, ...path: string[]): string => path.reduce((x, name) => tagsOf(x, name)[0]?.[1] ?? '', xml);
const value = (xml: string, ...path: string[]): string => { const v = inner(xml, ...path).trim(); return v.includes('<') ? '' : unescapeXml(v); };
const amount = (v: string): number | null => { const n = Number(v.replace(/,/g, '')); return v && Number.isFinite(n) ? n : null; };
const day = (v: string): string | null => { const m = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(v); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };

/** 세금계산서가 아닌 XML이면 null */
export function readTaxXml(xml: string): Extracted | null {
  const doc = inner(xml, 'TaxInvoiceDocument');
  const trade = inner(xml, 'TaxInvoiceTradeSettlement');
  if (!doc || !trade) return null;
  const seller = inner(trade, 'InvoicerParty');
  const sum = inner(trade, 'SpecifiedMonetarySummation');
  const biz = value(seller, 'ID').replace(/\D/g, '');
  const values: Extracted['values'] = {
    supplier: value(seller, 'NameText') || null,
    biz_no: biz.length === 10 ? `${biz.slice(0, 3)}-${biz.slice(3, 5)}-${biz.slice(5)}` : biz || null,
    issue_date: day(value(doc, 'IssueDateTime')),
    supply: amount(value(sum, 'ChargeTotalAmount')), vat: amount(value(sum, 'TaxTotalAmount')), total: amount(value(sum, 'GrandTotalAmount')),
    approval_no: value(doc, 'IssueID') || null, currency: 'KRW',
  };
  const lines: DocLine[] = tagsOf(xml, 'TaxInvoiceTradeLineItem').slice(0, 100).map(([, x]) => ({ name: value(x, 'NameText') || '품목 이름 없음', qty: amount(value(x, 'ChargeableUnitQuantity')), unit_price: amount(value(x, 'UnitPrice', 'UnitAmount')), amount: amount(value(x, 'InvoiceAmount')) }));
  const got = Object.entries(values).filter(([, v]) => v != null);
  return got.length < 4 ? null : { kind: 'tax_invoice', values: Object.fromEntries(got), confidence: Object.fromEntries(got.map(([k]) => [k, 100])), alts: {}, lines };
}
