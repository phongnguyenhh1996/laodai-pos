/// <reference types="cypress" />
import { SEED } from '../../tests/support/seed-ids';

// Lệnh tùy biến theo mục 10.4.

type TabletKey = keyof typeof SEED.tablets;
type StaffKey = keyof typeof SEED.staff;

/**
 * Món + topping hay bán trong kịch bản (trước đây là combo seed; màn bán không còn combo, docs/plans/menu-dang-dong.md).
 * Giá: xoiGaTrung 31.000, xoiXeoChaRuoc 28.000, comGaCanh 40.000 (Cơm gà chỉ bán được khi quầy chỉ có điểm Cơm gà).
 */
export const SET_ITEMS = {
  xoiGaTrung: { product: 'xoiGa', toppings: ['trung'] },
  xoiXeoChaRuoc: { product: 'xoiXeo', toppings: ['cha', 'ruoc'] },
  comGaCanh: { product: 'comGa', toppings: ['canh'] },
} as const satisfies Record<string, { product: keyof typeof SEED.products; toppings: ReadonlyArray<keyof typeof SEED.toppings> }>;
export type SetItemKey = keyof typeof SET_ITEMS;

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Cypress {
    interface Chainable {
      resetAll(): Chainable<null>;
      telegramMessages(): Chainable<Array<{ chat_id: string; text: string; at: string }>>;
      /** Chờ tin Telegram chứa `text` (tối đa 15 giây). */
      telegramWaitFor(text: string): Chainable<{ chat_id: string; text: string; at: string }>;
      /** Mở trang như trên một máy mới tinh: không dữ liệu kích hoạt, không phiên đăng nhập. */
      visitFresh(path: string): Chainable<Cypress.AUTWindow>;
      /** Kích hoạt máy hiện tại thành tablet A/B qua giao diện (chủ đăng nhập → chọn quầy). */
      activateTablet(tablet: TabletKey): Chainable<null>;
      /**
       * Chủ dùng điện thoại: cùng luồng như mọi máy (viewport 390×844, máy mới) ⇒ đăng nhập, chọn quầy B,
       * rồi vào chế độ chủ bằng mật khẩu.
       */
      loginOwner(): Chainable<null>;
      /** Mở trang chủ `path`: chế độ chủ là phiên tạm nên mỗi lần tải trang phải nhập lại mật khẩu. */
      ownerVisit(path: string): Chainable<null>;
      /** Mở mục chế độ chủ `owner-nav-<key>`; trên điện thoại các mục ngoài thanh tab nằm trong màn "Thêm". */
      ownerNav(key: string): Chainable<null>;
      /** Tải lại trang đang ở chế độ chủ rồi nhập lại mật khẩu. */
      ownerReload(): Chainable<null>;
      /** Token phiên chính đang lưu trên máy (tablet: phiên vai trò `tablet`). */
      storedAccessToken(): Chainable<string>;
      /** Trên màn mở ca của tablet: chọn tên → Mở ca ⇒ màn Bán hàng. */
      openShift(staff: StaffKey): Chainable<null>;
      /** Giỏ đang là đơn mới trống (không chọn thẻ nào; sau Ra món / Thanh toán / Xóa giỏ tự về đây). */
      newOrder(): Chainable<null>;
      /** Bấm Tạo đơn: đơn vừa tạo thành đơn đang chọn (giỏ giữ đơn). Trả mã đơn. */
      createOrder(): Chainable<string>;
      /** Tạo đơn rồi bỏ chọn (✕) ⇒ giỏ về đơn mới trống. */
      createOrderAndDeselect(): Chainable<null>;
      /** Bấm Thanh toán trong giỏ (mở phần thanh toán, mặc định Tiền mặt), rồi chọn hình thức nếu khác Tiền mặt. */
      openPay(method?: 'cash' | 'transfer' | 'debt'): Chainable<null>;
      /** Thu đủ tiền mặt từ giỏ: Thanh toán → Đủ tiền → Hoàn tất đơn. */
      payExact(): Chainable<null>;
      /** Thêm một món + topping vào giỏ (bấm dòng món → chọn topping → Thêm). */
      addSet(key: SetItemKey): Chainable<null>;
      /** Đổi menu (+ loại đơn mặc định) của quầy (như chủ sửa quầy) rồi chờ thực đơn chuyển sang menu mới. */
      setTabletMenu(tablet: TabletKey, menu: keyof typeof SEED.menus, dine?: 'dinein' | 'takeaway'): Chainable<null>;
      /** Tablet đang kết nối realtime với server (chỉ báo "Đã kết nối"). Mọi thao tác đã hiện trên màn đều đã nằm trên server. */
      waitLive(): Chainable<null>;
    }
  }
}

Cypress.Commands.add('resetAll', () => {
  cy.task('db:reset');
  return cy.task('telegram:clear');
});

Cypress.Commands.add('telegramMessages', () => cy.task('telegram:messages'));

Cypress.Commands.add('telegramWaitFor', (text: string) => cy.task('telegram:waitFor', text, { timeout: 30_000 }));

Cypress.Commands.add('visitFresh', (path: string) =>
  cy.visit(path, {
    onBeforeLoad(win) {
      win.localStorage.clear();
      win.indexedDB.deleteDatabase('laodai-pos'); // dữ liệu của bản offline cũ (nếu có)
    },
  }),
);

