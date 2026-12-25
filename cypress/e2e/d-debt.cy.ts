import { SEED } from '../../tests/support/seed-ids';

// D. Ghi nợ & thu nợ (mục 10.4), bước 6. Thu nợ theo đơn, lọc ngày, bill nợ (plan so-no-loc-ngay-bill-no).

const tid = (id: string) => `[data-testid=${id}]`;
const GV = SEED.customers.dungGv;
const PB = SEED.customers.dungPhuongB;

interface DbOrder {
  id: string;
  status: string;
  payment_method: string | null;
  total: number;
}

/** Bán 1 Xôi gà (25.000) rồi mở tab Ghi nợ. */
function sellOnDebt() {
  cy.newOrder();
  cy.addSet('xoiGa');
  cy.openPay('debt');
}

describe('D. Ghi nợ & thu nợ', () => {
  beforeEach(() => {
    cy.resetAll();
  });

  it('D17: ghi nợ: gõ "dung" thì gợi ý "Dũng (giáo viên)"; chọn khách đó ⇒ Telegram nhận tin', () => {
    cy.activateTablet('A');
    cy.openShift('Lan');
    sellOnDebt();
    cy.get(tid('pay-debt-confirm')).should('be.disabled');
    cy.get(tid('debt-name')).type('dung');
    cy.get(tid(`customer-suggest-${GV}`)).should('contain.text', 'Dũng (giáo viên)');
    cy.get(tid(`customer-suggest-${PB}`)).should('contain.text', 'Dũng (phường B)');
    cy.get(tid(`customer-suggest-${GV}`)).click();
    cy.get(tid('customer-chosen-label')).should('have.text', 'Dũng (giáo viên)');
    cy.get(tid('pay-debt-confirm')).click();
    cy.get(tid('toast')).should('contain.text', 'Đã ghi nợ 25.000 – Dũng (giáo viên)');
    cy.get('[data-testid^=queue-card-]').should('not.exist');

    cy.waitLive();
    cy.telegramWaitFor('📒 Ghi nợ 25.000 – Dũng (giáo viên)').its('text').should('contain', 'Dư nợ: 25.000').and('contain', 'Lan');
    cy.task<DbOrder[]>('db:orders', 'A').its(0).should('include', { status: 'paid', payment_method: 'debt', total: 25_000 });
    cy.task('db:balance', GV).should('eq', 25_000);
    cy.task('db:customers').should('have.length', 2); // không tạo khách trùng
  });

  it('D18: ghi nợ cho tên mới kèm mô tả ⇒ hệ thống tự tạo khách mới; SĐT để trống vẫn lưu được', () => {
    cy.activateTablet('A');
    cy.openShift('Lan');
    sellOnDebt();
    cy.get(tid('debt-name')).type('Tú');
    cy.get(tid('customer-suggestions')).should('not.exist');
    cy.get(tid('debt-desc')).type('bán vé số');
    cy.get(tid('debt-phone')).should('have.value', '');
    cy.get(tid('pay-debt-confirm')).click();
    cy.get(tid('toast')).should('contain.text', 'Tú (bán vé số)');

    // Khách mới có ngay trong gợi ý ghi nợ của đơn sau, kèm dư nợ
    sellOnDebt();
    cy.get(tid('debt-name')).type('tu');
    cy.get('[data-testid^=customer-suggest-]').should('have.length', 1).and('contain.text', 'Tú (bán vé số)').and('contain.text', '25.000');

    cy.waitLive();
    cy.task<Array<{ id: string; name: string; description: string | null; phone: string | null; created_by_shift_id: string | null }>>('db:customers').then((cs) => {
      expect(cs).to.have.length(3);
      const tu = cs.find((c) => c.name === 'Tú')!;
      expect(tu).to.include({ description: 'bán vé số', phone: null });
      expect(tu.created_by_shift_id).to.be.a('string');
      cy.task('db:balance', tu.id).should('eq', 25_000);
    });
    cy.telegramWaitFor('Ghi nợ 25.000 – Tú (bán vé số)');
  });

  it('D19: chủ thu nợ tiền mặt cho đơn mới (đơn cũ chưa trả) ⇒ dư nợ giảm đúng, tiền mặt kỳ vọng của ca ghi nợ tăng đúng tiền đơn, báo cáo ca đổi Nợ → TM', () => {
    cy.task<string[]>('scenario:debts', [
      { customer: 'dungGv', product: 'xoiGa' }, // 25.000 (cũ)
      { customer: 'dungGv', product: 'xoiTc' }, // 30.000 (mới)
    ]).then(([oldId, newId]) => {
      cy.task<Array<{ id: string }>>('db:shifts', 'B').then(([shift]) => {
        cy.task<{ cash: { expected: number }; revenue: { cash: number; debt: number; total: number } }>('db:reconcile', shift.id).then((before) => {
          cy.loginOwner();
          cy.ownerNav('debts');
          cy.get(tid(`debt-row-${GV}`)).click();
          cy.get(tid('debt-balance')).should('have.text', '55.000');
          cy.get(tid('customer-status')).should('have.text', '2 đơn chưa trả · từ ' + new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit' }).format(new Date()));

          // Chưa tick ⇒ không lưu được; tick đơn mới, số tiền tự tính
          cy.get(tid('owner-debt-submit')).should('be.disabled').and('contain.text', 'Chọn đơn khách trả');
          cy.get(tid('owner-debt-amount')).should('have.text', '0');
          cy.get(tid(`owner-debt-pick-${newId}`)).check();
          cy.get(tid('owner-debt-amount')).should('have.text', '30.000');
          cy.get(tid('owner-debt-method-cash')).should('have.attr', 'aria-pressed', 'true');
          cy.get(tid('owner-debt-submit')).should('contain.text', 'Ghi thu 30.000 · 1 đơn').click();
          cy.get(tid('owner-debt-done')).should('contain.text', 'Đã thu 30.000 (tiền mặt)');
          cy.get(tid('debt-balance')).should('have.text', '25.000');

          // Lịch sử nợ: nhãn Chưa trả / Đã trả, lần thu "trả cho"; đơn đã trả không còn ô chọn chuyển nợ / ô thu
          cy.get(tid(`debt-order-status-${newId}`)).should('have.text', 'Đã trả');
          cy.get(tid(`debt-order-status-${oldId}`)).should('have.text', 'Chưa trả');
          cy.get(tid(`debt-pick-${newId}`)).should('not.exist');
          cy.get(tid(`owner-debt-pick-${newId}`)).should('not.exist');
          cy.get(tid('debt-payment-row')).should('have.length', 1).and('contain.text', 'trả cho').and('contain.text', 'Chủ');

          cy.task('db:balance', GV).should('eq', 25_000);
          cy.task<{ cash: { expected: number }; revenue: { cash: number; debt: number; total: number }; debt_paid_after_close: { cash: number } }>('db:reconcile', shift.id).then((after) => {
            expect(after.cash.expected).to.eq(before.cash.expected + 30_000);
            expect(after.revenue.cash).to.eq(before.revenue.cash + 30_000);
            expect(after.revenue.debt).to.eq(before.revenue.debt - 30_000);
            expect(after.revenue.total).to.eq(before.revenue.total);
            expect(after.debt_paid_after_close.cash).to.eq(30_000);
          });
          cy.telegramWaitFor('Thu nợ 30.000').its('text').should('contain', 'Trả cho');

          // Chi tiết ca của chủ: dòng "Thu nợ TM sau khi đóng ca"
          cy.ownerVisit(`/owner/shifts/${shift.id}`);
          cy.get(tid('rep-cash-debt-after-close')).should('have.text', '+30.000');
        });
      });
    });
  });

  it('chủ thu nợ: "Trả hết" bằng chuyển khoản ⇒ hết nợ, bill nợ mờ "Khách đã trả hết"; không cộng vào két', () => {
    cy.task<string[]>('scenario:debts', [
      { customer: 'dungGv', product: 'xoiGa' }, // 25.000
      { customer: 'dungGv', product: 'xoiTc' }, // 30.000
    ]).then(([o1, o2]) => {
      cy.task<Array<{ id: string }>>('db:shifts', 'B').then(([shift]) => {
        cy.task<{ cash: { expected: number } }>('db:reconcile', shift.id).its('cash.expected').as('expected');
        cy.loginOwner();
        cy.ownerNav('debts');
        cy.get(tid(`debt-row-${GV}`)).click();
        cy.get(tid('owner-debt-all')).click();
        cy.get(tid(`owner-debt-pick-${o1}`)).should('be.checked');
        cy.get(tid(`owner-debt-pick-${o2}`)).should('be.checked');
        cy.get(tid('owner-debt-amount')).should('have.text', '55.000');
        cy.get(tid('owner-debt-method-transfer')).click().should('have.attr', 'aria-pressed', 'true');
        cy.get(tid('owner-debt-submit')).should('contain.text', 'Ghi thu 55.000 · 2 đơn').click();
        cy.get(tid('debt-balance')).should('have.text', '0');
        cy.get(tid('owner-debt-form')).should('not.exist'); // hết đơn chưa trả ⇒ không còn thẻ thu
        cy.get(tid('customer-status')).should('have.text', 'Đã trả hết');
        cy.get(tid('debt-bill-open')).should('be.disabled').and('have.text', 'Khách đã trả hết');
        cy.get(tid('debt-payment-row')).should('contain.text', 'Chuyển khoản').and('contain.text', '55.000');
        cy.task('db:balance', GV).should('eq', 0);
        cy.get('@expected').then((expected) => cy.task('db:reconcile', shift.id).its('cash.expected').should('eq', expected));
      });
    });
  });

  it('D20: chủ chuyển khoản nợ từ "Dũng (phường B)" sang "Dũng (giáo viên)" ⇒ dư nợ của hai khách cập nhật đúng', () => {
    cy.task<string[]>('scenario:debts', [
      { customer: 'dungPhuongB', product: 'xoiGa' }, // 25.000
      { customer: 'dungPhuongB', product: 'xoiXeo' }, // 15.000
      { customer: 'dungPhuongB', product: 'xoiPate' }, // 20.000 (giữ lại)
      { customer: 'dungGv', product: 'xoiTc' }, // 30.000
    ]).then(([o1, o2, o3]) => {
      cy.loginOwner();
      cy.ownerNav('debts');
      cy.get(tid('debt-total')).should('have.text', '90.000');
      cy.get(tid(`debt-row-${PB}`)).should('contain.text', 'phường B').and('contain.text', '60.000');
      cy.get(tid(`debt-row-${GV}`)).should('contain.text', 'giáo viên').and('contain.text', '30.000');

      cy.get(tid(`debt-row-${PB}`)).click();
      cy.get(tid('debt-balance')).should('have.text', '60.000');
      cy.get(tid(`debt-pick-${o1}`)).check();
      cy.get(tid(`debt-pick-${o2}`)).check();
      cy.get(`${tid('transfer-select')} option[value="${PB}"]`).should('not.exist'); // không chuyển cho chính mình
      cy.get(tid('transfer-select')).select(GV);
      cy.get(tid('transfer-submit')).should('contain.text', 'Chuyển 40.000 sang Dũng (giáo viên)').click();
      cy.get(tid('transfer-done')).should('contain.text', 'Đã chuyển 40.000 sang Dũng (giáo viên)');
      cy.get(tid('debt-balance')).should('have.text', '20.000');
      cy.get(tid(`debt-order-${o1}`)).should('not.exist');
      cy.get(tid(`debt-order-${o3}`)).should('exist');

      cy.get(tid('owner-back')).click();
      cy.get(tid('debt-total')).should('have.text', '90.000'); // tổng nợ không đổi
      cy.get(tid(`debt-row-${GV}`)).should('contain.text', '70.000').click();
      cy.get(tid('debt-balance')).should('have.text', '70.000');
      cy.get(tid(`debt-order-${o1}`)).should('exist');
      cy.get(tid(`debt-order-${o2}`)).should('exist');
    });
    cy.task('db:balance', PB).should('eq', 20_000);
    cy.task('db:balance', GV).should('eq', 70_000);

    // Chủ thu hết nợ của khách nhận (gồm hai đơn vừa chuyển sang)
    cy.get(tid('owner-debt-all')).click();
    cy.get(tid('owner-debt-submit')).should('contain.text', '70.000').click();
    cy.get(tid('debt-balance')).should('have.text', '0');
    cy.get(tid('debt-payment-row')).should('have.length', 1).and('contain.text', 'Chủ');
    cy.task('db:balance', GV).should('eq', 0);
  });

  it('lọc Sổ nợ theo ngày ghi nợ: hôm nay / hôm qua / chọn ngày; thẻ tổng dư nợ của ngày; ngày không có đơn', () => {
    cy.task<string[]>('scenario:debts', [
      { customer: 'dungGv', product: 'xoiGa' }, // 25.000, hôm qua
      { customer: 'dungGv', product: 'xoiTc' }, // 30.000, hôm nay
      { customer: 'dungPhuongB', product: 'xoiXeo' }, // 15.000, hôm nay
    ]).then(([o1]) => {
      cy.task('db:backdate-paid', { orderId: o1, days: 1 });
      cy.loginOwner();
      cy.ownerNav('debts');
      cy.get(tid('debt-day-all')).should('have.attr', 'aria-pressed', 'true');
      cy.get(tid('debt-total')).should('have.text', '70.000');

      cy.get(tid('debt-day-today')).click();
      cy.get(tid('debt-day-card')).should('contain.text', 'Tổng dư nợ ngày');
      cy.get(tid('debt-total')).should('have.text', '45.000');
      cy.get(tid('debt-day-new')).should('have.text', '2 đơn · 45.000');
      cy.get(tid('debt-day-paid')).should('have.text', '0 đơn · 0');
      cy.get(tid(`debt-row-day-${GV}`)).should('have.text', '1 đơn · 30.000');
      cy.get(tid(`debt-row-${GV}`)).should('contain.text', '55.000'); // dư nợ hiện tại
      cy.get(tid(`debt-row-${PB}`)).should('exist');

      cy.get(tid('debt-day-yesterday')).click();
      cy.get(tid('debt-total')).should('have.text', '25.000');
      cy.get(tid(`debt-row-day-${GV}`)).should('have.text', '1 đơn · 25.000');
      cy.get(tid(`debt-row-${PB}`)).should('not.exist');

      // Chọn một ngày không có đơn
      cy.get(tid('debt-day-pick')).type('2026-01-02');
      cy.get(tid('debt-empty')).should('contain.text', 'Ngày 02/01 không có đơn ghi nợ.');
      cy.get(tid('debt-day-clear')).click();
      cy.get(tid('debt-total')).should('have.text', '70.000');

      // Trả đơn hôm qua ⇒ lọc hôm qua: tổng dư nợ của ngày = 0, "Đã trả 1 đơn"
      cy.get(tid(`debt-row-${GV}`)).click();
      cy.get(tid(`owner-debt-pick-${o1}`)).check();
      cy.get(tid('owner-debt-submit')).click();
      cy.get(tid('debt-balance')).should('have.text', '30.000');
      cy.get(tid('owner-back')).click();
      cy.get(tid('debt-day-yesterday')).click();
      cy.get(tid('debt-total')).should('have.text', '0');
      cy.get(tid('debt-day-paid')).should('have.text', '1 đơn · 25.000');
    });
  });

  it('bill nợ: chỉ đơn chưa trả, dư nợ đúng, tin từ mẫu trong Cài đặt', () => {
    cy.task<string[]>('scenario:debts', [
      { customer: 'dungGv', product: 'xoiGa' }, // 25.000 (sẽ trả)
      { customer: 'dungGv', product: 'xoiTc' }, // 30.000
      { customer: 'dungGv', product: 'xoiXeo' }, // 15.000
    ]).then(([o1]) => {
      cy.task<Array<{ id: string; code: string }>>('db:orders', 'B').then((orders) => {
        const code = (id: string) => orders.find((o) => o.id === id)!.code;
        cy.loginOwner();
        // Mẫu tin bill nợ: chèn ô tự điền, lưu
        cy.ownerNav('settings');
        cy.get(tid('settings-section-debt-message')).click();
        cy.get(tid('debt-message-text')).clear();
        cy.get(tid('debt-message-save')).should('be.disabled');
        cy.get(tid('debt-message-error')).should('be.visible');
        cy.get(tid('debt-message-text')).type('Gửi ');
        cy.get(tid('debt-message-insert-khach')).click();
        cy.get(tid('debt-message-text')).type(': còn nợ ');
        cy.get(tid('debt-message-insert-du_no')).click();
        cy.get(tid('debt-message-text')).should('have.value', 'Gửi {khach}: còn nợ {du_no}');
        cy.get(tid('debt-message-preview')).should('have.text', 'Gửi Anh Tuấn: còn nợ 90.000');
        cy.get(tid('debt-message-save')).click();
        cy.get(tid('debt-message-saved')).should('be.visible');

        cy.get(tid('owner-back')).click();
        cy.ownerNav('debts');
        cy.get(tid(`debt-row-${GV}`)).click();
        cy.get(tid(`owner-debt-pick-${o1}`)).check();
        cy.get(tid('owner-debt-submit')).click();
        cy.get(tid('debt-balance')).should('have.text', '45.000');
        cy.get(tid('debt-bill-open')).should('have.text', 'Gửi bill nợ').click();
        cy.get(tid('debt-bill')).should('contain.text', '2 đơn chưa trả · dư nợ 45.000');
        cy.get(tid('debt-bill-image'))
          .should('have.attr', 'data-text')
          .and('contain', 'DƯ NỢ (2 đơn)')
          .and('contain', '45.000')
          .and('not.contain', `#${code(o1)}`);
        cy.get(tid('debt-bill-message')).should('have.text', 'Gửi Dũng: còn nợ 45.000');
        cy.get(tid('debt-bill-download')).should('be.enabled');
      });
    });
  });

  it('chủ sửa đơn nợ đã trả: khóa hình thức / khách, đổi tổng bị chặn', () => {
    cy.task<string[]>('scenario:debts', [{ customer: 'dungGv', product: 'xoiGa' }]).then(([o1]) => {
      cy.loginOwner();
      cy.ownerNav('debts');
      cy.get(tid(`debt-row-${GV}`)).click();
      cy.get(tid('owner-debt-all')).click();
      cy.get(tid('owner-debt-submit')).click();
      cy.get(tid('debt-balance')).should('have.text', '0');
      cy.ownerVisit(`/owner/orders/${o1}/edit`);
      cy.get(tid('edit-paid-debt')).should('contain.text', 'Đã trả · Tiền mặt');
      cy.get('[data-testid^=edit-method-]').should('not.exist');
      cy.get('[data-testid^=edit-line-][data-testid$=-plus]').first().click();
      cy.get(tid('edit-paid-debt-blocked')).should('contain.text', 'không đổi được tổng tiền: đang 25.000 →');
      cy.get(tid('edit-save')).should('be.disabled');
    });
  });

  it('Sổ nợ quản lý khách: lọc, sửa SĐT, ẩn / hiện lại, còn nợ không ẩn được, mở đơn từ "Đơn đã mua"; tablet thấy số mới và không gợi ý khách ẩn', () => {
    cy.task<string[]>('scenario:debts', [{ customer: 'dungPhuongB', product: 'xoiGa' }]).then(([o1]) => {
      cy.loginOwner();
      cy.ownerNav('debts');
      cy.get(tid('debt-filter-all')).should('have.attr', 'aria-pressed', 'true');
      cy.get(tid(`debt-row-${GV}`)).should('contain.text', 'giáo viên').and('not.contain.text', 'Đã trả hết'); // chưa từng nợ
      cy.get(tid('debt-filter-owing')).click();
      cy.get(tid(`debt-row-${GV}`)).should('not.exist');
      cy.get(tid(`debt-row-${PB}`)).should('contain.text', '25.000');
      cy.get(tid('debt-filter-hidden')).click();
      cy.get(tid('debt-empty')).should('have.text', 'Chưa ẩn khách nào.');

      // Khách còn nợ: không ẩn được, có lý do. Sửa SĐT ⇒ trang khách hiện số mới.
      cy.get(tid('debt-filter-all')).click();
      cy.get(tid(`debt-row-${PB}`)).click();
      cy.get(tid('customer-hide-open')).click();
      cy.get(tid('customer-hide-blocked')).should('contain.text', '25.000');
      cy.get(tid('customer-hide-ok')).click();
      cy.get(tid('customer-hide-blocked')).should('not.exist');
      cy.get(tid('customer-edit-open')).click();
      cy.get(tid('customer-edit-name')).clear();
      cy.get(tid('customer-edit-save')).click();
      cy.get(tid('customer-edit-name-error')).should('have.text', 'Nhập tên khách.');
      cy.get(tid('customer-edit-name')).type('Dũng');
      cy.get(tid('customer-edit-phone')).clear().type('0912 345 678');
      cy.get(tid('customer-edit-save')).click();
      cy.get(tid('customer-edit')).should('not.exist');
      cy.get(tid('customer-phone')).should('contain.text', '0912 345 678');
      cy.task<Array<{ id: string; phone: string | null }>>('db:customers').then((cs) => expect(cs.find((c) => c.id === PB)!.phone).to.eq('0912 345 678'));

      // Đơn đã mua: thống kê + mở đơn, quay lại đúng trang khách
      cy.get(tid('bought-count')).should('have.text', '1');
      cy.get(tid('bought-total')).should('have.text', '25.000');
      cy.get(tid(`bought-${o1}`)).should('contain.text', 'Nợ').click();
      cy.get(tid('order-detail')).should('be.visible');
      cy.get(tid('owner-back')).click();
      cy.get(tid('debt-customer')).should('be.visible');
      cy.get(tid('customer-phone')).should('contain.text', '0912 345 678');

      // Ẩn khách không nợ ⇒ sang bộ lọc "Đã ẩn"; hiện lại; ẩn lần nữa
      cy.get(tid('owner-back')).click();
      cy.get(tid(`debt-row-${GV}`)).click();
      cy.get(tid('customer-status')).should('have.text', 'Chưa từng nợ');
      cy.get(tid('customer-hide-open')).click();
      cy.get(tid('customer-hide-confirm')).click();
      cy.get(tid('customer-hidden-note')).should('be.visible');
      cy.get(tid('customer-unhide')).click();
      cy.get(tid('customer-hidden-note')).should('not.exist');
      cy.get(tid('customer-hide-open')).click();
      cy.get(tid('customer-hide-confirm')).click();
      cy.get(tid('customer-unhide')).should('be.visible');
      cy.get(tid('owner-back')).click();
      cy.get(tid(`debt-row-${PB}`)).should('exist');
      cy.get(tid(`debt-row-${GV}`)).should('not.exist');
      cy.get(tid('debt-filter-hidden')).click();
      cy.get(tid(`debt-row-${GV}`)).should('exist');
    });

    // Tablet: chọn khách cho đơn ship ⇒ khách ẩn không được gợi ý, khách vừa sửa hiện số mới
    cy.viewport(1280, 800);
    cy.activateTablet('A');
    cy.openShift('Lan');
    cy.newOrder();
    cy.addSet('xoiGa');
    cy.get(tid('order-dine-delivery')).click();
    cy.get(tid('ship-customer-search')).type('dung');
    cy.get(tid(`customer-suggest-${PB}`)).should('contain.text', '0912 345 678');
    cy.get(tid(`customer-suggest-${GV}`)).should('not.exist');
  });
});
