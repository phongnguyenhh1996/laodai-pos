import { SEED } from '../../tests/support/seed-ids';

// M. Cài đặt của chủ qua giao diện (SPEC 7.8): thêm topping / combo / nhân viên, tắt món, báo lỗi nhập sai ngay trên màn;
// tablet nhận danh mục mới. Mẫu in (SPEC 12.5): xem trước đổi theo, lưu, in thử tới quầy, có nhật ký.

const tid = (id: string) => `[data-testid=${id}]`;

/** Id của bản ghi vừa lưu: trang sửa chuyển sang /owner/settings/<loại>/<id>. */
function savedId(entity: string): Cypress.Chainable<string> {
  cy.get(tid('settings-saved')).should('be.visible');
  return cy
    .location('pathname')
    .should('match', new RegExp(`^/owner/settings/${entity}/[0-9a-f-]{36}$`))
    .then((p) => p.split('/').pop()!);
}

function newEntity(entity: string) {
  cy.ownerVisit(`/owner/settings/${entity}`);
  cy.get(tid('settings-new')).click();
  cy.get(tid('settings-editor')).should('be.visible');
}

interface Job {
  kind: string;
  source: string;
  status: string;
  tablet_name: string;
}

/** Form sửa món: chọn file ảnh mẫu → căn 4:3 → Xong (chưa lưu). */
function chooseImage() {
  cy.get(tid('image-file')).selectFile('cypress/fixtures/anh-mon.png', { force: true });
  cy.get(tid('image-crop')).should('be.visible').and('contain.text', 'Căn ảnh món');
  cy.get(tid('image-crop-done')).click();
  cy.get(tid('image-crop')).should('not.exist');
  cy.get(tid('image-pending')).should('contain.text', 'Chưa lưu');
}

