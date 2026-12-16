import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { extractProductOptions } from '../product-options.js';

// 원본과 같은 속성을 가진 비식별 fixture로 입력값 미수집과 옵션 메타데이터를 검증한다.
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  const html = Array.from({ length: 4 }, (_, i) => `<input name="optionlist[]" opt_id="${i}" label="${i === 3 ? '이메일' : '입력 ' + i}" require="Y" value="DO_NOT_COLLECT">`).join('')
    + Array.from({ length: 5 }, (_, i) => `<select name="optionlist[]" opt_id="${i + 4}" label="동의 ${i}" opt_mandatory="Y"><option value="">선택</option><option value="yes" price="0">동의합니다</option><option value="sold" price="1,500" disabled>품절</option></select>`).join('');
  await page.setContent(html);
  const groups = await page.evaluate(extractProductOptions, {});
  assert.equal(groups.length, 9);
  assert.equal(groups.filter((g) => g.type === 'text').length, 4);
  assert.ok(groups.every((g) => g.required));
  assert.equal(groups[3].inputType, 'email');
  assert.equal(groups[4].values[0].priceDelta, 0);
  assert.equal(groups[4].values[1].priceDelta, 1500);
  assert.equal(groups[4].values[1].disabled, true);
  assert.ok(!JSON.stringify(groups).includes('DO_NOT_COLLECT'));
  assert.deepEqual(await page.evaluate(extractProductOptions, { html }), groups);
  console.log('ProductOptions extraction: OK (9 fixture fields)');

  // 카페24: 상품 영역 표시가 없어도 버튼형 옵션 뒤의 숨은 표준 select를 읽는다.
  await page.setContent('<div class="xans-product-detail"><select id="product_option_id1" name="option1" option_title="사이즈" option_type="T" required="true" class="displaynone"><option value="*">empty</option><option value="**" disabled>-------------------</option><option value="S">S</option><option value="M">M [품절]</option></select></div>');
  const cafe24 = await page.evaluate(extractProductOptions, {});
  assert.equal(cafe24.length, 1);
  assert.equal(cafe24[0].name, '사이즈');
  assert.equal(cafe24[0].required, true);
  assert.deepEqual(cafe24[0].values.map((v) => [v.id, v.disabled]), [['S', false], ['M', true]]);
  console.log('ProductOptions extraction: OK (cafe24 select)');

  // 이름표 없는 optionidx select: 같은 id의 중복 select는 한 그룹으로 합치고 이름은 '옵션'으로 표시한다.
  await page.setContent('<div><select id="optionidx" name="optionidx0"><option value="00">선택해 주세요.</option><option value="1">블랙_215mm (품절)</option><option value="2">블랙_225mm</option></select><select id="optionidx" name="optionidx1"><option value="00">선택해 주세요.</option><option value="1">블랙_215mm (품절)</option><option value="2">블랙_225mm</option></select></div>');
  const ownMallOptions = await page.evaluate(extractProductOptions, {});
  assert.equal(ownMallOptions.length, 1);
  assert.equal(ownMallOptions[0].name, '옵션');
  assert.deepEqual(ownMallOptions[0].values.map((v) => [v.label, v.disabled]), [['블랙_215mm (품절)', true], ['블랙_225mm', false]]);
  console.log('ProductOptions extraction: OK (unlabeled option select)');
} finally {
  await browser.close();
}
