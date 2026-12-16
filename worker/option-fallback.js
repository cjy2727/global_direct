/** Text fields are a separate definition so partial selects are not silently treated as complete. */
export function applyOptionFallback(product, evidence = { controls: [] }) {
  const status = product.optionAnalysis?.status || 'unresolved';
  if (['complete', 'none'].includes(status)) return { ...product, optionFallback: { status: 'not_needed', fields: [] } };
  const normalizedName = value => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  const verified = g => g.selectionVerified === true && g.values.every(value => Number.isFinite(value.priceDelta)
    && typeof value.disabled === 'boolean');
  // 조합표에 묶였거나 조합형(isCombination)으로 표시된 그룹은 다른 옵션 선택에 종속된다.
  const linkedIds = new Set((product.optionGroups || []).flatMap(g => Array.isArray(g.combinationGroupIds) ? g.combinationGroupIds : []));
  // 조합형 그룹이 하나뿐이면 다른 옵션과 엮이지 않으므로 종속으로 보지 않는다.
  const combinationCount = (product.optionGroups || []).filter(g => g.isCombination).length;
  // 추가금·재고를 확인하지 못했어도, 값이 확인되고 다른 옵션 선택에 종속되지 않은 선택지는 보존한다.
  // 추가금은 null로 두고(0으로 간주하지 않음) priceConfirmed=false 안내로 원본 확인을 요구한다.
  const independent = g => !g.pendingSelection && !(g.isCombination && combinationCount > 1)
    && !g.combinationGroupIds?.length && !linkedIds.has(g.id)
    && g.values.every(value => value && typeof value.id === 'string' && value.id !== '');
  const usableNames = new Set((product.optionGroups || []).filter(g =>
    !g.unavailable && (g.type === 'text' || (g.type === 'select' && g.values?.length
      && (verified(g) || independent(g))))).map(g => normalizedName(g.name)));
  const names = [...new Set([
    ...(product.optionGroups || []).map(g => g.name),
    ...(evidence.controls || []).flatMap(c => String(c.name || '').split(/\s+\/\s+/)),
  ].map(normalizedName).filter(n => n && !usableNames.has(n) && !/^(?:옵션\s*선택|선택해\s*주세요|choose(?:\s+an?\s+option)?|select(?:\s+an?\s+option)?|[-*\s]+)$/i.test(n) && !/quantity|currency|country|language|sort|수량|배송|결제|국가|언어/i.test(n)))].slice(0, 20);
  const known = names.length || (product.optionGroups || []).length || (evidence.controls || []).length;
  const fields = (names.length ? names : usableNames.size ? [] : [known ? '옵션 직접 입력' : '옵션·요청사항']).map((name, i) => ({
    id: `manual-option-${i}`, name, type: 'text', required: false, values: [], source: 'manual_fallback',
    replacesGroupIds: (product.optionGroups || []).filter(g => normalizedName(g.name) === name).map(g => g.id),
    placeholder: '원본 상품을 확인하고 옵션을 입력해 주세요.', priceDelta: null,
  }));
  return { ...product, status: 'needs_review', optionFallback: {
    status: 'manual_input', reason: status, fields, priceConfirmed: false, stockConfirmed: false,
    message: '옵션·추가금·재고를 자동 확인하지 못했습니다. 원본 상품과 비교해 주세요.',
  } };
}
