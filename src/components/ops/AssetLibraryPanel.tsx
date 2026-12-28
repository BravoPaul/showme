import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Database,
  Heart,
  Layers,
  Package,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  FuxiSkuCatalogItem,
  FuxiSkuCatalogResponse,
  HermesTemplateAssetItem,
  HermesTemplateCatalogResponse,
} from '../../types';
import { api } from '../../api';
import { BenchmarkNoteReaderModal } from './BenchmarkNoteReaderModal';

interface AssetLibraryPanelProps {
  onZoomImage: (urlOrUrls: string | string[], index?: number) => void;
  onNotify: (msg: string) => void;
}

function fmtIsoShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return String(iso);
  const bj = new Date(ms + 8 * 3600 * 1000);
  const yy = bj.getUTCFullYear();
  const mm = String(bj.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(bj.getUTCDate()).padStart(2, '0');
  const hh = String(bj.getUTCHours()).padStart(2, '0');
  const mi = String(bj.getUTCMinutes()).padStart(2, '0');
  return `${yy}-${mm}-${dd} ${hh}:${mi}`;
}

export const AssetLibraryPanel: React.FC<AssetLibraryPanelProps> = ({
  onZoomImage,
  onNotify,
}) => {
  const [subTab, setSubTab] = useState<'templates' | 'skus'>('templates');

  // Hermes curated templates state
  const [tplData, setTplData] = useState<HermesTemplateCatalogResponse | null>(null);
  const [tplLoading, setTplLoading] = useState(true);
  const [tplError, setTplError] = useState('');
  const [tplBlogger, setTplBlogger] = useState('');
  const [tplArchetype, setTplArchetype] = useState('');
  const [tplRequiresSku, setTplRequiresSku] = useState<'all' | 'true' | 'false'>('all');
  const [tplSearch, setTplSearch] = useState('');
  const [slideIdxById, setSlideIdxById] = useState<Record<string, number>>({});
  const [readerTemplate, setReaderTemplate] = useState<HermesTemplateAssetItem | null>(null);

  // Fuxi SKU catalog state
  const [skuData, setSkuData] = useState<FuxiSkuCatalogResponse | null>(null);
  const [skuLoading, setSkuLoading] = useState(true);
  const [skuError, setSkuError] = useState('');
  const [skuCategory, setSkuCategory] = useState('');
  const [skuBrand, setSkuBrand] = useState('');
  const [skuPriceTier, setSkuPriceTier] = useState('');
  const [skuRefreshTier, setSkuRefreshTier] = useState('');
  const [skuHasAcid, setSkuHasAcid] = useState<'all' | 'true' | 'false'>('all');
  const [skuAssetStatus, setSkuAssetStatus] = useState('');
  const [skuSearch, setSkuSearch] = useState('');
  const [activeSku, setActiveSku] = useState<FuxiSkuCatalogItem | null>(null);

  const loadTemplates = useCallback(async () => {
    setTplLoading(true);
    setTplError('');
    try {
      const res = await api.getAssetLibraryTemplates({
        benchmarkXhsUserId: tplBlogger || undefined,
        archetype: tplArchetype || undefined,
        requiresSku: tplRequiresSku === 'all' ? undefined : tplRequiresSku,
        search: tplSearch.trim() || undefined,
      });
      setTplData(res);
    } catch (err) {
      setTplError(err instanceof Error ? err.message : '加载 Hermes 精学模板库失败');
    } finally {
      setTplLoading(false);
    }
  }, [tplBlogger, tplArchetype, tplRequiresSku, tplSearch]);

  const loadSkus = useCallback(async () => {
    setSkuLoading(true);
    setSkuError('');
    try {
      const res = await api.getAssetLibrarySkus({
        category: skuCategory || undefined,
        brand: skuBrand || undefined,
        priceTier: skuPriceTier || undefined,
        refreshTier: skuRefreshTier || undefined,
        hasAcid: skuHasAcid === 'all' ? undefined : skuHasAcid,
        assetStatus: skuAssetStatus || undefined,
        search: skuSearch.trim() || undefined,
      });
      setSkuData(res);
    } catch (err) {
      setSkuError(err instanceof Error ? err.message : '加载 Fuxi SKU 库失败');
    } finally {
      setSkuLoading(false);
    }
  }, [skuCategory, skuBrand, skuPriceTier, skuRefreshTier, skuHasAcid, skuAssetStatus, skuSearch]);

  useEffect(() => {
    loadTemplates();
  }, [loadTemplates]);

  useEffect(() => {
    loadSkus();
  }, [loadSkus]);

  const groupedTemplates = useMemo(() => {
    const map = new Map<string, { nickname: string; uid: string; items: NonNullable<typeof tplData>['items'] }>();
    for (const item of tplData?.items || []) {
      const key = item.benchmarkXhsUserId || item.benchmarkNickname;
      if (!map.has(key)) {
        map.set(key, {
          nickname: item.benchmarkNickname,
          uid: item.benchmarkXhsUserId,
          items: [],
        });
      }
      map.get(key)!.items.push(item);
    }
    return [...map.values()].sort(
      (a, b) => b.items.length - a.items.length || a.nickname.localeCompare(b.nickname, 'zh-CN')
    );
  }, [tplData]);

  return (
    <div className="p-4 lg:p-6 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-[19px] font-bold text-[#0F172A] tracking-tight">资产库</h1>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#F1F5F9] text-[#475569] border border-[#CBD5E1]">
              只读聚合视图 · 选题中心可直接指定模板
            </span>
          </div>
          <p className="text-[12.5px] text-[#64748B] mt-1">
            SKU 真相源在 Fuxi（sku-master.json）· 模板真相源在 Hermes（严格仅展示精学对标模板，已过滤自动导入占位模板）
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            if (subTab === 'templates') loadTemplates();
            else loadSkus();
            onNotify('已刷新资产库视图');
          }}
          className="ts-btn-secondary px-3 py-1.5 text-[12.5px] inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          刷新
        </button>
      </div>

      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#E2E8F0] pb-2.5">
        <button
          type="button"
          onClick={() => setSubTab('templates')}
          className={`px-3.5 py-1.5 rounded-[6px] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
            subTab === 'templates'
              ? 'bg-[#FFF1F2] text-[#BE123C] border border-[#FECDD3]'
              : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-[#F8FAFC]'
          }`}
        >
          <Layers className="w-4 h-4" />
          Hermes 精学模板库
          <span className="font-num text-[11.5px] opacity-80">
            ({tplData?.totalCount ?? 0})
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('skus')}
          className={`px-3.5 py-1.5 rounded-[6px] text-[13px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
            subTab === 'skus'
              ? 'bg-[#FFF1F2] text-[#BE123C] border border-[#FECDD3]'
              : 'bg-white text-[#475569] border border-[#E2E8F0] hover:bg-[#F8FAFC]'
          }`}
        >
          <Database className="w-4 h-4" />
          Fuxi SKU 库
          <span className="font-num text-[11.5px] opacity-80">
            ({skuData?.totalCount ?? 0})
          </span>
        </button>
      </div>

      {/* HERMES CURATED TEMPLATES TAB */}
      {subTab === 'templates' && (
        <div className="space-y-4">
          <div className="ts-card p-3 flex flex-wrap items-center gap-2.5">
            <span className="px-2 py-1 rounded bg-[#ECFDF5] border border-[#A7F3D0] text-[#065F46] text-[11.5px] font-medium inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {tplData?.bloggers.length ?? 0} 位精学对标博主 · {tplData?.totalCount ?? 0} 套精学模板
            </span>

            <select
              value={tplBlogger}
              onChange={(e) => setTplBlogger(e.target.value)}
              className="ts-input px-2.5 py-1.5 text-[12.5px] min-w-[170px]"
            >
              <option value="">全部对标博主</option>
              {(tplData?.bloggers || []).map((b) => (
                <option key={b.benchmarkXhsUserId || b.nickname} value={b.benchmarkXhsUserId}>
                  {b.nickname}（{b.styleCount}）
                </option>
              ))}
            </select>

            <select
              value={tplArchetype}
              onChange={(e) => setTplArchetype(e.target.value)}
              className="ts-input px-2.5 py-1.5 text-[12.5px]"
            >
              <option value="">全部适用题型</option>
              {(tplData?.archetypes || []).map((a) => (
                <option key={a.value} value={a.value}>
                  {a.label}
                </option>
              ))}
            </select>

            <select
              value={tplRequiresSku}
              onChange={(e) => setTplRequiresSku(e.target.value as 'all' | 'true' | 'false')}
              className="ts-input px-2.5 py-1.5 text-[12.5px]"
            >
              <option value="all">商品图要求：全部</option>
              <option value="true">需商品图</option>
              <option value="false">无需商品图</option>
            </select>

            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={tplSearch}
                onChange={(e) => setTplSearch(e.target.value)}
                placeholder="搜模板名 / styleId / 博主 / 题型"
                className="ts-input w-full pl-8 pr-3 py-1.5 text-[12.5px]"
              />
            </div>
          </div>

          {tplError && (
            <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] p-3 text-[13px] text-[#991B1B]">
              {tplError}
            </div>
          )}

          {tplLoading && !tplData && (
            <div className="ts-card py-14 text-center text-[#64748B] text-[13px]">
              加载精学模板库中...
            </div>
          )}

          {!tplLoading && groupedTemplates.length === 0 && (
            <div className="ts-card py-14 text-center text-[#64748B] text-[13px]">
              <Sparkles className="w-6 h-6 mx-auto mb-2 text-[#CBD5E1]" />
              当前筛选条件下暂无匹配的精学模板
            </div>
          )}

          <div className="space-y-5">
            {groupedTemplates.map((group) => (
              <section key={group.uid || group.nickname} className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <h2 className="text-[14.5px] font-bold text-[#0F172A]">{group.nickname}</h2>
                  <span className="text-[11.5px] text-[#64748B] font-num">
                    {group.items.length} 套精学模板
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                  {group.items.map((tpl) => {
                    const ex = tpl.exampleNote || null;
                    const slideUrls = ex?.slideUrls?.length ? ex.slideUrls : tpl.previewUrls;
                    const curIdx = Math.min(
                      Math.max(0, slideIdxById[tpl.styleId] || 0),
                      Math.max(0, slideUrls.length - 1)
                    );
                    const activeImg = slideUrls[curIdx] || tpl.coverPreviewUrl;
                    return (
                      <article
                        key={tpl.styleId}
                        className="ts-card overflow-hidden flex flex-col hover:border-[#CBD5E1] transition-colors"
                      >
                        <div className="relative bg-[#F8FAFC] aspect-[3/4] overflow-hidden group border-b border-[#E2E8F0]">
                          {activeImg ? (
                            <img
                              src={activeImg}
                              alt={ex?.title || tpl.name}
                              loading="lazy"
                              onClick={() => setReaderTemplate(tpl)}
                              className="w-full h-full object-cover cursor-pointer"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[12px] text-[#94A3B8]">
                              暂无原图
                            </div>
                          )}

                          <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-[#0F172A]/75 text-white text-[10.5px] font-semibold font-num">
                            {ex ? `原帖 · 共 ${slideUrls.length} 页` : `${slideUrls.length} 页`}
                          </span>

                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onZoomImage(slideUrls, curIdx);
                            }}
                            title="全屏放大"
                            className="absolute top-2 right-2 p-1.5 rounded-[5px] bg-[#0F172A]/60 text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                          >
                            <ZoomIn className="w-3.5 h-3.5" />
                          </button>

                          {ex && (
                            <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-[#0F172A]/65 text-white text-[10.5px] font-num inline-flex items-center gap-2">
                              <span className="inline-flex items-center gap-0.5">
                                <Heart className="w-3 h-3 text-[#FDA4AF]" />
                                {ex.likes.toLocaleString()}
                              </span>
                              <span className="inline-flex items-center gap-0.5">
                                <Star className="w-3 h-3 text-[#FDE68A]" />
                                {ex.collected.toLocaleString()}
                              </span>
                            </div>
                          )}

                          {slideUrls.length > 1 && (
                            <div className="absolute bottom-2 right-2 inline-flex items-center gap-0.5 rounded-full bg-[#0F172A]/75 px-1 py-0.5 text-[10.5px] text-white font-num">
                              <button
                                type="button"
                                disabled={curIdx <= 0}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSlideIdxById((p) => ({
                                    ...p,
                                    [tpl.styleId]: Math.max(0, curIdx - 1),
                                  }));
                                }}
                                className="p-0.5 rounded-full hover:bg-white/20 disabled:opacity-35 cursor-pointer"
                                aria-label="上一页"
                              >
                                <ChevronLeft className="w-3 h-3" />
                              </button>
                              <span className="px-1">
                                {curIdx + 1}/{slideUrls.length}
                              </span>
                              <button
                                type="button"
                                disabled={curIdx >= slideUrls.length - 1}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSlideIdxById((p) => ({
                                    ...p,
                                    [tpl.styleId]: Math.min(slideUrls.length - 1, curIdx + 1),
                                  }));
                                }}
                                className="p-0.5 rounded-full hover:bg-white/20 disabled:opacity-35 cursor-pointer"
                                aria-label="下一页"
                              >
                                <ChevronRight className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="p-3 space-y-2 flex-1 flex flex-col">
                          <div>
                            <div className="font-bold text-[13px] text-[#0F172A] leading-snug">
                              {tpl.shortLabel}
                            </div>
                            <div className="text-[11px] font-num text-[#64748B] truncate mt-0.5">
                              {tpl.styleId}
                            </div>
                          </div>

                          {ex && (
                            <div className="text-[11.5px] text-[#334155] leading-snug line-clamp-2 bg-[#F8FAFC] border border-[#E2E8F0] rounded-[5px] px-2 py-1.5">
                              原帖：《{ex.title}》
                            </div>
                          )}

                          <div className="flex flex-wrap gap-1">
                            {tpl.requiresSku ? (
                              <span className="px-1.5 py-0.5 rounded bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A] text-[10.5px] font-semibold inline-flex items-center gap-0.5">
                                <Package className="w-3 h-3" /> 需商品图
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0] text-[10.5px] font-medium">
                                无需商品图
                              </span>
                            )}
                            {tpl.archetypeLabels.slice(0, 2).map((lbl) => (
                              <span
                                key={lbl}
                                className="px-1.5 py-0.5 rounded bg-[#F1F5F9] text-[#475569] text-[10.5px]"
                              >
                                {lbl}
                              </span>
                            ))}
                          </div>

                          <button
                            type="button"
                            onClick={() => setReaderTemplate(tpl)}
                            className="mt-auto w-full py-1.5 rounded-[5px] border border-[#CBD5E1] bg-white hover:bg-[#FFF1F2] hover:border-[#FECDD3] hover:text-[#BE123C] text-[12px] font-semibold text-[#0F172A] cursor-pointer transition-colors"
                          >
                            查看完整原笔记（{slideUrls.length} 页）
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
      )}

      {/* FUXI SKU CATALOG TAB */}
      {subTab === 'skus' && (
        <div className="space-y-4">
          <div className="ts-card p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-[#0F172A] font-num">
                  共 {skuData?.totalCount ?? 0} 个 SKU（筛选命中 {skuData?.filteredCount ?? 0}）
                </span>
                <span className="px-2 py-0.5 rounded bg-[#FEF2F2] text-[#991B1B] text-[11px] font-num">
                  含酸 {skuData?.facets.hasAcidCount ?? 0}
                </span>
                <span className="px-2 py-0.5 rounded bg-[#ECFDF5] text-[#065F46] text-[11px] font-num">
                  素材就绪 {skuData?.facets.assetReadyCount ?? 0}
                </span>
              </div>
              <span className="text-[11px] text-[#64748B] font-num">
                Fuxi 同步时间：{fmtIsoShort(skuData?.updatedAt)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={skuCategory}
                onChange={(e) => setSkuCategory(e.target.value)}
                className="ts-input px-2.5 py-1.5 text-[12px]"
              >
                <option value="">全部品类</option>
                {(skuData?.facets.categories || []).map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.value} ({c.count})
                  </option>
                ))}
              </select>

              <select
                value={skuBrand}
                onChange={(e) => setSkuBrand(e.target.value)}
                className="ts-input px-2.5 py-1.5 text-[12px] max-w-[160px]"
              >
                <option value="">全部品牌</option>
                {(skuData?.facets.brands || []).map((b) => (
                  <option key={b.value} value={b.value}>
                    {b.value} ({b.count})
                  </option>
                ))}
              </select>

              <select
                value={skuPriceTier}
                onChange={(e) => setSkuPriceTier(e.target.value)}
                className="ts-input px-2.5 py-1.5 text-[12px]"
              >
                <option value="">全部价格档</option>
                {(skuData?.facets.priceTiers || []).map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.value} ({p.count})
                  </option>
                ))}
              </select>

              <select
                value={skuRefreshTier}
                onChange={(e) => setSkuRefreshTier(e.target.value)}
                className="ts-input px-2.5 py-1.5 text-[12px]"
              >
                <option value="">全部分级</option>
                {(skuData?.facets.refreshTiers || []).map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.value} 级 ({t.count})
                  </option>
                ))}
              </select>

              <select
                value={skuHasAcid}
                onChange={(e) => setSkuHasAcid(e.target.value as 'all' | 'true' | 'false')}
                className="ts-input px-2.5 py-1.5 text-[12px]"
              >
                <option value="all">含酸：全部</option>
                <option value="true">含酸</option>
                <option value="false">不含酸</option>
              </select>

              <select
                value={skuAssetStatus}
                onChange={(e) => setSkuAssetStatus(e.target.value)}
                className="ts-input px-2.5 py-1.5 text-[12px]"
              >
                <option value="">素材状态：全部</option>
                {(skuData?.facets.assetStatuses || []).map((a) => (
                  <option key={a.value} value={a.value}>
                    {a.value} ({a.count})
                  </option>
                ))}
              </select>

              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  value={skuSearch}
                  onChange={(e) => setSkuSearch(e.target.value)}
                  placeholder="搜品牌 / 品名 / 成分 / 痛点"
                  className="ts-input w-full pl-8 pr-3 py-1.5 text-[12px]"
                />
              </div>
            </div>
          </div>

          {skuError && (
            <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] p-3 text-[13px] text-[#991B1B]">
              {skuError}
            </div>
          )}

          <div className="ts-card overflow-hidden">
            <div className="overflow-x-auto thin-scroll">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0] text-[#475569] text-[11.5px]">
                    <th className="py-2.5 px-3 font-semibold min-w-[220px]">品牌 / SKU 品名</th>
                    <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">品类</th>
                    <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">价格档</th>
                    <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">分级 / 状态</th>
                    <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">含酸</th>
                    <th className="py-2.5 px-2.5 font-semibold whitespace-nowrap">素材状态</th>
                    <th className="py-2.5 px-2.5 font-semibold min-w-[220px]">实采痛点摘要</th>
                    <th className="py-2.5 px-3 font-semibold text-right whitespace-nowrap">详情</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {skuLoading && !skuData && (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-[#64748B]">
                        加载 Fuxi SKU 库中...
                      </td>
                    </tr>
                  )}
                  {!skuLoading && (skuData?.items.length || 0) === 0 && (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-[#64748B]">
                        暂无匹配 SKU
                      </td>
                    </tr>
                  )}
                  {(skuData?.items || []).map((sku) => (
                    <tr
                      key={sku.skuId}
                      onClick={() => setActiveSku(sku)}
                      className="hover:bg-[#F8FAFC] transition-colors cursor-pointer align-top"
                    >
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-[#0F172A]">
                          {sku.brand} · {sku.canonicalName}
                        </div>
                        <div className="text-[11px] font-num text-[#64748B] mt-0.5">
                          {sku.skuId}
                        </div>
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap text-[#475569]">
                        {sku.categoryL2 || '—'}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap font-num text-[#475569]">
                        {sku.priceTier || sku.priceRange || '—'}
                        {sku.priceCny !== null ? ` (¥${sku.priceCny})` : ''}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10.5px] font-semibold font-num mr-1 ${
                            sku.refreshTier === 'S'
                              ? 'bg-[#FFF1F2] text-[#BE123C] border border-[#FECDD3]'
                              : 'bg-[#F1F5F9] text-[#475569]'
                          }`}
                        >
                          {sku.refreshTier || '—'}
                        </span>
                        <span className="text-[11px] text-[#64748B]">{sku.status}</span>
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        {sku.hasAcid ? (
                          <span className="px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#991B1B] text-[10.5px] font-semibold">
                            含酸
                          </span>
                        ) : (
                          <span className="text-[11px] text-[#94A3B8]">否</span>
                        )}
                      </td>
                      <td className="py-2.5 px-2.5 whitespace-nowrap">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10.5px] ${
                            sku.localAssetStatus === 'missing'
                              ? 'bg-[#FFFBEB] text-[#92400E] border border-[#FDE68A]'
                              : 'bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]'
                          }`}
                        >
                          {sku.localAssetStatus === 'missing' ? '缺图' : sku.localAssetStatus}
                        </span>
                      </td>
                      <td className="py-2.5 px-2.5 text-[11.5px] text-[#475569]">
                        <div className="line-clamp-2">
                          {sku.verifiedPainPoints[0] || '暂无实采痛点'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveSku(sku);
                          }}
                          className="ts-btn-secondary px-2.5 py-1 text-[11.5px] cursor-pointer"
                        >
                          查看
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Full Real Benchmark Note Reader Modal */}
      <BenchmarkNoteReaderModal
        template={readerTemplate}
        initialSlideIndex={readerTemplate ? slideIdxById[readerTemplate.styleId] || 0 : 0}
        onClose={() => setReaderTemplate(null)}
        onZoomImage={onZoomImage}
      />

      {/* SKU Detail Slide-over Drawer */}
      {activeSku && (
        <div
          className="fixed inset-0 z-50 bg-[#0F172A]/40 flex justify-end"
          onClick={() => setActiveSku(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[560px] bg-white h-full overflow-y-auto thin-scroll shadow-2xl border-l border-[#E2E8F0] p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E2E8F0]">
              <div>
                <div className="flex items-center gap-1.5">
                  <span className="px-1.5 py-0.5 rounded bg-[#FFF1F2] text-[#BE123C] text-[11px] font-semibold font-num">
                    {activeSku.refreshTier} 级
                  </span>
                  <span className="text-[12px] text-[#64748B]">{activeSku.categoryL2}</span>
                  {activeSku.hasAcid && (
                    <span className="px-1.5 py-0.5 rounded bg-[#FEF2F2] text-[#991B1B] text-[11px] font-semibold">
                      含酸
                    </span>
                  )}
                </div>
                <h2 className="text-[17px] font-bold text-[#0F172A] mt-1">
                  {activeSku.brand} · {activeSku.canonicalName}
                </h2>
                <div className="text-[11.5px] font-num text-[#64748B] mt-0.5">
                  {activeSku.skuId}
                  {activeSku.aliases.length > 0 ? ` · 别名：${activeSku.aliases.join(' / ')}` : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveSku(null)}
                className="p-1.5 rounded-[5px] text-[#64748B] hover:bg-[#F1F5F9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-[12px] bg-[#F8FAFC] p-3 rounded-[6px] border border-[#E2E8F0]">
              <div>
                <span className="text-[#64748B]">价格档位：</span>
                <span className="font-num text-[#0F172A]">
                  {activeSku.priceTier || activeSku.priceRange || '—'}
                </span>
              </div>
              <div>
                <span className="text-[#64748B]">素材状态：</span>
                <span className="text-[#0F172A]">{activeSku.localAssetStatus}</span>
              </div>
              <div>
                <span className="text-[#64748B]">证据等级：</span>
                <span className="text-[#0F172A]">{activeSku.evidenceTier || '—'}</span>
              </div>
              <div>
                <span className="text-[#64748B]">状态：</span>
                <span className="text-[#0F172A]">{activeSku.status}</span>
              </div>
              {activeSku.mechanismDomains.length > 0 && (
                <div className="col-span-2">
                  <span className="text-[#64748B]">机制域：</span>
                  <span className="text-[#0F172A]">{activeSku.mechanismDomains.join(' · ')}</span>
                </div>
              )}
              {activeSku.keyIngredients.length > 0 && (
                <div className="col-span-2">
                  <span className="text-[#64748B]">核心成分：</span>
                  <span className="text-[#0F172A]">{activeSku.keyIngredients.join(' · ')}</span>
                </div>
              )}
            </div>

            <div className="ts-card p-3.5 space-y-1.5">
              <div className="text-[13px] font-bold text-[#0F172A]">实采痛点</div>
              {activeSku.verifiedPainPoints.length > 0 ? (
                <ul className="space-y-1.5 text-[12.5px] text-[#334155] list-disc pl-4">
                  {activeSku.verifiedPainPoints.map((pt, i) => (
                    <li key={i}>{pt}</li>
                  ))}
                </ul>
              ) : (
                <div className="text-[12px] text-[#94A3B8]">暂无</div>
              )}
            </div>

            <div className="ts-card p-3.5 space-y-1.5">
              <div className="text-[13px] font-bold text-[#0F172A]">真实购买疑问</div>
              {activeSku.realBuyingQuestions.length > 0 ? (
                <ul className="space-y-1.5 text-[12.5px] text-[#334155] list-disc pl-4">
                  {activeSku.realBuyingQuestions.map((q, i) => (
                    <li key={i}>{q}</li>
                  ))}
                </ul>
              ) : (
                <div className="text-[12px] text-[#94A3B8]">暂无</div>
              )}
            </div>

            {activeSku.versionControversy.length > 0 && (
              <div className="ts-card p-3.5 space-y-1.5 border-[#FDE68A] bg-[#FFFBEB]/60">
                <div className="text-[13px] font-bold text-[#92400E]">版本 / 真假争议</div>
                <ul className="space-y-1.5 text-[12.5px] text-[#78350F] list-disc pl-4">
                  {activeSku.versionControversy.map((v, i) => (
                    <li key={i}>{v}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
