import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { collectProductEvidence, validateProductData } from '../product-availability.js';

const valid = { title: 'Fixture product', price: 1000, images: ['https://fixture.test/product.jpg'], optionGroups: [], optionAnalysis: { status: 'none' }, status: 'complete' };
assert.equal(validateProductData(valid, { identified: true }).status, 'complete');
for (const patch of [{ images: [] }, { price: null }, { title: '' }, { optionAnalysis: { status: 'unresolved' } }]) {
  assert.equal(validateProductData({ ...valid, ...patch }, { identified: true }).status, 'needs_review');
}
assert.throws(() => validateProductData({}, { identified: true }), { code: 'product_data_missing' });
assert.throws(() => validateProductData(valid), { code: 'product_data_missing' });
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  // A generic product layout with article metadata must not require known CSS roots.
  await page.route('https://fixture.test/**', route => route.fulfill({ contentType: 'text/html', body: '' }));
  await page.goto('https://fixture.test/view?id=123');
  const generic = '<meta property="og:type" content="article"><meta property="og:url" content="https://fixture.test/view?id=123"><meta property="og:title" content="Fixture product"><meta property="og:image" content="https://fixture.test/product.jpg"><h1>Fixture product</h1>';
  await page.setContent(generic);
  const genericInput = { sourceUrl: 'https://fixture.test/view?id=123', collectedProduct: valid };
  assert.equal((await page.evaluate(collectProductEvidence, genericInput)).identified, true);
  assert.equal(validateProductData(valid, await page.evaluate(collectProductEvidence, genericInput)).status, 'complete');
  assert.equal((await page.evaluate(collectProductEvidence, { ...genericInput, sourceUrl: 'https://fixture.test/view?id=999' })).identified, false);
  await page.goto('https://fixture.test/');
  await page.setContent(generic);
  assert.equal((await page.evaluate(collectProductEvidence, genericInput)).identified, false);
  await page.setContent(generic.replace('<h1>Fixture product</h1>', '<h1>Store home</h1>'));
  assert.equal((await page.evaluate(collectProductEvidence, genericInput)).identified, false);
  // 자체 개발 몰: og:title이 사이트 공통 제목이어도 h2 상품명이 문서 제목에 포함되면 인정한다.
  const ownMall = { ...valid, title: '스트랩 샌들힐 (4cm)' };
  await page.goto('https://fixture.test/view?id=123');
  await page.setContent('<title>[브랜드]스트랩 샌들힐 (4cm)</title><meta property="og:type" content="website"><meta property="og:title" content="[STORE]"><meta property="og:site_name" content="STORE"><h1>STORE</h1><h2 class="product">스트랩 샌들힐 (4cm)</h2>');
  assert.equal((await page.evaluate(collectProductEvidence, { sourceUrl: 'https://fixture.test/view?id=123', collectedProduct: ownMall })).identified, true);
  assert.equal((await page.evaluate(collectProductEvidence, { sourceUrl: 'https://fixture.test/view?id=123', collectedProduct: { ...ownMall, price: null, optionGroups: [] } })).identified, false);
  assert.equal((await page.evaluate(collectProductEvidence, { sourceUrl: 'https://fixture.test/view?id=123', collectedProduct: { ...ownMall, title: 'STORE' } })).identified, false);
  // 공유 링크처럼 모르는 쿼리가 붙어도, 현재 주소가 같고 og:url 경로가 같으면 인정한다.
  await page.goto('https://fixture.test/item/77?share=abc');
  await page.setContent('<title>[브랜드]스트랩 샌들힐 (4cm)</title><meta property="og:url" content="https://fixture.test/item/77"><meta property="og:title" content="[STORE]"><h1>STORE</h1><h2>스트랩 샌들힐 (4cm)</h2>');
  assert.equal((await page.evaluate(collectProductEvidence, { sourceUrl: 'https://fixture.test/item/77?share=abc', collectedProduct: ownMall })).identified, true);
  // 다른 상품 경로의 og:url이면 거부한다.
  await page.setContent('<title>[브랜드]스트랩 샌들힐 (4cm)</title><meta property="og:url" content="https://fixture.test/item/78"><h2>스트랩 샌들힐 (4cm)</h2>');
  assert.equal((await page.evaluate(collectProductEvidence, { sourceUrl: 'https://fixture.test/item/77?share=abc', collectedProduct: ownMall })).identified, false);
  await page.unroute('https://fixture.test/**');
  for (const [html, identified] of [
    ['<title>Store home</title><meta property="og:image" content="/logo.jpg"><h1>Store</h1><div class="recommend"><p>Recommended product 19,000원</p><img src="/recommend.jpg"></div>', false],
    ['<div id="productDetail"><p>Product missing</p><div class="recommend"><img src="/recommend.jpg"></div></div>', false],
    ['<div class="product-info"><h1 class="product-name">Real product</h1></div>', true],
    ['<h1>Real product</h1><div class="product-gallery"><img src="/product.jpg"></div>', true],
    ['<meta property="product:price:amount" content="1000">', true],
  ]) {
    await page.setContent(html);
    const evidence = await page.evaluate(collectProductEvidence, {});
    assert.equal(evidence.identified, identified, html);
    if (identified) validateProductData(valid, evidence);
    else assert.throws(() => validateProductData(valid, evidence), { code: 'product_data_missing' });
  }
  // Alerts do not decide success: valid data survives even a product-not-found alert.
  await page.setContent('<div class="product-info"><span class="product-name">Real product</span></div>');
  await page.evaluate(() => alert('존재하지 않는 상품입니다.'));
  validateProductData(valid, await page.evaluate(collectProductEvidence, {}));
  // A redirect without any alert still fails when only store data remains.
  await page.route('https://fixture.test/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body:
    route.request().url().includes('/item') ? '<script>location.replace("/")</script>' : '<title>Store home</title><p>Recommended product 19,000원</p>' }));
  await page.goto('https://fixture.test/item');
  await page.waitForURL('https://fixture.test/');
  assert.throws(() => validateProductData(valid, { identified: false }), { code: 'product_data_missing' });
  assert.equal((await page.evaluate(collectProductEvidence, {})).identified, false);
  await page.close();
  console.log('product data validation tests passed');
} finally { await browser.close(); }
