import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright';
import { normalizeShoppingProduct } from '../global-shopping.js';
import { applyOptionFallback } from '../option-fallback.js';
import { makeshopFixture } from './fixtures/makeshop-product.js';

const template = process.env.REQUEST_AI_TEMPLATE;
assert.ok(template && fs.existsSync(template), 'Mount the approved request_ai.ctp as REQUEST_AI_TEMPLATE');
const lint = spawnSync('php', ['-l', template], { encoding: 'utf8' });
assert.equal(lint.status, 0, lint.stdout + lint.stderr);
const url = 'https://shop.example.test/shop/shopdetail.html?branduid=123';
// The controller passes $exchangeRate; KRW products use 1.
const render = (product, loggedIn = false) => {
  const data = Buffer.from(JSON.stringify(product)).toString('base64');
  // 실제 delivery 로그인 세션처럼 id와 user_id를 모두 넣는다.
  const php = `define('ORDERS_SSL_PATH','https://orders.example.test');$_SESSION=array('Auth'=>array('Member'=>array('id'=>'${loggedIn ? '1' : ''}','user_id'=>'${loggedIn ? 'fixture-user' : ''}')));$product=json_decode(base64_decode("${data}"),true);$submittedUrl="";$exchangeRate=1;eval("?>".file_get_contents(getenv("REQUEST_AI_TEMPLATE")));`;
  const result = spawnSync('php', ['-r', php], { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '', result.stderr);
  return result.stdout;
};
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.route('**/*', route => route.abort());
  const errors = [];
  const dialogs = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('dialog', dialog => { dialogs.push(dialog.message()); return dialog.dismiss(); });
  const fixture = makeshopFixture();
  const product = applyOptionFallback(normalizeShoppingProduct(fixture, url, url));
  const total = () => page.locator('#product-price').textContent();
  const lines = () => page.locator('#selected-products-list [data-selection-id]');
  const lineTexts = () => lines().locator('.selected-line-options').allTextContents();
  await page.setContent(render(product));
  assert.deepEqual(await page.evaluate(() => window.requestAiSelection), { options: [], option: '', qty: 1, additionalProducts: [] });
  assert.equal(await page.locator('#base-product-price').inputValue(), '59,900');
  assert.equal(await total(), 'KRW 0');

  // Main options: dependent controls, auto-add to the selected list and reset.
  const color = page.locator('#product-options [data-option-id="option-44"]');
  const size = page.locator('#product-options [data-option-id="option-31"]');
  const set = page.locator('#product-options [data-option-id="option-29"]');
  const chooseMain = async (c, s, t) => { await color.selectOption(c); await size.selectOption(s); await set.selectOption(t); };
  assert.equal(await page.locator('#product-options select').count(), 3);
  assert.equal(await size.isDisabled(), true);
  await color.selectOption('0');
  assert.equal(await size.isDisabled(), false);
  await size.selectOption('0');
  assert.equal(await page.locator('#draft-selection-price').textContent(), 'KRW 59,900');
  await set.selectOption('1');
  assert.equal(await lines().count(), 1);
  assert.deepEqual(await lineTexts(), ['Color: Red / Size: Small / Set: Pillow set']);
  assert.equal(await lines().first().locator('.selected-line-price').textContent(), 'KRW 73,900');
  assert.ok((await lines().first().locator('small').textContent()).includes('기본가 KRW 59,900 + 옵션 추가금액 KRW 14,000'));
  assert.equal(await total(), 'KRW 73,900');
  assert.equal(await color.inputValue(), '', 'The main selection resets after it is added');
  assert.deepEqual((await page.evaluate(() => window.requestAiSelection)).options, []);

  // A hidden stock combination cannot be chosen, even programmatically.
  await color.selectOption('0'); await size.selectOption('1');
  assert.equal(await set.locator('option[value="0"]').evaluate(option => option.disabled), true);
  await page.evaluate(() => {
    const control = document.querySelector('[data-option-id="option-29"]');
    control.value = '0'; control.dispatchEvent(new Event('change', { bubbles: true }));
  });
  assert.equal(await set.inputValue(), '');
  assert.equal(await lines().count(), 1);
  await set.selectOption('1');
  assert.deepEqual(await lineTexts(), ['Color: Red / Size: Small / Set: Pillow set', 'Color: Red / Size: Large / Set: Pillow set']);
  assert.equal(await total(), 'KRW 157,800');

  // The same option set is not added twice.
  await chooseMain('0', '0', '1');
  assert.equal(await lines().count(), 2);
  assert.deepEqual(dialogs, ['이미 추가된 옵션입니다.']);

  // Selected-list quantity and removal update the total.
  await lines().first().locator('[data-selected-step="1"]').click();
  assert.equal(await lines().first().locator('[data-selected-quantity]').inputValue(), '2');
  assert.equal(await total(), 'KRW 231,700');
  await lines().first().locator('[data-selected-quantity]').fill('0');
  assert.equal(await total(), '금액 또는 수량 확인 필요');
  await lines().first().locator('[data-selected-quantity]').fill('2');
  await lines().nth(1).locator('[data-remove-selection]').click();
  assert.equal(await lines().count(), 1);
  assert.equal(await total(), 'KRW 147,800');

  // Additional products are added as their own lines.
  assert.equal(await page.locator('[data-additional-product]').count(), 6);
  assert.equal(await page.locator('.additional-option-title').first().textContent(), 'Extra 1');
  assert.equal(await page.locator('[data-additional-product] img').count(), 0);
  const extra = page.locator('[data-additional-product]').first();
  const extraSelect = extra.locator('select[data-additional-option-id]');
  assert.equal(await extraSelect.locator('option[value="1"]').evaluate(option => option.disabled), true);
  await extraSelect.selectOption('0');
  assert.equal(await lines().count(), 2);
  assert.equal(await lines().nth(1).locator('.selected-line-title').textContent(), 'Extra 1');
  assert.equal(await lines().nth(1).locator('.selected-line-options').textContent(), 'Extra 1: White');
  assert.equal(await lines().nth(1).locator('.selected-line-price').textContent(), 'KRW 34,900');
  assert.equal(await total(), 'KRW 182,700');
  assert.equal(await extraSelect.inputValue(), '', 'The additional selection resets after it is added');

  // An additional option without a confirmed price needs a manual unit price.
  const partialExtra = makeshopFixture(); partialExtra.products[1].options.addition.pop();
  await page.setContent(render(applyOptionFallback(normalizeShoppingProduct(partialExtra, url, url))));
  const partialField = page.locator('[data-additional-product]').first();
  assert.equal(await partialField.locator('select option[value="1"]').count(), 0);
  await partialField.locator('select[data-additional-option-id]').selectOption('__manual__');
  const manualExtra = partialField.locator('[data-additional-manual-for]');
  assert.equal(await manualExtra.isEnabled(), true);
  await manualExtra.fill('Unconfirmed fixture choice'); await manualExtra.blur();
  assert.equal(await lines().count(), 0, 'Unknown price must not be added');
  await partialField.locator('[data-cart-unit-price]').fill('45000'); await partialField.locator('[data-cart-unit-price]').blur();
  assert.equal(await lines().count(), 1);
  assert.equal(await lines().first().locator('.selected-line-options').textContent(), 'Extra 1: Unconfirmed fixture choice');
  assert.equal(await total(), 'KRW 45,000');

  // Missing stock rows fall back to text inputs that are added after they are committed.
  const incomplete = makeshopFixture(); incomplete.products[0].options.basic.pop();
  await page.setContent(render(applyOptionFallback(normalizeShoppingProduct(incomplete, url, url))));
  assert.equal(await page.locator('#product-options input[data-option-id]').count(), 3);
  // Optional fallback fields ask whether to enter a value before the input opens.
  for (const mode of await page.locator('#product-options [data-choice-mode]').all()) await mode.selectOption('input');
  for (const control of await page.locator('#product-options input[data-option-id]').all()) {
    await control.fill('  Blue <special>  '); await control.blur();
  }
  assert.equal(await lines().count(), 1);
  assert.ok((await lines().first().locator('.selected-line-options').textContent()).includes(': Blue <special>'));

  // Products without options use the single manual field.
  const noOptions = { ...product, optionGroups: [], optionFallback: { fields: [] }, additionalProducts: [] };
  await page.setContent(render(noOptions));
  const manualMain = page.locator('[name="manual_option"]');
  const manualMode = page.locator('#product-options [data-choice-mode]');
  if (await manualMode.count()) await manualMode.selectOption('input');
  await manualMain.fill('Custom request'); await manualMain.blur();
  assert.deepEqual(await lineTexts(), ['옵션: Custom request']);
  await page.setContent(render({}));
  const emptySelection = await page.evaluate(() => window.requestAiSelection);
  assert.deepEqual([emptySelection.options, emptySelection.option, emptySelection.additionalProducts], [[], '', []]);
  console.log('Rendered PHP/browser: auto-add, dependent options, hidden stock, duplicates, list quantities, additional products and manual fallback passed');

  // Intercept every request: these assertions never write to a real cart.
  const cartPage = await browser.newPage();
  cartPage.on('pageerror', error => errors.push(error.message));
  cartPage.on('dialog', dialog => dialog.dismiss());
  const cartRequests = [];
  let replies = [];
  let holdResponse = false;
  let releaseResponse;
  await cartPage.route('**/*', async route => {
    const request = route.request();
    if (new URL(request.url()).pathname === '/orders/multi_ajax_dh_cart/') {
      cartRequests.push({ data: Object.fromEntries(new URLSearchParams(request.postData())), headers: request.headers(), method: request.method() });
      if (holdResponse) await new Promise(resolve => { releaseResponse = resolve; });
      const reply = replies.shift() ?? { result: true, login: true, cart_id: 'fixture-cart' };
      if (reply === 'network') return route.abort('failed');
      if (reply === 'invalid') return route.fulfill({ status: 200, contentType: 'text/html', body: '<html>Unexpected response</html>' });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(reply) });
    }
    if (request.isNavigationRequest()) return route.fulfill({ status: 200, contentType: 'text/html', body: '<html></html>' });
    await route.abort();
  });
  await cartPage.goto('https://orders.example.test/fixture');
  const loadCart = async (value = product, loggedIn = true) => {
    cartRequests.length = 0; replies = []; holdResponse = false;
    await cartPage.evaluate(() => localStorage.clear()); // Drafts must not leak between cases.
    await cartPage.setContent(render(value, loggedIn));
    await cartPage.evaluate(() => {
      window.cartConfirmation = null;
      window.newConfirm = (message, action) => { window.cartConfirmation = { message, action }; };
    });
  };
  const addMain = async () => {
    await cartPage.locator('[data-option-id="option-44"]').selectOption('0');
    await cartPage.locator('[data-option-id="option-31"]').selectOption('0');
    await cartPage.locator('[data-option-id="option-29"]').selectOption('1');
  };
  const cartButton = cartPage.locator('[data-add-to-cart]');
  const cartStatus = cartPage.locator('#cart-status');
  const cartLines = cartPage.locator('#selected-products-list [data-selection-id]');
  const agree = () => cartPage.locator('[name="purchase_agreement"]').check();
  const finishCart = async () => {
    await cartButton.click();
    await cartPage.waitForFunction(() => document.querySelector('[data-add-to-cart]').textContent !== '담는 중…');
  };
  await loadCart();
  await finishCart(); // Nothing has been added yet.
  assert.equal(cartRequests.length, 0);
  assert.match(await cartStatus.textContent(), /선택상품을 먼저 추가/);
  await addMain(); await finishCart(); // Agreement is required.
  assert.equal(cartRequests.length, 0);
  assert.match(await cartStatus.textContent(), /동의/);
  await agree();
  await cartLines.first().locator('[data-selected-quantity]').fill('0'); await finishCart();
  assert.equal(cartRequests.length, 0);
  await cartLines.first().locator('[data-selected-quantity]').fill('2');
  await cartPage.locator('[data-additional-product]').first().locator('select[data-additional-option-id]').selectOption('0');
  await cartLines.nth(1).locator('[data-selected-quantity]').fill('3');
  await cartPage.locator('[name="request_note"]').fill('Wrap | safely ^ please');
  holdResponse = true;
  await cartButton.click();
  while (!releaseResponse) await new Promise(resolve => setTimeout(resolve, 10));
  await cartPage.evaluate(() => document.querySelector('[data-add-to-cart]').dispatchEvent(new Event('click')));
  assert.equal(cartRequests.length, 1, 'Duplicate click must not start a second request');
  assert.equal(await cartLines.first().locator('[data-selected-quantity]').isDisabled(), true);
  holdResponse = false; releaseResponse(); releaseResponse = null;
  await cartPage.waitForFunction(() => document.querySelector('[data-add-to-cart]').textContent === '장바구니');
  assert.equal(cartRequests.length, 1, 'All selected lines are saved in one batch request');
  const batch = cartRequests[0].data;
  assert.equal(batch.goods_cnt, '2');
  assert.equal(batch['price[0]'], '73900'); assert.equal(batch['qty[0]'], '2');
  assert.equal(batch['price[1]'], '34900'); assert.equal(batch['qty[1]'], '3');
  assert.equal(batch['country[0]'], 'KR'); assert.equal(batch['url[0]'], url);
  assert.equal(batch.shop, 'shop.example.test'); assert.equal(batch['name[0]'], product.title);
  assert.equal(batch['color[0]'], 'Color: Red / Size: Small / Set: Pillow set');
  assert.equal(batch['size[0]'], '요청사항: Wrap ｜ safely ＾ please');
  assert.equal(batch['color[1]'], 'Extra 1: White');
  assert.notEqual(batch['uid[0]'], batch['uid[1]']);
  assert.equal(cartRequests[0].headers['x-requested-with'], 'XMLHttpRequest');
  assert.equal(cartRequests[0].method, 'POST');
  assert.equal(Object.keys(batch).some(key => key.startsWith('user_id')), false, 'Use the existing server session');
  assert.equal(await cartLines.count(), 0, 'Saved lines are cleared');
  assert.equal(await cartPage.locator('#cart-result-link').getAttribute('href'), 'https://orders.example.test/orders/purchase_proxy/KR');
  assert.ok(await cartPage.evaluate(() => window.cartConfirmation.message.includes('장바구니')));
  await Promise.all([cartPage.waitForURL('**/orders/purchase_proxy/KR'), cartPage.evaluate(() => window.cartConfirmation.action())]);
  await cartPage.goto('https://orders.example.test/fixture');

  // Any uncertain batch result locks the cart until the user checks it.
  for (const failure of ['network', 'invalid', { result: false, login: true, err_msg: '<img src=x onerror=alert(1)> Fixture rejection' }]) {
    await loadCart(); await addMain(); await agree(); replies = [failure];
    await finishCart();
    assert.equal(cartRequests.length, 1);
    assert.equal(await cartButton.isDisabled(), true);
    assert.equal(await cartButton.textContent(), '장바구니 확인 필요');
    assert.equal(await cartStatus.locator('img').count(), 0, 'Server errors are displayed as text');
    await cartPage.evaluate(() => document.querySelector('[data-add-to-cart]').dispatchEvent(new Event('click')));
    assert.equal(cartRequests.length, 1, 'An uncertain result must not be resubmitted');
  }

  // Unavailable products cannot be added.
  for (const changed of [{ availability: 'OutOfStock' }, { currency: 'UNKNOWN' }, { title: '' }]) {
    await loadCart({ ...product, ...changed }); await addMain(); await agree();
    assert.equal(await cartLines.count(), 0);
    await finishCart(); assert.equal(cartRequests.length, 0);
  }
  await loadCart(); await addMain(); await agree();
  replies = [{ result: false, login: false, err_msg: 'Session expired' }];
  await Promise.all([cartPage.waitForURL('**/members/login'), cartButton.click()]);
  assert.equal(cartRequests.length, 1);
  await cartPage.goto('https://orders.example.test/fixture');
  await loadCart(product, false);
  await Promise.all([cartPage.waitForURL('**/members/login'), cartButton.click()]);
  assert.equal(cartRequests.length, 0);
  await cartPage.close();
  console.log('Cart mock/browser: batch payload, unit prices, quantities, agreement, duplicate click, uncertain results and login passed');
  assert.deepEqual(errors, []);
} finally { await browser.close(); }
