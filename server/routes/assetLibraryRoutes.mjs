import { canOperateWorkspace } from '../adminAuth.mjs';
import {
  getFuxiSkuCatalog,
  getHermesTemplateCatalog,
} from '../services/assetLibraryService.mjs';
import { sendJson } from '../utils/http.mjs';

export async function handleAssetLibraryRoutes({
  req,
  res,
  pathname,
  parsedUrl,
  store,
  currentAdmin,
}) {
  if (!pathname.startsWith('/api/admin/asset-library')) return false;

  const db = store.getDb();
  if (!canOperateWorkspace(currentAdmin, db)) {
    sendJson(res, 403, { error: '仅运营或超级管理员可访问资产库' });
    return true;
  }

  const urlObj = parsedUrl || new URL(req.url || '/', 'http://127.0.0.1');

  if (req.method === 'GET' && pathname === '/api/admin/asset-library/skus') {
    const data = getFuxiSkuCatalog({
      search: String(urlObj.searchParams.get('search') || '').trim(),
      category: String(urlObj.searchParams.get('category') || '').trim(),
      brand: String(urlObj.searchParams.get('brand') || '').trim(),
      priceTier: String(urlObj.searchParams.get('priceTier') || '').trim(),
      refreshTier: String(urlObj.searchParams.get('refreshTier') || '').trim(),
      status: String(urlObj.searchParams.get('status') || '').trim(),
      hasAcid: String(urlObj.searchParams.get('hasAcid') || '').trim(),
      assetStatus: String(urlObj.searchParams.get('assetStatus') || '').trim(),
    });
    sendJson(res, 200, data);
    return true;
  }

  if (req.method === 'GET' && pathname === '/api/admin/asset-library/templates') {
    const data = getHermesTemplateCatalog({
      db,
      creatorId: String(urlObj.searchParams.get('creatorId') || '').trim(),
      benchmarkXhsUserId: String(urlObj.searchParams.get('benchmarkXhsUserId') || '').trim(),
      archetype: String(urlObj.searchParams.get('archetype') || '').trim(),
      requiresSku: String(urlObj.searchParams.get('requiresSku') || '').trim(),
      search: String(urlObj.searchParams.get('search') || '').trim(),
    });
    sendJson(res, 200, data);
    return true;
  }

  sendJson(res, 404, { error: 'Asset library route not found' });
  return true;
}