Cypress.Commands.add('activateTablet', (tablet: TabletKey) => {
  cy.visitFresh('/activate');
  cy.get('[data-testid=activate-email]').type(SEED.owner.email);
  cy.get('[data-testid=activate-password]').type(SEED.owner.password, { log: false });
  cy.get('[data-testid=activate-login]').click();
  cy.get(`[data-testid=activate-profile-${SEED.tablets[tablet]}]`).click();
  cy.get('[data-testid=tablet-home]').should('be.visible');
  cy.location('pathname').should('eq', '/');
  return cy.wrap(null, { log: false });
});

function unlockOwnerMode() {
  cy.get('[data-testid=owner-unlock]').should('be.visible');
  cy.get('[data-testid=owner-password]').type(SEED.owner.password, { log: false });
  cy.get('[data-testid=owner-unlock-submit]').click();
  cy.get('[data-testid=owner-pin-later]').click(); // máy chưa có PIN ⇒ hỏi cài PIN: để sau
  cy.get('[data-testid=owner-unlock]').should('not.exist');
  return cy.wrap(null, { log: false });
}

Cypress.Commands.add('ownerVisit', (path: string) => {
  cy.visit(path);
  return unlockOwnerMode();
});

Cypress.Commands.add('ownerReload', () => {
  cy.reload();
  return unlockOwnerMode();
});

Cypress.Commands.add('ownerNav', (key: string) => {
  cy.get('body').then(($b) => {
    if ($b.find(`[data-testid=owner-nav-${key}]`).length === 0) cy.get('[data-testid=owner-nav-more]').click();
  });
  cy.get(`[data-testid=owner-nav-${key}]`).click();
  return cy.wrap(null, { log: false });
});

Cypress.Commands.add('loginOwner', () => {
  cy.viewport(390, 844);
  cy.activateTablet('B');
  cy.ownerVisit('/owner');
  cy.get('[data-testid=owner-home]').should('be.visible');
  return cy.wrap(null, { log: false });
});

Cypress.Commands.add('storedAccessToken', () =>
  cy.window().then((win) => {
    const raw = win.localStorage.getItem('laodai-auth');
    expect(raw, 'phiên đã lưu').to.be.a('string');
    return JSON.parse(raw!).access_token as string;
  }),
);

Cypress.Commands.add('openShift', (staff: StaffKey) => {
  cy.get(`[data-testid=staff-${SEED.staff[staff]}]`).click();
  cy.get('[data-testid=open-shift]').click();
  cy.get('[data-testid=queue-screen]').should('be.visible');
  cy.get('[data-testid=shift-staff]').should('contain.text', staff);
  return cy.wrap(null, { log: false });
});

Cypress.Commands.add('waitLive', () => {
  cy.get('[data-testid=conn-status]', { timeout: 20_000 }).should('have.attr', 'data-state', 'live');
  return cy.wrap(null, { log: false });
});

export {};

Cypress.Commands.add('addSet', (key: SetItemKey) => {
  const { product, toppings } = SET_ITEMS[key];
  cy.get(`[data-testid=menu-product-${SEED.products[product]}]`).click();
  for (const t of toppings) cy.get(`[data-testid=topping-option-${SEED.toppings[t]}]`).click();
  cy.get('[data-testid=topping-add]').click();
  return cy.wrap(null, { log: false });
});

Cypress.Commands.add('setTabletMenu', (tablet: TabletKey, menu: keyof typeof SEED.menus, dine?: 'dinein' | 'takeaway') => {
  cy.task('db:tabletMenu', { tablet, menu, dine });
  cy.get('[data-testid=menu-panel]', { timeout: 15_000 }).should('have.attr', 'data-menu', SEED.menus[menu]);
  return cy.wrap(null, { log: false });
});

Cypress.Commands.add('newOrder', () => {
  cy.get('[data-testid=order-code]').should('have.text', 'Đơn mới');
  cy.get('[data-testid^=cart-line-]').should('not.exist');
  return cy.wrap(null, { log: false });
});

Cypress.Commands.add('createOrder', () => {
  cy.get('[data-testid=order-save]').click();
  cy.get('[data-testid=order-save]').should('not.exist');
  cy.location('search').should('match', /order=/);
  return cy
    .get('[data-testid=order-code]')
    .invoke('text')
    .should('match', /^[A-Z]\d{2}$/);
});

Cypress.Commands.add('createOrderAndDeselect', () => {
  cy.createOrder();
  cy.get('[data-testid=order-deselect]').click();
  cy.newOrder();
  return cy.wrap(null, { log: false });
});

Cypress.Commands.add('openPay', (method: 'cash' | 'transfer' | 'debt' = 'cash') => {
  cy.get('[data-testid=order-pay]').click();
  if (method !== 'cash') cy.get(`[data-testid=pay-method-${method}]`).click();
  return cy.wrap(null, { log: false });
});

Cypress.Commands.add('payExact', () => {
  cy.openPay();
  cy.get('[data-testid=cash-exact]').click();
  cy.get('[data-testid=pay-confirm]').click();
  return cy.wrap(null, { log: false });
});
