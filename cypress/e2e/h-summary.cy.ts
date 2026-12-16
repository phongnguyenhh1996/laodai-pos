// H. Tổng kết ngày (mục 10.4), bước 8.

const tid = (id: string) => `[data-testid=${id}]`;

describe('H. Tổng kết ngày', () => {
  beforeEach(() => {
    cy.resetAll();
    cy.task('summary:prepare');
  });

  it('H38: tới giờ tổng kết (gọi thẳng hàm cron) ⇒ Telegram nhận đủ doanh thu theo quầy, hình thức thanh toán, số đơn xóa và chênh lệch của từng ca', () => {
    // Tablet B (giả lập phía server): Mai ghi nợ 20.000 cho Dũng (giáo viên), đóng ca (hộp: dùng 0 / theo đơn 1)
    cy.task('scenario:debts', [{ customer: 'dungGv', product: 'xoiPate' }]);

    // Tablet A: Lan bán xôi (TM 25.000), cơm gà (CK 35.000), xóa 1 đơn đã ra món, đóng ca đếm thiếu 10.000
    cy.activateTablet('A');
    cy.openShift('Lan');
    cy.newOrder();
    cy.addSet('xoiGa');
    cy.payExact();
    cy.newOrder();
    cy.setTabletMenu('A', 'com', 'dinein'); // chủ đổi quầy A sang menu Cơm gà, tại chỗ
    cy.addSet('comGa');
    cy.openPay('transfer');
    cy.get(tid('pay-transfer-confirm')).click();
    cy.get(tid('pay-transfer-confirm')).should('not.exist');
    cy.newOrder();
    cy.setTabletMenu('A', 'xoi', 'takeaway');
    cy.addSet('xoiXeo');
    cy.createOrder();
    cy.get(tid('order-serve')).should('be.enabled').click();
    cy.newOrder(); // ra món xong giỏ mới về đơn mới; bấm thẻ khi đang ghi thì app bỏ qua
    cy.get('[data-testid^=queue-card-]').click();
    cy.get(tid('order-delete')).click();
    cy.get(tid('delete-reason-mistake')).click();
    cy.newOrder();
    cy.get(tid('open-close-shift')).click();
    cy.get(tid('close-boxes')).type('199'); // dùng 1 = theo đơn 1 (cơm tại chỗ dùng dĩa)
    cy.get(tid('close-plates')).type('59');
    cy.get(tid('close-cash')).type('515'); // kỳ vọng 525.000
    cy.get(tid('close-review')).click();
    cy.get(tid('close-confirm')).click();
    cy.waitLive();

    // Chưa tới giờ: không gửi. Tới giờ: gửi đúng một lần.
    cy.task('cron:tick', '23:58').should('eq', null);
    cy.task('cron:tick', '23:59').should('be.a', 'string');
    cy.task('cron:tick', '23:59').should('eq', null);

    cy.telegramWaitFor('📊 Tổng kết ngày').then((m) => {
      const t = m.text;
      expect(t).to.contain('Doanh thu: 80.000 (TM 25.000 · CK 35.000 · Nợ 20.000)');
      // Seed có 3 quầy ⇒ có dòng theo quầy (ADR 0009); quầy không bán thì không có dòng.
      expect(t).to.contain('• Tablet A: 60.000\n• Tablet B: 20.000');
      expect(t).not.to.contain('Tablet C:');
      expect(t).to.contain('Xóa: 1 đơn (1 đã ra món)');
      expect(t).to.contain('• Mai – Tablet B: TM 0 · Hộp −1 · Dĩa 0');
      expect(t).to.contain('• Lan – Tablet A: TM −10.000 · Hộp 0 · Dĩa 0');
      expect(t).to.match(/🔗 \S+\/owner\/reports\?date=\d{4}-\d\d-\d\d/);
      cy.telegramMessages().then((ms) => expect(ms.filter((x) => x.text.includes('📊 Tổng kết ngày'))).to.have.length(1));
    });
  });
});

export {};
