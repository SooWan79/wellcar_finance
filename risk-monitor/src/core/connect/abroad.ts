// 해외법인의 파일에는 열 이름이 그 나라 말로 적혀 있다. 우리말 이름을 함께 적어 두면 맞추는 규칙을 말마다 따로 만들지 않아도 되고,
// 화면에서도 무슨 열인지 알 수 있다. 여기 없는 이름은 사람이 잇는다.

/** 우리말 이름 → 중국어, 베트남어, 인도네시아어, 독일어, 영어 이름. 베트남어는 부호를 뺀 것도 알아본다 */
export const HEADS: Record<string, string[]> = {
  // 어디에나 있는 열
  순번: ['序号', '行号', 'stt', 'số thứ tự', 'lfd nr'],
  일자: ['日期', 'ngày', 'tanggal', 'tgl', 'datum'],
  금액: ['金额', 'số tiền', 'thành tiền', 'jumlah', 'nominal', 'nilai', 'betrag'],
  통화: ['币种', '币别', '货币', '货币代码', 'loại tiền', 'loại tiền tệ', 'tiền tệ', 'đơn vị tiền tệ', 'mã ngoại tệ', 'mata uang', 'währung'],
  환율: ['汇率', 'tỷ giá', 'tỉ giá', 'kurs', 'wechselkurs'],
  수량: ['数量', 'số lượng', 'kuantitas', 'menge'],
  단가: ['单价', 'đơn giá', 'harga satuan', 'einzelpreis', 'stückpreis'],
  적요: ['摘要', '用途', 'diễn giải', 'nội dung', 'keterangan', 'uraian', 'buchungstext', 'verwendungszweck', 'narration', 'particulars'],
  비고: ['备注', 'ghi chú', 'catatan', 'bemerkung'],
  부서: ['部门', '部门名称', 'bộ phận', 'phòng ban', 'departemen', 'abteilung'],
  상태: ['状态', 'trạng thái', 'tình trạng'],
  작성자: ['制单人', '填制人', '创建人', '录入人', '经办人', 'người lập', 'người lập phiếu', 'người tạo', 'người nhập', 'dibuat oleh', 'erfasst von', 'erstellt von', 'prepared by', 'entered by'],
  승인자: ['审核人', '审批人', '批准人', 'người duyệt', 'người phê duyệt', 'disetujui oleh', 'genehmigt von', 'freigegeben von'],
  승인일시: ['审核日期', '审批日期', '审核时间', '审批时间', '批准日期', 'ngày duyệt', 'ngày phê duyệt', 'tanggal persetujuan', 'freigabedatum'],
  입력일시: ['录入时间', '录入日期', '创建时间', '创建日期', 'ngày nhập liệu', 'ngày tạo', 'erfassungsdatum'],
  국가: ['国家', '国家代码', 'quốc gia', 'nước', 'negara', 'land'],
  주소: ['地址', 'địa chỉ', 'alamat', 'adresse', 'anschrift'],
  전화번호: ['电话', '电话号码', '联系电话', 'điện thoại', 'số điện thoại', 'telepon', 'telefon'],
  // 거래처와 고객
  공급사코드: ['供应商编码', '供应商编号', '供应商代码', '供应商号', 'mã nhà cung cấp', 'mã ncc', 'kode pemasok', 'kode vendor', 'kode supplier', 'lieferantennummer', 'lieferantennr', 'lieferanten nr', 'kreditorennummer', 'kreditor', 'kreditornr'],
  공급사명: ['供应商', '供应商名称', '供应商全称', 'nhà cung cấp', 'tên nhà cung cấp', 'tên ncc', 'pemasok', 'nama pemasok', 'nama vendor', 'nama supplier', 'lieferant', 'lieferantenname', 'name des lieferanten', 'kreditorenname'],
  고객번호: ['客户编码', '客户编号', '客户代码', '客户号', 'mã khách hàng', 'mã kh', 'kode pelanggan', 'kundennummer', 'kundennr', 'kunden nr', 'debitor', 'debitorennummer'],
  고객명: ['客户', '客户名称', '客户全称', 'khách hàng', 'tên khách hàng', 'tên kh', 'pelanggan', 'nama pelanggan', 'kunde', 'kundenname'],
  거래처코드: ['往来单位编码', '往来单位编号', 'mã đối tượng'],
  거래처명: ['往来单位', '往来单位名称', 'đối tượng', 'tên đối tượng'],
  사업자등록번호: ['统一社会信用代码', '纳税人识别号', '税号', 'mã số thuế', 'mst', 'npwp', 'ust idnr', 'steuernummer', 'gstin', 'gst no', 'pan no'],
  대표자명: ['法定代表人', '法人代表', '法人', 'người đại diện', 'người đại diện pháp luật', 'geschäftsführer'],
  은행명: ['开户行', '开户银行', '银行名称', '银行', 'ngân hàng', 'tên ngân hàng', 'nama bank', 'bank', 'bankname'],
  계좌번호: ['账号', '帐号', '银行账号', '银行帐号', '银行账户', 'số tài khoản', 'số tài khoản ngân hàng', 'tài khoản ngân hàng', 'stk', 'nomor rekening', 'no rekening', 'rekening', 'iban', 'kontonummer', 'bankverbindung'],
  예금주: ['户名', '开户名称', '收款人', '收款方', '收款单位', '收款人名称', '收款人户名', '收款户名', 'chủ tài khoản', 'người thụ hưởng', 'tên người thụ hưởng', 'đơn vị thụ hưởng', 'tên đơn vị thụ hưởng', 'người nhận', 'nama penerima', 'penerima', 'atas nama', 'empfänger', 'zahlungsempfänger', 'kontoinhaber', 'beneficiary', 'beneficiary name'],
  입금은행: ['收款银行', '收款开户行', '收款人开户行', 'ngân hàng thụ hưởng', 'ngân hàng nhận', 'bank penerima', 'beneficiary bank'],
  입금계좌: ['收款账号', '收款帐号', '收款账户', '收款人账号', '收款银行账号', 'tài khoản thụ hưởng', 'số tài khoản thụ hưởng', 'số tài khoản nhận', 'rekening penerima', 'nomor rekening penerima', 'beneficiary account', 'beneficiary account no'],
  // 구매
  발주번호: ['采购订单号', '采购订单编号', '采购订单', '采购单号', 'số đơn mua hàng', 'số đơn đặt hàng', 'số po', 'nomor po', 'no po', 'bestellnummer', 'bestellung', 'bestellnr'],
  발주일: ['采购日期', '采购订单日期', 'ngày mua hàng', 'tanggal po', 'bestelldatum'],
  발주금액: ['采购金额', '采购订单金额', 'bestellwert'],
  요청자: ['申请人', '请购人', 'người yêu cầu', 'người đề nghị', 'pemohon', 'anforderer'],
  납기일: ['交货日期', '交期', '要求到货日期', 'ngày giao hàng dự kiến', 'liefertermin'],
  품번: ['物料编码', '物料编号', '物料代码', '产品编码', '产品编号', '商品编码', '存货编码', 'mã hàng', 'mã vật tư', 'mã sản phẩm', 'mã hàng hóa', 'kode barang', 'artikelnummer', 'materialnummer'],
  품명: ['物料名称', '产品名称', '商品名称', '存货名称', '品名', 'tên hàng', 'tên vật tư', 'tên sản phẩm', 'tên hàng hóa', 'nama barang', 'artikelbezeichnung', 'materialbezeichnung'],
  입고번호: ['入库单号', '收货单号', 'số phiếu nhập', 'số phiếu nhập kho', 'nomor penerimaan', 'wareneingangsnummer'],
  입고일: ['入库日期', '收货日期', 'ngày nhập', 'ngày nhập kho', 'ngày nhận hàng', 'tanggal penerimaan', 'wareneingangsdatum'],
  입고수량: ['入库数量', '收货数量', '实收数量', 'số lượng nhập', 'số lượng nhận', 'jumlah diterima'],
  검사자: ['检验员', '质检员', '验收人', 'người kiểm tra', 'prüfer'],
  창고: ['仓库', '仓库名称', 'kho', 'gudang', 'lager'],
  송장번호: ['发票号', '发票号码', '发票编号', 'số hóa đơn', 'số hoá đơn', 'số hđ', 'nomor faktur', 'no faktur', 'nomor invoice', 'rechnungsnummer', 'rechnungsnr', 'rechnung nr'],
  작성일자: ['开票日期', '发票日期', 'ngày hóa đơn', 'ngày hoá đơn', 'ngày hđ', 'tanggal faktur', 'tgl faktur', 'tanggal invoice', 'rechnungsdatum'],
  전기일자: ['过账日期', '记账日期', '入账日期', 'ngày hạch toán', 'ngày ghi sổ', 'tanggal posting', 'buchungsdatum'],
  지급기일: ['到期日', '到期日期', '付款到期日', '应付日期', 'hạn thanh toán', 'ngày đến hạn', 'ngày đáo hạn', 'jatuh tempo', 'tanggal jatuh tempo', 'fälligkeit', 'fälligkeitsdatum', 'fällig am'],
  공급가액: ['不含税金额', '未税金额', '税前金额', 'tiền hàng', 'tiền trước thuế', 'giá trị trước thuế', 'thành tiền chưa thuế', 'dpp', 'dasar pengenaan pajak', 'netto', 'nettobetrag', 'taxable value', 'taxable amount'],
  세액: ['税额', '增值税', '增值税额', 'tiền thuế', 'thuế gtgt', 'tiền thuế gtgt', 'thuế vat', 'ppn', 'mwst', 'mehrwertsteuer', 'umsatzsteuer', 'steuerbetrag', 'gst', 'gst amount'],
  합계금액: ['价税合计', '含税金额', '发票金额', '合计金额', '总金额', 'tổng tiền', 'tổng cộng', 'tổng tiền thanh toán', 'tổng giá trị thanh toán', 'tiền sau thuế', 'jumlah total', 'total faktur', 'brutto', 'bruttobetrag', 'gesamtbetrag', 'rechnungsbetrag'],
  지급상태: ['付款状态', 'trạng thái thanh toán', 'status pembayaran', 'zahlungsstatus'],
  // 지급
  지급번호: ['付款单号', '付款单编号', '付款编号', '付款凭证号', '付款流水号', 'số phiếu chi', 'số ủy nhiệm chi', 'số unc', 'mã thanh toán', 'số thanh toán', 'nomor pembayaran', 'no pembayaran', 'zahlungsnummer'],
  지급일자: ['付款日期', '支付日期', '付款时间', 'ngày thanh toán', 'ngày chi', 'ngày chuyển khoản', 'tanggal pembayaran', 'tanggal bayar', 'tgl bayar', 'zahlungsdatum', 'zahldatum'],
  지급금액: ['付款金额', '支付金额', '实付金额', 'số tiền thanh toán', 'số tiền chi', 'jumlah pembayaran', 'jumlah bayar', 'zahlbetrag', 'zahlungsbetrag'],
  지급방법: ['付款方式', '支付方式', '结算方式', 'hình thức thanh toán', 'phương thức thanh toán', 'metode pembayaran', 'cara pembayaran', 'zahlungsart', 'zahlungsweise', 'mode of payment'],
  // 판매
  수주번호: ['销售订单号', '销售订单编号', '销售订单', 'số đơn bán hàng', 'nomor so', 'auftragsnummer'],
  주문일자: ['订单日期', '下单日期', 'ngày đặt hàng', 'ngày đơn hàng', 'tanggal pesanan', 'auftragsdatum'],
  매출번호: ['销售单号', '销售发票号', 'nomor penjualan'],
  매출일자: ['销售日期', '收入确认日期', 'ngày bán', 'ngày bán hàng', 'tanggal penjualan', 'verkaufsdatum'],
  매출금액: ['销售金额', '销售额', 'doanh thu', 'doanh số', 'jumlah penjualan', 'umsatz'],
  출하일자: ['发货日期', '出货日期', '出库日期', 'ngày giao hàng', 'ngày xuất kho', 'tanggal pengiriman', 'versanddatum', 'lieferdatum'],
  수금액: ['收款金额', '已收金额', '回款金额', 'số tiền đã thu', 'đã thu', 'jumlah diterima dari pelanggan', 'zahlungseingang'],
  수금일자: ['收款日期', '回款日期', 'ngày thu tiền', 'ngày thu', 'tanggal penerimaan pembayaran'],
  // 전표
  전표번호: ['凭证号', '凭证号码', '凭证编号', '凭证字号', 'số chứng từ', 'số ct', 'số phiếu', 'nomor jurnal', 'no jurnal', 'nomor bukti', 'no bukti', 'nomor voucher', 'belegnummer', 'belegnr', 'beleg nr'],
  전표일자: ['凭证日期', '制单日期', 'ngày chứng từ', 'ngày ct', 'tanggal jurnal', 'tanggal bukti', 'belegdatum'],
  계정코드: ['科目编码', '科目代码', '科目编号', '会计科目编码', 'số hiệu tài khoản', 'số hiệu tk', 'tài khoản', 'tk', 'mã tài khoản', 'kode akun', 'nomor akun', 'no akun', 'konto', 'sachkonto', 'kontonr'],
  계정명: ['科目', '科目名称', '会计科目', '会计科目名称', 'tên tài khoản', 'tên tk', 'nama akun', 'kontobezeichnung', 'kontoname'],
  차변계정: ['借方科目', 'tk nợ', 'tài khoản nợ', 'soll konto', 'sollkonto'],
  대변계정: ['贷方科目', 'tk có', 'tài khoản có', 'haben konto', 'habenkonto'],
  차변: ['借方', 'nợ', 'ghi nợ', 'soll', 'debet'],
  대변: ['贷方', 'có', 'ghi có', 'haben', 'kredit'],
  차변금액: ['借方金额', '借方发生额', '本币借方', '借方本币', 'phát sinh nợ', 'ps nợ', 'số tiền nợ', 'số phát sinh nợ', 'jumlah debit', 'jumlah debet', 'sollbetrag', 'betrag soll'],
  대변금액: ['贷方金额', '贷方发生额', '本币贷方', '贷方本币', 'phát sinh có', 'ps có', 'số tiền có', 'số phát sinh có', 'jumlah kredit', 'habenbetrag', 'betrag haben'],
  차대구분: ['借贷', '借贷方向', '借贷标志', 'nợ/có', 'soll/haben', 's/h'],
  // 은행
  거래번호: ['交易流水号', '流水号', '交易参考号', 'mã giao dịch', 'số giao dịch', 'số tham chiếu', 'số bút toán', 'nomor referensi', 'no referensi', 'utr no', 'transaction ref'],
  거래일자: ['交易日期', '交易日', 'ngày giao dịch', 'tanggal transaksi', 'tgl transaksi', 'valutadatum', 'wertstellung'],
  거래시각: ['交易时间', 'giờ giao dịch', 'thời gian giao dịch', 'waktu transaksi', 'uhrzeit'],
  출금액: ['支出', '支出金额', '付出金额', '转出金额', 'số tiền ghi nợ', 'tiền ra', 'rút ra', 'chi ra', 'withdrawal', 'withdrawals', 'withdrawal amt', 'withdrawal amount', 'pengeluaran', 'ausgang'],
  입금액: ['收入', '收入金额', '存入金额', '转入金额', 'số tiền ghi có', 'tiền vào', 'gửi vào', 'thu vào', 'deposit', 'deposits', 'deposit amt', 'deposit amount', 'pemasukan', 'eingang'],
  잔액: ['余额', '账户余额', '帐户余额', 'số dư', 'saldo', 'kontostand', 'closing balance'],
  상대예금주: ['对方户名', '对方名称', '对方单位', '对方单位名称', '对方账户名称', 'tên đối tác', 'tên tài khoản đối ứng', 'nama lawan transaksi', 'auftraggeber/empfänger'],
  상대계좌: ['对方账号', '对方帐号', '对方账户', 'tài khoản đối ứng', 'số tài khoản đối ứng', 'rekening lawan'],
  // 카드
  카드번호: ['卡号', 'số thẻ', 'nomor kartu', 'kartennummer'],
  가맹점명: ['商户', '商户名称', 'đơn vị chấp nhận thẻ', 'tên đơn vị chấp nhận thẻ', 'nama merchant', 'händler'],
  승인번호: ['授权码', '授权号', 'mã chuẩn chi', 'kode otorisasi'],
  업종: ['商户类别', '行业', 'ngành nghề', 'kategori merchant', 'branche'],
  // 사람
  사번: ['工号', '员工编号', '员工工号', '人员编号', 'mã nhân viên', 'mã nv', 'nik', 'nomor induk karyawan', 'personalnummer'],
  성명: ['姓名', '员工姓名', '人员姓名', 'họ và tên', 'họ tên', 'tên nhân viên', 'nama karyawan', 'mitarbeiter', 'mitarbeitername'],
  직위: ['职位', '职务', '岗位', 'chức vụ', 'chức danh', 'jabatan'],
  입사일자: ['入职日期', 'ngày vào làm', 'ngày vào công ty', 'tanggal masuk', 'eintrittsdatum'],
  퇴사일자: ['离职日期', 'ngày nghỉ việc', 'ngày thôi việc', 'tanggal keluar', 'austrittsdatum'],
  급여년월: ['工资月份', '工资期间', 'kỳ lương', 'tháng lương', 'periode gaji'],
  기본급: ['基本工资', 'lương cơ bản', 'gaji pokok', 'grundgehalt'],
  지급총액: ['应发工资', '应发合计', 'tổng lương', 'tổng thu nhập', 'gaji kotor', 'bruttolohn', 'gross salary', 'gross pay'],
  연장수당: ['加班费', '加班工资', 'tiền tăng ca', 'lương tăng ca', 'uang lembur'],
  연장시간: ['加班小时', '加班时数', 'số giờ tăng ca', 'giờ tăng ca', 'jam lembur', 'überstunden'],
};