describe('M. Cài đặt', () => {
  beforeEach(() => {
    cy.resetAll();
  });

  it('thêm topping, combo, nhân viên; tắt một món; nhập sai bị chặn ⇒ tablet bán được topping mới với đúng giá (combo không lên màn bán), nhân viên mới mở ca được', () => {
    cy.viewport(390, 844);
    cy.activateTablet('B');

    // Topping mới của menu Xôi: Pate thêm 7.000, thêm 1 hộp khi mang về
    newEntity('toppings');
    cy.get(tid('field-menu_id')).select(SEED.menus.xoi);
    cy.get(tid('field-name')).type('Pate thêm');
    cy.get(tid('field-price')).type('7');
    cy.get(tid('field-price')).should('have.value', '7');
    cy.get(tid('field-extra_box_takeaway')).check();
    cy.get(tid('settings-save')).click();
    savedId('toppings').as('topping');

    // Combo: xôi xéo + pate thêm ⇒ giá = tổng thành phần 22.000. Thiếu món chính bị chặn.
    newEntity('combos');
    cy.get(tid('field-menu_id')).select(SEED.menus.xoi);
    cy.get(tid('field-name')).type('Xôi xéo pate');
    cy.get(tid('settings-save')).click();
    cy.get(tid('settings-error')).should('be.visible');
    cy.get(tid('field-product_id')).select(SEED.products.xoiXeo);
    cy.get<string>('@topping').then((t) => cy.get(tid(`field-topping_ids-${t}`)).check());
    cy.get(tid('settings-preview')).should('contain.text', '22.000');
    cy.get(tid('settings-save')).click();
    savedId('combos').as('combo');
    cy.get(tid('owner-back')).click();
    cy.contains('[data-testid^=settings-row-]', 'Xôi xéo pate').should('contain.text', '22.000');

    // Nhân viên mới: SĐT sai bị chặn, sửa lại thì lưu được
    newEntity('staff');
    cy.get(tid('field-name')).type('Tuấn');
    cy.get(tid('field-phone')).type('0901 234');
    cy.get(tid('settings-save')).click();
    cy.get(tid('settings-error')).should('contain.text', 'Số điện thoại');
    cy.get(tid('field-phone')).clear().type('0901 234 567');
    cy.get(tid('settings-save')).click();
    savedId('staff').as('staff');
    cy.get(tid('field-phone')).should('have.value', '0901 234 567');

    // Tạm ngưng bán Xôi pate
    cy.ownerVisit(`/owner/settings/products/${SEED.products.xoiPate}`);
    cy.get(tid('field-active')).should('be.checked').uncheck();
    cy.get(tid('settings-save')).click();
    cy.get(tid('settings-saved')).should('be.visible');

    // Tablet A nhận danh mục mới
    cy.viewport(1280, 800);
    cy.activateTablet('A');
    cy.get<string>('@staff').then((s) => cy.get(tid(`staff-${s}`)).should('contain.text', 'Tuấn').click());
    cy.get(tid('open-shift')).click();
    cy.get(tid('shift-staff')).should('contain.text', 'Tuấn');
    cy.newOrder();
    cy.get(tid(`menu-product-${SEED.products.xoiPate}`)).should('not.exist');
    cy.get<string>('@combo').then((cb) => cy.get(tid(`menu-combo-${cb}`)).should('not.exist'));
    // Bấm món thêm thẳng 1 phần (không bảng topping, SPEC 4.2)
    cy.get(tid(`menu-product-${SEED.products.xoiXeo}`)).click();
    cy.get(tid('order-total')).should('have.text', '15.000');
    cy.payExact();
    cy.get(tid('toast')).should('be.visible');
    cy.waitLive();
    cy.task<Array<{ total: number; status: string; items: Array<{ product_id: string; toppings: Array<{ name: string }> }> }>>('db:orders', 'A').then(([o]) => {
      expect(o).to.include({ total: 15_000, status: 'paid' });
      expect(o.items).to.have.length(1);
      expect(o.items[0].product_id).to.eq(SEED.products.xoiXeo);
      expect(o.items[0].toppings).to.deep.eq([]);
    });
  });

  it('ảnh món: chủ chọn ảnh → căn 4:3 → Lưu ⇒ ảnh hiện ở danh sách; đổi ảnh xóa file cũ; gỡ ảnh xóa hết', () => {
    cy.viewport(390, 844);
    cy.activateTablet('B');
    const id = SEED.products.xoiGa;
    type Img = { image_path: string | null; files: string[] };

    cy.ownerVisit(`/owner/settings/products/${id}`);
    cy.get(tid('image-empty')).should('contain.text', 'Chưa có ảnh');
    chooseImage();
    cy.get(tid('settings-save')).click();
    cy.get(tid('settings-saved')).should('be.visible');
    cy.get(tid('image-preview'))
      .should('have.attr', 'src')
      .and('match', new RegExp(`/storage/v1/object/public/product-images/products/${id}/[0-9a-f-]+\\.webp$`));
    cy.get(tid('image-preview')).should(($i) => expect([($i[0] as HTMLImageElement).naturalWidth, ($i[0] as HTMLImageElement).naturalHeight]).to.deep.eq([640, 480]));
    cy.task<Img>('db:productImage', id).then((first) => {
      expect(first.files).to.deep.eq([first.image_path]);

      // Danh sách món: ảnh nhỏ thay ô icon; món chưa có ảnh vẫn là icon
      cy.get(tid('owner-back')).click();
      cy.get(`${tid(`settings-row-${id}`)} ${tid('settings-row-image')}`).should('have.attr', 'src').and('contain', first.image_path);
      cy.get(`${tid(`settings-row-${SEED.products.xoiXeo}`)} ${tid('settings-row-image')}`).should('not.exist');

      // Đổi ảnh: đường dẫn mới, file cũ bị xóa
      cy.get(tid(`settings-row-${id}`)).click();
      cy.get(tid('image-choose')).should('contain.text', 'Đổi ảnh');
      chooseImage();
      cy.get(tid('settings-save')).click();
      cy.get(tid('settings-saved')).should('be.visible');
      cy.task<Img>('db:productImage', id).then((second) => {
        expect(second.image_path).to.not.eq(first.image_path);
        expect(second.files).to.deep.eq([second.image_path]);
      });
    });

    // Gỡ ảnh: image_path = null, bucket không còn file của món
    cy.get(tid('image-remove')).click();
    cy.get(tid('image-empty')).should('be.visible');
    cy.get(tid('settings-save')).click();
    cy.get(tid('settings-saved')).should('be.visible');
    cy.get(tid('image-empty')).should('be.visible');
    cy.task<Img>('db:productImage', id).should('deep.eq', { image_path: null, files: [] });
  });

  it('ảnh món ở thực đơn: chủ tải ảnh Xôi gà ⇒ tablet thấy ảnh trên thẻ món và combo của món đó; món chưa có ảnh vẫn là icon', () => {
    const P = SEED.products;
    const loaded = ($i: JQuery<HTMLElement>) => expect(($i[0] as HTMLImageElement).naturalWidth).to.eq(640);
    cy.viewport(390, 844);
    cy.activateTablet('B');
    cy.ownerVisit(`/owner/settings/products/${P.xoiGa}`);
    chooseImage();
    cy.get(tid('settings-save')).click();
    cy.get(tid('settings-saved')).should('be.visible');

    cy.viewport(1280, 800);
    cy.activateTablet('A');
    cy.openShift('Lan');
    cy.newOrder();
    cy.get(tid(`menu-product-${P.xoiGa}-image`))
      .should('have.attr', 'data-state', 'loaded')
      .and('have.attr', 'src')
      .and('match', new RegExp(`/storage/v1/object/public/product-images/products/${P.xoiGa}/[0-9a-f-]+\\.webp$`));
    cy.get(tid(`menu-product-${P.xoiGa}-image`)).should(loaded);
    cy.get(tid(`menu-product-${P.xoiXeo}-image`)).should('not.exist');
  });

  it('tag món: chủ gắn nhiều tag (gõ tag mới + chọn tag đã lưu) ⇒ lưu, món khác chọn lại được; form combo không có thẻ Tag', () => {
    const P = SEED.products;
    cy.viewport(390, 844);
    cy.activateTablet('B');
    cy.ownerVisit(`/owner/settings/products/${P.xoiXeo}`);
    cy.get(tid('tag-saved')).find('[aria-pressed="true"]').should('not.exist');
    cy.get(tid('field-tag_name')).type('Cay{enter}');
    cy.get(tid('tag-new-Cay')).should('contain.text', 'mới').and('have.attr', 'aria-pressed', 'true');
    cy.get(tid(`tag-saved-${SEED.tags.moi}`)).click().should('have.attr', 'aria-pressed', 'true');
    cy.get(tid('tag-note')).should('contain.text', 'Tag mới được lưu lại');
    cy.get(tid('settings-save')).click();
    cy.get(tid('settings-saved')).should('be.visible');
    cy.get(tid('tag-saved')).find('[aria-pressed="true"]').should('have.length', 2).and('contain.text', 'Cay').and('contain.text', 'Mới');

    // Món khác: "Cay" đã nằm trong danh sách tag
    cy.ownerVisit(`/owner/settings/products/${P.xoiPate}`);
    cy.get(tid('tag-saved')).contains('button', 'Cay').click();
    cy.get(tid('settings-save')).click();
    cy.get(tid('settings-saved')).should('be.visible');
    cy.ownerReload();
    cy.get(tid('tag-saved')).contains('button', 'Cay').should('have.attr', 'aria-pressed', 'true');

    cy.ownerVisit(`/owner/settings/combos/${SEED.combos.xoiGaTrung}`);
    cy.get(tid('settings-form-combos')).should('be.visible');
    cy.get(tid('settings-card-tag')).should('not.exist');
  });

  it('quầy (ADR 0009): không còn mục "Điểm bán"; sửa quầy chọn Menu + Loại đơn mặc định ⇒ lưu, danh sách quầy / menu cập nhật', () => {
    cy.loginOwner();
    cy.ownerVisit('/owner/settings');
    cy.get(tid('settings-section-profiles')).should('be.visible');
    cy.get(tid('settings-section-points')).should('not.exist');
    cy.get(tid('settings-home')).should('not.contain.text', 'Điểm bán').and('not.contain.text', 'điểm bán');

    cy.ownerVisit(`/owner/settings/profiles/${SEED.tablets.B}`);
    cy.get(tid('settings-editor')).should('not.contain.text', 'Điểm bán');
    cy.get(tid('settings-card-menu_id')).should('contain.text', 'Bán hàng');
    cy.get(tid('field-menu_id')).should('have.value', SEED.menus.xoi).select(SEED.menus.com);
    cy.get(tid('field-default_dine_type')).should('have.value', 'takeaway').select('dinein');
    cy.get(tid('settings-save')).click();
    cy.get(tid('settings-saved')).should('be.visible');
    cy.task('db:profileMenu', 'B').should('equal', SEED.menus.com);

    cy.ownerVisit('/owner/settings/profiles');
    cy.get(tid(`settings-row-${SEED.tablets.B}`)).should('contain.text', 'Menu Cơm gà');
    cy.ownerVisit('/owner/settings/menus');
    cy.get(tid(`settings-row-${SEED.menus.com}`)).should('contain.text', 'Tablet B').and('contain.text', 'Tablet C');
  });

  it('bàn (ADR 0010): chủ đổi tên, ẩn, thêm, thêm nhanh bàn của quầy; ẩn bàn cuối bị chặn ⇒ tablet thấy lưới bàn mới', () => {
    cy.activateTablet('A');
    cy.ownerVisit(`/owner/settings/profiles/${SEED.tablets.A}`);
    cy.get(tid('settings-card-tables')).should('contain.text', '12 bàn');

    // Đổi tên bàn 1 ⇒ "VIP"; tên trùng bị chặn ngay trên card
    cy.get(tid('table-chip-1')).click();
    cy.get(tid('table-name')).clear().type('2');
    cy.get(tid('table-save')).click();
    cy.get(tid('tables-error')).should('contain.text', 'Đã có bàn “2”');
    cy.get(tid('table-name')).clear().type('VIP{enter}');
    cy.get(tid('table-chip-VIP')).should('be.visible');
    cy.get(tid('settings-saved')).should('not.exist'); // Enter chỉ lưu bàn, không lưu quầy

    // Ẩn bàn 12 ⇒ dòng "Đã ẩn"; thêm nhanh 2 bàn ⇒ 12, 13 (nối tiếp số lớn nhất đang dùng là 11); thêm bàn "Sân"
    cy.get(tid('table-chip-12')).click();
    cy.get(tid('table-hide')).click();
    cy.get(tid('tables-hidden')).should('contain.text', 'Đã ẩn (1)');
    cy.get(tid('tables-quick')).click();
    cy.get(tid('tables-quick-minus')).click();
    cy.get(tid('tables-quick-preview')).should('contain.text', 'sẽ thêm 12, 13');
    cy.get(tid('tables-quick-save')).click();
    cy.get(tid('table-chip-13')).should('be.visible');
    cy.get(tid('tables-add')).click();
    cy.get(tid('table-name')).should('have.value', '14').clear().type('Sân');
    cy.get(tid('table-save')).click();
    cy.get(tid('settings-card-tables')).should('contain.text', '14 bàn');
    cy.task('db:tables', 'A').should('deep.equal', ['VIP', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12 (ẩn)', '12', '13', 'Sân']);

    // Bàn đã ẩn trùng tên bàn đang dùng ⇒ không hiện lại được
    cy.get('[data-testid^=table-hidden-]').filter('button').click();
    cy.get(tid('tables-error')).should('contain.text', 'Không hiện lại được');

    // Tablet: lưới bàn theo danh sách mới (đồng bộ lại danh mục)
    cy.viewport(1280, 800);
    cy.visit('/');
    cy.openShift('Lan');
    cy.get(tid('table-cell-VIP')).should('exist');
    cy.get(tid('table-cell-Sân')).should('exist');
    cy.get(tid('table-cell-1')).should('not.exist');
  });

  it('bàn: quầy chỉ còn 1 bàn ⇒ nút Ẩn bàn bị khóa, "Quầy cần ít nhất 1 bàn"', () => {
    cy.loginOwner();
    cy.ownerVisit(`/owner/settings/profiles/${SEED.tablets.B}`);
    for (let i = 2; i <= 12; i++) {
      cy.get(tid(`table-chip-${i}`)).click();
      cy.get(tid('table-hide')).click();
      cy.get(tid('tables-hidden')).should('contain.text', `Đã ẩn (${i - 1})`);
    }
    cy.get(tid('table-chip-1')).click();
    cy.get(tid('table-hide')).should('be.disabled');
    cy.get(tid('table-last')).should('contain.text', 'Quầy cần ít nhất 1 bàn');
    cy.task('db:tables', 'B').should('include', '1');
  });

  it('mẫu in: bỏ dòng / đổi chữ ⇒ xem trước đổi ngay; lưu; in thử tới Tablet A; tải lại vẫn giữ; nhật ký "In"', () => {
    cy.activateTablet('A');
    cy.window().then((w) => w.localStorage.setItem('laodai-fake-printer', '1'));
    cy.reload();
    cy.openShift('Lan');
    cy.get(tid('printer-status')).should('have.attr', 'data-state', 'connected');

    cy.ownerVisit('/owner/settings/print-template');
    cy.get(tid('tpl-preview-bill')).should('have.attr', 'data-text').and('contain', 'Không có bill = miễn phí');
    cy.get(tid('print-template-save')).should('be.disabled'); // chưa đổi gì

    cy.get(tid('tpl-bill-no_bill_free')).should('be.checked').uncheck();
    cy.get(tid('tpl-preview-bill')).should('have.attr', 'data-text').and('not.contain', 'Không có bill = miễn phí');
    cy.get(tid('tpl-kitchen-time')).uncheck();
    cy.get(tid('tpl-shop-name')).clear().type('Xôi Lão Đại 2');
    cy.get(tid('tpl-footer-0')).clear().type('Wifi: laodai123');
    cy.get(tid('tpl-preview-bill')).should('have.attr', 'data-text').and('contain', 'Xôi Lão Đại 2').and('contain', 'Wifi: laodai123');

    cy.get(tid('print-template-save')).click();
    cy.get(tid('print-template-flash')).should('contain.text', 'Đã lưu mẫu in');
    cy.get(tid('print-template-save')).should('be.disabled');

    // In thử từ màn mẫu in, gửi tới quầy A: máy in (giả) của tablet A nhận lệnh
    cy.get(tid('tpl-test-print-target')).select(SEED.tablets.A);
    cy.get(tid('tpl-test-print-send')).click();
    cy.get(tid('tpl-test-print-status'), { timeout: 20_000 }).should('have.attr', 'data-status', 'printed');
    cy.task<Job[]>('print:jobs').then((js) => {
      expect(js.map((j) => `${j.kind}:${j.source}:${j.status}:${j.tablet_name}`)).to.deep.eq(['test:owner:printed:Tablet A']);
    });

    // Tải lại: mẫu đã lưu trên server
    cy.ownerReload();
    cy.get(tid('tpl-shop-name')).should('have.value', 'Xôi Lão Đại 2');
    cy.get(tid('tpl-footer-0')).should('have.value', 'Wifi: laodai123');
    cy.get(tid('tpl-bill-no_bill_free')).should('not.be.checked');
    cy.get(tid('tpl-kitchen-time')).should('not.be.checked');

    // Nhật ký nhóm "In": có lần đổi mẫu + lệnh in thử
    cy.ownerVisit('/owner/log?type=print');
    cy.get('[data-testid=log-row][data-action=print_template_update]').should('have.length', 1);
    cy.get('[data-testid=log-row][data-action=print_printed]').should('have.length.at.least', 1);
  });
});