/** 견줄 때 쓰는 모양. 전각 괄호와 그 안의 단위, 빈칸과 구두점은 보지 않는다 */
const shape = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, '').replace(/[^\p{L}\p{M}\p{N}]/gu, '').normalize('NFC');
/** 부호를 뺀 모양. 베트남어는 'So tien'처럼 부호 없이 적기도 한다 */
const bare = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replaceAll('đ', 'd').normalize('NFC');

const EXACT = new Map<string, string>();
const PLAIN = new Map<string, string>();
for (const [ko, list] of Object.entries(HEADS)) for (const w of list) {
  const s = shape(w);
  if (!EXACT.has(s)) EXACT.set(s, ko);
  // 'nợ'(차변)와 'có'(대변)의 부호를 빼면 No와 Co가 된다. 짧은 말은 부호까지 같을 때만 알아본다
  if (bare(s).length > 3 && !PLAIN.has(bare(s))) PLAIN.set(bare(s), ko);
}
const say = (s: string): string | undefined => { const k = shape(s); return k ? EXACT.get(k) ?? PLAIN.get(bare(k)) : undefined; };

/** 다른 나라 말로 적힌 열 이름을 우리말로. 우리말이 이미 있거나 모르는 이름이면 undefined. 'Ngày thanh toán / Payment date'처럼 두 말을 함께 적기도 한다 */
export function inKorean(name: string): string | undefined {
  if (/[가-힣]/.test(name)) return undefined;
  const whole = say(name);
  if (whole) return whole;
  const parts = /[\/\n|]/.test(name) ? name.split(/[\/\n|]/) : /\p{Script=Han}/u.test(name) && /[a-z]/i.test(name) ? [name.replace(/[^\p{Script=Han}]/gu, ''), name.replace(/\p{Script=Han}/gu, ' ')] : [];
  for (const p of parts) { const hit = say(p); if (hit) return hit; }
  return undefined;
}
